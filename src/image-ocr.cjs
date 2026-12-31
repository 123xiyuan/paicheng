/*
 * 截图文字识别（离线 OCR）：Tesseract.js + 内置简体中文模型
 * 特点：
 *  - 完全本地识别，不把截图上传网络（打包后随应用分发 models/ocr）
 *  - 惰性加载：首次识别时才启动 worker（加载约 1–2 秒），空闲一段时间后自动释放内存
 *  - 截图为纯内存处理（Buffer → worker），不写临时文件、不保留图片
 *  - 单 worker 串行队列，避免并发识别占满 CPU / 内存
 */
const fs = require('fs');
const path = require('path');

const LANG = 'chi_sim';
const IDLE_MS = Math.max(200, Number(process.env.FLOAT_OCR_IDLE_MS) || 120000);
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const TIMEOUT_MS = Math.max(5000, Number(process.env.FLOAT_OCR_TIMEOUT_MS) || 45000);

let worker = null;
let workerCreating = null;
let idleTimer = null;
let lastError = '';
let queue = Promise.resolve();
let tesseractLib = null;

function modelCandidates() {
  const out = [];
  if (process.env.FLOAT_OCR_LANG_DIR) out.push(process.env.FLOAT_OCR_LANG_DIR);
  if (process.resourcesPath) out.push(path.join(process.resourcesPath, 'ocr'));
  out.push(path.join(__dirname, '..', 'models', 'ocr'));
  out.push(path.join(process.cwd(), 'models', 'ocr'));
  return out;
}

function resolveLangPath() {
  for (const dir of modelCandidates()) {
    try {
      if (fs.existsSync(path.join(dir, LANG + '.traineddata.gz')) || fs.existsSync(path.join(dir, LANG + '.traineddata'))) return dir;
    } catch (_) { /* ignore */ }
  }
  return '';
}

function resolveWorkerPath() {
  try {
    const unpacked = process.resourcesPath
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'tesseract.js', 'src', 'worker-script', 'node', 'index.js')
      : '';
    if (unpacked && fs.existsSync(unpacked)) return unpacked;
  } catch (_) { /* ignore */ }
  try {
    const pkgDir = path.dirname(require.resolve('tesseract.js/package.json'));
    const p = path.join(pkgDir, 'src', 'worker-script', 'node', 'index.js');
    if (fs.existsSync(p)) return p;
  } catch (_) { /* ignore */ }
  return '';
}

function loadLib() {
  if (tesseractLib) return tesseractLib;
  try {
    // eslint-disable-next-line global-require
    tesseractLib = require('tesseract.js');
    return tesseractLib;
  } catch (e) {
    lastError = '截图识别引擎加载失败：' + ((e && e.message) || String(e));
    return null;
  }
}

/** 轻量状态：只检查模型/依赖是否存在，不启动 worker */
function status() {
  const langPath = resolveLangPath();
  let libOk = false;
  try { libOk = !!loadLib(); } catch (_) { libOk = false; }
  const available = !!(langPath && libOk && resolveWorkerPath());
  return {
    available,
    loaded: !!worker,
    deferred: !worker,
    lang: LANG,
    langPath: langPath || '',
    error: available ? '' : (lastError || '未找到截图识别模型（models/ocr）或识别组件')
  };
}

function clearIdle() {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
}
function scheduleIdleRelease() {
  clearIdle();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    release().catch(() => {});
  }, IDLE_MS);
  if (idleTimer && typeof idleTimer.unref === 'function') idleTimer.unref();
}

async function getWorker() {
  if (worker) return worker;
  if (workerCreating) return workerCreating;
  const lib = loadLib();
  if (!lib || !lib.createWorker) throw new Error(lastError || '截图识别引擎不可用');
  const langPath = resolveLangPath();
  if (!langPath) throw new Error('未找到截图识别模型（models/ocr/' + LANG + '.traineddata.gz）');
  const workerPath = resolveWorkerPath();
  if (!workerPath) throw new Error('未找到截图识别组件（tesseract.js worker）');
  workerCreating = (async () => {
    const opts = {
      langPath: langPath,
      gzip: true,
      cacheMethod: 'none', // 不额外写几十 MB 缓存文件，模型压缩包仅 1.7MB，worker 复用已足够快
      workerPath: workerPath,
      logger: () => {},
      errorHandler: () => {}
    };
    const w = await lib.createWorker(LANG, 1, opts);
    worker = w;
    workerCreating = null;
    return w;
  })();
  try {
    return await workerCreating;
  } catch (e) {
    workerCreating = null;
    lastError = '截图识别初始化失败：' + ((e && e.message) || String(e));
    throw e;
  }
}

