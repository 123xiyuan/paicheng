/*
 * 语音录入全流程模拟验证（不需要真实麦克风）：
 *  用系统 TTS 合成「明天下午两点到四点空出来别排任务」的 WAV，
 *  在渲染层把 navigator.mediaDevices.getUserMedia 打桩成循环播放这段音频的 16k 模拟麦克风，
 *  再真实点击「语音」按钮 → 录音浮层 → 完成 → 识别文本回填录入框 → 自动解析卡。
 * 运行：node test/voice-mock-smoke.js
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const electronPath = require('electron');
const projectRoot = path.join(__dirname, '..');
const tmp = path.join(os.tmpdir(), 'float-scheduler-voice-e2e');
fs.mkdirSync(tmp, { recursive: true });
const wavPath = path.join(tmp, 'sample.wav');
const ps1 = path.join(tmp, 'tts2.ps1');
const TEXT = '明天下午两点到四点空出来，别排任务';

if (!fs.existsSync(wavPath)) {
  fs.writeFileSync(ps1, '\ufeff' + [
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    '$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like "zh*" } | Select-Object -First 1',
    'if (-not $v) { exit 2 }',
    '$s.SelectVoice($v.VoiceInfo.Name)',
    '$s.SetOutputToWaveFile(\'' + wavPath + '\')',
    '$s.Speak(\'' + TEXT + '\')',
    '$s.SetOutputToNull()',
    '$s.Dispose()'
  ].join('\r\n'), 'utf8');
  const tts = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1], { encoding: 'utf8', timeout: 30000 });
  if (!fs.existsSync(wavPath)) { console.log('SKIP: 无法用 TTS 生成测试语音', tts.stderr); process.exit(0); }
}

/* 读取任意采样率 WAV → 16k 单声道 Float32 数组（写进渲染层打桩） */
function readWavTo16k(file) {
  const b = fs.readFileSync(file);
  let off = 12, fmt = null, data = null;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') fmt = { channels: b.readUInt16LE(off + 10), rate: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    else if (id === 'data') { data = b.subarray(off + 8, off + 8 + size); break; }
    off += 8 + size + (size % 2);
  }
  const bytesPer = fmt.bits / 8, ch = fmt.channels;
  const n = Math.floor(data.length / (bytesPer * ch));
  const src = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * bytesPer * ch;
    let v = 0;
    if (fmt.bits === 16) v = data.readInt16LE(o) / 32768;
    else if (fmt.bits === 8) v = (data[o] - 128) / 128;
    else if (fmt.bits === 24) v = data.readIntLE(o, 3) / 8388608;
    else if (fmt.bits === 32) v = data.readInt32LE(o) / 2147483648;
    src[i] = v;
  }
  const ratio = fmt.rate / 16000;
  const outN = Math.floor(n / ratio);
  const out = new Float32Array(outN);
  for (let i = 0; i < outN; i++) {
    const g = i * ratio, i0 = Math.floor(g), f = g - i0;
    const a = src[i0] || 0, bb = src[i0 + 1] != null ? src[i0 + 1] : a;
    out[i] = a + (bb - a) * f;
  }
  return out;
}

const pcm16k = Array.from(readWavTo16k(wavPath));
console.log('mock audio samples:', pcm16k.length, '(', (pcm16k.length / 16000).toFixed(2), 's )');

const smokeData = path.join(os.tmpdir(), 'float-scheduler-smoke', 'float-scheduler-data.json');
try { fs.unlinkSync(smokeData); } catch (_) {}
const scriptDir = path.join(os.tmpdir(), 'float-scheduler-scripts');
fs.mkdirSync(scriptDir, { recursive: true });
const out = path.join(os.tmpdir(), 'float-scheduler-shots', 'voice-mock');
const s1 = path.join(scriptDir, 'voice-mock.1.js');
const s2 = path.join(scriptDir, 'voice-mock.2.js');

