/*
 * 界面冒烟测试：启动 Electron，按脚本驱动界面并截图到系统临时目录（不写入项目目录）
 * 运行：node test/smoke.js
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const electronPath = require('electron');
const projectRoot = path.join(__dirname, '..');
const shotDir = path.join(os.tmpdir(), 'float-scheduler-shots');
const smokeData = path.join(os.tmpdir(), 'float-scheduler-smoke', 'float-scheduler-data.json');
const scriptDir = path.join(os.tmpdir(), 'float-scheduler-scripts');
fs.mkdirSync(shotDir, { recursive: true });
fs.mkdirSync(scriptDir, { recursive: true });

// 可选：SMOKE_ONLY=aa,ab 只跑指定组（调试用；不设置时跑全部）
const smokeOnly = (process.env.SMOKE_ONLY || '').split(',').map(s => s.trim()).filter(Boolean);
function run(name, script1, script2) {
  if (smokeOnly.length && smokeOnly.indexOf(name) < 0) return;
  // 每次运行使用干净数据，保证可重复
  try { fs.unlinkSync(smokeData); } catch (_) {}
  const out = path.join(shotDir, name);
  const s1 = path.join(scriptDir, name + '.1.js');
  const s2 = path.join(scriptDir, name + '.2.js');
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  env.FLOAT_SMOKE = '1';
  env.FLOAT_SMOKE_OUT = out;
  if (script1) { fs.writeFileSync(s1, script1, 'utf8'); env.FLOAT_SMOKE_SCRIPT = s1; }
  if (script2) { fs.writeFileSync(s2, script2, 'utf8'); env.FLOAT_SMOKE_SCRIPT2 = s2; }

  // 无头/受限会话里 GPU 进程可能无法创建缓存目录，使用进程内软件渲染保证冒烟可启动
  const res = spawnSync(electronPath, ['.', '--no-sandbox', '--disable-gpu', '--in-process-gpu'], { cwd: projectRoot, env, timeout: 90000, encoding: 'utf8' });
  const logs = ((res.stdout || '') + (res.stderr || '')).trim();
  console.log('\n=== ' + name + ' (exit ' + res.status + ') ===');
  if (logs) console.log(logs.split('\n').filter(l => l.trim()).slice(-14).join('\n'));
  if (res.status !== 0) process.exitCode = 1;
}

const sleepPre = 'const sleep=ms=>new Promise(r=>setTimeout(r,ms));';
const wrap = (body) => `(async()=>{ ${sleepPre} ${body} })()`;

// A：初始主界面 → 对话生成待确认方案 → 应用到时间轴
run('a',
  wrap(`document.querySelector('[data-tab="chat"]').click(); await sleep(150); document.querySelectorAll('.chip')[0].click(); await sleep(250);`),
  wrap(`document.querySelector('[data-action="apply-plan"]').click(); await sleep(200); document.querySelector('[data-tab="main"]').click(); await sleep(200);`)
);

// B：设置页
run('b', wrap(`document.querySelector('[data-tab="settings"]').click(); await sleep(200);`));

// C：输入多条待办 → 生成排程（解析确认卡）→ 确认入库
run('c',
  wrap(`
    const ta=document.getElementById('inputBox'); ta.value='明天 15:00 前 提交设计评审 1.5小时 高\\n整理需求清单 45分钟 中\\n阅读技术文章 半小时 低';
    ta.dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('[data-action="generate"]').click();
    await sleep(250);
  `),
  wrap(`document.querySelector('[data-action="parse-confirm"]').click(); await sleep(250);`)
);

// D：收起为悬浮卡片
run('d', wrap(`document.querySelector('[data-action="collapse"]').click(); await sleep(400);`));

// E：吸附到屏幕边缘细条
run('e', wrap(`document.querySelector('[data-tab="settings"]').click(); await sleep(120); document.querySelector('[data-action="snap-rail"]').click(); await sleep(400);`));

// F：留出专注 → 应用 → 撤销
run('f',
  wrap(`document.querySelector('[data-tab="chat"]').click(); await sleep(120); document.querySelectorAll('.chip')[3].click(); await sleep(250); document.querySelector('[data-action="apply-plan"]').click(); await sleep(250);`),
  wrap(`document.querySelector('[data-action="undo"]').click(); await sleep(250); document.querySelector('[data-tab="main"]').click(); await sleep(150);`)
);

// G：状态自检（快捷键 / 排程数据 / 设置修改）
run('g', wrap(`
  const st = await window.api.getState();
  console.log('STATE ' + JSON.stringify(st));
  const title = document.querySelector('.section-head h2') ? document.querySelector('.section-head h2').textContent : '';
  const rows = document.querySelectorAll('.trow').length;
  console.log('UI ' + JSON.stringify({ title, rows, tasks: document.querySelectorAll('.trow .done-check').length }));
`));

// H：对话产生待确认方案后回到主界面，验证待确认横幅 + 受影响任务高亮
run('h', wrap(`
  document.querySelector('[data-tab="chat"]').click(); await sleep(120);
  document.querySelectorAll('.chip')[0].click(); await sleep(200);
  document.querySelector('[data-tab="main"]').click(); await sleep(200);
`));

// I：设置页修改下班时间，验证校验、重排与提示
run('i', wrap(`
  document.querySelector('[data-tab="settings"]').click(); await sleep(150);
  const input = document.querySelector('[data-setting="workEnd"]');
  input.value = '17:00';
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(250);
  document.querySelector('[data-tab="main"]').click(); await sleep(150);
  console.log('AFTER_SETTING tasks=' + document.querySelectorAll('.trow').length);
`));

// J：多轮澄清（先说事、再补时间）→ 应用 → 时间轴上移除固定日程
run('j', wrap(`
  document.querySelector('[data-tab="chat"]').click(); await sleep(150);
  document.getElementById('chatInput').value = '临时周四要见客户';
  document.querySelector('[data-action="chat-send"]').click(); await sleep(280);
  const askShown = document.querySelectorAll('.msg.ai').length;
  document.getElementById('chatInput').value = '下午2点到3点半';
  document.querySelector('[data-action="chat-send"]').click(); await sleep(320);
  console.log('ASK_FLOW aiMsgs=' + askShown + ' plans=' + document.querySelectorAll('.plan-card').length + ' applyBtn=' + !!document.querySelector('[data-action="apply-plan"]'));
  const ap = document.querySelector('[data-action="apply-plan"]');
  if (ap) { ap.click(); await sleep(280); }
  document.querySelector('[data-tab="main"]').click(); await sleep(220);
  const del = document.querySelector('[data-action="remove-slot"][data-kind="event"]');
  console.log('SLOT_DEL exists=' + !!del + ' events=' + document.querySelectorAll('.trow.event').length);
  if (del) { del.click(); await sleep(260); }
  console.log('AFTER events=' + document.querySelectorAll('.trow.event').length);
`));

// K：设置页开启「周末不排程」→ 立即重排，时间轴出现周末休息行
run('k', wrap(`
  document.querySelector('[data-tab="settings"]').click(); await sleep(180);
  const sw = document.querySelector('[data-setting="skipWeekends"]');
  console.log('WEEKEND_SWITCH exists=' + !!sw + ' checked=' + (sw && sw.checked));
  if (sw) { sw.checked = true; sw.dispatchEvent(new Event('change', { bubbles: true })); }
  await sleep(260);
  document.querySelector('[data-tab="main"]').click(); await sleep(200);
  console.log('WEEKEND_UI restRows=' + document.querySelectorAll('.trow.rest').length + ' secSub=' + (document.querySelector('.sec-sub') ? document.querySelector('.sec-sub').textContent : ''));
`));

// L：设置页语音卡 + 检测按钮 → 显示离线识别引擎状态
run('l', wrap(`
  document.querySelector('[data-tab="settings"]').click(); await sleep(200);
  const cardText = document.body.innerText;
  console.log('VOICE_CARD hasVoice=' + /语音录入/.test(cardText) + ' hasCheckBtn=' + !!document.querySelector('[data-action="voice-check"]'));
  document.querySelector('[data-action="voice-check"]').click(); await sleep(1300);
  const m = document.body.innerText.indexOf('识别引擎');
  console.log('VOICE_CHECK status=' + (m >= 0 ? document.body.innerText.slice(m, m + 40) : 'none'));
`));

// M：无麦克风环境下点语音按钮 → 给出明确错误提示，不崩溃、不卡死
run('m', wrap(`
  document.querySelector('[data-action="voice-start"]').click(); await sleep(1400);
  const ov = document.getElementById('voiceOverlay');
  const toast = document.getElementById('toast');
  console.log('VOICE_NOMIC overlayHidden=' + (ov ? ov.hidden : 'no-el') + ' toast=' + (toast ? toast.textContent : '') + ' hasApi=' + (window.api && !!window.api.voiceStatus));
`));

// N：默认重要程度设置 → 设置页改「低」同步到录入区 → 录入区改「高」被记住并持久化
run('n', wrap(`
  document.querySelector('[data-tab="settings"]').click(); await sleep(160);
  const row = Array.from(document.querySelectorAll('.set-row')).find(r => r.textContent.includes('默认重要程度')) || document.querySelector('.set-row');
  const defActive = row ? row.querySelector('.seg.active') : null;
  console.log('IMP_SETTING initial=' + (defActive && defActive.dataset.imp) + ' hasRow=' + !!row);
  if (row) row.querySelector('[data-action="set-imp"][data-imp="low"]').click();
  await sleep(150);
  document.querySelector('[data-tab="main"]').click(); await sleep(160);
  const mainActive = document.querySelector('.input-card .seg.active');
  console.log('IMP_INPUT afterSettingLow=' + (mainActive && mainActive.dataset.imp));
  document.querySelector('.input-card [data-action="set-imp"][data-imp="high"]').click(); await sleep(330);
  const data = await window.api.loadData();
  const active2 = document.querySelector('.input-card .seg.active');
  console.log('IMP_REMEMBERED persisted=' + (data && data.settings && data.settings.defaultImportance) + ' active=' + (active2 && active2.dataset.imp));
`));

// O：任务编辑弹窗 → 改标题/时长/重要度 + 手动固定时段 → 保存并重排 → 再打开删除
run('o', wrap(`
  document.querySelector('[data-action="edit-task"]').click(); await sleep(160);
  const modal = document.getElementById('editModal');
  console.log('EDIT_OPEN shown=' + (modal && !modal.hidden) + ' title=' + (document.getElementById('editTitle') ? document.getElementById('editTitle').value : ''));
  const title = document.getElementById('editTitle'); title.value = '回复客户邮件（已编辑）'; title.dispatchEvent(new Event('input', { bubbles: true }));
  const est = document.getElementById('editEst'); est.value = '45'; est.dispatchEvent(new Event('input', { bubbles: true }));
  modal.querySelector('[data-action="edit-imp"][data-imp="low"]').click(); await sleep(90);
  const cb = document.getElementById('editLockEnabled'); cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); await sleep(90);
  const d = new Date(); d.setDate(d.getDate() + 1);
  const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const ld = document.getElementById('editLockDate'); ld.value = key; ld.dispatchEvent(new Event('input', { bubbles: true }));
  const ls = document.getElementById('editLockStart'); ls.value = '15:00'; ls.dispatchEvent(new Event('input', { bubbles: true }));
  const le = document.getElementById('editLockEnd'); le.value = '15:45'; le.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-action="edit-save"]').click(); await sleep(360);
  const rows = Array.from(document.querySelectorAll('.trow'));
  const row = rows.find(r => r.textContent.includes('已编辑'));
  const data = await window.api.loadData();
  const t = data && data.tasks ? data.tasks.find(x => x.title.includes('已编辑')) : null;
  console.log('EDIT_SAVED modalHidden=' + document.getElementById('editModal').hidden + ' rowFound=' + !!row + ' lockTags=' + document.querySelectorAll('.tag-lock').length + ' data=' + JSON.stringify(t && { imp: t.importance, est: t.estMin, lock: t.lock }));
  if (row) { row.querySelector('[data-action="edit-task"]').click(); await sleep(140); }
  window.confirm = () => true;
  const del = document.querySelector('[data-action="edit-delete"]');
  if (del) { del.click(); await sleep(320); }
  const data2 = await window.api.loadData();
  console.log('EDIT_DELETED modalHidden=' + document.getElementById('editModal').hidden + ' stillThere=' + !!(data2 && data2.tasks && data2.tasks.some(x => x.title.includes('已编辑'))));
`));

// P：对话输入栏语音按钮存在，点击后进入录音准备/无麦提示，不崩溃
run('p', wrap(`
  document.querySelector('[data-tab="chat"]').click(); await sleep(160);
  const mic = document.querySelector('.chat-mic');
  console.log('CHAT_MIC exists=' + !!mic + ' action=' + (mic && mic.dataset.action));
  if (mic) { mic.click(); await sleep(700); }
  const ov = document.getElementById('voiceOverlay');
  const toastEl = document.getElementById('toast');
  const vt = document.getElementById('voiceText');
  console.log('CHAT_MIC clicked overlayHidden=' + (ov ? ov.hidden : 'no-el') + ' toast=' + (toastEl ? toastEl.textContent : '') + ' view=' + (document.querySelector('.chat-view') ? 'chat' : 'other'));
  console.log('CHAT_MIC placeholder=' + (vt ? vt.textContent.slice(0, 14) : '') + ' chatContext=' + /调整需求/.test(vt ? vt.textContent : '') + ' overlayShown=' + (ov ? !ov.hidden : false));
  const cancelBtn = document.querySelector('[data-action="voice-cancel"]');
  if (ov && !ov.hidden && cancelBtn) { cancelBtn.click(); await sleep(120); }
`));

// Q：音频导入入口与拖入提示层（录入区音频按钮 / 设置页导入按钮 / 拖入非音频文件提示）
run('q', wrap(`
  document.querySelector('[data-tab="main"]').click(); await sleep(220);
  const importBtn = document.querySelector('.input-actions [data-action="voice-import"]');
  const settingsImport = document.querySelectorAll('[data-action="voice-import"]').length;
  console.log('AUDIO_UI inputBtn=' + !!importBtn + ' importBtns=' + settingsImport + ' fileInput=' + !!document.getElementById('voiceFileInput') + ' dropHint=' + !!document.getElementById('dropHint'));
  console.log('AUDIO_UI overlayHidden=' + document.getElementById('voiceOverlay').hidden + ' reviewHidden=' + document.getElementById('voiceReview').hidden + ' rerecordHidden=' + document.getElementById('voiceRerecordBtn').hidden + ' repickHidden=' + document.getElementById('voiceRepickBtn').hidden);
  try {
    const dt = new DataTransfer();
    dt.items.add(new File(['hello'], 'note.txt', { type: 'text/plain' }));
    window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    await sleep(220);
    console.log('AUDIO_UI nonAudioToast=' + document.getElementById('toast').textContent + ' overlayStillHidden=' + document.getElementById('voiceOverlay').hidden);
  } catch (e) { console.log('AUDIO_UI dropErr=' + e.message); }
`));

// R：提醒与专注设置（到点提醒 / 截止提醒 / 语音停顿自动结束）+ 到点与截止提醒触发、去重、持久化
run('r', wrap(`
  document.querySelector('[data-tab="settings"]').click(); await sleep(200);
  const txt = document.body.innerText;
  const rs = document.querySelector('[data-setting="remindStart"]');
  const rd = document.querySelector('[data-setting="remindDeadlineMin"]');
  const va = document.querySelector('[data-setting="voiceAutoStop"]');
  console.log('REMIND_SETTINGS hasCard=' + /提醒与专注/.test(txt) + ' startOn=' + (rs && rs.checked) + ' deadline=' + (rd && rd.value) + ' voiceAutoStop=' + (va && va.checked));
  if (rd) { rd.value = '15'; rd.dispatchEvent(new Event('change', { bubbles: true })); }
  await sleep(380);
  const d1 = await window.api.loadData();
  console.log('REMIND_SETTINGS deadlinePersisted=' + (d1 && d1.settings && d1.settings.remindDeadlineMin));
  const rs2 = document.querySelector('[data-setting="remindStart"]');
  if (rs2) { rs2.checked = false; rs2.dispatchEvent(new Event('change', { bubbles: true })); }
  await sleep(380);
  const d2 = await window.api.loadData();
  console.log('REMIND_SETTINGS startOffPersisted=' + (d2 && d2.settings && d2.settings.remindStart === false));
  const rs3 = document.querySelector('[data-setting="remindStart"]');
  if (rs3) { rs3.checked = true; rs3.dispatchEvent(new Event('change', { bubbles: true })); }
  await sleep(380);
  document.querySelector('[data-tab="main"]').click(); await sleep(180);
  const ctx = window.__getReminderContext();
  const ids = Object.keys(ctx.schedule.placements || {});
  const id = ids[0];
  const p = ctx.schedule.placements[id];
  const startMs = Date.parse(p.start);
  window.__notifications = [];
  const r1 = window.__checkReminders(startMs + 2000);
  const lastN = window.__notifications[window.__notifications.length - 1];
  console.log('REMIND_TASK n=' + r1.length + ' kind=' + (r1[0] && r1[0].kind) + ' title=' + (r1[0] && r1[0].title) + ' toast=' + document.getElementById('toast').textContent.slice(0, 24) + ' pushed=' + (lastN ? lastN.title : 'none'));
  const r2 = window.__checkReminders(startMs + 3000);
  console.log('REMIND_DEDUPE n=' + r2.length);
  const dlTask = ctx.tasks.find(x => x.deadline && !x.done);
  const dMs = Date.parse(dlTask.deadline);
  const r3 = window.__checkReminders(dMs - 10 * 60000);
  console.log('REMIND_DEADLINE n=' + r3.length + ' kind=' + (r3[0] && r3[0].kind) + ' body=' + (r3[0] && r3[0].body) + ' hit=' + r3.some(x => x.kind === 'deadline-soon' && x.taskId === dlTask.id));
  const r4 = window.__checkReminders(dMs + 1000);
  console.log('REMIND_DEADLINE_AT n=' + r4.length + ' hit=' + r4.some(x => x.kind === 'deadline-now' && x.taskId === dlTask.id));
  await sleep(320);
  const d3 = await window.api.loadData();
  console.log('REMIND_LOG keys=' + Object.keys((d3 && d3.reminderLog) || {}).length + ' savedDeadline=' + (d3 && d3.settings && d3.settings.remindDeadlineMin));
`));

// S：专注计时（任务行时钟按钮 → 收起为卡片倒计时 → 暂停/继续 → 结束保留任务 → 再开始并完成任务）
run('s', wrap(`
  const fbtn = document.querySelector('.trow .task-focus');
  console.log('FOCUS_BTN exists=' + !!fbtn + ' rows=' + document.querySelectorAll('.trow').length);
  if (!fbtn) return;
  fbtn.click(); await sleep(800);
  const t1 = document.getElementById('focusTime') ? document.getElementById('focusTime').textContent : '';
  const d1 = await window.api.loadData();
  console.log('FOCUS_START mode=' + document.body.dataset.mode + ' time=' + t1 + ' state=' + ((document.querySelector('#card .card-state') || {}).textContent || '') + ' task=' + ((document.querySelector('#card .card-task') || {}).textContent || '') + ' saved=' + !!(d1 && d1.focus && d1.focus.taskId) + ' expandedHidden=' + (getComputedStyle(document.getElementById('panel')).display === 'none'));
  document.querySelector('[data-action="focus-toggle"]').click(); await sleep(320);
  console.log('FOCUS_PAUSE state=' + ((document.querySelector('#card .card-state') || {}).textContent || '') + ' btn=' + ((document.querySelector('[data-action="focus-toggle"]') || {}).textContent || '') + ' pausedSaved=' + !!(await window.api.loadData()).focus.pausedAt);
  document.querySelector('[data-action="focus-toggle"]').click(); await sleep(1300);
  const t2 = document.getElementById('focusTime') ? document.getElementById('focusTime').textContent : '';
  console.log('FOCUS_RESUME state=' + ((document.querySelector('#card .card-state') || {}).textContent || '') + ' tickChanged=' + (t2 !== t1) + ' time=' + t2);
  // 结束专注：任务保留（不计完成），卡片回到普通视图
  document.querySelector('[data-action="focus-exit"]').click(); await sleep(380);
  const d2 = await window.api.loadData();
  console.log('FOCUS_EXIT focusCleared=' + (!d2.focus) + ' cardNormal=' + (!document.getElementById('focusTime')) + ' undone=' + d2.tasks.filter(x => !x.done).length);
  // 展开面板 → 重新开始专注 → 点「完成任务」
  document.querySelector('[data-action="card-expand"]').click(); await sleep(700);
  const fbtn2 = document.querySelector('.trow .task-focus');
  if (fbtn2) { fbtn2.click(); await sleep(800); }
  const focusTitle = ((document.querySelector('#card .card-task') || {}).textContent || '');
  document.querySelector('[data-action="focus-complete"]').click(); await sleep(420);
  const d3 = await window.api.loadData();
  const doneT = d3.tasks.find(x => x.title === focusTitle);
  console.log('FOCUS_COMPLETE title=' + focusTitle + ' doneSaved=' + !!(doneT && doneT.done) + ' focusCleared=' + (!d3.focus) + ' mode=' + document.body.dataset.mode + ' cardBack=' + (!!document.querySelector('#card .card-top') && !document.getElementById('focusTime')));
`));

// T：截止日期展示 + 无法在截止前排入的风险提醒 + 手动延后（超截止提醒 / 正常延后落盘）+ AI 方案风险卡
run('t', wrap(`
  // 1) 任务行截止标签 + 点击打开编辑弹窗
  const chip = document.querySelector('.trow .ddl-chip');
  console.log('DDL_CHIP exists=' + !!chip + ' text=' + (chip ? chip.textContent : ''));
  if (chip) { chip.click(); await sleep(180); }
  const modal = document.getElementById('editModal');
  const dl = document.getElementById('editDeadline');
  console.log('DDL_EDIT open=' + (modal && !modal.hidden) + ' hasDeadline=' + !!(dl && dl.value));
  const cancel = modal && modal.querySelector('[data-action="edit-cancel"]');
  if (cancel) { cancel.click(); await sleep(120); }

  // 2) 录入一个 30 分钟后截止、需 3 小时的任务 → 无法在截止前排入
  const now = new Date();
  const dms = new Date(now.getTime() + 30 * 60000);
  const dayWord = dms.getDate() === now.getDate() ? '今天' : '明天';
  const hh = String(dms.getHours()).padStart(2, '0') + ':' + String(dms.getMinutes()).padStart(2, '0');
  const box = document.getElementById('inputBox');
  box.value = dayWord + ' ' + hh + ' 前 紧急交付方案 3h 高';
  box.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-action="generate"]').click(); await sleep(260);
  const confirmBtn = document.querySelector('[data-action="parse-confirm"]');
  console.log('PARSE_SHOW hasConfirm=' + !!confirmBtn);
  if (confirmBtn) { confirmBtn.click(); await sleep(360); }
  const overload = document.querySelector('.overload');
  console.log('RISK_PANEL shown=' + !!overload + ' text=' + (overload ? overload.textContent.slice(0, 90) : ''));
  const newTask = Array.from(document.querySelectorAll('.trow')).find(r => r.textContent.includes('紧急交付方案'));
  const riskActs = document.querySelectorAll('.overload-item .risk-act').length;
  console.log('RISK_TASK rowForUnplaced=' + !!newTask + ' riskActions=' + riskActs + ' hasEdit=' + !!document.querySelector('.overload-item [data-action="edit-task"]') + ' toast=' + document.getElementById('toast').textContent.slice(0, 56));

  // 3) 手动延后：示例任务「回复客户邮件」改到明天 11:45（30 分钟，截止 12:00）→ 弹窗内出现超截止提醒
  const row = Array.from(document.querySelectorAll('.trow')).find(r => r.textContent.includes('回复客户邮件'));
  const dbtn = row ? row.querySelector('[data-action="task-delay"]') : null;
  console.log('DELAY_BTN exists=' + !!dbtn);
  if (!dbtn) return;
  dbtn.click(); await sleep(220);
  const dm = document.getElementById('delayModal');
  const startInput = document.getElementById('delayStart');
  console.log('DELAY_OPEN shown=' + !!(dm && !dm.hidden) + ' hasInput=' + !!startInput + ' preview=' + (document.querySelector('.delay-preview') ? document.querySelector('.delay-preview').textContent : ''));
  if (!startInput) return;
  const tm = new Date(); tm.setDate(tm.getDate() + 1);
  const key = tm.getFullYear() + '-' + String(tm.getMonth() + 1).padStart(2, '0') + '-' + String(tm.getDate()).padStart(2, '0');
  startInput.value = key + 'T11:45';
  startInput.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(220);
  const warnBox = document.querySelector('.delay-warn');
  const confirmDelayBtn = document.querySelector('[data-action="delay-confirm"]');
  console.log('DELAY_WARN shown=' + !!warnBox + ' text=' + (warnBox ? warnBox.textContent.slice(0, 120) : '') + ' btn=' + (confirmDelayBtn ? confirmDelayBtn.textContent : ''));

  // 4) 改到明天 09:00 → 提醒消失；确认后保存为固定时段
  const inp2 = document.getElementById('delayStart');
  inp2.value = key + 'T09:00';
  inp2.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(220);
  console.log('DELAY_OK noWarn=' + !document.querySelector('.delay-warn') + ' okBox=' + (document.querySelector('.delay-ok') ? document.querySelector('.delay-ok').textContent : '') + ' btn=' + (document.querySelector('[data-action="delay-confirm"]') || {}).textContent);
  const okBtn = document.querySelector('[data-action="delay-confirm"]');
  if (okBtn) { okBtn.click(); await sleep(360); }
  const data = await window.api.loadData();
  const delayed = data && data.tasks ? data.tasks.find(x => x.title.includes('回复客户邮件')) : null;
  console.log('DELAY_SAVED modalHidden=' + document.getElementById('delayModal').hidden + ' lock=' + JSON.stringify(delayed && delayed.lock) + ' toast=' + document.getElementById('toast').textContent.slice(0, 64));

  // 5) 临时有事：AI 方案卡带风险提醒（包含此前排不下的任务）
  document.querySelector('[data-tab="chat"]').click(); await sleep(180);
  const ci = document.getElementById('chatInput'); ci.value = '临时今天9:00-23:59见客户，帮我重排';
  document.querySelector('[data-action="chat-send"]').click(); await sleep(380);
  const pr = document.querySelector('.plan-risks');
  console.log('CHAT_RISK plan=' + document.querySelectorAll('.plan-card').length + ' risksShown=' + !!pr + ' text=' + (pr ? pr.textContent.slice(0, 80) : ''));
`));

// U：时间轴拖拽改期（拖拽把手 / 实时预览 / 无风险松手落盘 / 有风险进确认弹窗 / Esc 取消）
run('u', wrap(`
  const fire = (elm, type, x, y) => {
    const Ev = window.PointerEvent || window.MouseEvent;
    elm.dispatchEvent(new Ev(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: y }));
  };
  const handles = document.querySelectorAll('.trow.draggable-task .task-drag');
  console.log('DRAG_HANDLE count=' + handles.length + ' ghost=' + !!document.getElementById('dragGhost') + ' hint=' + document.querySelector('.foot-hint').textContent.slice(0, 30));
  const row = Array.from(document.querySelectorAll('.trow.draggable-task')).find(r => r.textContent.includes('整理本周会议纪要'));
  if (!row) return;
  const handle = row.querySelector('.task-drag');
  const hr = handle.getBoundingClientRect();
  const x0 = hr.left + hr.width / 2, y0 = hr.top + hr.height / 2;

  // 1) 按住并拖到另一个日期分组，扫描 Y 找到一个无风险时段
  fire(handle, 'pointerdown', x0, y0);
  const groups = Array.from(document.querySelectorAll('.day-group[data-date]'));
  const targetGroup = groups[1] || groups[0];
  const gr = targetGroup.getBoundingClientRect();
  let found = null;
  for (let y = gr.top + 24; y < gr.bottom - 4; y += 8) {
    fire(window, 'pointermove', x0 + 10, y);
    const st = window.__dragState();
    if (st && st.active && st.target && st.ok && st.warnings.length === 0) { found = { y, st }; break; }
  }
  const slot = document.getElementById('dragSlot');
  console.log('DRAG_PREVIEW active=' + !!(window.__dragState() && window.__dragState().active) + ' slot=' + (slot ? slot.textContent : '') + ' ghost=' + (document.getElementById('dragGhost').hidden ? 'hidden' : 'shown') + ' foundClean=' + !!found);
  if (!found) { fire(window, 'pointerup', x0 + 10, gr.top + 24); return; }

  // 2) 松手 → 无风险直接写 lock 并落盘
  fire(window, 'pointerup', x0 + 10, found.y);
  await sleep(360);
  const data = await window.api.loadData();
  const moved = data.tasks.find(t => t.title === '整理本周会议纪要');
  console.log('DRAG_SAVED lock=' + JSON.stringify(moved && moved.lock) + ' toast=' + document.getElementById('toast').textContent.slice(0, 70) + ' slotGone=' + !document.getElementById('dragSlot'));

  // 3) 再拖带截止时间的任务到截止日之后的分组 → 必然带风险提醒；松手进入确认弹窗后可取消
  const row2 = Array.from(document.querySelectorAll('.trow.draggable-task')).find(r => r.textContent.includes('回复客户邮件'));
  const h2 = row2 && row2.querySelector('.task-drag');
  if (h2) {
    const r2 = h2.getBoundingClientRect();
    const x2 = r2.left + r2.width / 2, y2 = r2.top + r2.height / 2;
    const allGroups = Array.from(document.querySelectorAll('.day-group[data-date]'));
    const lastGroup = allGroups[allGroups.length - 1];
    fire(h2, 'pointerdown', x2, y2);
    const tr = lastGroup.getBoundingClientRect();
    let risky = null;
    for (let y = tr.top + 20; y < tr.bottom - 4; y += 8) {
      fire(window, 'pointermove', x2 + 10, y);
      const st = window.__dragState();
      if (st && st.active && st.ok && st.warnings.length > 0) { risky = { y, n: st.warnings.length }; break; }
    }
    console.log('DRAG_RISK preview=' + (risky ? ('warnings=' + risky.n + ' slot=' + document.getElementById('dragSlot').textContent) : 'none'));
    if (risky) {
      fire(window, 'pointerup', x2 + 10, risky.y);
      await sleep(280);
      const dm = document.getElementById('delayModal');
      console.log('DRAG_CONFIRM open=' + (dm && !dm.hidden) + ' warn=' + !!document.querySelector('.delay-warn') + ' start=' + (document.getElementById('delayStart') || {}).value);
      const okBtn = dm && dm.querySelector('[data-action="delay-confirm"]');
      if (okBtn) okBtn.click();
      await sleep(360);
      const d2 = await window.api.loadData();
      const mail = d2.tasks.find(t => t.title === '回复客户邮件');
      console.log('DRAG_CONFIRM_SAVED modalHidden=' + document.getElementById('delayModal').hidden + ' lock=' + JSON.stringify(mail && mail.lock) + ' toast=' + document.getElementById('toast').textContent.slice(0, 60));
    } else {
      fire(window, 'pointercancel', x2 + 10, tr.top + 20);
    }
  }
  // 4) Esc 取消拖拽：不改动数据
  const row3 = Array.from(document.querySelectorAll('.trow.draggable-task')).find(r => r.textContent.includes('整理本周会议纪要'));
  const h3 = row3 && row3.querySelector('.task-drag');
  if (h3) {
    const r3 = h3.getBoundingClientRect();
    fire(h3, 'pointerdown', r3.left + 5, r3.top + 8);
    fire(window, 'pointermove', r3.left + 15, r3.top + 60);
    const before = window.__dragState();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    console.log('DRAG_ESC wasActive=' + !!(before && before.active) + ' cleared=' + (window.__dragState() === null));
  }
`));

// V：生成排程确认卡（今天最多做多久 / 做多久 / 高优完成时间建议 / 预演）→ 确认落盘 → 设置页调整 → 高优不设时间不阻断
run('v', wrap(`
  const todayKey = (() => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();
  const ta = document.getElementById('inputBox');
  ta.value = '写周报 2h 高\\n回客户邮件 30分钟 中\\n整理桌面 1h 低';
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-action="generate"]').click();
  await sleep(280);
  const card0 = document.querySelector('.parse-card');
  const st0 = window.__parseState();
  console.log('PARSE_CARD budgetChips=' + (card0 ? card0.querySelectorAll('[data-action="parse-budget"]').length : 0) +
    ' durRows=' + (card0 ? card0.querySelectorAll('.parse-durs').length : 0) +
    ' ddlRows=' + (card0 ? card0.querySelectorAll('.parse-ddl').length : 0) +
    ' suggest=' + (card0 && card0.querySelector('[data-action="parse-ddl-adopt"]') ? 'yes' : 'no') +
    ' hints=' + Array.from(document.querySelectorAll('.parse-imp-hint')).map(x => x.textContent).join(' / ') +
    ' summary=' + (card0 && card0.querySelector('.parse-summary') ? card0.querySelector('.parse-summary').textContent : ''));

  // 1) 第一项「做多久」从 2h 改成 1 小时
  const dur60 = document.querySelectorAll('.parse-item')[0].querySelector('[data-action="parse-dur"][data-min="60"]');
  dur60.click(); await sleep(170);
  const st1 = window.__parseState();
  console.log('DUR_PICK est=' + st1.parsed[0].estMin + ' on=' + Array.from(document.querySelectorAll('.parse-item')[0].querySelectorAll('[data-action="parse-dur"].on')).map(x => x.textContent).join(','));

  // 2) 今天最多做 1 小时 → 今天排入不超过 60 分钟，其余顺延
  document.querySelector('.parse-card [data-action="parse-budget"][data-min="60"]').click();
  await sleep(170);
  const st2 = window.__parseState();
  const todayMin = (st2.days.find(d => d.dayKey === todayKey) || { min: 0 }).min;
  const otherCount = st2.days.filter(d => d.dayKey !== todayKey).reduce((s, d) => s + d.count, 0);
  console.log('BUDGET_PICK budget=' + st2.budget + ' todayMin=' + todayMin + ' otherCount=' + otherCount +
    ' on=' + Array.from(document.querySelectorAll('.parse-budget .pchip.on')).map(x => x.textContent).join(',') +
    ' summary=' + document.querySelector('.parse-summary').textContent);
  document.querySelector('.parse-card').scrollIntoView({ block: 'start' });
  await sleep(60);

  // 3) 高优采用「建议完成时间」
  const sug = document.querySelector('[data-action="parse-ddl-adopt"]');
  console.log('SUGGEST text=' + (sug ? sug.textContent : 'none') + ' hasAt=' + !!(sug && sug.dataset.at));
  if (sug) { sug.click(); await sleep(170); }
  const st3 = window.__parseState();
  console.log('ADOPT deadline=' + (st3.parsed[0].deadline ? 'set' : 'null') + ' day=' + st3.items[0].dayKey +
    ' unplaced=' + st3.items[0].unplaced + ' prev=' + document.querySelector('.parse-item .parse-prev').textContent);

  // 4) 确认加入并排程
  document.querySelector('[data-action="parse-confirm"]').click();
  await sleep(330);
  const d1 = await window.api.loadData();
  const weekly = d1.tasks.find(t => t.title === '写周报');
  const todayMeta = document.querySelector('.day-group.is-today .day-meta');
  console.log('PARSE_SAVED est=' + (weekly && weekly.estMin) + ' deadline=' + (weekly && weekly.deadline ? 'set' : 'null') +
    ' budget=' + JSON.stringify(d1.settings.todayBudget) + ' todayMeta=' + (todayMeta ? todayMeta.textContent : '') +
    ' toast=' + document.getElementById('toast').textContent.slice(0, 96));

  // 5) 设置页：今日上限行 + 改回不限
  document.querySelector('[data-tab="settings"]').click(); await sleep(210);
  const row = Array.from(document.querySelectorAll('.set-row')).find(r => r.textContent.includes('今天最多做多久'));
  console.log('SET_BUDGET_ROW exists=' + !!row + ' on=' + (row ? Array.from(row.querySelectorAll('.pchip.on')).map(x => x.textContent).join(',') : ''));
  const freeChip = row && row.querySelector('[data-action="set-today-budget"][data-min="0"]');
  if (freeChip) { freeChip.click(); await sleep(270); }
  const d2 = await window.api.loadData();
  console.log('SET_BUDGET_CLEAR maxMin=' + (d2.settings.todayBudget && d2.settings.todayBudget.maxMin) + ' toast=' + document.getElementById('toast').textContent.slice(0, 64));

  // 6) 高优不设完成时间也能确认（不阻断），toast 提醒已按重要度智能安排
  document.querySelector('[data-tab="main"]').click(); await sleep(210);
  const ta2 = document.getElementById('inputBox');
  ta2.value = '准备演示稿 45分钟 高';
  ta2.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-action="generate"]').click();
  await sleep(280);
  const st4 = window.__parseState();
  console.log('HIGH_PROMPT suggest=' + !!(st4 && st4.items[0].suggestDeadline) + ' hint=' + (document.querySelector('.parse-imp-hint') || {}).textContent);
  document.querySelector('[data-action="parse-confirm"]').click();
  await sleep(320);
  const d3 = await window.api.loadData();
  const demoTask = d3.tasks.find(t => t.title === '准备演示稿');
  console.log('HIGH_NODDL added=' + !!demoTask + ' deadline=' + (demoTask ? demoTask.deadline : 'n/a') + ' toast=' + document.getElementById('toast').textContent.slice(0, 120));
`));

// W：桌面快捷方式（设置页按钮 → 主进程写 .lnk；冒烟环境写到独立临时目录，不污染真实桌面）
run('w', wrap(`
  document.querySelector('[data-tab="settings"]').click(); await sleep(220);
  const winCard = Array.from(document.querySelectorAll('.set-card')).find(c => c.textContent.includes('窗口与召回'));
  const btn = winCard && winCard.querySelector('[data-action="create-shortcut"]');
  console.log('SHORTCUT_BTN exists=' + !!btn + ' label=' + (btn ? btn.textContent : '') + ' hint=' + !!(winCard && winCard.textContent.includes('悬浮 AI 排程助手')));
  if (btn) { btn.click(); await sleep(360); }
  const toastEl = document.getElementById('toast');
  const t1 = toastEl ? toastEl.textContent : '';
  const r = await window.api.createDesktopShortcut();
  const info = await window.api.getAppInfo();
  console.log('SHORTCUT_OK ok=' + !!(r && r.ok) + ' path=' + (r && r.path || '') + ' endsLnk=' + !!((r && r.path || '').endsWith('.lnk')) + ' existed=' + !!(r && r.existed) + ' packaged=' + !!(info && info.packaged) + ' toast=' + t1.slice(0, 70));
`));

// X：稳定性与资源占用（退出按钮 / 同步落盘 / 专注定时器按需启停 / 语音状态不常驻加载）
run('x', wrap(`
  document.querySelector('[data-tab="settings"]').click(); await sleep(220);
  const quitBtn = document.querySelector('[data-action="quit-app"]');
  console.log('STAB_QUIT_BTN exists=' + !!quitBtn + ' label=' + (quitBtn ? quitBtn.textContent : '') + ' hint=' + /退出应用/.test(document.body.innerText) + ' noAutoStart=' + /不会写入开机自启/.test(document.body.innerText));
  const before = window.__stability ? window.__stability() : null;
  const cur = await window.api.loadData();
  const okSync = await window.api.saveDataSync(cur);
  const cur2 = await window.api.loadData();
  const stVoice = await window.api.voiceStatus();
  console.log('STAB_SAVE data=' + !!(cur && Array.isArray(cur.tasks)) + ' syncOk=' + (okSync === true) +
    ' roundtrip=' + !!(cur2 && cur && Array.isArray(cur2.tasks) && cur2.tasks.length === cur.tasks.length));
  console.log('STAB_VOICE peek=' + !!(stVoice && stVoice.available) + ' deferred=' + !!(stVoice && stVoice.deferred) + ' loaded=' + !!(stVoice && stVoice.loaded));
  console.log('STAB_IDLE_TICKER off=' + !!(before && before.focusTicker === false) + ' hasFocus=' + !!(before && before.hasFocus) + ' msgs=' + (before ? before.messages : -1));
  // 开始专注 → 1 秒定时器启动；结束专注 → 自动停止
  document.querySelector('[data-tab="main"]').click(); await sleep(240);
  const focusBtn = document.querySelector('[data-action="start-focus"]');
  if (focusBtn) { focusBtn.click(); await sleep(460); }
  const on = window.__stability ? window.__stability() : null;
  const exitBtn = document.querySelector('[data-action="focus-exit"]');
  if (exitBtn) { exitBtn.click(); await sleep(320); }
  const off = window.__stability ? window.__stability() : null;
  console.log('STAB_FOCUS_TICKER focusBtn=' + !!focusBtn + ' started=' + (focusBtn ? !!(on && on.focusTicker) : 'n/a') +
    ' exitBtn=' + !!exitBtn + ' stopped=' + (exitBtn ? !!(off && off.focusTicker === false) : 'n/a'));
`));

// Y：截图识别（课表截图 → 本地 OCR + 类型判断 → 复核确认卡 → 改每周/仅一次 → 确认加入 → 时间轴每周日程并重排）
run('y', wrap(`
  const c = document.createElement('canvas');
  c.width = 900; c.height = 380;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#111'; g.textBaseline = 'top';
  g.font = 'bold 30px "Microsoft YaHei", "SimHei", sans-serif';
  const draw = (t, x, y) => g.fillText(t, x, y);
  draw('课程表', 380, 20);
  draw('周一', 180, 80); draw('周二', 380, 80); draw('周三', 580, 80);
  draw('第1-2节', 20, 160); draw('高等数学', 160, 160); draw('大学物理', 560, 160);
  draw('第3-4节', 20, 240); draw('线性代数', 360, 240); draw('英语', 560, 240);
  console.log('IMG_UI pickBtn=' + !!document.querySelector('.input-actions [data-action="image-pick"]') + ' fileInput=' + !!document.getElementById('imageFileInput') +
    ' dropHint=' + /截图/.test(document.getElementById('dropHint').textContent) + ' cancelBtn=' + !!document.querySelector('[data-action="image-cancel"]'));
  await window.__imageFromBase64(c.toDataURL('image/png'), 'timetable.png', 'main');
  let st = window.__imageState();
  for (let i = 0; i < 120 && (st.busy || st.phase !== 'review'); i++) { await sleep(250); st = window.__imageState(); }
  await sleep(250);
  console.log('IMG_CARD open=' + !!document.querySelector('.img-card') + ' kind=' + st.kind + ' source=' + st.source + ' items=' + st.itemCount +
    ' first=' + JSON.stringify(st.items[0]) + ' preview=' + st.preview);
  console.log('IMG_CARD_UI rows=' + document.querySelectorAll('.img-item').length + ' kindChips=' + document.querySelectorAll('.img-item [data-action="img-toggle-kind"]').length +
    ' estTags=' + document.querySelectorAll('.img-est').length + ' confirm=' + (document.querySelector('[data-action="image-confirm"]') || {}).textContent +
    ' thumb=' + !!document.querySelector('.img-thumb') + ' ocrBox=' + !!document.getElementById('imageOcrEdit') + ' srcPill=' + (document.querySelector('.img-card .card-head .pill-indigo, .img-card .card-head .pill-ai') || {}).textContent);
  const chip0 = () => document.querySelector('.img-item [data-action="img-toggle-kind"][data-idx="0"]');
  chip0().click(); await sleep(180);
  const s2 = window.__imageState();
  console.log('IMG_TOGGLE_SINGLE repeat=' + s2.items[0].repeat + ' date=' + s2.items[0].date + ' chip=' + chip0().textContent);
  chip0().click(); await sleep(180);
  const s3 = window.__imageState();
  console.log('IMG_TOGGLE_WEEKLY repeat=' + s3.items[0].repeat + ' chip=' + chip0().textContent);
  const chk = document.querySelector('.img-check[data-idx="3"]');
  chk.checked = false; chk.dispatchEvent(new Event('change', { bubbles: true })); await sleep(180);
  const s4 = window.__imageState();
  console.log('IMG_UNCHECK selected=' + s4.selected + ' fresh=' + s4.fresh + ' skipped=' + s4.skipped + ' confirm=' + document.querySelector('[data-action="image-confirm"]').textContent);
  document.querySelector('[data-action="image-confirm"]').click(); await sleep(450);
  const d = await window.api.loadData();
  const weekly = (d.events || []).filter(e => e.repeat === 'weekly');
  console.log('IMG_SAVED cardClosed=' + !document.querySelector('.img-card') + ' events=' + (d.events || []).length + ' weekly=' + weekly.length +
    ' data=' + JSON.stringify(weekly.map(e => ({ t: e.title, wd: e.weekdays, s: e.source }))) + ' toast=' + document.getElementById('toast').textContent.slice(0, 72));
  console.log('IMG_TIMELINE weeklyRows=' + document.querySelectorAll('.trow.event.weekly').length + ' tags=' + JSON.stringify(Array.from(document.querySelectorAll('.tag-weekly')).slice(0, 3).map(e => e.textContent)) +
    ' delTitle=' + ((document.querySelector('.trow.event.weekly .slot-del') || {}).title || '') + ' cardOpen=' + !!document.querySelector('.img-card'));
`));

// Z：对话里放截图 + 说明 → 待确认方案（列出固定日程明细）→ 确认应用 → 撤销
run('z', wrap(`
  document.querySelector('[data-tab="chat"]').click(); await sleep(200);
  const c = document.createElement('canvas');
  c.width = 820; c.height = 300;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#111'; g.textBaseline = 'top';
  g.font = 'bold 34px "Microsoft YaHei", "SimHei", sans-serif';
  g.fillText('周一 第3-4节 概率论', 40, 70);
  g.fillText('周三 第5-6节 操作系统', 40, 170);
  await window.__imageFromBase64(c.toDataURL('image/png'), 'weekly.png', 'chat');
  await sleep(240);
  console.log('CHAT_IMG attach=' + !!document.querySelector('.chat-attach') + ' thumb=' + !!document.querySelector('.chat-attach-thumb') +
    ' pickBtn=' + !!document.querySelector('[data-action="chat-image-pick"]') + ' sendBtn=' + !!document.querySelector('[data-action="chat-send"]'));
  const inp = document.getElementById('chatInput');
  inp.value = '这是每周的课程表，请绕开这些时间来排程';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-action="chat-send"]').click();
  for (let i = 0; i < 160; i++) {
    await sleep(250);
    if (!window.__llmState().chatBusy && document.querySelector('.plan-card')) break;
  }
  await sleep(300);
  const rows = Array.from(document.querySelectorAll('.plan-card .change-row')).map(r => r.textContent.trim());
  console.log('CHAT_IMG_RESULT attachGone=' + !document.querySelector('.chat-attach') + ' userImg=' + !!document.querySelector('.msg.user .msg-img') +
    ' plan=' + !!document.querySelector('.plan-card') + ' rows=' + JSON.stringify(rows.slice(0, 6)) +
    ' actions=' + JSON.stringify(Array.from(document.querySelectorAll('.plan-card [data-action]')).map(e => e.dataset.action)));
  const applyBtn = document.querySelector('.plan-card [data-action="apply-plan"]');
  if (applyBtn) { applyBtn.click(); await sleep(420); }
  const d = await window.api.loadData();
  const weekly = (d.events || []).filter(e => e.repeat === 'weekly');
  console.log('CHAT_IMG_APPLIED weekly=' + weekly.length + ' titles=' + JSON.stringify(weekly.map(e => e.title).sort()) +
    ' wd=' + JSON.stringify(weekly.map(e => e.weekdays).sort()) + ' toast=' + document.getElementById('toast').textContent.slice(0, 64));
  const undoBtn = document.querySelector('.plan-card [data-action="undo"]');
  console.log('CHAT_IMG_UNDO_BTN exists=' + !!undoBtn);
  if (undoBtn) {
    undoBtn.click(); await sleep(360);
    const d2 = await window.api.loadData();
    console.log('CHAT_IMG_UNDONE weekly=' + (d2.events || []).filter(e => e.repeat === 'weekly').length + ' toast=' + document.getElementById('toast').textContent.slice(0, 40));
  }
`));

// AF：对话栏多截图 + 每张图图注 + 整体文字说明（节次时间表/校正）→ 综合识别 → 来源标签 → 确认应用 → 撤销 → 移除/清空
run('af', wrap(`
  document.querySelector('[data-tab="chat"]').click(); await sleep(220);
  const pad2 = n => String(n).padStart(2, '0');
  const mkCanvas = (lines) => {
    const c = document.createElement('canvas');
    c.width = 900; c.height = 300;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#111'; g.textBaseline = 'top';
    g.font = 'bold 34px "Microsoft YaHei", "SimHei", sans-serif';
    lines.forEach((t, i) => g.fillText(t, 40, 50 + i * 105));
    return c;
  };
  const toFile = async (canvas, name) => {
    const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
    return new File([blob], name, { type: 'image/png' });
  };
  const c1 = mkCanvas(['周一 第1-2节 高等数学', '周三 第1-2节 大学英语']);
  const c2 = mkCanvas(['周五 第5-6节 线性代数']);
  const f1 = await toFile(c1, 'timetable-1.png');
  const f2 = await toFile(c2, 'timetable-2.png');
  const stA = () => window.__imageState();
  const capEl = i => document.querySelector('.chat-attach-cap[data-idx="' + i + '"]');
  const setCap = (i, v) => { const el = capEl(i); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const attachInfo = () => ({
    n: (stA().chatAttaches || []).length,
    idx: Array.from(document.querySelectorAll('.chat-attach-idx')).map(e => e.textContent).join(','),
    caps: (stA().chatAttaches || []).map(a => a.caption || '').join('|'),
    del: document.querySelectorAll('.chat-attach-del').length
  });
  // 1) 先加一张 → 写图注 → 再加第二张（图注保留、编号顺延）
  await window.__imageAttachChatMany([f1]);
  await sleep(320);
  const a1 = attachInfo();
  setCap(0, '这是每周的课程表');
  await window.__imageAttachChatMany([f2]);
  await sleep(320);
  const a2 = attachInfo();
  console.log('CHAT_MULTI_ATTACH first=' + JSON.stringify(a1) + ' after2=' + JSON.stringify(a2) +
    ' cap0=' + (capEl(0) ? capEl(0).value : '') +
    ' foot=' + /已添加 2\\/6 张/.test((document.querySelector('.chat-attach-foot') || {}).textContent || '') +
    ' clearBtn=' + !!document.querySelector('[data-action="chat-image-clear"]') +
    ' placeholder=' + /补充说明或时间表/.test((document.getElementById('chatInput') || {}).placeholder || '') +
    ' files=' + JSON.stringify(stA().chatAttaches.map(a => a.fileName)));
  // 2) 移除第二张 → 编号回到 1 → 再加回来并写图注
  document.querySelector('.chat-attach-del[data-idx="1"]').click();
  await sleep(220);
  const a3 = attachInfo();
  await window.__imageAttachChatMany([f2]);
  await sleep(320);
  setCap(0, '这是每周的课程表');
  setCap(1, '这是周五的课表');
  await sleep(120);
  console.log('CHAT_MULTI_REMOVE afterRemove=' + JSON.stringify(a3) + ' readd=' + JSON.stringify(attachInfo()));
  // 3) 整体说明：补节次时间表 + 校正周一高数时间
  const inp = document.getElementById('chatInput');
  inp.value = '我们学校作息时间：第1-2节 8:00-9:40；第3-4节 10:00-11:40；第5-6节 14:00-15:40\\n周一 8:15-9:50 高等数学';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-action="chat-send"]').click();
  for (let i = 0; i < 220; i++) {
    await sleep(250);
    if (!window.__llmState().chatBusy && document.querySelector('.plan-card')) break;
  }
  await sleep(320);
  const lastAi = Array.from(document.querySelectorAll('.chat-msgs .msg.ai')).pop();
  const rows = Array.from(document.querySelectorAll('.plan-card .change-row')).map(r => ({
    t: ((r.querySelector('.chg-title') || {}).textContent || ''),
    times: ((r.querySelector('.chg-times') || {}).textContent || ''),
    src: ((r.querySelector('.chg-src') || {}).textContent || '')
  }));
  const bubble = lastAi ? (lastAi.querySelector('.bubble') || {}).textContent || '' : '';
  console.log('CHAT_MULTI_RESULT attachGone=' + !document.querySelector('.chat-attach') +
    ' userImgs=' + document.querySelectorAll('.msg.user .msg-imgs .msg-img').length +
    ' oneClass=' + !!document.querySelector('.msg.user .msg-imgs.one') +
    ' plan=' + !!document.querySelector('.plan-card') +
    ' srcPill=' + /理解并排程/.test(((lastAi && lastAi.querySelector('.msg-src')) || {}).textContent || '') +
    ' bubbleHead=' + bubble.split('\\n')[0].slice(0, 60) +
    ' fromCount=' + rows.filter(r => r.src).length +
    ' rows=' + JSON.stringify(rows));
  // 4) 应用 → 校验固定日程（时间按时间表/说明换算）→ 撤销
  const applyBtn = document.querySelector('.plan-card [data-action="apply-plan"]');
  if (applyBtn) { applyBtn.click(); await sleep(450); }
  const d1 = await window.api.loadData();
  const weekly = (d1.events || []).filter(e => e.repeat === 'weekly').map(e => ({ t: e.title, wd: e.weekdays, s: e.startMin, e: e.endMin }));
  console.log('CHAT_MULTI_APPLIED weekly=' + weekly.length + ' data=' + JSON.stringify(weekly) + ' toast=' + document.getElementById('toast').textContent.slice(0, 44));
  const undoBtn = document.querySelector('.plan-card [data-action="undo"]');
  if (undoBtn) {
    undoBtn.click(); await sleep(380);
    const d2 = await window.api.loadData();
    console.log('CHAT_MULTI_UNDONE weekly=' + (d2.events || []).filter(e => e.repeat === 'weekly').length);
  }
  // 5) 清空附件
  await window.__imageAttachChatMany([f1]);
  await sleep(280);
  const beforeClear = attachInfo();
  const clearBtn = document.querySelector('[data-action="chat-image-clear"]');
  if (clearBtn) { clearBtn.click(); await sleep(220); }
  console.log('CHAT_MULTI_CLEAR before=' + beforeClear.n + ' after=' + (stA().chatAttaches || []).length +
    ' attachEl=' + !!document.querySelector('.chat-attach') +
    ' placeholderBack=' + /添加多张截图/.test((document.getElementById('chatInput') || {}).placeholder || ''));
`));

// AG：录入明确起止时间（14点-17点）→ 确认卡自动算时长与完成时间 + 自定义输入框 → 确认后固定在该时段
run('ag', wrap(`
  document.querySelector('[data-tab="main"]').click(); await sleep(150);
  const ta = document.getElementById('inputBox');
  ta.value = '明天下午14点-17点参加需要参加志愿者活动';
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-action="generate"]').click();
  await sleep(350);
  const card = document.querySelector('.parse-card');
  const st0 = window.__parseState();
  const p0 = st0 && st0.parsed && st0.parsed[0];
  const durCustom = card && card.querySelector('.parse-dur-custom');
  const ddlTime = card && card.querySelector('.parse-ddl-time');
  console.log('RANGE_CARD est=' + (p0 && p0.estMin) + ' startMin=' + (p0 && p0.startMin) + ' deadline=' + (p0 && p0.deadline) +
    ' durCustom=' + !!(durCustom) + ' durVal=' + (durCustom && durCustom.value) +
    ' ddlTime=' + !!(ddlTime) + ' ddlVal=' + (ddlTime && ddlTime.value) +
    ' durOn=' + (card ? Array.from(card.querySelectorAll('[data-action="parse-dur"].on')).map(x => x.textContent).join(',') : ''));
  // 自定义时长改成 200 分钟
  if (durCustom) {
    durCustom.value = '200';
    durCustom.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(250);
  }
  const st1 = window.__parseState();
  console.log('RANGE_CUSTOM est=' + (st1 && st1.parsed && st1.parsed[0].estMin));
  // 确认加入并排程
  document.querySelector('[data-action="parse-confirm"]').click();
  await sleep(400);
  const d = await window.api.loadData();
  const t = d.tasks.find(x => x.title === '参加需要参加志愿者活动');
  console.log('RANGE_SAVED est=' + (t && t.estMin) + ' deadline=' + (t && t.deadline) +
    ' lock=' + JSON.stringify(t && t.lock));
`));

// AA：未完成续排 —— 计划时段结束后「完成了吗」卡片 → 记录进度 → 智能续排 → 自选时间晚于截止被拦截并可放宽截止 → 已完成 / 先忽略 → 设置开关
run('aa', wrap(`
  document.querySelector('[data-tab="main"]').click(); await sleep(150);
  const seeded = window.__seedForTest({
    tasks: [{ id: 'a1', title: '写周报', estMin: 60, importance: 'medium', deadline: null, done: false }],
    events: [], blocks: [], settings: { remindUnfinished: true, skipWeekends: false }
  });
  console.log('UNF_SEED tasks=' + seeded.tasks + ' placements=' + seeded.placements);
  let hit = null;
  for (let h = 0; h <= 72; h++) {
    const r = window.__checkUnfinished(Date.now() + h * 3600 * 1000);
    if (r && r.length) { hit = { h: h, n: r.length, title: r[0].title }; break; }
  }
  await sleep(260);
  const st0 = window.__unfinishedState();
  console.log('UNF_ASK hit=' + JSON.stringify(hit) + ' card=' + !!document.querySelector('.unf-ask') + ' ask=' + st0.ask.length +
    ' title=' + ((document.querySelector('.unf-ask-task') || {}).textContent || '') +
    ' hasOpen=' + !!document.querySelector('.unf-ask [data-action="unfinished-open"]') +
    ' hasDone=' + !!document.querySelector('.unf-ask [data-action="unfinished-done"]') +
    ' hasIgnore=' + !!document.querySelector('.unf-ask [data-action="unfinished-ignore"]') +
    ' desc=' + /如果还没做完/.test(document.querySelector('.unf-ask').textContent) +
    ' notify=' + ((window.__notifications || []).slice(-1)[0] || {}).title);
  document.querySelector('.unf-ask [data-action="unfinished-open"]').click();
  await sleep(240);
  const st1 = window.__unfinishedState();
  console.log('UNF_MODAL open=' + st1.open + ' panel=' + !!document.querySelector('.unf-panel') + ' chips=' + document.querySelectorAll('.unf-chip').length +
    ' modes=' + document.querySelectorAll('.unf-mode').length + ' mode=' + st1.mode + ' remain=' + st1.remainingMin +
    ' input=' + ((document.getElementById('unfinishedRemain') || {}).value) + ' previewOk=' + st1.preview.ok +
    ' cfm=' + ((document.querySelector('[data-action="unf-confirm"]') || {}).textContent || '') +
    ' askGone=' + !document.querySelector('.unf-ask'));
  // 点「做了一半」→ 剩余 30 分钟 → 确认后 doneMin 30
  document.querySelectorAll('.unf-chip')[1].click();
  await sleep(220);
  const st2 = window.__unfinishedState();
  console.log('UNF_PROGRESS remain=' + st2.remainingMin + ' input=' + ((document.getElementById('unfinishedRemain') || {}).value) +
    ' chipOn=' + ((document.querySelector('.unf-chip.on') || {}).textContent || '').slice(0, 16) +
    ' previewOk=' + st2.preview.ok + ' placement=' + JSON.stringify(st2.preview.placement));
  document.querySelector('[data-action="unf-confirm"]').click();
  await sleep(360);
  const d1 = await window.api.loadData();
  const t1 = d1.tasks.find(t => t.id === 'a1');
  const row1 = document.querySelector('.trow[data-task-id="a1"]');
  console.log('UNF_CONFIRMED doneMin=' + t1.doneMin + ' est=' + t1.estMin + ' panelClosed=' + !document.querySelector('.unf-panel') +
    ' row=' + (row1 ? row1.dataset.startMin + '-' + row1.dataset.endMin + ' len=' + (Number(row1.dataset.endMin) - Number(row1.dataset.startMin)) : 'none') +
    ' progChip=' + ((document.querySelector('.trow[data-task-id="a1"] .prog-chip') || {}).textContent || '') +
    ' toast=' + document.getElementById('toast').textContent.slice(0, 96));

  // 自选时间：结束晚于截止 → 拦截；放宽截止后按该时间继续
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const dm = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const dKey = dm.getFullYear() + '-' + pad(dm.getMonth() + 1) + '-' + pad(dm.getDate());
  const dlIso = new Date(dm.getFullYear(), dm.getMonth(), dm.getDate(), 9, 30, 0).toISOString();
  window.__seedForTest({
    tasks: [{ id: 'a2', title: '写方案', estMin: 60, importance: 'medium', deadline: dlIso, done: false }],
    events: [], blocks: [], settings: { remindUnfinished: true, skipWeekends: false }
  });
  window.__unfinishedOpen('a2');
  await sleep(220);
  window.__unfinishedMode('manual');
  await sleep(360);
  const m1 = window.__unfinishedManual(dKey + 'T09:00');
  await sleep(220);
  console.log('UNF_MANUAL_LATE ok=' + m1.manual.ok + ' error=' + m1.manual.error + ' canRelax=' + m1.manual.canRelax +
    ' relaxIso=' + (m1.manual.relaxIso || '') + ' badBox=' + !!document.querySelector('.unf-prev.bad') +
    ' confirmDisabled=' + !!(document.querySelector('[data-action="unf-confirm"]') || {}).disabled +
    ' relaxBtn=' + ((document.querySelector('.unf-panel [data-action="unf-relax"]') || {}).textContent || ''));
  const relBtn = document.querySelector('.unf-panel [data-action="unf-relax"]');
  if (relBtn) { relBtn.click(); await sleep(260); }
  const m2 = window.__unfinishedState();
  console.log('UNF_MANUAL_RELAX ok=' + m2.manual.ok + ' range=' + m2.manual.range + ' pendingRelax=' + !!m2.pendingRelax +
    ' pendingRow=' + ((document.querySelector('.unf-pending') || {}).textContent || '').slice(0, 42) +
    ' cfm=' + ((document.querySelector('[data-action="unf-confirm"]') || {}).textContent || ''));
  document.querySelector('[data-action="unf-confirm"]').click();
  await sleep(360);
  const d2 = await window.api.loadData();
  const t2 = d2.tasks.find(t => t.id === 'a2');
  const row2 = document.querySelector('.trow[data-task-id="a2"]');
  console.log('UNF_MANUAL_DONE dlMatch=' + !!(t2.deadline && m2.pendingRelax && Math.abs(Date.parse(t2.deadline) - Date.parse(m2.pendingRelax)) < 2000) +
    ' lock=' + JSON.stringify(t2.lock || null) +
    ' row=' + (row2 ? row2.dataset.startMin + '-' + row2.dataset.endMin : 'none') +
    ' lockTag=' + ((document.querySelector('.trow[data-task-id="a2"] .tag-lock') || {}).textContent || '') +
    ' toast=' + document.getElementById('toast').textContent.slice(0, 96));

  // 卡片上的「已完成」→ 直接完成任务；「先忽略」→ 只关卡片不改任务
  window.__seedForTest({
    tasks: [{ id: 'a3', title: '整理笔记', estMin: 30, importance: 'low', done: false }],
    events: [], blocks: [], settings: { remindUnfinished: true, skipWeekends: false }
  });
  let hit3 = false;
  for (let h = 0; h <= 72; h++) { const r = window.__checkUnfinished(Date.now() + h * 3600 * 1000); if (r && r.length) { hit3 = true; break; } }
  await sleep(200);
  const doneBtn = document.querySelector('.unf-ask [data-action="unfinished-done"]');
  if (doneBtn) { doneBtn.click(); await sleep(320); }
  const d3 = await window.api.loadData();
  const t3 = d3.tasks.find(t => t.id === 'a3');
  console.log('UNF_ASK_DONE fired=' + hit3 + ' btn=' + !!doneBtn + ' done=' + !!(t3 && t3.done) +
    ' cardGone=' + !document.querySelector('.unf-ask') + ' ask=' + window.__unfinishedState().ask.length +
    ' toast=' + document.getElementById('toast').textContent.slice(0, 40));
  window.__seedForTest({
    tasks: [{ id: 'a4', title: '回邮件', estMin: 30, importance: 'low', done: false }],
    events: [], blocks: [], settings: { remindUnfinished: true, skipWeekends: false }
  });
  let hit4 = false;
  for (let h = 0; h <= 72; h++) { const r = window.__checkUnfinished(Date.now() + h * 3600 * 1000); if (r && r.length) { hit4 = true; break; } }
  await sleep(200);
  const ignBtn = document.querySelector('.unf-ask [data-action="unfinished-ignore"]');
  if (ignBtn) { ignBtn.click(); await sleep(260); }
  const d4 = await window.api.loadData();
  const t4 = d4.tasks.find(t => t.id === 'a4');
  console.log('UNF_ASK_IGNORE fired=' + hit4 + ' btn=' + !!ignBtn + ' done=' + !!(t4 && t4.done) +
    ' cardGone=' + !document.querySelector('.unf-ask') + ' ask=' + window.__unfinishedState().ask.length +
    ' toast=' + document.getElementById('toast').textContent.slice(0, 44));

  // 设置页开关：计划时段结束仍未完成时提醒（默认开，可关掉保存，再恢复）
  document.querySelector('[data-tab="settings"]').click(); await sleep(260);
  const cb = document.querySelector('[data-setting="remindUnfinished"]');
  const labelOk = !!(cb && /计划时段结束仍未完成时提醒/.test(cb.closest('.switch-row').textContent) && /完成了吗/.test(cb.closest('.switch-row').textContent));
  const checked0 = !!(cb && cb.checked);
  if (cb) { cb.checked = false; cb.dispatchEvent(new Event('change', { bubbles: true })); await sleep(240); }
  const d5 = await window.api.loadData();
  const offToast = document.getElementById('toast').textContent.slice(0, 60);
  const cb2 = document.querySelector('[data-setting="remindUnfinished"]');
  if (cb2) { cb2.checked = true; cb2.dispatchEvent(new Event('change', { bubbles: true })); await sleep(240); }
  const d6 = await window.api.loadData();
  console.log('UNF_SETTING label=' + labelOk + ' defaultOn=' + checked0 + ' offSaved=' + (d5.settings.remindUnfinished === false) +
    ' offToast=' + offToast + ' onSaved=' + (d6.settings.remindUnfinished === true));
  document.querySelector('[data-tab="main"]').click(); await sleep(150);
`));

// AB：未完成续排 —— 截止前按当前空档排不下 → 先告知原因并询问是否让那天多出时间 → 确认后时间轴出现「延长可用」行、可移除 → 也可选择放宽截止
run('ab', wrap(`
  document.querySelector('[data-tab="main"]').click(); await sleep(150);
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const todayKey = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
  const dm = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const dKey = dm.getFullYear() + '-' + pad(dm.getMonth() + 1) + '-' + pad(dm.getDate());
  const dlIso = new Date(dm.getFullYear(), dm.getMonth(), dm.getDate(), 9, 30, 0).toISOString();
  const seed = window.__seedForTest({
    tasks: [{ id: 'b1', title: '写季度总结', estMin: 60, importance: 'high', deadline: dlIso, done: false }],
    events: [
      { id: 'eb1', title: '全天培训', kind: 'event', date: todayKey, startMin: 0, endMin: 1440 },
      { id: 'eb2', title: '上午评审', kind: 'event', date: dKey, startMin: 540, endMin: 720 }
    ],
    blocks: [], settings: { remindUnfinished: true, skipWeekends: false }
  });
  console.log('UNF_AB_SEED placements=' + seed.placements);
  window.__unfinishedOpen('b1');
  await sleep(280);
  const s1 = window.__unfinishedState();
  console.log('UNF_AB_PRE status=' + s1.preview.status + ' ok=' + s1.preview.ok + ' msg=' + s1.preview.message +
    ' gap=' + JSON.stringify(s1.preview.gap) + ' sugN=' + s1.suggestions.length + ' sug0=' + JSON.stringify(s1.suggestions[0] || null) +
    ' relax=' + (s1.relax ? s1.relax.iso : ''));
  console.log('UNF_AB_NOTICE panel=' + !!document.querySelector('.unf-panel') + ' badBox=' + !!document.querySelector('.unf-prev.bad') +
    ' askq=' + ((document.querySelector('.unf-askq') || {}).textContent || '').replace(/\\s+/g, ' ').slice(0, 46) +
    ' sugBtns=' + document.querySelectorAll('.unf-panel .unf-sug').length +
    ' sugLabel=' + ((document.querySelector('.unf-panel .unf-sug b') || {}).textContent || '') +
    ' sugSub=' + ((document.querySelector('.unf-panel .unf-sug small') || {}).textContent || '') +
    ' relaxBtn=' + ((document.querySelector('.unf-panel [data-action="unf-relax"]') || {}).textContent || '') +
    ' confirmDisabled=' + !!(document.querySelector('[data-action="unf-confirm"]') || {}).disabled);
  const sugBtn = document.querySelector('.unf-panel .unf-sug');
  if (sugBtn) { sugBtn.click(); await sleep(260); }
  const s2 = window.__unfinishedState();
  console.log('UNF_AB_SUG pending=' + JSON.stringify(s2.pendingExtras) + ' ok=' + s2.preview.ok + ' headline=' + s2.preview.headline +
    ' placement=' + JSON.stringify(s2.preview.placement) + ' pendingRow=' + ((document.querySelector('.unf-pending') || {}).textContent || '').slice(0, 46) +
    ' okBox=' + !!document.querySelector('.unf-prev.ok') + ' confirmDisabled=' + !!(document.querySelector('[data-action="unf-confirm"]') || {}).disabled);
  document.querySelector('[data-action="unf-confirm"]').click();
  await sleep(380);
  const d1 = await window.api.loadData();
  const t1 = d1.tasks.find(t => t.id === 'b1');
  const extraRow = document.querySelector('.trow.extra');
  const brow = document.querySelector('.trow[data-task-id="b1"]');
  console.log('UNF_AB_CONFIRM extras=' + JSON.stringify((d1.dayExtras || []).map(x => ({ d: x.date, s: x.startMin, e: x.endMin, src: x.source, hasReason: !!x.reason }))) +
    ' doneMin=' + (t1.doneMin === undefined ? 'none' : t1.doneMin) +
    ' row=' + (brow ? brow.dataset.startMin + '-' + brow.dataset.endMin : 'none') +
    ' extraRow=' + !!extraRow + ' tag=' + ((document.querySelector('.trow.extra .tag-extra') || {}).textContent || '') +
    ' delKind=' + (extraRow ? (extraRow.querySelector('.slot-del') || {}).dataset.kind : '') +
    ' toast=' + document.getElementById('toast').textContent.slice(0, 110));
  const delBtn = document.querySelector('.trow.extra .slot-del');
  if (delBtn) { delBtn.click(); await sleep(360); }
  const d2 = await window.api.loadData();
  console.log('UNF_AB_REMOVE extras=' + (d2.dayExtras || []).length + ' extraRow=' + !!document.querySelector('.trow.extra') +
    ' taskRow=' + !!document.querySelector('.trow[data-task-id="b1"]') + ' toast=' + document.getElementById('toast').textContent.slice(0, 46));
  // 不再增加那天的时间，改为放宽截止
  window.__unfinishedOpen('b1');
  await sleep(280);
  const s3 = window.__unfinishedState();
  const rb = document.querySelector('.unf-panel [data-action="unf-relax"]');
  if (rb) { rb.click(); await sleep(260); }
  const s4 = window.__unfinishedState();
  console.log('UNF_AB_RELAX status=' + s3.preview.status + ' pendingRelax=' + !!s4.pendingRelax + ' ok=' + s4.preview.ok +
    ' headline=' + s4.preview.headline + ' pendingTag=' + ((document.querySelector('.unf-pending') || {}).textContent || '').slice(0, 44));
  document.querySelector('[data-action="unf-confirm"]').click();
  await sleep(380);
  const d3 = await window.api.loadData();
  const t3 = d3.tasks.find(t => t.id === 'b1');
  const row3 = document.querySelector('.trow[data-task-id="b1"]');
  console.log('UNF_AB_RELAX_DONE dlMatch=' + !!(s4.pendingRelax && t3.deadline && Math.abs(Date.parse(t3.deadline) - Date.parse(s4.pendingRelax)) < 2000) +
    ' dl=' + JSON.stringify(t3.deadline) + ' row=' + (row3 ? row3.dataset.startMin + '-' + row3.dataset.endMin : 'none') +
    ' toast=' + document.getElementById('toast').textContent.slice(0, 110));
`));

// AC：录入区排版（重要程度 / 语音 / 音频 / 截图 / 粘贴 / 生成排程不重叠、可点）＋ 悬浮卡片「下一项」可点击（展开并定位高亮任务）
run('ac', wrap(`
  document.querySelector('[data-tab="main"]').click(); await sleep(200);
  const nowD = new Date();
  const pad2 = n => String(n).padStart(2, '0');
  const todayK = nowD.getFullYear() + '-' + pad2(nowD.getMonth() + 1) + '-' + pad2(nowD.getDate());
  // 今天被整天固定日程占满 → 任务排到明天 → 悬浮卡片显示「下一项」状态
  window.__seedForTest({
    tasks: [{ id: 'c1', title: '整理本周会议纪要', estMin: 45, importance: 'medium', done: false }],
    events: [{ id: 'ec_block', title: '今天占满', kind: 'event', date: todayK, startMin: 0, endMin: 1440 }],
    blocks: [], settings: { remindUnfinished: false, skipWeekends: false }
  });
  await sleep(280);
  const card = document.querySelector('.input-card');
  const row = document.querySelector('.input-row');
  const cr = card.getBoundingClientRect();
  const segs = Array.from(document.querySelectorAll('.input-row .seg'));
  const acts = Array.from(document.querySelectorAll('.input-row .input-actions > button'));
  const parts = segs.concat(acts);
  let overlap = false;
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i].getBoundingClientRect(), b = parts[j].getBoundingClientRect();
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > 0.8 && oy > 0.8) overlap = true;
    }
  }
  const fit = parts.every(p => { const r = p.getBoundingClientRect(); return r.left >= cr.left - 0.5 && r.right <= cr.right + 0.5; });
  const hit = segs.every(s => { const r = s.getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!(el && el.closest('.seg') === s); });
  const actHit = acts.every(b => { const r = b.getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!(el && el.closest('button') === b); });
  const sLast = segs[segs.length - 1].getBoundingClientRect(), actFirst = acts[0].getBoundingClientRect();
  const sameLine = Math.abs((sLast.top + sLast.bottom) / 2 - (actFirst.top + actFirst.bottom) / 2) < 6;
  console.log('LAYOUT segN=' + segs.length + ' actN=' + acts.length + ' overlap=' + overlap + ' fit=' + fit + ' hit=' + hit + ' actHit=' + actHit + ' sameLine=' + sameLine + ' rowH=' + Math.round(row.getBoundingClientRect().height) + ' cardW=' + Math.round(cr.width) + ' scrollOverflow=' + (row.scrollWidth > row.clientWidth + 1));
  document.querySelector('.input-row .seg[data-imp="low"]').click(); await sleep(140);
  console.log('LAYOUT_CLICK imp=' + document.querySelector('.input-row .seg.active').dataset.imp);
  document.querySelector('[data-action="collapse"]').click(); await sleep(480);
  const pill = document.querySelector('#card .card-state');
  console.log('CARD_NEXT_INIT tag=' + (pill ? pill.tagName : 'none') + ' text=' + (pill ? pill.textContent : '') + ' action=' + (pill ? pill.dataset.action : '') + ' cardTask=' + ((document.querySelector('#card .card-task') || {}).textContent || '') + ' mode=' + document.body.dataset.mode);
  if (pill) pill.click();
  await sleep(760);
  const flashRow = document.querySelector('#viewRoot .trow.flash');
  const rowC1 = document.querySelector('#viewRoot .trow[data-task-id="c1"]');
  console.log('CARD_NEXT_CLICK mode=' + document.body.dataset.mode + ' view=' + document.body.dataset.view + ' panelShown=' + (getComputedStyle(document.getElementById('panel')).display !== 'none') + ' flash=' + !!flashRow + ' flashIsTask=' + !!(flashRow && flashRow.dataset.taskId === 'c1') + ' row=' + (rowC1 ? rowC1.dataset.startMin + '-' + rowC1.dataset.endMin : 'none'));
`), wrap(`
  await sleep(160);
  console.log('CARD_NEXT_FINAL flash=' + !!document.querySelector('#viewRoot .trow.flash') + ' toast=' + document.getElementById('toast').textContent.slice(0, 40));
`));

// AD：拖动窗口时尺寸稳定（Windows 150% 缩放下只调 setPosition 会每次把窗口撑大 1px；改为 setBounds 固定宽高）
run('ad', wrap(`
  document.querySelector('[data-tab="main"]').click(); await sleep(220);
  const snap = () => ({ w: window.outerWidth, h: window.outerHeight, iw: window.innerWidth, ih: window.innerHeight, x: window.screenX, y: window.screenY });
  const sizes = [];
  const s0 = snap();
  sizes.push(s0);
  const tb = document.getElementById('titlebar');
  const r = tb.getBoundingClientRect();
  const cx = Math.round(r.left + 60), cy = Math.round(r.top + r.height / 2);
  const bx = window.screenX, by = window.screenY;
  const mk = (type, x, y) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, screenX: bx + x, screenY: by + y, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 1, pointerType: 'mouse', isPrimary: true });
  tb.dispatchEvent(mk('pointerdown', cx, cy));
  await sleep(70);
  for (let i = 1; i <= 4; i++) {
    tb.dispatchEvent(mk('pointermove', cx - i * 20, cy + i * 6));
    await sleep(150);
    sizes.push(snap());
  }
  tb.dispatchEvent(mk('pointerup', cx - 80, cy + 24));
  await sleep(340);
  const end = snap();
  const st = await window.api.getState();
  const after = sizes[1];
  const stable = sizes.slice(1).every(s => s.w === after.w && s.h === after.h && s.iw === after.iw && s.ih === after.ih) && end.w === after.w && end.h === after.h;
  const moved = Math.abs((end.x - s0.x) + 80) <= 3 && Math.abs((end.y - s0.y) - 24) <= 3;
  console.log('DRAG_SIZE stable=' + stable + ' moved=' + moved + ' mode=' + st.mode + ' initial=' + s0.w + 'x' + s0.h + ' steps=' + sizes.slice(1).map(s => s.w + 'x' + s.h).join(',') + ' end=' + end.w + 'x' + end.h + '@' + end.x + ',' + end.y);
`));

// AE：整体行程总览（第 4 个标签页）——按天汇总 / 迷你时间条 / 未排入 / 点天展开 / 点任务编辑 / 全部展开收起 / 跳到排程对应天
run('ae', wrap(`
  const nowD = new Date();
  const pad2 = n => String(n).padStart(2, '0');
  const keyOf = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  const addDay = n => new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate() + n);
  const todayK = keyOf(addDay(0));
  const tomorrowK = keyOf(addDay(1));
  const dayAfterK = keyOf(addDay(2));
  const nowMin = nowD.getHours() * 60 + nowD.getMinutes();
  const lockStart = Math.floor(nowMin / 5) * 5;
  const tToday = { id: 'o2', title: '整理资料', estMin: 30, importance: 'medium', done: false };
  if (lockStart + 30 <= 1440) tToday.lock = { date: todayK, startMin: lockStart, endMin: lockStart + 30 };
  window.__seedForTest({
    tasks: [
      { id: 'o1', title: '写周报', estMin: 60, importance: 'high', done: false },
      tToday,
      { id: 'o3', title: '紧急交稿', estMin: 120, importance: 'high', done: false, deadline: new Date(nowD.getTime() + 10 * 60000).toISOString() }
    ],
    events: [
      { id: 'ev1', title: '健身', kind: 'event', date: todayK, startMin: 1200, endMin: 1260 },
      { id: 'ev2', title: '英语课', kind: 'event', repeat: 'weekly', weekdays: [addDay(2).getDay()], startMin: 1140, endMin: 1200 }
    ],
    blocks: [{ id: 'bk1', date: tomorrowK, startMin: 840, endMin: 900, label: '空出' }],
    dayExtras: [{ id: 'x1', date: tomorrowK, startMin: 1080, endMin: 1170, title: '延长可用时段', reason: '测试延长' }],
    settings: { remindUnfinished: false, skipWeekends: false }
  });
  await sleep(300);
  const tabsN = document.querySelectorAll('.tab').length;
  document.querySelector('[data-tab="overview"]').click();
  await sleep(320);
  const st = window.__overviewState();
  const todayDay = st.days[0], tom = st.days[1], da = st.days[2];
  const vr = document.getElementById('viewRoot');
  const domDays = document.querySelectorAll('#viewRoot .ov-day');
  const bodyToday = document.querySelector('#viewRoot .ov-day.is-today .ov-day-body');
  const closedBodies = document.querySelectorAll('#viewRoot .ov-day:not(.is-today) .ov-day-body').length;
  const headOverflow = Array.from(document.querySelectorAll('.ov-day-head')).some(h => h.scrollWidth > h.clientWidth + 1);
  console.log('OV_BASE tabs=' + tabsN + ' view=' + st.view + ' days=' + st.days.length + ' domDays=' + domDays.length + ' weeks=' + document.querySelectorAll('.ov-week').length +
    ' openToday=' + todayDay.open + ' bodyToday=' + !!bodyToday + ' closedBodies=' + closedBodies +
    ' active=' + st.stats.activeTasks + ' planned=' + st.stats.plannedCount + ' unplaced=' + st.stats.unplacedCount + ' risks=' + st.stats.riskTotal +
    ' unplacedReason=' + (st.unplaced[0] || {}).reason + ' todayTasks=' + todayDay.rows.filter(r => r.type === 'task').length +
    ' tomTypes=' + tom.rows.map(r => r.type).join('/') + ' daWeekly=' + da.rows.some(r => r.type === 'event') +
    ' bars=' + document.querySelectorAll('.ov-bar').length + ' kpis=' + document.querySelectorAll('.ov-kpi').length +
    ' overflow=' + (vr.scrollWidth > vr.clientWidth + 1) + ' headOverflow=' + headOverflow + ' barRange=' + st.bar.start + '-' + st.bar.end);
  // 点开明天：任务 / 空出 / 延长可用都能看到；行不超出卡片
  document.querySelector('[data-action="overview-toggle"][data-date="' + tomorrowK + '"]').click();
  await sleep(260);
  const st2 = window.__overviewState();
  const tomDayEl = document.querySelector('.ov-day[data-date="' + tomorrowK + '"]');
  const tomRows = Array.from(tomDayEl.querySelectorAll('.ov-row'));
  const dayR = tomDayEl.getBoundingClientRect();
  const rowsFit = tomRows.every(r => { const b = r.getBoundingClientRect(); return b.left >= dayR.left - 0.8 && b.right <= dayR.right + 0.8; });
  console.log('OV_TOGGLE open=' + st2.days[1].open + ' rows=' + tomRows.length + ' types=' + tomRows.map(r => r.classList.contains('task') ? 'task' : r.className.replace('ov-row ', '')).join('/') +
    ' fit=' + rowsFit + ' goto=' + !!tomDayEl.querySelector('.ov-goto') + ' todayStillOpen=' + st2.days[0].open);
  // 点任务行 → 打开编辑弹窗（不改数据）→ 取消
  const taskRow = tomDayEl.querySelector('.ov-row.task') || document.querySelector('#viewRoot .ov-row.task');
  if (taskRow) { taskRow.click(); await sleep(260); }
  const editModal = document.getElementById('editModal');
  const editOpen = editModal && !editModal.hidden;
  const editTitle = (document.querySelector('#editModal input') || {}).value || '';
  const editCancel = document.querySelector('#editModal [data-action="edit-cancel"]');
  if (editCancel) { editCancel.click(); await sleep(200); }
  console.log('OV_EDIT taskId=' + (taskRow ? taskRow.dataset.task : 'none') + ' open=' + !!editOpen + ' title=' + editTitle + ' closed=' + (editModal ? editModal.hidden : 'no-el') + ' view=' + document.body.dataset.view);
  // 全部展开 / 全部收起
  document.querySelector('[data-action="overview-all"]').click();
  await sleep(260);
  const st3 = window.__overviewState();
  const allOpen = st3.days.every(d => d.open) && document.querySelectorAll('#viewRoot .ov-day-body').length === st3.days.length;
  const label1 = document.querySelector('[data-action="overview-all"]').textContent;
  document.querySelector('[data-action="overview-all"]').click();
  await sleep(260);
  const st4 = window.__overviewState();
  const allClosed = st4.days.every(d => !d.open) && document.querySelectorAll('#viewRoot .ov-day-body').length === 0;
  const label2 = document.querySelector('[data-action="overview-all"]').textContent;
  console.log('OV_ALL allOpen=' + allOpen + ' label1=' + label1 + ' allClosed=' + allClosed + ' label2=' + label2);
  // 展开某天 → 跳回「排程」时间轴对应天并高亮
  document.querySelector('[data-action="overview-toggle"][data-date="' + tomorrowK + '"]').click();
  await sleep(250);
  const gotoBtn = document.querySelector('.ov-day[data-date="' + tomorrowK + '"] .ov-goto');
  if (gotoBtn) gotoBtn.click();
  await sleep(460);
  const group = document.querySelector('#viewRoot .day-group[data-date="' + tomorrowK + '"]');
  const flash = group && group.querySelector('.day-head.flash');
  console.log('OV_GOTO clicked=' + !!gotoBtn + ' view=' + document.body.dataset.view + ' tab=' + (document.querySelector('.tab.active') || {}).dataset.tab + ' group=' + !!group + ' flash=' + !!flash);
  // 回到总览（保留今天 + 明天展开）供截图核对
  document.querySelector('[data-tab="overview"]').click();
  await sleep(300);
  console.log('OV_FINAL view=' + document.body.dataset.view + ' openDays=' + window.__overviewState().days.filter(d => d.open).map(d => d.key).join(','));
`));

console.log('\n截图目录: ' + shotDir);