/** 释放 OCR worker（停止空闲定时器并归还内存）；下次识别会自动重新加载 */
async function release() {
  clearIdle();
  const w = worker;
  worker = null;
  workerCreating = null;
  if (w) {
    try { await w.terminate(); } catch (_) { /* ignore */ }
  }
  return { ok: true };
}

function snapshotLines(data) {
  const out = [];
  const blocks = data && Array.isArray(data.blocks) ? data.blocks : [];
  for (const b of blocks) {
    const paras = (b && b.paragraphs) || [];
    for (const p of paras) {
      const lines = (p && p.lines) || [];
      for (const l of lines) {
        const text = String((l && l.text) || '').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const words = ((l && l.words) || []).map((w) => ({
          text: String((w && w.text) || '').trim(),
          bbox: w && w.bbox ? { x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 } : null
        })).filter((w) => w.text);
        out.push({
          text: text,
          confidence: (l && l.confidence) || 0,
          bbox: l && l.bbox ? { x0: l.bbox.x0, y0: l.bbox.y0, x1: l.bbox.x1, y1: l.bbox.y1 } : null,
          words: words
        });
        if (out.length >= 240) return out;
      }
    }
  }
  return out;
}

/** 识别一张图片（Buffer）→ { ok, text, lines, confidence, ms } */
function recognizeBuffer(buf, opts) {
  opts = opts || {};
  const run = async () => {
    clearIdle(); // 本次识别期间不要被空闲释放定时器打断
    if (!Buffer.isBuffer(buf) || !buf.length) return { ok: false, code: 'empty', error: '图片内容为空' };
    if (buf.length > MAX_IMAGE_BYTES) return { ok: false, code: 'too-large', error: '图片过大（超过 12MB），请裁剪或压缩后再试' };
    const t0 = Date.now();
    let w = null;
    let timer = null;
    try {
      w = await getWorker();
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error('识别超时');
          err.code = 'timeout';
          reject(err);
        }, TIMEOUT_MS);
      });
      const task = w.recognize(buf, {}, { text: true, blocks: true });
      const res = await Promise.race([task, timeout]);
      clearTimeout(timer);
      const data = (res && res.data) || {};
      const lines = snapshotLines(data);
      let text = String(data.text || '').replace(/\r/g, '').trim();
      if (!text && lines.length) text = lines.map((l) => l.text).join('\n');
      lastError = '';
      scheduleIdleRelease();
      return {
        ok: true,
        text: text,
        lines: lines,
        confidence: Math.round(Number(data.confidence) || 0),
        ms: Date.now() - t0
      };
    } catch (e) {
      clearTimeout(timer);
      if (worker) scheduleIdleRelease(); // 普通识别失败后，worker 仍可复用，继续按空闲时间释放
      const code = (e && e.code) || 'failed';
      const msg = (e && e.message) || String(e);
      if (code === 'timeout') {
        // worker 卡住时主动销毁，下次重新创建，避免一直阻塞队列
        try { await release(); } catch (_) { /* ignore */ }
        return { ok: false, code: 'timeout', error: '截图识别超时，请稍后重试或换一张更清晰、更小的截图' };
      }
      lastError = '截图识别失败：' + msg;
      return { ok: false, code: 'failed', error: '截图识别失败：' + msg.slice(0, 120) };
    }
  };
  // 串行队列：每次识别排队执行，失败不会阻断后续任务
  const p = queue.then(run, run);
  queue = p.then(() => {}, () => {});
  return p;
}

/** 供 IPC 使用：base64（可带 data:image 前缀）→ Buffer → OCR */
function recognizeBase64(b64) {
  try {
    let s = String(b64 || '');
    const idx = s.indexOf(',');
    if (idx >= 0 && /^data:image\//i.test(s)) s = s.slice(idx + 1);
    if (!s) return Promise.resolve({ ok: false, code: 'empty', error: '图片内容为空' });
    if (s.length > Math.ceil(MAX_IMAGE_BYTES * 1.4)) return Promise.resolve({ ok: false, code: 'too-large', error: '图片过大（超过 12MB），请裁剪或压缩后再试' });
    const buf = Buffer.from(s, 'base64');
    return recognizeBuffer(buf);
  } catch (e) {
    return Promise.resolve({ ok: false, code: 'bad-image', error: '图片数据无法读取：' + ((e && e.message) || '') });
  }
}

module.exports = {
  LANG,
  MAX_IMAGE_BYTES,
  status,
  recognizeBuffer,
  recognizeBase64,
  release
};
