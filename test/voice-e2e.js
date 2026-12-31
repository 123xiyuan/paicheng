/*
 * 语音识别端到端验证（不依赖真实麦克风）：
 *  1. 用 Windows 自带 SAPI 语音合成生成一段中文 WAV（若系统无中文 TTS 则跳过）
 *  2. 重采样为 16kHz PCM16 分块喂给 voice-recognizer.cjs
 *  3. 用 voice.js 纠错后用 parser/chat 解析，确认能生成合理的排程/方案
 * 运行：node test/voice-e2e.js
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const vr = require(path.join(root, 'src', 'voice-recognizer.cjs'));
const Voice = require(path.join(root, 'src', 'renderer', 'voice.js'));
const Parser = require(path.join(root, 'src', 'renderer', 'parser.js'));
const Chat = require(path.join(root, 'src', 'renderer', 'chat.js'));

const tmp = path.join(os.tmpdir(), 'float-scheduler-voice-e2e');
fs.mkdirSync(tmp, { recursive: true });
const wavOut = path.join(tmp, 'sample.wav');
const ps1 = path.join(tmp, 'tts.ps1');
const text = process.argv[2] || '明天下午两点到四点空出来，别排任务';
fs.writeFileSync(ps1, '\ufeff' + [
  'Add-Type -AssemblyName System.Speech',
  '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like "zh*" } | Select-Object -First 1',
  'if (-not $v) { Write-Output "NO_ZH_VOICE"; exit 2 }',
  '$s.SelectVoice($v.VoiceInfo.Name)',
  '$s.Rate = 0',
  "$s.SetOutputToWaveFile('" + wavOut.replace(/\\/g, '\\\\') + "')",
  "$s.Speak('" + text + "')",
  '$s.SetOutputToNull()',
  '$s.Dispose()',
  'Write-Output ("VOICE=" + $v.VoiceInfo.Name)'
].join('\r\n'), 'utf8');

const tts = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1], { encoding: 'utf8', timeout: 30000 });
console.log('TTS:', (tts.stdout || '').trim(), (tts.stderr || '').trim().slice(0, 200));
if (tts.status === 2 || /NO_ZH_VOICE/.test(tts.stdout || '')) {
  console.log('SKIP: 本机没有中文 TTS 语音，跳过识别端到端验证');
  process.exit(0);
}
if (!fs.existsSync(wavOut)) {
  console.log('SKIP: 未能生成语音文件');
  process.exit(0);
}

/* 读取 WAV（PCM16 单声道）→ 线性重采样到 16k → 120ms 分块喂识别器 */
function readWav(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF') throw new Error('不是 WAV 文件');
  let off = 12, fmt = null, data = null;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      fmt = { format: b.readUInt16LE(off + 8), channels: b.readUInt16LE(off + 10), rate: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    } else if (id === 'data') {
      data = b.subarray(off + 8, off + 8 + size);
      break;
    }
    off += 8 + size + (size % 2);
  }
  if (!fmt || !data) throw new Error('WAV 缺少 fmt/data');
  return { fmt, data };
}
function to16kMono(pcm, fmt) {
  const bits = fmt.bits;
  const bytesPer = bits / 8;
  const ch = fmt.channels;
  const n = Math.floor(pcm.length / (bytesPer * ch));
  const src = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * bytesPer * ch;
    let v;
    if (bits === 16) v = pcm.readInt16LE(o) / 32768;
    else if (bits === 8) v = (pcm[o] - 128) / 128;
    else if (bits === 24) v = pcm.readIntLE(o, 3) / 8388608;
    else if (bits === 32) v = pcm.readInt32LE(o) / 2147483648;
    else v = 0;
    src[i] = v;
  }
  const ratio = fmt.rate / 16000;
  const outN = Math.floor(n / ratio);
  const out = Buffer.alloc(outN * 2);
  for (let i = 0; i < outN; i++) {
    const g = i * ratio;
    const i0 = Math.floor(g), f = g - i0;
    const a = src[i0] || 0, b = src[i0 + 1] != null ? src[i0 + 1] : a;
    let v = a + (b - a) * f;
    v = Math.max(-1, Math.min(1, v));
    out.writeInt16LE(v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff), i * 2);
  }
  return out;
}

const wav = readWav(wavOut);
console.log('WAV:', JSON.stringify(wav.fmt), 'bytes:', wav.data.length);
const pcm16 = to16kMono(wav.data, wav.fmt);

const st = vr.init();
console.log('engine:', JSON.stringify(st));
if (!st.available) { console.log('FAIL: 语音引擎不可用'); process.exit(1); }
const started = vr.startSession();
if (!started.ok) { console.log('FAIL: startSession', started.error); process.exit(1); }

let partials = 0, finals = [];
const chunkBytes = 1600 * 2 * 1.2 | 0; // ~120ms
for (let pos = 0; pos < pcm16.length; pos += chunkBytes) {
  const r = vr.pushChunk(pcm16.subarray(pos, pos + chunkBytes));
  if (r.partial) partials++;
  if (r.final) finals.push(r.final);
}
const end = vr.stopSession();
const rawText = [finals.join(' '), end.text].filter(Boolean).join(' ').trim();
console.log('partials:', partials, '| finals:', JSON.stringify(finals), '| end:', JSON.stringify(end.text));
console.log('RAW:', rawText);
const norm = Voice.normalize(rawText);
console.log('NORMALIZED:', norm);

// 解析验证
const now = new Date(2026, 11, 29, 21, 0, 0);
const plan = Chat.buildPlan(norm, { tasks: [], events: [], blocks: [], settings: {}, schedule: { placements: {}, unplaced: [] }, pendingAsk: null }, now);
console.log('CHAT intent:', plan.intent, '| plan?', !!plan.plan, '|', plan.reply);
if (plan.plan && plan.plan.meta && plan.plan.meta.block) {
  console.log('BLOCK:', plan.plan.meta.block.date, plan.plan.meta.block.startMin, '-', plan.plan.meta.block.endMin);
}
vr.release();
console.log('E2E_DONE');
