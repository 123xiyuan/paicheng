/*
 * 大模型客户端（DeepSeek Chat Completions）
 * 负责：密钥/模型配置读取与持久化（只在主进程持有明文密钥）、HTTP 调用、错误归类。
 *
 * 配置优先级：用户数据目录 llm-config.json > 环境变量 > 项目根 llm.local.json
 *   getPublicConfig() 只向渲染层暴露脱敏信息（不返回明文 apiKey）
 *   setConfig() 仅写入用户数据目录，支持只更新部分字段；apiKey 留空表示保持不变
 */
const fs = require('fs');
const path = require('path');

const DEFAULT_BASE_URL = 'https://api.deepseek.com';
const DEFAULT_MODEL = 'deepseek-flash';
const MAX_TOTAL_CHARS = 40000;
const MAX_MSG_CHARS = 12000;
const MAX_MESSAGES = 16;

let dirs = { userDataDir: '', projectRoot: '' };

function configure(opts) {
  opts = opts || {};
  if (opts.userDataDir) dirs.userDataDir = opts.userDataDir;
  if (opts.projectRoot) dirs.projectRoot = opts.projectRoot;
}

function userConfigFile() {
  return path.join(dirs.userDataDir || '.', 'llm-config.json');
}
function seedConfigFile() {
  return path.join(dirs.projectRoot || '.', 'llm.local.json');
}

function readJson(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf8');
    const obj = JSON.parse(raw);
    return (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : null;
  } catch (e) {
    return null;
  }
}

function cleanStr(v, maxLen) {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, maxLen || 200);
}

function normalizeBaseUrl(u) {
  let s = cleanStr(u, 200) || DEFAULT_BASE_URL;
  s = s.replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s]+$/i.test(s)) return DEFAULT_BASE_URL;
  // 用户可能粘贴了完整的 chat/completions 地址，这里只保留到域名/前缀
  s = s.replace(/\/chat\/completions$/i, '');
  return s;
}

/** 读取合并后的完整配置（含明文密钥，仅供主进程内部使用） */
function getConfig() {
  const seed = readJson(seedConfigFile()) || {};
  const user = readJson(userConfigFile()) || {};
  const env = process.env;
  let apiKey = '';
  let keySource = 'none';
  if (user.apiKey && cleanStr(user.apiKey, 400)) {
    apiKey = cleanStr(user.apiKey, 400); keySource = 'user';
  } else if (env.DEEPSEEK_API_KEY && cleanStr(env.DEEPSEEK_API_KEY, 400)) {
    apiKey = cleanStr(env.DEEPSEEK_API_KEY, 400); keySource = 'env';
  } else if (seed.apiKey && cleanStr(seed.apiKey, 400)) {
    apiKey = cleanStr(seed.apiKey, 400); keySource = 'seed';
  }
  const enabled = user.enabled !== undefined ? !!user.enabled
    : (seed.enabled !== undefined ? !!seed.enabled : true);
  return {
    enabled,
    provider: 'deepseek',
    baseUrl: normalizeBaseUrl(user.baseUrl || env.DEEPSEEK_BASE_URL || seed.baseUrl),
    model: cleanStr(user.model || env.DEEPSEEK_MODEL || seed.model, 80) || DEFAULT_MODEL,
    apiKey,
    keySource
  };
}

function maskKey(key) {
  const s = String(key || '');
  if (!s) return '';
  if (s.length <= 8) return '••••';
  return s.slice(0, 3) + '••••' + s.slice(-4);
}

/** 暴露给渲染层的脱敏配置 */
function getPublicConfig() {
  const cfg = getConfig();
  return {
    enabled: cfg.enabled,
    provider: cfg.provider,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    hasKey: !!cfg.apiKey,
    keyMasked: maskKey(cfg.apiKey),
    keySource: cfg.keySource
  };
}

