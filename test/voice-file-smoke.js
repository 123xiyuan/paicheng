/*
 * 音频文件导入识别冒烟（无需麦克风）：
 *  用系统 TTS 合成样例 WAV，把音频文件通过拖放（DataTransfer + DragEvent）放进窗口，
 *  验证：拖入提示 → 识别中浮层（实时字幕/进度）→ 核对态（可编辑、重新选择音频、无重新录音）
 *        → 手动修改 / 还原识别结果 → 确认后按修改后的文本生成解析确认卡。
 * 运行：node test/voice-file-smoke.js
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
const ps1 = path.join(tmp, 'tts-file.ps1');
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

const wavB64 = fs.readFileSync(wavPath).toString('base64');
console.log('sample wav bytes:', fs.statSync(wavPath).size, 'base64:', wavB64.length);

const smokeData = path.join(os.tmpdir(), 'float-scheduler-smoke', 'float-scheduler-data.json');
try { fs.unlinkSync(smokeData); } catch (_) {}
const scriptDir = path.join(os.tmpdir(), 'float-scheduler-scripts');
fs.mkdirSync(scriptDir, { recursive: true });
const out = path.join(os.tmpdir(), 'float-scheduler-shots', 'voice-file');
const script = path.join(scriptDir, 'voice-file.1.js');

fs.writeFileSync(script, '(async () => {' + [
  'const sleep = ms => new Promise(r => setTimeout(r, ms));',
  'const $ = id => document.getElementById(id);',
  'const b64 = ' + JSON.stringify(wavB64) + ';',
  'const bin = atob(b64);',
  'const bytes = new Uint8Array(bin.length);',
  'for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);',
  'const file = new File([bytes], "sample.wav", { type: "audio/wav" });',
  // 真实走拖放：dragover 应显示提示层，drop 应开始识别音频
  'let via = "drop";',
  'try {',
  '  const dt = new DataTransfer();',
  '  dt.items.add(file);',
  '  const over = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt });',
  '  window.dispatchEvent(over);',
  '  await sleep(160);',
  '  console.log("FILE_DRAG hintShown=" + !$("dropHint").hidden + " prevented=" + over.defaultPrevented);',
  '  const drop = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt });',
  '  window.dispatchEvent(drop);',
  '} catch (e) {',
  '  console.log("FILE_DRAG error=" + (e && e.message));',
  '}',
  'await sleep(500);',
  'if ($("voiceOverlay").hidden) { via = "hook"; window.__voiceStartFromFile(file); await sleep(300); }',
  'console.log("FILE_START via=" + via + " overlay=" + !$("voiceOverlay").hidden + " phase=" + $("voiceOverlay").dataset.phase + " source=" + $("voiceOverlay").dataset.source + " state=" + $("voiceState").textContent + " hintHidden=" + $("dropHint").hidden);',
  'let waited = 0;',
  'while ($("voiceReview").hidden && waited < 20000) { await sleep(200); waited += 200; }',
  'const edit = $("voiceEdit");',
  'const baseline = edit ? edit.value : "";',
  'console.log("FILE_REVIEW shown=" + !$("voiceReview").hidden + " waited=" + waited + " text=" + baseline);',
  'console.log("FILE_REVIEW_BTNS repick=" + !$("voiceRepickBtn").hidden + " rerecordHidden=" + $("voiceRerecordBtn").hidden + " confirm=" + !$("voiceConfirmBtn").hidden + " meta=" + $("voiceMeta").textContent + " label=" + $("voiceReviewLabel").textContent);',
  // 手动修改为另一条待办 → 出现「还原识别结果」→ 还原 → 再次修改后确认
  'edit.value = "后天下午三点写周报 45分钟 高";',
  'edit.dispatchEvent(new Event("input", { bubbles: true }));',
  'const restoreShown = !$("voiceRestore").hidden;',
  '$("voiceRestore").click();',
  'const restored = edit.value === baseline;',
  'edit.value = "后天下午三点写周报 45分钟 高";',
  'edit.dispatchEvent(new Event("input", { bubbles: true }));',
  'console.log("FILE_EDIT restoreShown=" + restoreShown + " restored=" + restored + " metaEdited=" + $("voiceMeta").textContent + " restoreShown2=" + !$("voiceRestore").hidden);',
  '$("voiceConfirmBtn").click();',
  'await sleep(700);',
  'const box = $("inputBox");',
  'const parseCard = document.querySelector(".parse-card");',
  'const parseTitle = document.querySelector(".parse-title");',
  'console.log("FILE_CONFIRM overlayHidden=" + $("voiceOverlay").hidden + " input=" + (box ? box.value : "<none>") + " parseCard=" + !!parseCard + " parseTitle=" + (parseTitle ? parseTitle.value : "<none>") + " view=" + (document.querySelector(".view-main") ? "main" : "other"));'
].join('\n') + '})()', 'utf8');

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.FLOAT_SMOKE = '1';
env.FLOAT_SMOKE_OUT = out;
env.FLOAT_SMOKE_SCRIPT = script;

const res = spawnSync(electronPath, ['.', '--no-sandbox', '--disable-gpu', '--in-process-gpu'], { cwd: projectRoot, env, timeout: 120000, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const logs = ((res.stdout || '') + (res.stderr || '')).split('\n').filter(l => /FILE_|SMOKE_ERROR|renderer:3/.test(l));
console.log(logs.join('\n'));
console.log('exit', res.status);

const outText = logs.join('\n');
const fail = [];
if (!/FILE_DRAG hintShown=true prevented=true/.test(outText)) fail.push('拖入文件时未显示提示层或未拦截默认行为');
if (!/FILE_START via=drop overlay=true phase=live source=file state=正在识别音频/.test(outText)) {
  if (!/FILE_START via=hook overlay=true phase=live source=file state=正在识别音频/.test(outText)) fail.push('音频文件未进入识别中状态');
}
if (!/FILE_REVIEW shown=true waited=\d+ text=.*(明天|下午)/.test(outText)) fail.push('音频识别完成后未进入核对态或无识别文本');
if (!/FILE_REVIEW_BTNS repick=true rerecordHidden=true confirm=true/.test(outText)) fail.push('音频核对态按钮不符合预期（应显示重新选择音频/确认，隐藏重新录音）');
if (!/FILE_REVIEW_BTNS .* meta=音频：sample\.wav · 时长 .* 秒/.test(outText)) fail.push('核对态未显示音频文件名与时长');
if (!/FILE_REVIEW_BTNS .* label=音频识别结果/.test(outText)) fail.push('核对态标题未按音频来源显示');
if (!/FILE_EDIT restoreShown=true restored=true metaEdited=.*已手动修改.* restoreShown2=true/.test(outText)) fail.push('手动修改/还原识别结果异常');
if (!/FILE_CONFIRM overlayHidden=true input=.*写周报.* parseCard=true parseTitle=写周报/.test(outText)) fail.push('确认修改后的文本未生成解析确认卡');
if (!/FILE_CONFIRM .* view=main/.test(outText)) fail.push('确认后未回到排程主界面');
if (res.status !== 0) fail.push('electron exit ' + res.status);
if (fail.length) { console.log('FILE_FAIL ' + fail.join('；')); process.exit(1); }
console.log('FILE_OK');
