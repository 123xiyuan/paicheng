/*
 * 生成应用图标：build/icon.png（512px）与 build/icon.ico（多尺寸）
 * 运行：npx electron scripts/make-icon.js --no-sandbox --disable-gpu --in-process-gpu
 * 用 Electron 自带的渲染与 nativeImage 缩放，不依赖额外图像库。
 */
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT_DIR = path.join(__dirname, '..', 'build');
const SIZE = 512;

const SVG = `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#7C7BFF"/>
      <stop offset="0.5" stop-color="#4F46E5"/>
      <stop offset="1" stop-color="#3730A3"/>
    </linearGradient>
    <linearGradient id="glow" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.34"/>
      <stop offset="0.55" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="face" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFFFFF"/>
      <stop offset="1" stop-color="#EEF0FF"/>
    </linearGradient>
    <filter id="soft" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#1E1B4B" flood-opacity="0.28"/>
    </filter>
  </defs>
  <rect x="20" y="20" width="472" height="472" rx="112" fill="url(#bg)"/>
  <rect x="20" y="20" width="472" height="472" rx="112" fill="url(#glow)"/>
  <rect x="24" y="24" width="464" height="464" rx="108" fill="none" stroke="#FFFFFF" stroke-opacity="0.26" stroke-width="5"/>
  <g filter="url(#soft)">
    <circle cx="250" cy="248" r="150" fill="url(#face)"/>
  </g>
  <circle cx="250" cy="248" r="150" fill="none" stroke="#C7D2FE" stroke-width="8"/>
  <g fill="#A5B4FC">
    <rect x="243" y="114" width="14" height="26" rx="7"/>
    <rect x="243" y="356" width="14" height="26" rx="7"/>
    <rect x="116" y="241" width="26" height="14" rx="7"/>
    <rect x="358" y="241" width="26" height="14" rx="7"/>
  </g>
  <g stroke="#4338CA" stroke-width="22" stroke-linecap="round" fill="none">
    <line x1="250" y1="248" x2="250" y2="164"/>
    <line x1="250" y1="248" x2="318" y2="288"/>
  </g>
  <circle cx="250" cy="248" r="15" fill="#4338CA"/>
  <circle cx="250" cy="248" r="6" fill="#EEF0FF"/>
  <g>
    <circle cx="378" cy="378" r="76" fill="#10B981" stroke="#FFFFFF" stroke-width="18"/>
    <path d="M342 380 L368 406 L416 352" fill="none" stroke="#FFFFFF" stroke-width="24" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>`;

function makeIco(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  let offset = 6 + 16 * count;
  const dir = [];
  entries.forEach((e) => {
    const b = Buffer.alloc(16);
    b[0] = e.size >= 256 ? 0 : e.size;
    b[1] = e.size >= 256 ? 0 : e.size;
    b[2] = 0;
    b[3] = 0;
    b.writeUInt16LE(1, 4);
    b.writeUInt16LE(32, 6);
    b.writeUInt32LE(e.buf.length, 8);
    b.writeUInt32LE(offset, 12);
    offset += e.buf.length;
    dir.push(b);
  });
  return Buffer.concat([header].concat(dir, entries.map((e) => e.buf)));
}

app.whenReady().then(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: { offscreen: true }
  });
  const html = '<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden">' +
    '<div style="width:512px;height:512px">' + SVG + '</div></body></html>';
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 400));
  let img = await win.webContents.capturePage();
  const sz = img.getSize();
  if (sz.width !== SIZE || sz.height !== SIZE) {
    img = img.resize({ width: SIZE, height: SIZE, quality: 'best' });
  }
  fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), img.toPNG());

  const sizes = [256, 128, 64, 48, 32, 16];
  const entries = sizes.map((s) => {
    const n = img.resize({ width: s, height: s, quality: 'best' });
    return { size: s, buf: n.toPNG() };
  });
  fs.writeFileSync(path.join(OUT_DIR, 'icon.ico'), makeIco(entries));
  console.log('ICON_OK png=' + path.join(OUT_DIR, 'icon.png') + ' ico=' + path.join(OUT_DIR, 'icon.ico') + ' sizes=' + sizes.join(','));
  app.quit();
}).catch((e) => {
  console.error('ICON_FAIL', e);
  app.exit(1);
});
