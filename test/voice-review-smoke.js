/*
 * 语音核对态健壮性冒烟（无需真实麦克风 / TTS 样例）：
 *  用打桩麦克风（FakeAC 持续输出静音 PCM）验证：
 *   1) 点语音按钮开始录音后焦点落到浮层（按 Enter 结束录音不会误触原按钮）
 *   2) 核对态中手动改过的文字，在「重新录音」失败（麦克风权限被拒）时被保留，不白丢内容
 *   3) 焦点在核对文本框时 Ctrl+Enter 确认使用 → 回填录入框并生成解析确认卡
 *   4) 损坏的音频文件识别失败后仍留在核对态：显示失败原因，可重新选择音频 / 手动输入
 * 运行：node test/voice-review-smoke.js
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const electronPath = require('electron');
const projectRoot = path.join(__dirname, '..');

const smokeData = path.join(os.tmpdir(), 'float-scheduler-smoke', 'float-scheduler-data.json');
try { fs.unlinkSync(smokeData); } catch (_) {}
const scriptDir = path.join(os.tmpdir(), 'float-scheduler-scripts');
fs.mkdirSync(scriptDir, { recursive: true });
const out = path.join(os.tmpdir(), 'float-scheduler-shots', 'voice-review');
const script = path.join(scriptDir, 'voice-review.1.js');

const TYPED = '明天下午三点写周报 45分钟 高';

fs.writeFileSync(script, '(async () => {' + [
  'const sleep = ms => new Promise(r => setTimeout(r, ms));',
  'const $ = id => document.getElementById(id);',
  // 打桩麦克风：默认返回假音轨；window.__micFail = true 时模拟权限被拒
  'const fakeTrack = { stop(){}, kind: "audio" };',
  'const fakeStream = { getTracks(){ return [fakeTrack]; }, getAudioTracks(){ return [fakeTrack]; } };',
  'window.__micFail = false;',
  'navigator.mediaDevices.getUserMedia = async () => {',
  '  if (window.__micFail) { const e = new Error("Permission denied"); e.name = "NotAllowedError"; throw e; }',
  '  return fakeStream;',
  '};',
  'class FakeAC {',
  '  constructor(){ this.sampleRate = 16000; this.state = "running"; this.destination = {}; }',
  '  createMediaStreamSource(){ return { connect(){}, disconnect(){} }; }',
  '  createGain(){ return { gain:{ value:0 }, connect(){}, disconnect(){} }; }',
  '  createScriptProcessor(){',
  '    const node = { onaudioprocess: null, connect(){}, disconnect(){} };',
  '    setTimeout(() => {',
  '      const iv = setInterval(() => {',
  '        if (!node.onaudioprocess) { clearInterval(iv); return; }',
  '        const ev = { inputBuffer: { getChannelData: () => new Float32Array(4096) } };',
  '        try { node.onaudioprocess(ev); } catch (e) { console.log("PROC_ERR " + e.message); }',
  '      }, 40);',
  '    }, 40);',
  '    return node;',
  '  }',
  '  resume(){} close(){}',
  '}',
  'window.AudioContext = FakeAC; window.webkitAudioContext = FakeAC;',

  // 1) 真实聚焦后点击语音按钮 → 焦点应移到浮层；在浮层上按 Enter 结束录音进入核对态
  'const startBtn = document.querySelector("[data-action=\\"voice-start\\"]");',
  'startBtn.focus();',
  'startBtn.click();',
  'await sleep(700);',
  'const act = document.activeElement;',
  'console.log("REVIEW_LIVE shown=" + !$("voiceOverlay").hidden + " phase=" + $("voiceOverlay").dataset.phase + " active=" + (act ? (act.id || act.tagName) : "none") + " state=" + $("voiceState").textContent + " hint=" + $("voiceHint").textContent.slice(0, 24));',
  'act.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));',
  'let waited = 0;',
  'while ($("voiceReview").hidden && waited < 8000) { await sleep(150); waited += 150; }',
  'console.log("REVIEW_ENTER shown=" + !$("voiceReview").hidden + " waited=" + waited + " state=" + $("voiceState").textContent + " label=" + $("voiceReviewLabel").textContent + " rerecord=" + !$("voiceRerecordBtn").hidden + " repickHidden=" + $("voiceRepickBtn").hidden + " confirmText=" + $("voiceConfirmBtn").textContent + " meta=" + $("voiceMeta").textContent + " hint2=" + $("voiceHint2").textContent.slice(0, 44));',

  // 2) 手动输入文字后点重新录音，但麦克风被拒 → 保留刚才的文字，留在核对态
  'const edit = $("voiceEdit");',
  'edit.value = ' + JSON.stringify(TYPED) + ';',
  'edit.dispatchEvent(new Event("input", { bubbles: true }));',
  'const typedMeta = $("voiceMeta").textContent;',
  'window.__micFail = true;',
  '$("voiceRerecordBtn").click();',
  'await sleep(900);',
  'console.log("REVIEW_RERECORD_FAIL shown=" + !$("voiceOverlay").hidden + " phase=" + $("voiceOverlay").dataset.phase + " liveHidden=" + $("voiceLive").hidden + " reviewShown=" + !$("voiceReview").hidden + " kept=" + ($("voiceEdit").value === ' + JSON.stringify(TYPED) + ') + " typedMeta=" + typedMeta + " state=" + $("voiceState").textContent + " toast=" + $("toast").textContent + " rerecord=" + !$("voiceRerecordBtn").hidden + " confirm=" + !$("voiceConfirmBtn").hidden + " active=" + (document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : "none"));',

  // 3) 文本框内 Ctrl+Enter 确认使用 → 回填录入框并生成解析确认卡
  '$("voiceEdit").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));',
  'await sleep(800);',
  'const box = $("inputBox");',
  'const parseTitle = document.querySelector(".parse-title");',
  'console.log("REVIEW_CONFIRM overlayHidden=" + $("voiceOverlay").hidden + " input=" + (box ? box.value : "<none>") + " parse=" + !!document.querySelector(".parse-card") + " parseTitle=" + (parseTitle ? parseTitle.value : "none") + " view=" + (document.querySelector(".view-main") ? "main" : "other"));',

  // 4) 损坏的音频文件 → 解码失败仍留在核对态，可重新选择音频或手动输入
  'window.__voiceStartFromFile(new File([new Uint8Array([1,2,3,4,5,6,7,8])], "broken.mp3", { type: "audio/mpeg" }));',
  'let fw = 0;',
  'while (!(!$("voiceOverlay").hidden && $("voiceOverlay").dataset.phase === "review" && $("voiceOverlay").dataset.source === "file") && fw < 6000) { await sleep(150); fw += 150; }',
  'console.log("REVIEW_FILE_ERR waited=" + fw + " shown=" + !$("voiceOverlay").hidden + " phase=" + $("voiceOverlay").dataset.phase + " source=" + $("voiceOverlay").dataset.source + " state=" + $("voiceState").textContent + " hint2=" + $("voiceHint2").textContent.slice(0, 36) + " repick=" + !$("voiceRepickBtn").hidden + " rerecordHidden=" + $("voiceRerecordBtn").hidden + " confirm=" + !$("voiceConfirmBtn").hidden + " meta=" + $("voiceMeta").textContent + " editEmpty=" + ($("voiceEdit").value === ""));',
  // 5) 放弃关闭
  '$("voiceCancelBtn").click();',
  'await sleep(400);',
  'console.log("REVIEW_FILE_CANCEL overlayHidden=" + $("voiceOverlay").hidden + " toast=" + $("toast").textContent);'
].join('\n') + '})()', 'utf8');

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.FLOAT_SMOKE = '1';
env.FLOAT_SMOKE_OUT = out;
env.FLOAT_SMOKE_SCRIPT = script;

const res = spawnSync(electronPath, ['.', '--no-sandbox', '--disable-gpu', '--in-process-gpu'], { cwd: projectRoot, env, timeout: 120000, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const logs = ((res.stdout || '') + (res.stderr || '')).split('\n').filter(l => /REVIEW_|PROC_ERR|SMOKE_ERROR|renderer:3/.test(l));
console.log(logs.join('\n'));
console.log('exit', res.status);

const outText = logs.join('\n');
const fail = [];
if (!/REVIEW_LIVE shown=true phase=live active=voicePanel state=正在聆听/.test(outText)) fail.push('开始录音后焦点未移到浮层或未进入聆听态');
if (!/REVIEW_ENTER shown=true waited=\d+ .*label=识别结果（可直接修改） rerecord=true repickHidden=true confirmText=确认使用/.test(outText)) fail.push('Enter 未结束录音或核对态内容不符合预期');
if (!/REVIEW_ENTER .* meta=麦克风录音 · 时长/.test(outText)) fail.push('核对态未显示来源与时长');
if (!/REVIEW_ENTER .* hint2=.*Ctrl\+Enter/.test(outText)) fail.push('核对态提示未说明快捷键');
if (!/REVIEW_RERECORD_FAIL shown=true phase=review liveHidden=true reviewShown=true kept=true/.test(outText)) fail.push('重新录音失败后未保留上次核对内容');
if (!/REVIEW_RERECORD_FAIL .* typedMeta=.*已手动修改/.test(outText)) fail.push('手动修改后未标记「已手动修改」');
if (!/REVIEW_RERECORD_FAIL .* toast=无法开始新的录音，已保留上次识别结果/.test(outText)) fail.push('重新录音失败未给出保留提示');
if (!/REVIEW_RERECORD_FAIL .* rerecord=true confirm=true active=voiceEdit/.test(outText)) fail.push('恢复核对态后按钮/焦点不符合预期');
if (!/REVIEW_CONFIRM overlayHidden=true input=.*明天下午3点写周报.* parse=true parseTitle=写周报 view=main/.test(outText)) fail.push('Ctrl+Enter 确认使用未生效或未生成解析确认卡');
if (!/REVIEW_FILE_ERR waited=\d+ shown=true phase=review source=file state=识别失败 · 可重新选择音频/.test(outText)) fail.push('损坏音频未留在核对态或状态文案不对');
if (!/REVIEW_FILE_ERR .* hint2=识别失败：.*/.test(outText)) fail.push('核对态未显示失败原因');
if (!/REVIEW_FILE_ERR .* repick=true rerecordHidden=true confirm=true meta=音频：broken\.mp3 editEmpty=true/.test(outText)) fail.push('音频失败核对态按钮/元信息不符合预期');
if (!/REVIEW_FILE_CANCEL overlayHidden=true/.test(outText)) fail.push('取消后浮层未关闭');
if (res.status !== 0) fail.push('electron exit ' + res.status);
if (fail.length) { console.log('REVIEW_FAIL ' + fail.join('；')); process.exit(1); }
console.log('REVIEW_OK');
