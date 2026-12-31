/*
 * 离线语音识别服务（主进程模块，基于 Vosk + vosk-koffi，纯本地不上传）
 * 输入：渲染层 MediaRecorder / AudioWorklet 采集的 PCM16 单声道小端字节流（16kHz）
 * 输出：字幕（partial）与最终文本（final）
 * 找不到模型或原生库时优雅降级：available=false，由渲染层给出提示。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SAMPLE_RATE = 16000;
const os = require('os');
// Vosk 模型内部的 fst 路径在含中文/非 ASCII 的目录下会加载失败（且不报错、句柄为空），
// 因此优先使用纯 ASCII 路径下的副本（用户数据目录下由 ensureAsciiModelCopy 自动准备）。
const RES_MODEL_DIR = process.resourcesPath ? path.join(process.resourcesPath, 'models', 'vosk-model-small-cn-0.22') : '';
const MODEL_CANDIDATES = [
  process.env.FLOAT_VOSK_MODEL,
  path.join(os.homedir(), '.workbuddy', 'binaries', 'vosk-model-cn'),
  path.join(os.tmpdir(), 'float-scheduler-voice-model', 'vosk-model-cn'),
  RES_MODEL_DIR,
  path.join(__dirname, '..', 'models', 'vosk-model-small-cn-0.22'),
  path.join(process.cwd(), 'models', 'vosk-model-small-cn-0.22')
].filter(Boolean);
const MODEL_SRC_DIRS = [
  RES_MODEL_DIR,
  path.join(__dirname, '..', 'models', 'vosk-model-small-cn-0.22'),
  path.join(process.cwd(), 'models', 'vosk-model-small-cn-0.22')
].filter(Boolean);
const MODEL_SUBDIRS = ['am', 'conf', 'graph', 'ivector'];
// 校验关键文件而不只是目录，避免复制中断留下的空目录被误判为可用模型
const MODEL_REQUIRED_FILES = ['am/final.mdl', 'conf/model.conf', 'graph/HCLr.fst', 'ivector/final.ie'];

let vosk = null;
let model = null;
let modelPath = null;
let modelError = '';
let recognizer = null;
let copyChecked = false;
let idleTimer = null;
// 录音结束一段时间后释放模型（几十 MB 内存）与原生资源；下次录音自动重新加载
const IDLE_RELEASE_MS = Math.max(1000, parseInt(process.env.FLOAT_VOSK_IDLE_MS, 10) || 120000);

function clearIdleTimer() {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
}
function scheduleIdleRelease() {
  clearIdleTimer();
  if (!model || recognizer) return;
  idleTimer = setTimeout(function () {
    idleTimer = null;
    if (recognizer) return;
    if (model) { try { model.free(); } catch (_) {} model = null; }
    modelPath = null;
  }, IDLE_RELEASE_MS);
  if (idleTimer.unref) idleTimer.unref();
}

function isAscii(p) { return /^[\x00-\x7F]*$/.test(String(p)); }

function hasModelFiles(dir) {
  try {
    return MODEL_REQUIRED_FILES.every(function (f) { return fs.existsSync(path.join(dir, f)); });
  } catch (_) { return false; }
}

/* 手动递归复制（不依赖 fs.cpSync：部分 Node 22 / Windows 环境里 cpSync 会让进程直接退出） */
function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  var entries = fs.readdirSync(src, { withFileTypes: true });
  entries.forEach(function (ent) {
    var from = path.join(src, ent.name);
    var to = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDirRecursive(from, to);
    else if (ent.isFile()) fs.copyFileSync(from, to);
  });
}

/** 把含中文路径的模型复制到纯 ASCII 的目标目录（只复制一次；家目录不可写时回退到系统临时目录） */
function ensureAsciiModelCopy() {
  if (copyChecked) return null;
  copyChecked = true;
  var targets = [
    path.join(os.homedir(), '.workbuddy', 'binaries', 'vosk-model-cn'),
    path.join(os.tmpdir(), 'float-scheduler-voice-model', 'vosk-model-cn')
  ];
  for (var ti = 0; ti < targets.length; ti++) {
    var target = targets[ti];
    if (hasModelFiles(target)) return target;
    for (var si = 0; si < MODEL_SRC_DIRS.length; si++) {
      var src = MODEL_SRC_DIRS[si];
      if (!hasModelFiles(src) || isAscii(src)) continue;
      try {
        fs.mkdirSync(target, { recursive: true });
        MODEL_SUBDIRS.forEach(function (sub) {
          var from = path.join(src, sub);
          if (!fs.existsSync(from)) return;
          copyDirRecursive(from, path.join(target, sub));
        });
        if (hasModelFiles(target)) return target;
      } catch (e) {
        modelError = '准备语音模型失败：' + (e && e.message ? e.message : String(e));
      }
    }
  }
  return null;
}

