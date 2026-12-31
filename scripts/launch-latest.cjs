#!/usr/bin/env node
/*
 * 启动「最新源码版」：无需打包、无需安装包，直接用项目里的 Electron 运行当前 src/ 代码。
 * 与安装版共用同一份数据目录（默认 %APPDATA%\float-scheduler），改完代码后重新运行即可看到最新功能。
 * 用法：node scripts/launch-latest.cjs [--yes]
 *   --yes 不询问，直接关闭正在运行的安装版并启动
 * 可用环境变量 FLOAT_USERDATA 指定其他数据目录（调试 / 测试用，不触发与安装版的互斥处理）。
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, spawnSync } = require('child_process');
const readline = require('readline');

const root = path.resolve(__dirname, '..');
const electronName = process.platform === 'win32' ? 'electron.exe' : 'electron';
const electronExe = path.join(root, 'node_modules', 'electron', 'dist', electronName);

if (!fs.existsSync(electronExe)) {
  console.error('[错误] 未找到 Electron 运行环境，请先在项目目录执行 npm install');
  process.exit(1);
}

const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const officialData = path.resolve(appData, 'float-scheduler');
const userData = path.resolve(process.env.FLOAT_USERDATA || officialData);
const isOfficial = userData.toLowerCase() === officialData.toLowerCase();
const autoYes = process.argv.includes('--yes');

function listRunning() {
  if (process.platform !== 'win32') return [];
  const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq FloatScheduler.exe', '/NH'], { encoding: 'utf8' });
  const out = (r && r.stdout ? r.stdout : '') + (r && r.stderr ? r.stderr : '');
  if (!/FloatScheduler\.exe/i.test(out)) return [];
  return [...out.matchAll(/FloatScheduler\.exe\s+(\d+)/gi)].map(m => Number(m[1])).filter(Boolean);
}

function sleep(ms) { return new Promise(res => setTimeout(res, ms)); }

function ask(question) {
  return new Promise(res => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    let done = false;
    const finish = (v) => { if (done) return; done = true; try { rl.close(); } catch (_) {} res(v); };
    try { rl.question(question, a => finish(String(a || ''))); } catch (_) { finish(''); }
    rl.on('close', () => finish(''));
    process.stdin.on('error', () => finish(''));
  });
}

async function closeOld() {
  // 先尝试正常关闭窗口（会触发应用自己的退出流程），关不掉再强制结束
  spawnSync('taskkill', ['/IM', 'FloatScheduler.exe'], { encoding: 'utf8' });
  await sleep(800);
  if (listRunning().length) {
    spawnSync('taskkill', ['/IM', 'FloatScheduler.exe', '/F'], { encoding: 'utf8' });
    await sleep(800);
  }
}

function launch() {
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  env.FLOAT_USERDATA = userData;
  try { fs.mkdirSync(userData, { recursive: true }); } catch (_) {}
  const child = spawn(electronExe, ['.'], { cwd: root, env, detached: true, stdio: 'ignore' });
  child.unref();
}

(async () => {
  const pids = listRunning();
  if (isOfficial && pids.length) {
    console.log('');
    console.log('检测到已安装版「悬浮 AI 排程助手」正在运行。');
    console.log('最新源码版与安装版共用同一份数据，同一时间只能运行一个。');
    let ok = autoYes;
    if (!ok) {
      const a = (await ask('是否关闭正在运行的安装版并启动最新版？[Y/N] ')).trim().toLowerCase();
      ok = (a === 'y' || a === 'yes' || a === '是');
    }
    if (!ok) {
      console.log('已取消。请先从托盘或设置页「退出应用」退出安装版，再重新运行本脚本。');
      process.exit(0);
    }
    await closeOld();
  }
  launch();
  process.exit(0);
})().catch((e) => {
  console.error('[错误] 启动失败：' + (e && e.message ? e.message : e));
  process.exit(1);
});
