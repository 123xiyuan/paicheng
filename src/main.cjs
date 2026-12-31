/*
 * 悬浮 AI 排程助手 · Electron 主进程
 * 负责：无边框透明置顶悬浮窗、四态切换（展开面板 / 悬浮卡片 / 边缘吸附细条 / 锁定停靠）、
 *      自绘拖动、边缘吸附、Ctrl+Alt+T 全局召回、数据持久化
 */
const { app, BrowserWindow, ipcMain, screen, globalShortcut, clipboard, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const voiceRecognizer = require('./voice-recognizer.cjs');
const imageOcr = require('./image-ocr.cjs');
const llm = require('./llm-client.cjs');
const { createStore } = require('./data-store.cjs');
const geom = require('./window-geom.cjs');
const updater = require('./updater.cjs');

const IS_SMOKE = !!process.env.FLOAT_SMOKE;
if (IS_SMOKE) {
  // 冒烟测试使用独立数据目录，避免污染真实数据
  app.setPath('userData', path.join(require('os').tmpdir(), 'float-scheduler-smoke'));
} else if (process.env.FLOAT_USERDATA) {
  // 开发模式指定数据目录（启动最新版.bat 用它与安装版共用同一份真实数据 / LLM 配置 / 语音模型）
  app.setPath('userData', path.resolve(String(process.env.FLOAT_USERDATA)));
}

const SIZES = {
  expanded: [480, 780],
  card: [332, 182],
  rail: [52, 164]
};
const SNAP_DISTANCE = 26;
const HOTKEY = 'Control+Alt+T';

let win = null;
let winMode = 'expanded';
let railSide = 'right';
let pinned = false;
let autoCollapse = false;
let expandedPos = null;
let hotkeyRegistered = false;
let isQuitting = false;
let displayTimer = null;
let crashTimes = [];
let dataStore = null;

function getStore() {
  if (!dataStore) dataStore = createStore(app.getPath('userData'));
  return dataStore;
}

/* ---------- 错误日志：只记录异常，限制体积（~512KB），避免长期运行占满磁盘 ---------- */
function logError(scope, err) {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'error.log');
    try {
      const st = fs.statSync(file);
      if (st.size > 256 * 1024) fs.renameSync(file, file + '.old');
    } catch (_) { /* first write */ }
    const msg = (err && err.stack) ? err.stack : String(err);
    fs.appendFileSync(file, '[' + new Date().toISOString() + '] ' + scope + ': ' + msg + '\n', 'utf8');
  } catch (_) { /* logging must never throw */ }
}
// 未捕获的异常只记录不退出：悬浮小工具不应因单次异常直接把窗口崩掉
process.on('unhandledRejection', (reason) => { logError('unhandledRejection', reason); });
process.on('uncaughtException', (err) => { logError('uncaughtException', err); });

/* ---------- 桌面快捷方式（Windows）：用 Electron 自带 shell.writeShortcutLink 生成 .lnk ---------- */
const SHORTCUT_NAME = '悬浮 AI 排程助手';