/* 1) 打桩模拟麦克风然后点语音按钮 */
fs.writeFileSync(s1, '(async () => {' + [
  'const sleep = ms => new Promise(r => setTimeout(r, ms));',
  'const PCM = ' + JSON.stringify(pcm16k) + ';',
  // 打桩：getUserMedia 返回一个假 MediaStream（只含一个音轨）；AudioContext 重写为直接输出 PCM 块
  'const fakeTrack = { stop(){}, kind: "audio" };',
  'const fakeStream = { getTracks(){ return [fakeTrack]; }, getAudioTracks(){ return [fakeTrack]; } };',
  'navigator.mediaDevices.getUserMedia = async () => fakeStream;',
  'const RealAC = window.AudioContext;',
  'class FakeAC {',
  '  constructor(){ this.sampleRate = 16000; this.state = "running"; this.destination = {}; }',
  '  createMediaStreamSource(){ return { connect(){}, disconnect(){} }; }',
  '  createGain(){ return { gain:{ value:0 }, connect(){}, disconnect(){} }; }',
  '  createScriptProcessor(size){',
  '    const node = { onaudioprocess: null, connect(){}, disconnect(){} };',
  '    setTimeout(() => {',
  '      let pos = 0;',
  '      const iv = setInterval(() => {',
  '        if (!node.onaudioprocess) { clearInterval(iv); return; }',
  '        if (pos >= PCM.length) { clearInterval(iv); return; }',
  '        const size = 4096; const block = new Float32Array(size);',
  '        for (let i = 0; i < size; i++) block[i] = PCM[(pos + i) % PCM.length];',
  '        pos += size;',
  '        const ev = { inputBuffer: { getChannelData: () => block } };',
  '        try { node.onaudioprocess(ev); } catch (e) { console.log("PROC_ERR " + e.message); }',
  '      }, 20);',
  '    }, 60);',
  '    return node;',
  '  }',
  '  resume(){} close(){}',
  '}',
  'window.AudioContext = FakeAC; window.webkitAudioContext = FakeAC;',
  'document.querySelector("[data-action=\\"voice-start\\"]").click();',
  'await sleep(300);',
  'console.log("MOCK_OVERLAY shown=" + !document.getElementById("voiceOverlay").hidden + " state=" + (document.getElementById("voiceState")||{}).textContent);',
  'await sleep(4300);',
  'const vc = window.__voiceCtl;',
  'console.log("MOCK_VOICE recognizer=" + (vc && vc.recognizer) + " srcPos=" + (vc && vc._srcPos));'
].join('\n') + '})()', 'utf8');

/* 2) 点「完成」→ 进入核对态（不直接生效）→ 修改/还原 → 重新录音 → 再确认 → 进入 AI 对话生成方案 */
fs.writeFileSync(s2, '(async () => {' + [
  'const sleep = ms => new Promise(r => setTimeout(r, ms));',
  'const $ = id => document.getElementById(id);',
  'const edit0 = $("voiceEdit");',
  'const base0 = edit0 ? edit0.value : "";',
  'console.log("MOCK_RECORDING state=" + $("voiceState").textContent + " caption=" + $("voiceText").textContent);',
  '$("voiceStopBtn").click();',
  'await sleep(2600);',
  'const edit = $("voiceEdit");',
  'const baseline = edit ? edit.value : "";',
  'console.log("MOCK_REVIEW shown=" + !$("voiceReview").hidden + " overlay=" + !$("voiceOverlay").hidden + " text=" + baseline);',
  'console.log("MOCK_REVIEW_BTNS rerecord=" + !$("voiceRerecordBtn").hidden + " confirm=" + !$("voiceConfirmBtn").hidden + " repickHidden=" + $("voiceRepickBtn").hidden + " meta=" + $("voiceMeta").textContent);',
  // 手动修改 → 出现「还原识别结果」→ 点击还原
  'edit.value = baseline + " 补充";',
  'edit.dispatchEvent(new Event("input", { bubbles: true }));',
  'const restoreShown = !$("voiceRestore").hidden;',
  '$("voiceRestore").click();',
  'console.log("MOCK_RESTORE shown=" + restoreShown + " restored=" + (edit.value === baseline) + " hiddenAfter=" + $("voiceRestore").hidden);',
  // 重新录音：回到实时字幕，清空上次结果
  '$("voiceRerecordBtn").click();',
  'await sleep(900);',
  'console.log("MOCK_RERECORD overlay=" + !$("voiceOverlay").hidden + " reviewHidden=" + $("voiceReview").hidden + " liveShown=" + !$("voiceLive").hidden + " state=" + $("voiceState").textContent + " editCleared=" + ($("voiceEdit").value === "") + " recState=" + (window.__voiceCtl && window.__voiceCtl.state));',
  'await sleep(4500);',
  '$("voiceStopBtn").click();',
  'await sleep(2600);',
  'console.log("MOCK_RERECORD_REVIEW shown=" + !$("voiceReview").hidden + " text2=" + ($("voiceEdit") ? $("voiceEdit").value : ""));',
  // 确认使用 → 进入 AI 对话生成「空出时段」差异预览方案
  '$("voiceConfirmBtn").click();',
  'await sleep(2400);',
  'const box = $("inputBox");',
  'const planCard = document.querySelector(".plan-card");',
  'const planText = document.querySelector(".plan-summary");',
  'const lastUser = Array.from(document.querySelectorAll(".msg.user .bubble")).pop();',
  'console.log("MOCK_RESULT input=" + (box ? box.value : "<none>"));',
  'console.log("MOCK_RESULT voicePlan=" + !!planCard + " view=" + (document.querySelector(".chat-view") ? "chat" : "main") + " user=" + (lastUser ? lastUser.textContent.trim().slice(0, 20) : ""));',
  'console.log("MOCK_RESULT planSummary=" + (planText ? planText.textContent.trim() : "<none>"));',
  'console.log("MOCK_RESULT overlayHidden=" + $("voiceOverlay").hidden);'
].join('\n') + '})()', 'utf8');

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.FLOAT_SMOKE = '1';
env.FLOAT_SMOKE_OUT = out;
env.FLOAT_SMOKE_SCRIPT = s1;
env.FLOAT_SMOKE_SCRIPT2 = s2;