function userModelCopy() {
  try {
    const base = require('electron').app && require('electron').app.getPath ? require('electron').app.getPath('userData') : null;
    if (!base) return null;
    const p = path.join(base, 'vosk-model-cn');
    return hasModelFiles(p) ? p : null;
  } catch (_) { return null; }
}

/** 在用户数据目录准备模型副本（含中文路径的项目目录无法被 Vosk 直接加载） */
function ensureUserModelCopy() {
  const uc = userModelCopy();
  if (uc) return uc;
  let base = null;
  try { base = require('electron').app.getPath('userData'); } catch (_) {}
  if (!base) return null;
  const target = path.join(base, 'vosk-model-cn');
  for (const src of MODEL_SRC_DIRS) {
    if (!hasModelFiles(src)) continue;
    try {
      fs.mkdirSync(target, { recursive: true });
      MODEL_SUBDIRS.forEach(function (sub) {
        const st = path.join(target, sub);
        if (!fs.existsSync(st)) copyDirRecursive(path.join(src, sub), st);
      });
      return hasModelFiles(target) ? target : null;
    } catch (e) {
      modelError = '准备语音模型失败：' + (e && e.message ? e.message : String(e));
    }
  }
  return null;
}

function findModelDir() {
  const uc = userModelCopy();
  if (uc) return uc;
  for (const p of MODEL_CANDIDATES) {
    try {
      // Vosk 在含中文/非 ASCII 路径下会静默加载失败，候选目录必须本身是纯 ASCII 才可直接使用
      if (p && isAscii(p) && hasModelFiles(p)) return p;
    } catch (_) { /* ignore */ }
  }
  // 候选目录都不可用（例如项目放在中文路径下且尚未复制）→ 自动复制到 ASCII 目录
  const copied = ensureAsciiModelCopy();
  if (copied && hasModelFiles(copied)) return copied;
  return null;
}

/** Vosk 在模型加载失败时返回空句柄而不是抛错，需要显式校验 */
function modelHandleValid(m) {
  if (!m || !m.handle) return false;
  try {
    if (typeof m.handle.isNull === 'function') return !m.handle.isNull();
    if (typeof m.handle.address === 'function') return !!m.handle.address();
  } catch (_) { return false; }
  return true;
}

/* 打包后原生文件在 app.asar.unpacked 下：直接从解包目录 require，保证 __dirname 与 DLL 路径都是真实文件路径 */
function unpackedVoskDir() {
  try {
    const res = process.resourcesPath;
    if (!res) return null;
    const dir = path.join(res, 'app.asar.unpacked', 'node_modules', 'vosk-koffi');
    return fs.existsSync(dir) ? dir : null;
  } catch (_) { return null; }
}

function loadVosk() {
  if (vosk) return vosk;
  try {
    const unpacked = unpackedVoskDir();
    if (unpacked) {
      const bin = path.join(unpacked, 'bin-' + process.platform + '-' + process.arch);
      if (fs.existsSync(bin)) process.env.Path = bin + path.delimiter + (process.env.Path || '');
      // eslint-disable-next-line global-require
      vosk = require(unpacked);
    } else {
      // eslint-disable-next-line global-require
      vosk = require('vosk-koffi');
    }
    if (typeof vosk.setLogLevel === 'function') vosk.setLogLevel(-1);
    return vosk;
  } catch (e) {
    modelError = '离线语音引擎加载失败（' + (e && e.message ? e.message : String(e)) + '）';
    return null;
  }
}

/** 同步初始化：加载原生库 + 中文模型（约 300ms，仅在首次录音 / 显式检测时调用） */
function init() {
  if (model) { clearIdleTimer(); return status(); }
  if (!loadVosk()) return status();
  const dir = findModelDir();
  if (!dir) {
    modelError = '未找到离线语音模型（models/vosk-model-small-cn-0.22），语音识别不可用';
    return status();
  }
  try {
    const m = new vosk.Model(dir);
    if (!modelHandleValid(m)) {
      model = null;
      modelError = '语音模型加载失败（模型目录路径需为纯英文，请检查 models/vosk-model-small-cn-0.22 是否完整）';
      return status();
    }
    model = m;
    modelPath = dir;
    modelError = '';
  } catch (e) {
    model = null;
    modelError = '语音模型加载失败：' + (e && e.message ? e.message : String(e));
  }
  return status();
}

function status() {
  return {
    available: !!model,
    loaded: !!model,
    modelPath: modelPath || '',
    sampleRate: SAMPLE_RATE,
    error: model ? '' : modelError
  };
}