function createDesktopShortcut() {
  if (process.platform !== 'win32') return { ok: false, error: '仅支持在 Windows 上创建桌面快捷方式' };
  try {
    // 冒烟测试时写到独立临时目录，避免污染真实桌面
    const dir = IS_SMOKE ? path.join(app.getPath('userData'), 'shortcut-test') : app.getPath('desktop');
    fs.mkdirSync(dir, { recursive: true });
    const lnk = path.join(dir, SHORTCUT_NAME + '.lnk');
    const projectRoot = path.join(__dirname, '..');
    const iconFile = path.join(projectRoot, 'build', 'icon.ico');
    const packaged = app.isPackaged;
    const opts = {
      target: process.execPath,
      cwd: packaged ? path.dirname(process.execPath) : projectRoot,
      // 开发模式（未打包）启动的是 electron.exe，需要带上项目目录参数
      args: packaged ? '' : '"' + projectRoot + '"',
      description: '悬浮 AI 排程助手',
      icon: packaged ? process.execPath : (fs.existsSync(iconFile) ? iconFile : process.execPath),
      iconIndex: 0,
      appUserModelId: 'com.float-scheduler.app'
    };
    const existed = fs.existsSync(lnk);
    // replace 会覆盖旧快捷方式（升级后 exe 路径变化时也能更新）
    const ok = shell.writeShortcutLink(lnk, existed ? 'replace' : 'create', opts);
    if (!ok || !fs.existsSync(lnk)) return { ok: false, error: '写入快捷方式失败（桌面目录可能不可写）' };
    return { ok: true, path: lnk, existed: existed, packaged: packaged };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function broadcastMode() {
  if (win && !win.isDestroyed()) {
    win.webContents.send('win:mode', { mode: winMode, pinned, railSide });
  }
}

function areaOf(bounds) {
  return screen.getDisplayMatching(bounds).workArea;
}

function applyMode(mode, opts) {
  opts = opts || {};
  if (!SIZES[mode]) mode = 'expanded';
  const cur = win.getBounds();
  const area = areaOf(cur);
  if (winMode === 'expanded' && mode !== 'expanded') {
    expandedPos = { x: cur.x, y: cur.y };
  }
  const size = SIZES[mode];
  const w = size[0], h = size[1];
  let x, y;

  if (mode === 'expanded') {
    const base = expandedPos || { x: area.x + area.width - w - 16, y: area.y + 48 };
    x = clamp(base.x, area.x, area.x + area.width - w);
    y = clamp(base.y, area.y, area.y + area.height - h);
  } else if (mode === 'card') {
    if (winMode === 'rail') {
      y = clamp(cur.y + cur.height / 2 - h / 2, area.y, area.y + area.height - h);
      x = railSide === 'left' ? area.x : area.x + area.width - w;
    } else {
      x = clamp(cur.x, area.x, area.x + area.width - w);
      y = clamp(cur.y, area.y, area.y + area.height - h);
    }
  } else { // rail
    railSide = opts.side || ((cur.x + cur.width / 2) < (area.x + area.width / 2) ? 'left' : 'right');
    x = railSide === 'left' ? area.x : area.x + area.width - w;
    const centerY = opts.centerY != null ? opts.centerY : (cur.y + cur.height / 2);
    y = clamp(centerY - h / 2, area.y, area.y + area.height - h);
  }

  winMode = mode;
  win.setResizable(true);
  win.setBounds({ x: Math.round(x), y: Math.round(y), width: w, height: h });
  win.setResizable(false);
  if (mode !== 'rail' && !win.isVisible()) win.show();
  broadcastMode();
  return { mode: winMode, pinned, railSide };
}

function recall() {
  if (!win) return;
  if (!win.isVisible()) win.show();
  applyMode('expanded');
  win.focus();
  win.webContents.send('win:hotkey');
}

function checkSnap() {
  if (pinned || winMode === 'rail') {
    broadcastMode();
    return { mode: winMode, pinned, railSide };
  }
  const b = win.getBounds();
  const area = areaOf(b);
  const dLeft = b.x - area.x;
  const dRight = (area.x + area.width) - (b.x + b.width);
  if (dLeft <= SNAP_DISTANCE && dLeft > -b.width * 0.6) {
    return applyMode('rail', { side: 'left', centerY: b.y + b.height / 2 });
  }
  if (dRight <= SNAP_DISTANCE && dRight > -b.width * 0.6) {
    return applyMode('rail', { side: 'right', centerY: b.y + b.height / 2 });
  }
  broadcastMode();
  return { mode: winMode, pinned, railSide };
}

function createWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  const w = SIZES.expanded[0], h = SIZES.expanded[1];
  win = new BrowserWindow({
    width: w,
    height: h,
    x: Math.round(area.x + area.width - w - 16),
    y: Math.round(area.y + 48),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
    title: '悬浮 AI 排程助手',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setMenu(null);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.once('ready-to-show', () => {
    win.show();
    if (IS_SMOKE) runSmoke();
  });

  win.on('blur', () => {
    if (autoCollapse && !pinned && winMode === 'expanded' && !IS_SMOKE) {
      setTimeout(() => {
        if (!win || win.isDestroyed()) return;
        if (!win.isFocused() && winMode === 'expanded') applyMode('card');
      }, 120);
    }
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  if (IS_SMOKE) {
    win.webContents.on('console-message', (_e, level, message) => {
      console.log('[renderer:' + level + '] ' + message);
    });
  }

  win.webContents.on('did-fail-load', (_e, code, desc) => {
    logError('did-fail-load', code + ' ' + desc);
  });

  // 渲染进程崩溃（内存不足 / GPU 进程异常等）：自动重载恢复；短时间连续崩溃则退出，避免死循环重启
  win.webContents.on('render-process-gone', (_e, details) => {
    logError('render-process-gone', JSON.stringify(details || {}));
    if (isQuitting) return;
    const now = Date.now();
    crashTimes = crashTimes.filter((t) => now - t < 5 * 60 * 1000);
    crashTimes.push(now);
    if (crashTimes.length <= 3) {
      setTimeout(() => {
        if (!isQuitting && win && !win.isDestroyed()) {
          try { win.reload(); } catch (e) { logError('reload', e); }
        }
      }, 300);
    } else {
      logError('render-process-gone', '5 分钟内连续崩溃超过 3 次，停止自动重启并退出');
      app.quit();
    }
  });
  win.webContents.on('unresponsive', () => { logError('renderer-unresponsive', '渲染进程无响应'); });

  win.on('closed', () => { win = null; });
}

/* 显示器拔插 / 分辨率变化后把窗口拉回可见工作区，避免落在已不存在的屏幕上 */
function ensureWindowVisible() {
  if (!win || win.isDestroyed()) return;
  try {
    const b = win.getBounds();
    const areas = screen.getAllDisplays().map((d) => d.workArea);
    const fix = geom.ensureVisible(b, areas);
    if (!fix) return;
    win.setBounds({ x: fix.x, y: fix.y, width: b.width, height: b.height });
    if (expandedPos) expandedPos = { x: fix.x, y: fix.y };
    if (!win.isVisible()) win.show();
  } catch (e) { logError('ensureWindowVisible', e); }
}
function scheduleEnsureVisible() {
  if (displayTimer) clearTimeout(displayTimer);
  displayTimer = setTimeout(() => { displayTimer = null; ensureWindowVisible(); }, 250);
}

function registerIpc() {
  ipcMain.handle('app:createShortcut', () => createDesktopShortcut());
  ipcMain.handle('app:info', () => ({ packaged: app.isPackaged, version: app.getVersion(), name: SHORTCUT_NAME }));
  ipcMain.handle('app:quit', () => { setTimeout(() => app.quit(), 30); return true; });

  ipcMain.handle('data:load', () => getStore().load());

  ipcMain.handle('data:save', (_e, data) => {
    const ok = getStore().save(data);
    if (!ok) logError('data:save', '保存数据失败（可能磁盘只读 / 空间不足 / 数据过大）');
    return ok;
  });
  // 退出 / 关闭窗口前的同步落盘（避免防抖中的最后一次修改丢失）
  ipcMain.on('data:saveSync', (e, data) => {
    let ok = false;
    try { ok = getStore().save(data); } catch (err) { logError('data:saveSync', err); }
    e.returnValue = ok;
  });

  ipcMain.handle('win:getState', () => ({
    mode: winMode, pinned, railSide, hotkeyRegistered, hotkey: 'Ctrl+Alt+T'
  }));

  ipcMain.on('win:move', (_e, x, y) => {
    if (!win || win.isDestroyed()) return;
    if (typeof x !== 'number' || typeof y !== 'number' || isNaN(x) || isNaN(y)) return;
    // Windows 高 DPI（如 150%）下只调 setPosition 会因物理像素/DIP 取整，每移动一次把窗口宽高各撑大 1px；
    // 改用 setBounds 并显式带上当前模式的固定宽高，窗口位置跟随鼠标但尺寸不会漂移。
    const size = SIZES[winMode] || SIZES.expanded;
    win.setBounds({ x: Math.round(x), y: Math.round(y), width: size[0], height: size[1] });
  });

  ipcMain.handle('win:dragEnd', () => checkSnap());

  ipcMain.handle('win:setMode', (_e, mode, opts) => {
    if (!win || win.isDestroyed()) return null;
    if (mode !== 'expanded' && mode !== 'card' && mode !== 'rail') return null;
    if (mode === 'rail' && pinned) return { mode: winMode, pinned, railSide };
    if (!win.isVisible()) win.show();
    const r = applyMode(mode, opts || {});
    if (mode !== 'rail') win.focus();
    return r;
  });

  ipcMain.on('win:hide', () => {
    if (win && !win.isDestroyed()) win.hide();
  });

  ipcMain.handle('win:recall', () => { recall(); return { mode: winMode, pinned, railSide }; });

  ipcMain.handle('win:togglePin', () => {
    pinned = !pinned;
    broadcastMode();
    return { mode: winMode, pinned, railSide };
  });

  ipcMain.on('win:setAutoCollapse', (_e, v) => { autoCollapse = !!v; });

  ipcMain.handle('clipboard:read', () => clipboard.readText());

  /* ---------- 离线语音识别（Vosk） ---------- */
  ipcMain.handle('voice:status', (_e, opts) => {
    // 默认只做轻量探测（不加载模型、不复制模型），避免每次启动都常驻几十 MB 内存；
    // 需要真实加载时由「检测麦克风与识别引擎」显式传 { load: true }
    if (opts && opts.load) {
      try { if (voiceRecognizer.ensureUserModelCopy) voiceRecognizer.ensureUserModelCopy(); } catch (_) {}
      try { voiceRecognizer.init(); } catch (_) {}
      return voiceRecognizer.status();
    }
    return voiceRecognizer.peekStatus ? voiceRecognizer.peekStatus() : voiceRecognizer.status();
  });
  ipcMain.handle('voice:start', () => {
    const r = voiceRecognizer.startSession();
    return r;
  });
  ipcMain.on('voice:chunk', (_e, buf) => {
    // 高频小块：同步处理，结果通过 voice:result 推回渲染层
    try {
      const r = voiceRecognizer.pushChunk(buf);
      if (win && !win.isDestroyed() && (r.final || r.partial || r.error)) {
        win.webContents.send('voice:result', r);
      }
    } catch (e) {
      if (win && !win.isDestroyed()) win.webContents.send('voice:result', { ok: false, error: String(e && e.message || e) });
    }
  });
  // 音频文件识别：整批 PCM 同步喂入并回传聚合结果（保证主进程按顺序处理完再结束识别）
  ipcMain.handle('voice:feed', (_e, buf) => {
    try {
      const all = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
      const CHUNK = 3200; // 100ms @16k PCM16
      const finals = [];
      let partial = '';
      for (let off = 0; off < all.length; off += CHUNK) {
        const seg = all.subarray(off, Math.min(all.length, off + CHUNK));
        const r = voiceRecognizer.pushChunk(seg);
        if (r && r.ok === false) return r;
        if (r && r.final) finals.push(r.final);
        if (r && r.partial) partial = r.partial;
      }
      return { ok: true, final: finals.filter(Boolean).join(' ').trim(), partial: partial || '' };
    } catch (e) {
      return { ok: false, error: '识别出错：' + String(e && e.message || e) };
    }
  });
  ipcMain.handle('voice:stop', () => voiceRecognizer.stopSession());
  ipcMain.handle('voice:cancel', () => voiceRecognizer.cancelSession());

  /* ---------- 截图文字识别（离线 OCR，纯内存，不落盘） ---------- */
  ipcMain.handle('ocr:status', () => imageOcr.status());
  ipcMain.handle('ocr:image', async (_e, base64) => {
    if (typeof base64 !== 'string' || base64.length > 18 * 1024 * 1024) {
      return { ok: false, code: 'bad-request', error: '图片数据无效或过大（最多 12MB）' };
    }
    return imageOcr.recognizeBase64(base64);
  });

  /* ---------- 大模型（DeepSeek）：密钥只在主进程读取，渲染层拿不到明文 ---------- */
  ipcMain.handle('llm:config:get', () => llm.getPublicConfig());
  ipcMain.handle('llm:config:set', (_e, patch) => llm.setConfig(patch || {}));
  ipcMain.handle('llm:chat', (_e, payload) => llm.chat(payload || {}));
  ipcMain.handle('llm:test', (_e, payload) => llm.test(payload || {}));
}

function registerHotkey() {
  try {
    globalShortcut.unregister(HOTKEY);
    hotkeyRegistered = globalShortcut.register(HOTKEY, () => recall());
  } catch (e) {
    hotkeyRegistered = false;
  }
}

/* 冒烟测试：启动后截图、可按脚本操作后再次截图，然后退出 */
function runSmoke() {
  const out = process.env.FLOAT_SMOKE_OUT;
  const script = process.env.FLOAT_SMOKE_SCRIPT;
  if (!out) return;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    try {
      await wait(1600);
      let img = await win.webContents.capturePage();
      fs.writeFileSync(out + '.main.png', img.toPNG());
      console.log('SMOKE_MAIN_SHOT ' + out + '.main.png');
      if (script && fs.existsSync(script)) {
        await win.webContents.executeJavaScript(fs.readFileSync(script, 'utf8'));
        await wait(900);
        img = await win.webContents.capturePage();
        fs.writeFileSync(out + '.after.png', img.toPNG());
        console.log('SMOKE_AFTER_SHOT ' + out + '.after.png');
        if (process.env.FLOAT_SMOKE_SCRIPT2) {
          await win.webContents.executeJavaScript(fs.readFileSync(process.env.FLOAT_SMOKE_SCRIPT2, 'utf8'));
          await wait(900);
          img = await win.webContents.capturePage();
          fs.writeFileSync(out + '.after2.png', img.toPNG());
          console.log('SMOKE_AFTER2_SHOT ' + out + '.after2.png');
        }
      }
    } catch (e) {
      console.error('SMOKE_ERROR', e);
    } finally {
      app.quit();
    }
  })();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { recall(); });

  app.whenReady().then(() => {
    llm.configure({ userDataDir: app.getPath('userData'), projectRoot: path.join(__dirname, '..') });
    // 自动更新：仅打包版生效；源码/开发直跑时静默跳过
    try {
      updater.init(() => win);
      // 启动后延时检查更新，不阻塞首屏
      setTimeout(() => updater.checkForUpdates(), 6000);
    } catch (e) { logError('updater-init', e); }
    // Windows 系统通知（到点提醒 / 专注计时结束）需要 AppUserModelId 才能显示应用身份
    if (process.platform === 'win32') {
      try { app.setAppUserModelId('com.float-scheduler.app'); } catch (_) {}
    }
    Menu.setApplicationMenu(null);
    registerIpc();
    createWindow();
    registerHotkey();
    // 多屏环境：显示器拔插 / 分辨率变化时把窗口拉回可见区域
    try {
      screen.on('display-removed', scheduleEnsureVisible);
      screen.on('display-added', scheduleEnsureVisible);
      screen.on('display-metrics-changed', scheduleEnsureVisible);
    } catch (e) { logError('display-listen', e); }
  });

  app.on('before-quit', () => { isQuitting = true; });
  app.on('will-quit', () => {
    if (displayTimer) { clearTimeout(displayTimer); displayTimer = null; }
    globalShortcut.unregisterAll();
    try { voiceRecognizer.release(); } catch (_) {}
    try { imageOcr.release(); } catch (_) {}
  });
  app.on('window-all-closed', () => { app.quit(); });
}