/** 保存配置到用户数据目录（apiKey 传入空字符串/省略表示保持不变） */
function setConfig(patch) {
  patch = patch || {};
  const cur = readJson(userConfigFile()) || {};
  const next = Object.assign({}, cur);
  if (patch.enabled !== undefined) next.enabled = !!patch.enabled;
  if (patch.baseUrl !== undefined && String(patch.baseUrl).trim()) next.baseUrl = normalizeBaseUrl(patch.baseUrl);
  if (patch.model !== undefined && String(patch.model).trim()) next.model = cleanStr(patch.model, 80);
  if (patch.apiKey !== undefined && String(patch.apiKey).trim()) next.apiKey = cleanStr(patch.apiKey, 400);
  try {
    fs.mkdirSync(dirs.userDataDir || '.', { recursive: true });
    fs.writeFileSync(userConfigFile(), JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch (e) {
    console.warn('[llm] 保存配置失败:', e.message);
    return { ok: false, error: '保存 AI 配置失败：' + (e.message || '未知错误') };
  }
  return { ok: true, config: getPublicConfig() };
}

function sanitizeMessages(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  let total = 0;
  for (let i = 0; i < input.length && out.length < MAX_MESSAGES; i++) {
    const m = input[i];
    if (!m || typeof m !== 'object') continue;
    const role = m.role === 'system' || m.role === 'assistant' || m.role === 'user' ? m.role : '';
    if (!role) continue;
    let content = typeof m.content === 'string' ? m.content : '';
    if (!content.trim()) continue;
    if (content.length > MAX_MSG_CHARS) content = content.slice(0, MAX_MSG_CHARS);
    if (total + content.length > MAX_TOTAL_CHARS) {
      const room = Math.max(0, MAX_TOTAL_CHARS - total);
      if (room < 20) break;
      content = content.slice(0, room);
    }
    total += content.length;
    out.push({ role, content });
  }
  return out;
}

function mapHttpError(status, data) {
  const apiMsg = data && data.error && (data.error.message || data.error.msg);
  if (status === 400) return '请求参数有误' + (apiMsg ? '：' + String(apiMsg).slice(0, 120) : '');
  if (status === 401) return 'DeepSeek 密钥无效或已失效，请在「设置 → AI 大模型」检查密钥';
  if (status === 402) return 'DeepSeek 账户余额不足';
  if (status === 403) return '没有访问该模型的权限';
  if (status === 404) return '接口地址或模型名称不正确，请检查设置';
  if (status === 429) return '请求过于频繁，请稍后再试';
  if (status >= 500) return 'DeepSeek 服务暂时不可用（HTTP ' + status + '），请稍后再试';
  return 'DeepSeek 请求失败（HTTP ' + status + '）' + (apiMsg ? '：' + String(apiMsg).slice(0, 100) : '');
}

async function requestChat(cfg, messages, opts) {
  opts = opts || {};
  const json = opts.json !== false;
  const body = {
    model: cfg.model,
    messages,
    temperature: typeof opts.temperature === 'number' && isFinite(opts.temperature) ? Math.max(0, Math.min(2, opts.temperature)) : 0.2,
    max_tokens: Math.max(16, Math.min(4096, Math.round(Number(opts.maxTokens) || 800))),
    stream: false
  };
  if (json) body.response_format = { type: 'json_object' };

  const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const timeoutMs = Math.max(3000, Math.min(120000, Number(opts.timeoutMs) || 25000));
  const ac = new AbortController();
  const timer = setTimeout(() => { try { ac.abort(); } catch (_) {} }, timeoutMs);
  const t0 = Date.now();
  let resp, text;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': 'Bearer ' + cfg.apiKey
      },
      body: JSON.stringify(body),
      signal: ac.signal
    });
    text = await resp.text();
  } catch (e) {
    if (e && (e.name === 'AbortError' || /aborted/i.test(String(e.message || '')))) {
      return { ok: false, code: 'timeout', error: '大模型响应超时（' + Math.round(timeoutMs / 1000) + ' 秒），请稍后重试' };
    }
    return { ok: false, code: 'network', error: '无法连接 DeepSeek 服务：' + String((e && e.message) || '网络错误').slice(0, 120) };
  } finally {
    clearTimeout(timer);
  }

  let data = null;
  try { data = JSON.parse(text); } catch (_) { data = null; }
  if (!resp.ok) {
    return { ok: false, status: resp.status, code: 'http-' + resp.status, error: mapHttpError(resp.status, data) };
  }
  if (!data) return { ok: false, code: 'bad-response', error: 'DeepSeek 返回了无法解析的响应' };
  const choice = data.choices && data.choices[0];
  const content = choice && choice.message && typeof choice.message.content === 'string' ? choice.message.content : '';
  if (!content.trim()) {
    if (choice && choice.finish_reason === 'length') {
      return { ok: false, code: 'truncated', error: '模型输出被截断（思考过程占用了输出额度），请重试' };
    }
    return { ok: false, code: 'empty', error: '模型没有返回内容' };
  }
  return {
    ok: true,
    content,
    model: data.model || cfg.model,
    usage: data.usage || null,
    finishReason: choice.finish_reason || '',
    ms: Date.now() - t0
  };
}

/** 发起一次对话补全；永不抛异常，统一返回 { ok, content|error, code } */
async function chat(payload) {
  payload = payload || {};
  const cfg = getConfig();
  if (!cfg.enabled) return { ok: false, code: 'disabled', error: '大模型已在配置中停用' };
  if (!cfg.apiKey) return { ok: false, code: 'no-key', error: '尚未配置 DeepSeek API Key，请在「设置 → AI 大模型」填写' };
  const messages = sanitizeMessages(payload.messages);
  if (!messages.length) return { ok: false, code: 'bad-request', error: '缺少对话内容' };
  const r = await requestChat(cfg, messages, {
    json: payload.json,
    temperature: payload.temperature,
    maxTokens: payload.maxTokens,
    timeoutMs: payload.timeoutMs
  });
  if (r.ok && payload.task) r.task = String(payload.task).slice(0, 40);
  return r;
}

/** 连通性检测：可传入未保存的 apiKey/baseUrl/model 进行测试，测试不会保存配置 */
async function test(payload) {
  payload = payload || {};
  const cfg = getConfig();
  const use = {
    baseUrl: payload.baseUrl ? normalizeBaseUrl(payload.baseUrl) : cfg.baseUrl,
    model: cleanStr(payload.model, 80) || cfg.model,
    apiKey: cleanStr(payload.apiKey, 400) || cfg.apiKey
  };
  if (!cfg.enabled && !payload.apiKey) return { ok: false, code: 'disabled', error: '大模型已在配置中停用' };
  if (!use.apiKey) return { ok: false, code: 'no-key', error: '尚未配置 DeepSeek API Key' };
  const t0 = Date.now();
  const r = await requestChat(use, [
    { role: 'system', content: '你是连通性检测助手，只输出 JSON。' },
    { role: 'user', content: '请输出 JSON：{"ok":true}' }
  ], { json: true, temperature: 0, maxTokens: 256, timeoutMs: 20000 });
  if (!r.ok) return r;
  return {
    ok: true,
    model: r.model,
    ms: Date.now() - t0,
    content: r.content,
    message: '连接正常'
  };
}

module.exports = {
  configure,
  getConfig,
  getPublicConfig,
  setConfig,
  chat,
  test,
  maskKey
};