/** 轻量探测：不加载模型、不复制模型，只判断语音能力是否可用（供启动时状态显示用） */
function peekStatus() {
  if (model) return status();
  const uc = userModelCopy();
  if (uc) return { available: true, loaded: false, modelPath: uc, sampleRate: SAMPLE_RATE, error: '', deferred: true };
  for (const p of MODEL_CANDIDATES) {
    try { if (p && isAscii(p) && hasModelFiles(p)) return { available: true, loaded: false, modelPath: p, sampleRate: SAMPLE_RATE, error: '', deferred: true }; } catch (_) { /* ignore */ }
  }
  for (const d of MODEL_SRC_DIRS) {
    try { if (d && hasModelFiles(d)) return { available: true, loaded: false, modelPath: '', sampleRate: SAMPLE_RATE, error: '', deferred: true }; } catch (_) { /* ignore */ }
  }
  return { available: false, loaded: false, modelPath: '', sampleRate: SAMPLE_RATE, error: '未找到离线语音模型（models/vosk-model-small-cn-0.22），语音识别不可用' };
}

/** 开始一次新的识别会话（重置识别器） */
function startSession() {
  const st = init();
  if (!st.available) return { ok: false, error: st.error || '语音识别不可用' };
  try {
    if (recognizer) { try { recognizer.free(); } catch (_) {} recognizer = null; }
    recognizer = new vosk.Recognizer({ model: model, sampleRate: SAMPLE_RATE });
    clearIdleTimer();
    return { ok: true, sampleRate: SAMPLE_RATE, modelPath: st.modelPath };
  } catch (e) {
    recognizer = null;
    return { ok: false, error: '识别器初始化失败：' + (e && e.message ? e.message : String(e)) };
  }
}

function pickText(obj) {
  if (!obj) return '';
  if (typeof obj === 'string') return obj;
  if (obj.text) return String(obj.text);
  if (Array.isArray(obj.partial)) return obj.partial.join(' ');
  return '';
}

/**
 * 喂入一块 PCM16 数据（小端、单声道、16kHz）
 * 返回 { ok, accepted, partial, final, error }
 * 因为 acceptWaveform 是同步的 C 调用，小块（约 100ms）执行很快；数据在渲染层按块推送。
 */
function pushChunk(pcm16Buffer) {
  if (!recognizer) return { ok: false, error: '未开始录音会话' };
  if (!pcm16Buffer) return { ok: true, accepted: false, partial: '', final: '' };
  try {
    // IPC 传来的可能是 ArrayBuffer（跨进程）或 Buffer：统一拷贝成独立的 Buffer，
    // 避免 Node 对 ArrayBuffer 的 Buffer.from 生成共享内存视图导致 koffi 读取异常。
    let buf;
    if (Buffer.isBuffer(pcm16Buffer)) {
      buf = pcm16Buffer;
    } else if (ArrayBuffer.isView(pcm16Buffer)) {
      buf = Buffer.from(pcm16Buffer.buffer, pcm16Buffer.byteOffset, pcm16Buffer.byteLength);
      buf = Buffer.from(buf); // copy
    } else {
      buf = Buffer.from(pcm16Buffer);
      if (buf.buffer === pcm16Buffer) buf = Buffer.from(buf); // copy
    }
    if (!buf.length) return { ok: true, accepted: false, partial: '', final: '' };
    // 偶数字节才有效（16bit 采样）
    const usable = buf.length - (buf.length % 2);
    if (usable <= 0) return { ok: true, accepted: false, partial: '', final: '' };
    const seg = usable === buf.length ? buf : buf.subarray(0, usable);
    const accepted = recognizer.acceptWaveform(seg);
    if (accepted) {
      const res = recognizer.result() || {};
      return { ok: true, accepted: true, partial: '', final: pickText(res) };
    }
    const part = recognizer.partialResult() || {};
    return { ok: true, accepted: false, partial: pickText(part), final: '' };
  } catch (e) {
    return { ok: false, error: '识别出错：' + (e && e.message ? e.message : String(e)) };
  }
}

/** 结束会话：返回最终整句 + 剩余文本 */
function stopSession() {
  if (!recognizer) { scheduleIdleRelease(); return { ok: true, text: '' }; }
  try {
    const res = recognizer.finalResult() || {};
    const text = pickText(res);
    try { recognizer.free(); } catch (_) {}
    recognizer = null;
    scheduleIdleRelease();
    return { ok: true, text: text };
  } catch (e) {
    try { recognizer.free(); } catch (_) {}
    recognizer = null;
    scheduleIdleRelease();
    return { ok: false, text: '', error: e && e.message ? e.message : String(e) };
  }
}

/** 取消本次会话（丢弃内容） */
function cancelSession() {
  if (recognizer) {
    try { recognizer.free(); } catch (_) {}
    recognizer = null;
  }
  scheduleIdleRelease();
  return { ok: true };
}

function release() {
  clearIdleTimer();
  try { cancelSession(); } catch (_) {}
  clearIdleTimer();
  if (model) { try { model.free(); } catch (_) {} model = null; }
  modelPath = null;
}

module.exports = { status, peekStatus, init, startSession, pushChunk, stopSession, cancelSession, release, findModelDir, ensureAsciiModelCopy, ensureUserModelCopy, SAMPLE_RATE, IDLE_RELEASE_MS };
