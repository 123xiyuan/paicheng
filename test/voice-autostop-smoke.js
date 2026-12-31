/*
 * 语音静音端点自动结束 · 全链路冒烟（不需要真实麦克风）：
 *  用系统 TTS 合成「明天下午两点到四点空出来，别排任务」的 WAV，
 *  打桩麦克风循环喂入语音块、随后持续喂入静音块；不点「完成」，
 *  验证约 3 秒静音后录音自动结束并进入可修改的核对态（不会自动确认生效）。
 * 运行：node test/voice-autostop-smoke.js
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

/* 读取 WAV → 16k 单声道 Float32 数组 */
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
const out = path.join(os.tmpdir(), 'float-scheduler-shots', 'voice-autostop');
const s1 = path.join(scriptDir, 'voice-autostop.1.js');

fs.writeFileSync(s1, '(async () => {' + [
  'const sleep = ms => new Promise(r => setTimeout(r, ms));',
  'const $ = id => document.getElementById(id);',
  'const PCM = ' + JSON.stringify(pcm16k) + ';',
  'const fakeTrack = { stop(){}, kind: "audio" };',
  'const fakeStream = { getTracks(){ return [fakeTrack]; }, getAudioTracks(){ return [fakeTrack]; } };',
  'navigator.mediaDevices.getUserMedia = async () => fakeStream;',
  // 假麦克风：语音块喂完后继续喂静音块（40ms 一块 4096 样本 ≈ 4 倍速），用来触发静音端点自动结束
  'class FakeAC {',
  '  constructor(){ this.sampleRate = 16000; this.state = "running"; this.destination = {}; }',
  '  createMediaStreamSource(){ return { connect(){}, disconnect(){} }; }',
  '  createGain(){ return { gain:{ value:0 }, connect(){}, disconnect(){} }; }',
  '  createScriptProcessor(){',
  '    const node = { onaudioprocess: null, connect(){}, disconnect(){} };',
  '    setTimeout(() => {',
  '      let pos = 0;',
  '      const iv = setInterval(() => {',
  '        if (!node.onaudioprocess) { clearInterval(iv); return; }',
  '        const block = new Float32Array(4096);',
  '        for (let i = 0; i < 4096; i++) block[i] = pos + i < PCM.length ? PCM[pos + i] : 0;',
  '        pos += 4096;',
  '        try { node.onaudioprocess({ inputBuffer: { getChannelData: () => block } }); } catch (e) { console.log("PROC_ERR " + e.message); }',
  '      }, 40);',
  '    }, 60);',
  '    return node;',
  '  }',
  '  resume(){} close(){}',
  '}',
  'window.AudioContext = FakeAC; window.webkitAudioContext = FakeAC;',
  'document.querySelector("[data-action=\\"voice-start\\"]").click();',
  'await sleep(350);',
  'console.log("AUTOSTOP_OVERLAY shown=" + !$("voiceOverlay").hidden + " phase=" + $("voiceOverlay").dataset.phase + " hint=" + $("voiceHint").textContent.slice(0, 16));',
  // 不点「完成」，等待静音端点自动结束并进入核对态
  'let waited = 350;',
  'const t0 = Date.now();',
  'while (Date.now() - t0 < 16000) {',
  '  await sleep(250);',
  '  if ($("voiceOverlay").dataset.phase === "review") break;',
  '}',
  'waited = Date.now() - t0;',
  'const ov = $("voiceOverlay");',
  'const vc = window.__voiceCtl;',
  'console.log("AUTOSTOP_RESULT phase=" + ov.dataset.phase + " shown=" + !ov.hidden + " waitedMs=" + waited + " liveHidden=" + $("voiceLive").hidden + " reviewShown=" + !$("voiceReview").hidden + " text=" + ($("voiceEdit") ? $("voiceEdit").value : "") + " state=" + ($("voiceState") ? $("voiceState").textContent : "") + " rerecordShown=" + !$("voiceRerecordBtn").hidden + " confirmShown=" + !$("voiceConfirmBtn").hidden + " ctlState=" + (vc && vc.state));',
  'console.log("AUTOSTOP_TOAST toast=" + $("toast").textContent);',
  // 核对态仍可修改：改文本不自动生效
  'const edit = $("voiceEdit");',
  'if (edit) { edit.value = "后天下午3点写周报 45分钟 高"; edit.dispatchEvent(new Event("input", { bubbles: true })); }',
  'await sleep(120);',
  'console.log("AUTOSTOP_EDITABLE restoreShown=" + !$("voiceRestore").hidden + " inputBoxStillEmpty=" + (($("inputBox") ? $("inputBox").value === "" : true)));',
  'const cancel = document.querySelector("[data-action=\\"voice-cancel\\"]");',
  'if (cancel) { cancel.click(); await sleep(160); }'
].join('\n') + '})()', 'utf8');

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.FLOAT_SMOKE = '1';
env.FLOAT_SMOKE_OUT = out;
env.FLOAT_SMOKE_SCRIPT = s1;

const res = spawnSync(electronPath, ['.', '--no-sandbox', '--disable-gpu', '--in-process-gpu'], { cwd: projectRoot, env, timeout: 90000, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const logs = ((res.stdout || '') + (res.stderr || '')).split('\n').filter(l => /AUTOSTOP_|PROC_ERR|SMOKE_ERROR|renderer:3/.test(l));
console.log(logs.join('\n'));
console.log('exit', res.status);

const outText = logs.join('\n');
const fail = [];
if (!/AUTOSTOP_OVERLAY shown=true phase=live/.test(outText)) fail.push('录音浮层未进入聆听态');
if (!/AUTOSTOP_RESULT phase=review shown=true/.test(outText)) fail.push('静音后未自动结束并进入核对态');
if (!/AUTOSTOP_RESULT .*text=.*(明天|下午)/.test(outText)) fail.push('自动结束后未显示识别文本');
if (!/AUTOSTOP_RESULT .*waitedMs=(\d+)/.test(outText) || Number(/waitedMs=(\d+)/.exec(outText)[1]) > 12000) fail.push('自动结束耗时过长');
if (!/AUTOSTOP_RESULT .*liveHidden=true reviewShown=true/.test(outText)) fail.push('核对态视图未切换');
if (!/AUTOSTOP_RESULT .*rerecordShown=true confirmShown=true/.test(outText)) fail.push('核对态按钮不符合预期（应显示重新录音 / 确认使用）');
if (!/AUTOSTOP_RESULT .*ctlState=idle/.test(outText)) fail.push('自动结束后录音器未复位为 idle');
if (!/AUTOSTOP_TOAST toast=检测到停顿/.test(outText)) fail.push('未提示「检测到停顿，已自动结束录音」');
if (!/AUTOSTOP_EDITABLE restoreShown=true inputBoxStillEmpty=true/.test(outText)) fail.push('自动结束后核对态不可编辑或内容已提前生效');
if (res.status !== 0) fail.push('electron exit ' + res.status);
if (fail.length) { console.log('AUTOSTOP_FAIL ' + fail.join('；')); process.exit(1); }
console.log('AUTOSTOP_OK');
