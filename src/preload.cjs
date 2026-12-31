/* 预加载脚本：通过 contextBridge 向渲染层暴露受控的桌面能力 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  isElectron: true,
  isSmoke: !!process.env.FLOAT_SMOKE,
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (data) => ipcRenderer.invoke('data:save', data),
  saveDataSync: (data) => ipcRenderer.sendSync('data:saveSync', data), // 退出/关闭前同步落盘

  getState: () => ipcRenderer.invoke('win:getState'),
  move: (x, y) => ipcRenderer.send('win:move', x, y),
  dragEnd: () => ipcRenderer.invoke('win:dragEnd'),
  setMode: (mode, opts) => ipcRenderer.invoke('win:setMode', mode, opts || {}),
  hide: () => ipcRenderer.send('win:hide'),
  recall: () => ipcRenderer.invoke('win:recall'),
  togglePin: () => ipcRenderer.invoke('win:togglePin'),
  setAutoCollapse: (v) => ipcRenderer.send('win:setAutoCollapse', v),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  createDesktopShortcut: () => ipcRenderer.invoke('app:createShortcut'),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  quit: () => ipcRenderer.invoke('app:quit'),

  // 离线语音识别（Vosk）：PCM16 16k 单声道分块推送，最终结果通过 onVoiceResult 回传
  // voiceStatus() 为轻量探测（不加载模型）；传 { load: true } 才真正加载模型（检测引擎时用）
  voiceStatus: (opts) => ipcRenderer.invoke('voice:status', opts || {}),
  voiceStart: () => ipcRenderer.invoke('voice:start'),
  voiceChunk: (pcm16) => ipcRenderer.send('voice:chunk', pcm16),
  voiceFeed: (pcm16) => ipcRenderer.invoke('voice:feed', pcm16),
  voiceStop: () => ipcRenderer.invoke('voice:stop'),
  voiceCancel: () => ipcRenderer.invoke('voice:cancel'),
  onVoiceResult: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('voice:result', h);
    return () => ipcRenderer.removeListener('voice:result', h);
  },

  // 截图文字识别（离线 OCR）：传入 dataURL 或 base64，返回识别文字与行/词坐标
  ocrStatus: () => ipcRenderer.invoke('ocr:status'),
  ocrImage: (base64) => ipcRenderer.invoke('ocr:image', base64),

  // 大模型（DeepSeek）：配置读取/保存（密钥留在主进程）、对话补全、连通性检测
  llmGetConfig: () => ipcRenderer.invoke('llm:config:get'),
  llmSaveConfig: (patch) => ipcRenderer.invoke('llm:config:set', patch || {}),
  llmChat: (payload) => ipcRenderer.invoke('llm:chat', payload || {}),
  llmTest: (payload) => ipcRenderer.invoke('llm:test', payload || {}),

  onMode: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('win:mode', h);
    return () => ipcRenderer.removeListener('win:mode', h);
  },
  onHotkey: (cb) => {
    const h = () => cb();
    ipcRenderer.on('win:hotkey', h);
    return () => ipcRenderer.removeListener('win:hotkey', h);
  },

  // 自动更新
  updaterCheck: () => ipcRenderer.invoke('updater:check'),
  updaterDownload: () => ipcRenderer.invoke('updater:download'),
  updaterInstall: () => ipcRenderer.invoke('updater:install'),
  updaterInfo: () => ipcRenderer.invoke('updater:info'),
  updaterOpenPage: () => ipcRenderer.invoke('updater:openPage'),
  onUpdater: (cb) => {
    const channels = ['updater:checking', 'updater:available', 'updater:not-available', 'updater:progress', 'updater:downloaded', 'updater:error'];
    const handlers = channels.map((c) => {
      const h = (_e, payload) => cb(c.replace(/^updater:/, ''), payload || {});
      ipcRenderer.on(c, h);
      return { c, h };
    });
    return () => handlers.forEach((x) => ipcRenderer.removeListener(x.c, x.h));
  }
});
