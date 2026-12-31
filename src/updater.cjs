/*
 * 自动更新模块（electron-updater + generic 发布源）
 * 只在「打包版」里生效（开发/源码直跑时 app.isPackaged === false，直接跳过，避免干扰开发）。
 *
 * 流程：
 *   1. 应用启动 ready 后延时 checkUpdate（不阻塞启动）。
 *   2. 发现新版本 → 通过 IPC 通知渲染层弹「发现新版本 vX，是否现在更新」。
 *   3. 用户确认 → 下载安装包（进度走 'updater:progress' 推给渲染层）。
 *   4. 下载完成 → 提示重启安装（调用 quitAndInstall）。
 *
 * 发布源地址读 package.json 的 build.publish（generic provider）。
 * 未配置可用源 / 非打包版 / 网络失败 → 静默失败，绝不崩溃。
 */
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');

let autoUpdater = null;
let winRef = null;         // 由 main.cjs 注入当前窗口获取函数
let checking = false;
let pendingDownload = false;
let downloaded = false;
let lastEvent = null;      // { version, files, releaseDate }

function getWindow() {
  return typeof winRef === 'function' ? winRef() : null;
}
function send(channel, payload) {
  const w = getWindow();
  if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
}

/** 是否具备自动更新条件：已打包 + electron-updater 可用 + 配置了 generic 源 */
function isUpdatable() {
  if (!app.isPackaged) return false;
  return !!autoUpdater;
}

function loadAutoUpdater() {
  try {
    // electron-updater 依赖 app 事件，须在 app ready 后 require
    autoUpdater = require('electron-updater').autoUpdater;
    // 日志落到用户目录，便于排查更新失败
    try { autoUpdater.logger = require('electron-log'); } catch (_) {}
    autoUpdater.autoDownload = false;      // 手动确认后再下载
    autoUpdater.autoInstallOnAppQuit = true;
  } catch (e) {
    try { require('electron-log').error('[updater] 加载 electron-updater 失败:', e && e.message); } catch (_) {}
    autoUpdater = null;
  }
}

function bindEvents() {
  if (!autoUpdater) return;
  autoUpdater.removeAllListeners('update-available');
  autoUpdater.removeAllListeners('update-not-available');
  autoUpdater.removeAllListeners('download-progress');
  autoUpdater.removeAllListeners('update-downloaded');
  autoUpdater.removeAllListeners('error');

  autoUpdater.on('update-available', (info) => {
    lastEvent = { version: info && info.version, files: info && info.files, releaseDate: info && info.releaseDate };
    send('updater:available', { version: info && info.version, releaseNotes: info && info.releaseNotes });
  });
  autoUpdater.on('update-not-available', () => {
    lastEvent = null;
    send('updater:not-available', {});
  });
  autoUpdater.on('download-progress', (p) => {
    const percent = p && isFinite(p.percent) ? Math.round(p.percent) : 0;
    send('updater:progress', { percent, transferred: p && p.transferred, total: p && p.total });
  });
  autoUpdater.on('update-downloaded', (info) => {
    downloaded = true;
    pendingDownload = false;
    send('updater:downloaded', { version: info && info.version });
  });
  autoUpdater.on('error', (err) => {
    pendingDownload = false;
    checking = false;
    try { require('electron-log').error('[updater]', err); } catch (_) {}
    send('updater:error', { message: String((err && err.message) || err || '更新出错') });
  });
}

/** 检查更新（可重复调用；并发请求会被 checking 挡住） */
function checkForUpdates() {
  if (!isUpdatable()) return { ok: false, code: 'unavailable', error: '当前为源码/开发版，不支持自动更新' };
  if (checking) return { ok: false, code: 'busy', error: '正在检查更新，请稍候' };
  checking = true;
  send('updater:checking', {});
  autoUpdater.checkForUpdates()
    .then((r) => { checking = false; })
    .catch((e) => {
      checking = false;
      try { require('electron-log').error('[updater] 检查失败:', e); } catch (_) {}
      send('updater:error', { message: String((e && e.message) || '检查更新失败') });
    });
  return { ok: true };
}

/** 用户确认后开始下载 */
function downloadUpdate() {
  if (!isUpdatable() || !autoUpdater) return { ok: false, error: '无法下载更新' };
  if (downloaded) return { ok: false, error: '更新包已下载，等待重启安装' };
  if (pendingDownload) return { ok: false, error: '正在下载，请稍候' };
  pendingDownload = true;
  send('updater:progress', { percent: 0 });
  autoUpdater.downloadUpdate().catch((e) => {
    pendingDownload = false;
    try { require('electron-log').error('[updater] 下载失败:', e); } catch (_) {}
    send('updater:error', { message: String((e && e.message) || '下载更新失败') });
  });
  return { ok: true };
}

/** 下载完成 → 退出并安装（下次启动即为新版本） */
function installUpdate() {
  if (!isUpdatable() || !downloaded || !autoUpdater) return { ok: false, error: '没有可安装的更新' };
  setImmediate(() => { try { autoUpdater.quitAndInstall(false, true); } catch (e) { /* ignore */ } });
  return { ok: true };
}

function getVersion() {
  return { version: app.getVersion(), packaged: app.isPackaged };
}

/** 手动打开发布源页面（可选，方便用户自己下载） */
function openDownloadPage() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8'));
    const pub = pkg && pkg.build && Array.isArray(pkg.build.publish) && pkg.build.publish[0];
    let url = pub && pub.url;
    // GitHub 源：打开对应仓库的 Releases 页面
    if ((!url || !/^https?:\/\//i.test(url)) && pub && pub.provider === 'github' && pub.owner && pub.repo) {
      url = 'https://github.com/' + pub.owner + '/' + pub.repo + '/releases';
    }
    if (url && /^https?:\/\//i.test(url)) { shell.openExternal(url); return { ok: true }; }
  } catch (_) {}
  return { ok: false, error: '未配置发布源地址' };
}

function registerIpc() {
  ipcMain.handle('updater:check', () => checkForUpdates());
  ipcMain.handle('updater:download', () => downloadUpdate());
  ipcMain.handle('updater:install', () => installUpdate());
  ipcMain.handle('updater:info', () => getVersion());
  ipcMain.handle('updater:openPage', () => openDownloadPage());
}

/** 应用启动后调用：延时检查一次 */
function scheduleStartupCheck(delayMs) {
  setTimeout(() => { checkForUpdates(); }, delayMs || 6000);
}

/** main.cjs 在 app ready 后调用本函数完成初始化 */
function init(getWinFn) {
  winRef = getWinFn;
  loadAutoUpdater();
  bindEvents();
  registerIpc();
}

module.exports = { init, checkForUpdates, downloadUpdate, installUpdate, getVersion, isUpdatable };