const res = spawnSync(electronPath, ['.', '--no-sandbox', '--disable-gpu', '--in-process-gpu'], { cwd: projectRoot, env, timeout: 150000, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const logs = ((res.stdout || '') + (res.stderr || '')).split('\n').filter(l => /MOCK_|PROC_ERR|SMOKE_ERROR|renderer:3/.test(l));
console.log(logs.join('\n'));
console.log('exit', res.status);

/* 断言：浮层弹出 → 实时字幕 → 核对态可修改/还原 → 重新录音 → 确认后进入对话生成方案 → 浮层关闭 */
const outText = logs.join('\n');
const fail = [];
if (!/MOCK_OVERLAY shown=true/.test(outText)) fail.push('录音浮层未弹出');
if (!/MOCK_REVIEW shown=true overlay=true text=.*(明天|下午)/.test(outText)) fail.push('完成后未进入核对态或识别文本未显示');
if (!/MOCK_REVIEW_BTNS rerecord=true confirm=true repickHidden=true/.test(outText)) fail.push('核对态按钮不符合预期（应显示重新录音/确认、隐藏重新选择音频）');
if (!/MOCK_REVIEW_BTNS .* meta=麦克风录音 · 时长/.test(outText)) fail.push('核对态未显示来源与时长');
if (!/MOCK_RESTORE shown=true restored=true hiddenAfter=true/.test(outText)) fail.push('还原识别结果未生效');
if (!/MOCK_RERECORD overlay=true reviewHidden=true liveShown=true state=正在聆听/.test(outText)) fail.push('重新录音未回到实时聆听态');
if (!/MOCK_RERECORD .* recState=recording/.test(outText)) fail.push('重新录音后录音器未处于 recording');
if (!/MOCK_RERECORD_REVIEW shown=true text2=.*(明天|下午)/.test(outText)) fail.push('重新录音后未再次进入核对态');
if (!/MOCK_RESULT voicePlan=true view=chat/.test(outText)) fail.push('确认后语音改排程未进入对话生成方案');
if (!/view=chat user=明天/.test(outText)) fail.push('识别文本未出现在对话里');
if (!/MOCK_RESULT planSummary=(改动|排程无变化)/.test(outText)) fail.push('未生成差异预览方案');
if (!/MOCK_RESULT overlayHidden=true/.test(outText)) fail.push('确认后浮层未关闭');
if (res.status !== 0) fail.push('electron exit ' + res.status);
if (fail.length) { console.log('MOCK_FAIL ' + fail.join('；')); process.exit(1); }
console.log('MOCK_OK');
