/*
 * DeepSeek 真实连通性检查（可选，需要联网且已配置密钥）：
 *  通过真实主进程 IPC 调用 llm:test 与 llm:chat，检查密钥有效、模型可正常返回 JSON。
 *  注意：会消耗少量 DeepSeek 额度；默认回归（npm test / smoke / llm-smoke）不依赖本脚本。
 * 运行：node test/llm-live.js
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electronPath = require('electron');
const projectRoot = path.join(__dirname, '..');

const scriptDir = path.join(os.tmpdir(), 'float-scheduler-scripts');
fs.mkdirSync(scriptDir, { recursive: true });
const script = path.join(scriptDir, 'llm-live.1.js');
const out = path.join(os.tmpdir(), 'float-scheduler-shots', 'llm-live');

const code = [
  '(async () => {',
  '  const cfg = await window.api.llmGetConfig();',
  '  console.log("LIVE_CFG " + JSON.stringify({ hasKey: cfg.hasKey, keyMasked: cfg.keyMasked, keySource: cfg.keySource, model: cfg.model, baseUrl: cfg.baseUrl, enabled: cfg.enabled }));',
  '  const t = await window.api.llmTest({});',
  '  console.log("LIVE_TEST " + JSON.stringify({ ok: !!(t && t.ok), error: t && t.error, model: t && t.model, ms: t && t.ms }));',
  '  const c = await window.api.llmChat({',
  '    task: "live",',
  '    messages: [',
  '      { role: "system", content: "你是连通性测试助手，只输出 JSON。" },',
  '      { role: "user", content: "请输出 JSON：{\\"reply\\":\\"你好\\"}" }',
  '    ],',
  '    json: true, temperature: 0, maxTokens: 512, timeoutMs: 25000',
  '  });',
  '  console.log("LIVE_CHAT " + JSON.stringify({ ok: !!(c && c.ok), error: c && c.error, model: c && c.model, content: String((c && c.content) || "").slice(0, 100), ms: c && c.ms }));',
  '})()'
].join('\n') + '\n';
fs.writeFileSync(script, code, 'utf8');

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.FLOAT_SMOKE = '1';
env.FLOAT_SMOKE_OUT = out;
env.FLOAT_SMOKE_SCRIPT = script;

const res = spawnSync(electronPath, ['.', '--no-sandbox', '--disable-gpu', '--in-process-gpu'], { cwd: projectRoot, env, timeout: 120000, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const all = ((res.stdout || '') + (res.stderr || '')).split('\n');
const logs = all.filter(l => /LIVE_CFG|LIVE_TEST|LIVE_CHAT|SMOKE_ERROR/.test(l));
console.log(logs.join('\n'));
console.log('exit', res.status);

const text = logs.join('\n');
const fail = [];
if (!/"hasKey":true/.test(text)) fail.push('未配置 DeepSeek 密钥（llm.local.json 或设置页）');
if (!/LIVE_TEST \{[^}]*"ok":true/.test(text)) fail.push('llmTest 未通过');
if (!/LIVE_CHAT \{[^}]*"ok":true/.test(text)) fail.push('llmChat 未通过');
if (res.status !== 0) fail.push('electron exit ' + res.status);
if (fail.length) { console.log('LLM_LIVE_FAIL ' + fail.join('；')); process.exit(1); }
console.log('LLM_LIVE_OK');
