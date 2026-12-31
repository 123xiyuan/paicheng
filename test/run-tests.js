/* 纯逻辑测试：node test/run-tests.js */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const Scheduler = require(path.join(__dirname, '../src/renderer/scheduler.js'));
const Parser = require(path.join(__dirname, '../src/renderer/parser.js'));
const Chat = require(path.join(__dirname, '../src/renderer/chat.js'));
const Voice = require(path.join(__dirname, '../src/renderer/voice.js'));
const Reminders = require(path.join(__dirname, '../src/renderer/reminders.js'));
const Health = require(path.join(__dirname, '../src/renderer/health.js'));
const VoiceCtl = require(path.join(__dirname, '../src/renderer/voice-ui.js'));
const AI = require(path.join(__dirname, '../src/renderer/ai.js'));
const DragReschedule = require(path.join(__dirname, '../src/renderer/drag.js'));
const LlmClient = require(path.join(__dirname, '../src/llm-client.cjs'));
const DataStore = require(path.join(__dirname, '../src/data-store.cjs'));
const WindowGeom = require(path.join(__dirname, '../src/window-geom.cjs'));
const VoiceRecognizer = require(path.join(__dirname, '../src/voice-recognizer.cjs'));
const ImageSchedule = require(path.join(__dirname, '../src/renderer/image-schedule.js'));
const Unfinished = require(path.join(__dirname, '../src/renderer/unfinished.js'));
const Overview = require(path.join(__dirname, '../src/renderer/overview.js'));

const NOW = new Date(2026, 11, 29, 21, 0, 0); // 2026-12-29 周二 21:00
const SETTINGS = Object.assign({}, Scheduler.DEFAULT_SETTINGS);
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + e.message); process.exitCode = 1; }
}

function mkTask(id, title, importance, estMin, deadline) {
  return { id, title, importance, estMin, deadline: deadline ? deadline.toISOString() : null, done: false, createdAt: new Date(2026, 11, 29, 10, 0, 0).toISOString() };
}
function sched(tasks, events, blocks, now) {
  return Scheduler.schedule({ tasks, events: events || [], blocks: blocks || [], settings: SETTINGS, now: now || NOW });
}
function hm(iso) { const d = new Date(iso); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
function dayOf(iso) { const d = new Date(iso); return d.getMonth() + 1 + '/' + d.getDate(); }

console.log('\n[1] 输入解析');
test('解析标题/时长/重要度/截止（明天 18:00）', () => {
  const t = Parser.parseTaskLine('完成项目方案初稿 2h 高 截止 明天 18:30', { now: NOW, defaultImportance: 'medium' });
  assert.strictEqual(t.title, '完成项目方案初稿');
  assert.strictEqual(t.estMin, 120);
  assert.strictEqual(t.importance, 'high');
  assert.strictEqual(dayOf(t.deadline), '12/30');
  assert.strictEqual(hm(t.deadline), '18:30');
});
test('解析 45分钟 + 中（默认重要度）', () => {
  const t = Parser.parseTaskLine('整理会议纪要 45分钟 中', { now: NOW, defaultImportance: 'high' });
  assert.strictEqual(t.title, '整理会议纪要');
  assert.strictEqual(t.estMin, 45);
  assert.strictEqual(t.importance, 'medium');
  assert.strictEqual(t.deadline, null);
});
test('仅时刻且已过 → 截止顺延到明天；"前"被清理', () => {
  const t = Parser.parseTaskLine('18:00前 交周报 1小时', { now: NOW, defaultImportance: 'medium' });
  assert.strictEqual(t.title, '交周报');
  assert.strictEqual(t.estMin, 60);
  assert.strictEqual(dayOf(t.deadline), '12/30');
  assert.strictEqual(hm(t.deadline), '18:00');
});
test('周三下午3点 → 次日 15:00', () => {
  const t = Parser.parseTaskLine('周三下午3点 客户回访 1小时 重要', { now: NOW, defaultImportance: 'medium' });
  assert.strictEqual(t.title, '客户回访');
  assert.strictEqual(t.importance, 'high');
  assert.strictEqual(dayOf(t.deadline), '12/30');
  assert.strictEqual(hm(t.deadline), '15:00');
});
test('周五无时刻 → onDate（安排在那天做，8.26 语义）；1.5小时；低', () => {
  const t = Parser.parseTaskLine('周五 阅读行业报告 1.5小时 低', { now: NOW, defaultImportance: 'high' });
  assert.strictEqual(t.title, '阅读行业报告');
  assert.strictEqual(t.estMin, 90);
  assert.strictEqual(t.importance, 'low');
  // 8.26：日期 + 无时刻 + 无截止词 → 是「安排在那天做」（onDate），而非「截止到周五 23:59」
  assert.ok(t.onDate, '「周五 阅读行业报告」应返回 onDate（安排在那天）');
  assert.strictEqual(dayOf(t.onDate), '1/1');
  assert.strictEqual(t.deadline, null, '执行日语义下不应再有伪截止');
});
test('半小时', () => {
  const t = Parser.parseTaskLine('回邮件 半小时 中', { now: NOW });
  assert.strictEqual(t.estMin, 30);
  assert.strictEqual(t.title, '回邮件');
});

test('解析：未标注重要度时使用默认重要度（默认值来自设置）', () => {
  const t = Parser.parseTaskLine('写周报 1小时', { now: NOW, defaultImportance: 'low' });
  assert.strictEqual(t.importance, 'low');
  assert.strictEqual(t.title, '写周报');
  const d = Parser.parseTaskLine('写周报 1小时', { now: NOW });
  assert.strictEqual(d.importance, 'medium');
});

test('单时刻固定（8.25）：写「周三下午3点」返回 startMin 用于固定开始时间', () => {
  const t = Parser.parseTaskLine('周三下午3点 客户回访 1小时', { now: NOW, defaultImportance: 'medium' });
  assert.strictEqual(t.title, '客户回访');
  assert.strictEqual(t.startMin, 15 * 60); // 15:00
  assert.strictEqual(t.estMin, 60);
  assert.ok(t.deadline); // 截止 = 周三 15:00
});
test('单时刻固定（8.25）：只有时刻无日期也返回 startMin；纯标题不返回', () => {
  const t1 = Parser.parseTaskLine('下午3点 开会', { now: NOW, defaultImportance: 'medium' });
  assert.strictEqual(t1.startMin, 15 * 60);
  const t2 = Parser.parseTaskLine('写周报', { now: NOW, defaultImportance: 'medium' });
  assert.strictEqual(t2.startMin, null);
});
test('执行日 vs 截止（8.26）：「明天看电影」返回 onDate（安排在那天），「明晚前交周报」不返回', () => {
  const a = Parser.parseTaskLine('明天看电影 高', { now: NOW, defaultImportance: 'medium' });
  assert.ok(a.onDate, '「明天看电影」应返回 onDate');
  assert.strictEqual(a.title, '看电影');
  const b = Parser.parseTaskLine('明天前交周报 2小时', { now: NOW, defaultImportance: 'medium' });
  assert.strictEqual(b.onDate, null, '「明天前交周报」是截止语义，不应返回 onDate');
  assert.ok(b.deadline);
  const c = Parser.parseTaskLine('后天整理资料 1小时', { now: NOW, defaultImportance: 'medium' });
  assert.ok(c.onDate, '「后天整理资料」应返回 onDate');
  const d = Parser.parseTaskLine('提前看电影', { now: NOW, defaultImportance: 'medium' });
  assert.strictEqual(d.onDate, null, '「提前」不应被当作截止词');
  // 8.27：执行日语义下不应再产生「当天 23:59」的伪截止，否则当天排不下会被误判为「超截止无法排」
  const e = Parser.parseTaskLine('今天看电影', { now: NOW, defaultImportance: 'medium' });
  assert.ok(e.onDate, '「今天看电影」应返回 onDate');
  assert.strictEqual(e.deadline, null, '执行日语义下 deadline 应为 null（不再设当天 23:59 伪截止）');
});
test('执行日 vs 截止（8.26）：写明了具体时刻/起止的不返回 onDate（走 lock 固定）', () => {
  const a = Parser.parseTaskLine('周三下午3点 客户回访', { now: NOW, defaultImportance: 'medium' });
  assert.strictEqual(a.onDate, null);
  assert.strictEqual(a.startMin, 15 * 60);
  const b = Parser.parseTaskLine('明天下午14点-17点参加志愿者活动', { now: NOW, defaultImportance: 'medium' });
  assert.strictEqual(b.onDate, null);
  assert.strictEqual(b.startMin, 14 * 60);
});

console.log('\n[2] 排程引擎');
test('重要度驱动：高优占 09:00–11:00 黄金时段，中、低依次排入', () => {
  const tasks = [
    mkTask('B', '低优任务', 'low', 60),
    mkTask('C', '中优任务', 'medium', 60),
    mkTask('A', '高优任务', 'high', 120)
  ];
  const r = sched(tasks);
  assert.strictEqual(hm(r.placements.A.start), '09:00');
  assert.strictEqual(hm(r.placements.A.end), '11:00');
  assert.ok(r.placements.A.reason.includes('精力高峰'));
  assert.strictEqual(dayOf(r.placements.A.start), '12/30');
  assert.strictEqual(hm(r.placements.C.start), '11:00');
  assert.strictEqual(hm(r.placements.B.start), '13:00');
  assert.strictEqual(r.unplaced.length, 0);
});
test('临近截止插队：明天 10:00 截止的低优任务先排，高优任务让到 09:30 后', () => {
  const tasks = [
    mkTask('A', '高优任务', 'high', 120),
    mkTask('D', '临近截止任务', 'low', 30, new Date(2026, 11, 30, 10, 0, 0))
  ];
  const r = sched(tasks);
  assert.strictEqual(hm(r.placements.D.start), '09:00');
  assert.ok(r.placements.D.reason.includes('截止'));
  assert.strictEqual(hm(r.placements.A.start), '09:30');
});
test('截止是硬上限：排不下进 unplaced(deadline)', () => {
  const tasks = [mkTask('X', '写方案', 'low', 120, new Date(2026, 11, 30, 10, 30, 0))];
  const r = sched(tasks);
  assert.strictEqual(r.placements.X, undefined);
  assert.strictEqual(r.unplaced.length, 1);
  assert.strictEqual(r.unplaced[0].reason, 'deadline');
});
test('避开固定日程：09:00–11:00 有会后，高优 2h 任务排到 13:00', () => {
  const tasks = [mkTask('A', '高优任务', 'high', 120)];
  const events = [{ id: 'e1', title: '周会', date: '2026-12-30', startMin: 540, endMin: 660, kind: 'event' }];
  const r = sched(tasks, events);
  assert.strictEqual(dayOf(r.placements.A.start), '12/30');
  assert.strictEqual(hm(r.placements.A.start), '13:00');
  assert.strictEqual(hm(r.placements.A.end), '15:00');
});
test('午休 12:00–13:00 不可排', () => {
  const tasks = [];
  for (let i = 0; i < 3; i++) tasks.push(mkTask('T' + i, '任务' + i, 'medium', 60));
  const r = sched(tasks);
  assert.strictEqual(hm(r.placements.T0.start), '09:00');
  assert.strictEqual(hm(r.placements.T1.start), '10:00');
  assert.strictEqual(hm(r.placements.T2.start), '11:00');
  const tasks2 = tasks.concat([mkTask('T3', '任务3', 'medium', 60)]);
  const r2 = sched(tasks2);
  assert.strictEqual(hm(r2.placements.T3.start), '13:00');
});
test('空出时段不排任务，冲突任务顺延', () => {
  const tasks = [mkTask('A', '任务A', 'high', 60), mkTask('B', '任务B', 'medium', 60)];
  const blocks = [{ id: 'b1', label: '空出', date: '2026-12-30', startMin: 540, endMin: 660 }];
  const r = sched(tasks, [], blocks);
  assert.strictEqual(hm(r.placements.A.start), '11:00');
  assert.strictEqual(hm(r.placements.B.start), '13:00');
});
test('今天已下班（21:00）→ 自动排到明天，且不显示“顺延”提示', () => {
  const r = sched([mkTask('A', '任务', 'high', 30)]);
  assert.strictEqual(dayOf(r.placements.A.start), '12/30');
  assert.ok(!r.placements.A.reason.includes('顺延'));
});
test('白天当天余量被占满后，后续任务顺延到明天并提示“前序时段已满”', () => {
  const now = new Date(2026, 11, 30, 10, 0, 0); // 周三 10:00，今天剩 10-12（2h）+ 13-18（5h）
  const tasks = [
    mkTask('X', '上午任务', 'medium', 120),
    mkTask('Z', '下午任务', 'medium', 300),
    mkTask('Y', '溢出任务', 'medium', 60)
  ];
  const r = sched(tasks, [], [], now);
  assert.strictEqual(hm(r.placements.X.start), '10:00');
  assert.strictEqual(hm(r.placements.Z.start), '13:00');
  assert.strictEqual(dayOf(r.placements.Y.start), '12/31');
  assert.ok(r.placements.Y.reason.includes('前序时段已满'));
});
test('进行中保护：重排时不挪动正在执行的任务，其他任务避开它', () => {
  const t0 = new Date(2026, 11, 30, 9, 0, 0);
  const tasks = [mkTask('A', '正在做的任务', 'high', 120), mkTask('B', '新任务', 'medium', 60)];
  const oldSch = sched([tasks[0]], [], [], t0);
  assert.strictEqual(hm(oldSch.placements.A.start), '09:00');
  const t1 = new Date(2026, 11, 30, 9, 40, 0); // 已进行 40 分钟
  const r = Scheduler.scheduleWithProtection({
    tasks: tasks, events: [], blocks: [], settings: SETTINGS, now: t1
  }, oldSch);
  assert.strictEqual(hm(r.placements.A.start), '09:00');
  assert.strictEqual(hm(r.placements.A.end), '11:00');
  assert.strictEqual(hm(r.placements.B.start), '11:00');
});
test('超期任务最先排，不因截止硬上限排不进', () => {
  const tasks = [mkTask('O', '已超期任务', 'low', 30, new Date(2026, 11, 29, 12, 0, 0))];
  const r = sched(tasks);
  assert.ok(r.placements.O);
  assert.ok(r.placements.O.reason.includes('超期'));
  assert.strictEqual(hm(r.placements.O.start), '09:00');
});
test('全部排满时进 unplaced(capacity)', () => {
  const tasks = [];
  for (let d = 0; d < 12; d++) tasks.push(mkTask('C' + d, '大任务' + d, 'medium', 300));
  const r = sched(tasks);
  assert.ok(r.unplaced.some(u => u.reason === 'capacity'));
});

console.log('\n[3] AI 对话改排程');
const baseTasks = [
  mkTask('A', '完成项目方案初稿', 'high', 120, new Date(2026, 11, 30, 18, 0, 0)),
  mkTask('B', '整理会议纪要', 'medium', 60),
  mkTask('C', '阅读行业报告', 'low', 60)
];
function chatState(tasks) {
  const t = tasks || baseTasks;
  const schedule = sched(t);
  return { tasks: t, events: [], blocks: [], settings: SETTINGS, schedule };
}
test('空出时段：「明天下午2-4点空出来，别排任务」生成待确认方案', () => {
  const st = chatState();
  const res = Chat.buildPlan('明天下午2-4点空出来，别排任务', st, NOW);
  assert.strictEqual(res.intent, 'block');
  assert.ok(res.plan);
  assert.strictEqual(res.plan.state.blocks.length, 1);
  assert.strictEqual(res.plan.state.blocks[0].date, '2026-12-30');
  assert.strictEqual(res.plan.state.blocks[0].startMin, 14 * 60);
  assert.strictEqual(res.plan.state.blocks[0].endMin, 16 * 60);
  assert.ok(res.reply.includes('14:00–16:00'));
  // 未确认前原状态不变
  assert.strictEqual(st.blocks.length, 0);
  // 冲突任务被移出该时段
  Object.values(res.plan.schedule.placements).forEach(p => {
    const s = new Date(p.start), e = new Date(p.end);
    const ps = s.getHours() * 60 + s.getMinutes(), pe = e.getHours() * 60 + e.getMinutes();
    assert.ok(!(dayOf(p.start) === '12/30' && ps < 960 && pe > 840), p.taskId + ' 仍与空出时段重叠');
  });
  assert.ok(res.plan.summary.includes('排程无变化'));
});
test('空出时段只有「下午」→ 13:00–18:00', () => {
  const res = Chat.buildPlan('明天下午空出来别排任务', chatState(), NOW);
  assert.ok(res.plan);
  assert.strictEqual(res.plan.state.blocks[0].startMin, 13 * 60);
  assert.strictEqual(res.plan.state.blocks[0].endMin, 18 * 60);
});
test('空出时段没说时间 → 先反问，不改排程', () => {
  const res = Chat.buildPlan('明天空出来别排任务', chatState(), NOW);
  assert.strictEqual(res.plan, null);
  assert.ok(res.reply.includes('哪个时段'));
});
test('临时有事没给时间 → 先反问，不改排程', () => {
  const res = Chat.buildPlan('临时周四要见客户，帮我把任务重排，重要的先做', chatState(), NOW);
  assert.strictEqual(res.intent, 'event');
  assert.strictEqual(res.plan, null);
  assert.ok(res.reply.includes('几点'));
});
test('临时有事带时间：「临时周四14:00-15:30见客户」→ 固定日程并重排', () => {
  const st = chatState();
  const res = Chat.buildPlan('临时周四14:00-15:30见客户，帮我重排', st, NOW);
  assert.ok(res.plan);
  assert.strictEqual(res.plan.state.events.length, 1);
  const ev = res.plan.state.events[0];
  assert.strictEqual(ev.date, '2026-12-31');
  assert.strictEqual(ev.startMin, 14 * 60);
  assert.strictEqual(ev.endMin, 15 * 60 + 30);
  assert.strictEqual(ev.title, '见客户');
  assert.ok(res.reply.includes('见客户'));
});
test('按重要度重排：已是最优 → 无需调整', () => {
  const res = Chat.buildPlan('按重要程度重排，重要的先做', chatState(), NOW);
  assert.strictEqual(res.intent, 'reorder');
  assert.strictEqual(res.plan, null);
  assert.ok(res.reply.includes('已经是按重要程度排好的'));
});
test('留出专注：「明天上午留出专注时间」→ 09:00–12:00 专注时段', () => {
  const res = Chat.buildPlan('明天上午留出专注时间', chatState(), NOW);
  assert.ok(res.plan);
  const ev = res.plan.state.events[0];
  assert.strictEqual(ev.title, '专注时段');
  assert.strictEqual(ev.startMin, 9 * 60);
  assert.strictEqual(ev.endMin, 12 * 60);
});
test('留出专注（不限定时段）→ 默认 90 分钟，落在黄金时段', () => {
  const res = Chat.buildPlan('明天留出专注时间', chatState(), NOW);
  assert.ok(res.plan);
  const ev = res.plan.state.events[0];
  assert.strictEqual(ev.startMin, 9 * 60);
  assert.strictEqual(ev.endMin, 10 * 60 + 30);
});
test('空出时段后差异预览：原 09:00 高优任务被移到 13:00（确认前只存在于 plan）', () => {
  const st = chatState([mkTask('A', '完成项目方案初稿', 'high', 120)]);
  assert.strictEqual(hm(st.schedule.placements.A.start), '09:00');
  const res = Chat.buildPlan('明天上午9点到11点空出来', st, NOW);
  assert.ok(res.plan);
  assert.strictEqual(hm(res.plan.schedule.placements.A.start), '13:00');
  const move = res.plan.changes.find(c => c.taskId === 'A');
  assert.ok(move && move.kind === 'moved');
  assert.strictEqual(hm(move.from.start), '09:00');
  assert.strictEqual(hm(move.to.start), '13:00');
  // 原始状态与旧排程未被修改
  assert.strictEqual(st.blocks.length, 0);
  assert.strictEqual(hm(st.schedule.placements.A.start), '09:00');
});
test('对话包含「开会」但意图为空出时段时按空出处理', () => {
  const res = Chat.buildPlan('明天下午2-4点我要开会，别排任务', chatState(), NOW);
  assert.ok(res.plan);
  assert.strictEqual(res.plan.state.blocks.length, 1);
});

console.log('\n[4] 对话增强：多轮澄清 / 取消 / 改重要度 / 查安排');
test('空出时段没有冲突任务时：方案保留但摘要明确“排程无变化”', () => {
  const st = chatState([mkTask('B', '整理会议纪要', 'medium', 60)]);
  // B 排在 09:00–10:00，空出 14:00–16:00 不影响任何任务
  const res = Chat.buildPlan('明天下午2-4点空出来', st, NOW);
  assert.ok(res.plan);
  assert.strictEqual(res.plan.changes.length, 0);
  assert.ok(res.plan.summary.includes('排程无变化'));
  assert.strictEqual(res.plan.state.blocks.length, 1);
});
test('多轮澄清（临时有事）：先反问 → 补充时间后生成日程并重排', () => {
  const st = chatState();
  const ask = Chat.buildPlan('临时周四要见客户，帮我把任务重排，重要的先做', st, NOW);
  assert.strictEqual(ask.plan, null);
  assert.ok(ask.ask && ask.ask.kind === 'event-time');
  assert.strictEqual(ask.ask.dayRaw, '周四');
  assert.strictEqual(ask.ask.title, '见客户');
  // 用户只补充时间
  const res = Chat.buildPlan('下午2点到3点半', Object.assign({}, st, { pendingAsk: ask.ask }), NOW);
  assert.ok(res.plan, '补充时间后应生成方案');
  assert.strictEqual(res.intent, 'event');
  const ev = res.plan.state.events[0];
  assert.strictEqual(ev.date, '2026-12-31');
  assert.strictEqual(ev.startMin, 14 * 60);
  assert.strictEqual(ev.endMin, 15 * 60 + 30);
  assert.strictEqual(ev.title, '见客户');
  assert.ok(!res.ask);
});
test('多轮澄清（空出时段）：先反问 → 补充时段后生成空出', () => {
  const st = chatState();
  const ask = Chat.buildPlan('明天空出来别排任务', st, NOW);
  assert.strictEqual(ask.plan, null);
  assert.ok(ask.ask && ask.ask.kind === 'block-time');
  assert.strictEqual(ask.ask.dayRaw, '明天');
  const res = Chat.buildPlan('下午2点到4点', Object.assign({}, st, { pendingAsk: ask.ask }), NOW);
  assert.ok(res.plan);
  assert.strictEqual(res.intent, 'block');
  const b = res.plan.state.blocks[0];
  assert.strictEqual(b.date, '2026-12-30');
  assert.strictEqual(b.startMin, 14 * 60);
  assert.strictEqual(b.endMin, 16 * 60);
});
test('多轮澄清：用户说「算了」→ 取消补充，不生成方案', () => {
  const st = chatState();
  const ask = Chat.buildPlan('临时周四要见客户', st, NOW);
  const res = Chat.buildPlan('算了', Object.assign({}, st, { pendingAsk: ask.ask }), NOW);
  assert.strictEqual(res.plan, null);
  assert.strictEqual(res.ask, null);
  assert.ok(res.reply.includes('取消'));
});
test('多轮澄清：用户没补时间而是提新需求 → 按新需求处理', () => {
  const st = chatState();
  const ask = Chat.buildPlan('明天空出来别排任务', st, NOW);
  const res = Chat.buildPlan('按重要程度重排，重要的先做', Object.assign({}, st, { pendingAsk: ask.ask }), NOW);
  assert.strictEqual(res.intent, 'reorder');
  assert.ok(!res.ask);
});
test('对话取消空出时段：移除对应 block 并恢复任务可排', () => {
  const st = chatState([mkTask('A', '完成项目方案初稿', 'high', 120)]);
  const first = Chat.buildPlan('明天上午9点到11点空出来', st, NOW);
  assert.ok(first.plan);
  const applied = { tasks: st.tasks, events: first.plan.state.events, blocks: first.plan.state.blocks, settings: SETTINGS };
  applied.schedule = Scheduler.schedule({ tasks: applied.tasks, events: applied.events, blocks: applied.blocks, settings: SETTINGS, now: NOW });
  assert.strictEqual(hm(applied.schedule.placements.A.start), '13:00');
  const res = Chat.buildPlan('取消明天上午的空出', applied, NOW);
  assert.strictEqual(res.intent, 'cancel');
  assert.ok(res.plan);
  assert.strictEqual(res.plan.state.blocks.length, 0);
  assert.ok(res.reply.includes('取消'));
  // 任务回到黄金时段
  assert.strictEqual(hm(res.plan.schedule.placements.A.start), '09:00');
});
test('对话取消固定日程：移除对应 event', () => {
  const st = chatState();
  const first = Chat.buildPlan('临时周四14:00-15:30见客户，帮我重排', st, NOW);
  const applied = { tasks: st.tasks, events: first.plan.state.events, blocks: [], settings: SETTINGS };
  applied.schedule = Scheduler.schedule({ tasks: applied.tasks, events: applied.events, blocks: [], settings: SETTINGS, now: NOW });
  const res = Chat.buildPlan('周四见客户取消了', applied, NOW);
  assert.strictEqual(res.intent, 'cancel');
  assert.ok(res.plan);
  assert.strictEqual(res.plan.state.events.length, 0);
});
test('对话取消：没有可取消的时段 → 说明当前已设置，不生成方案', () => {
  const res = Chat.buildPlan('取消明天下午的空出', chatState(), NOW);
  assert.strictEqual(res.intent, 'cancel');
  assert.strictEqual(res.plan, null);
  assert.ok(res.reply.includes('没有找到'));
});
test('对话改重要度：「把阅读行业报告改成高优先级」→ 更新等级并重排', () => {
  const st = chatState();
  const res = Chat.buildPlan('把阅读行业报告改成高优先级', st, NOW);
  assert.strictEqual(res.intent, 'importance');
  assert.ok(res.plan);
  const c = res.plan.state.tasks.find(t => t.id === 'C');
  assert.strictEqual(c.importance, 'high');
  // 原状态未被修改
  assert.strictEqual(st.tasks.find(t => t.id === 'C').importance, 'low');
  // 高优后从 13:00 提前到 11:00
  assert.strictEqual(hm(res.plan.schedule.placements.C.start), '11:00');
  assert.ok(res.reply.includes('高'));
});
test('对话改重要度：已经是该等级 → 不生成方案', () => {
  const st = chatState();
  const res = Chat.buildPlan('把完成项目方案初稿设为高', st, NOW);
  assert.strictEqual(res.intent, 'importance');
  assert.strictEqual(res.plan, null);
  assert.ok(res.reply.includes('已经是'));
});
test('对话改重要度：找不到对应任务 → 列出当前待办', () => {
  const res = Chat.buildPlan('把写年终总结改成低优先级', chatState(), NOW);
  assert.strictEqual(res.plan, null);
  assert.ok(res.reply.includes('没找到'));
  assert.ok(res.reply.includes('完成项目方案初稿'));
});
test('对话查询安排：「明天还有什么安排」→ 列出任务与空闲时段，不改排程', () => {
  const st = chatState();
  const res = Chat.buildPlan('明天还有什么安排', st, NOW);
  assert.strictEqual(res.intent, 'query');
  assert.strictEqual(res.plan, null);
  assert.ok(res.reply.includes('完成项目方案初稿'));
  assert.ok(res.reply.includes('空闲可排'));
  assert.ok(res.reply.includes('09:00–11:00') || res.reply.includes('13:00'));
});
test('对话查询安排：「今天几点有空」→ 只列今天', () => {
  const res = Chat.buildPlan('今天几点有空', chatState(), NOW);
  assert.strictEqual(res.intent, 'query');
  assert.ok(res.reply.includes('今天(12/29)'));
  assert.ok(res.reply.includes('还没有排任务'));
});
test('空出时段的口语说法：「明天下午2-4点不做事」', () => {
  const res = Chat.buildPlan('明天下午2-4点不做事', chatState(), NOW);
  assert.ok(res.plan);
  assert.strictEqual(res.intent, 'block');
  assert.strictEqual(res.plan.state.blocks[0].startMin, 14 * 60);
});
test('「周四要出门」无时间 → 识别为临时事务并反问时间', () => {
  const res = Chat.buildPlan('周四要出门', chatState(), NOW);
  assert.strictEqual(res.intent, 'event');
  assert.strictEqual(res.plan, null);
  assert.ok(res.ask && res.ask.kind === 'event-time');
  assert.strictEqual(res.ask.title, '外出');
});


console.log('\n[5] 周末不排程');
function schedSkip(tasks, now) {
  return Scheduler.schedule({ tasks, events: [], blocks: [], settings: Object.assign({}, SETTINGS, { skipWeekends: true }), now });
}
const THU = new Date(2026, 11, 24, 9, 0, 0); // 2026-12-24 周四 09:00
test('skipWeekends：周六/周日不产生可排空档，工作日正常', () => {
  const b = Scheduler.buildDays(THU, Object.assign({}, SETTINGS, { skipWeekends: true }), [], []);
  const sat = b.days.find(d => d.key === '2026-12-26');
  const sun = b.days.find(d => d.key === '2026-12-27');
  const mon = b.days.find(d => d.key === '2026-12-28');
  assert.stereotype;
  assert.strictEqual(sat.skipped, true);
  assert.strictEqual(sun.skipped, true);
  assert.strictEqual(sat.free.length, 0);
  assert.strictEqual(sun.free.length, 0);
  assert.strictEqual(mon.skipped, false);
  assert.ok(mon.free.length > 0);
});
test('skipWeekends：默认关闭时周末照常排程', () => {
  const b = Scheduler.buildDays(THU, Object.assign({}, SETTINGS, { skipWeekends: false }), [], []);
  const sat = b.days.find(d => d.key === '2026-12-26');
  assert.strictEqual(sat.skipped, false);
  assert.ok(sat.free.length > 0);
});
test('skipWeekends：任务跳过周末顺延到周一，并写进理由', () => {
  const tasks = [1, 2, 3].map((n, i) => ({ id: 'S' + i, title: '任务' + i, importance: 'medium', estMin: 300, deadline: null, done: false, createdAt: THU.toISOString() }));
  tasks[2].id = 'S2';
  const r = schedSkip(tasks, THU);
  // 周四、周五各放 300 分钟，第三项 300 分钟只能落到周一 12/28
  assert.strictEqual(r.placements.S0.dayKey, '2026-12-24');
  assert.strictEqual(r.placements.S1.dayKey, '2026-12-25');
  assert.strictEqual(r.placements.S2.dayKey, '2026-12-28');
  assert.strictEqual(r.placements.S2.skippedWeekend, true);
  assert.ok(r.placements.S2.reason.includes('周末不排程'));
  assert.ok(r.placements.S2.reason.includes('12/28'));
});
test('skipWeekends：全新一周（从周日 12/27 起算）任务排到周一 12/28', () => {
  const SUN = new Date(2026, 11, 27, 10, 0, 0);
  const r = schedSkip([mkTask('W1', '写周报', 'high', 60)], SUN);
  assert.strictEqual(r.placements.W1.dayKey, '2026-12-28');
  assert.strictEqual(r.placements.W1.skippedWeekend, true);
  assert.ok(r.placements.W1.reason.includes('周末不排程'));
});
test('skipWeekends：固定的周六日程仍保留为忙碌（不被任务占用）', () => {
  const events = [{ id: 'e1', title: '周六加班', date: '2026-12-26', startMin: 600, endMin: 660, kind: 'event' }];
  const b = Scheduler.buildDays(THU, Object.assign({}, SETTINGS, { skipWeekends: true }), events, []);
  const sat = b.days.find(d => d.key === '2026-12-26');
  assert.strictEqual(sat.skipped, true);
  assert.strictEqual(sat.free.length, 0);
  assert.strictEqual(sat.busy.length, 1);
});
test('skipWeekends：schedule 返回 settings.skipWeekends 透传', () => {
  const r = schedSkip([mkTask('X1', '任务', 'medium', 30)], THU);
  assert.strictEqual(r.settings.skipWeekends, true);
});
test('skipWeekends：进行中保护重排同样遵循周末不排程', () => {
  const tasks = [mkTask('P1', '进行中', 'high', 60), mkTask('P2', '后续任务', 'medium', 300), mkTask('P3', '后续任务2', 'medium', 300), mkTask('P4', '后续任务3', 'medium', 300)];
  const first = schedSkip(tasks, THU);
  // 假设 P1 原排在周四 09:00–10:00，当前时刻 09:30 → 保护原位；其余仍不能落在周末
  const r2 = Scheduler.scheduleWithProtection({ tasks, events: [], blocks: [], settings: Object.assign({}, SETTINGS, { skipWeekends: true }), now: new Date(2026, 11, 24, 9, 30, 0) }, first);
  Object.keys(r2.placements).forEach(id => {
    const p = r2.placements[id];
    assert.notStrictEqual(p.dayKey, '2026-12-26', id + ' 不应排在周六');
    assert.notStrictEqual(p.dayKey, '2026-12-27', id + ' 不应排在周日');
  });
  assert.strictEqual(r2.placements.P1.start, first.placements.P1.start);
});

console.log('\n[6] 语音文本纠错');
test('voice：口语时刻 → 阿拉伯数字（上午九点到十一点）', () => {
  const n = Voice.normalize('明天上午九点到十一点开会');
  assert.ok(n.includes('上午9点到11点'), n);
  const r = Parser.parseTimeRange(n);
  assert.strictEqual(r.startMin, 9 * 60);
  assert.strictEqual(r.endMin, 11 * 60);
});
test('voice：两点半 / 十点一刻 / 零五分', () => {
  assert.ok(Voice.normalize('明天下午两点半见客户').includes('下午2点半'));
  assert.ok(Voice.normalize('后天十点一刻体检').includes('10点15分'));
  assert.ok(Voice.normalize('明天上午九点零五分提交').includes('9点5分'));
  assert.strictEqual(Voice.cnNumToInt('二十三'), 23);
  assert.strictEqual(Voice.cnNumToInt('一百零五'), 105);
  assert.strictEqual(Voice.cnNumToInt('十二'), 12);
});
test('voice：口语时长 → 解析器写法（一个半小时 / 二十分钟 / 半小时）', () => {
  assert.ok(Voice.normalize('阅读报告一个半小时').includes('1.5小时'));
  assert.ok(Voice.normalize('提交评审二十分钟').includes('20分钟'));
  assert.ok(Voice.normalize('整理纪要半小时').includes('半小时'));
  const d = Parser.extractDuration(Voice.normalize('阅读报告一个半小时'));
  assert.strictEqual(d.estMin, 90);
});
test('voice：口语周末改排程（明天下午两点到四点空出来别排任务）→ 对话生成 block 方案', () => {
  const text = Voice.normalize('明天下午两点到四点空出来，别排任务');
  const res = Chat.buildPlan(text, { tasks: [], events: [], blocks: [], settings: SETTINGS, schedule: { placements: {}, unplaced: [] }, pendingAsk: null }, NOW);
  assert.ok(res.plan);
  assert.strictEqual(res.intent, 'block');
  assert.strictEqual(res.plan.meta.block.startMin, 14 * 60);
  assert.strictEqual(res.plan.meta.block.endMin, 16 * 60);
});
test('voice：口语临时事务（周四两点半见客户）→ 对话生成 event 方案', () => {
  const text = Voice.normalize('临时周四下午两点半见客户，帮我重排');
  const res = Chat.buildPlan(text, chatState(), NOW);
  assert.ok(res.plan);
  assert.strictEqual(res.intent, 'event');
  assert.strictEqual(res.plan.meta.event.startMin, 14 * 60 + 30);
});
test('voice：口语待办（明天上午九点开会一个半小时 重要）→ 解析出时长与重要度', () => {
  const text = Voice.normalize('明天上午九点开会 一个半小时 重要');
  const t = Parser.parseTaskLine(text, { now: NOW, defaultImportance: 'medium' });
  assert.ok(t.title.includes('开会'), t.title);
  assert.strictEqual(t.estMin, 90);
  assert.strictEqual(t.importance, 'high');
  assert.strictEqual(dayOf(t.deadline), '12/30');
  assert.strictEqual(hm(t.deadline), '09:00');
});
test('voice：口头禅/标点清理后仍保留语义', () => {
  const n = Voice.normalize('嗯，那个，明天下午两点到四点，空出来吧');
  assert.ok(n.includes('明天下午2点到4点'));
  assert.ok(n.includes('空出来'));
});
test('voice：Vosk 词间空格缝合（别 排 任务 → 别排任务；别 任务 → 别排任务）', () => {
  assert.strictEqual(Voice.normalize('明天下午 两点 到 四点 空 出来 别 排 任务'), '明天下午2点到4点 空出来 别排任务');
  assert.strictEqual(Voice.normalize('明天下午 两点 到 四点 空 出来 别 任务'), '明天下午2点到4点 空出来 别排任务');
  // 真实语音链路 = Voice.normalize 后再进对话层：能识别为“空出时段”并落到 14:00–16:00
  const raw = Chat.buildPlan(Voice.normalize('明天下午 两点 到 四点 空 出来 别 任务'), chatState(), NOW);
  assert.strictEqual(raw.intent, 'block');
  assert.ok(raw.plan);
  assert.strictEqual(raw.plan.meta.block.startMin, 14 * 60);
  assert.strictEqual(raw.plan.meta.block.endMin, 16 * 60);
});
test('voice：解析器把时段范围写成截止时间并清理标题（下午2点到4点 → 16:00）', () => {
  const t = Parser.parseTaskLine('明天下午2点到4点空出来别排任务', { now: NOW });
  assert.strictEqual(t.title, '空出来别排任务');
  assert.strictEqual(dayOf(t.deadline), '12/30');
  assert.strictEqual(hm(t.deadline), '16:00');
  const t2 = Parser.parseTaskLine('明天 14:00-16:00 空出来 别排任务', { now: NOW });
  assert.strictEqual(t2.title, '空出来 别排任务');
  assert.strictEqual(hm(t2.deadline), '16:00');
  // 单时刻写法保持原行为
  const t3 = Parser.parseTaskLine('明天 15:00 空出来 别排任务', { now: NOW });
  assert.strictEqual(t3.title, '空出来 别排任务');
  assert.strictEqual(hm(t3.deadline), '15:00');
});
test('voice：小数时长不被误切成两个数字（1.5小时 → 90 分钟，标题不含残留数字）', () => {
  const t = Parser.parseTaskLine('明天上午9点开会1.5小时 重要', { now: NOW });
  assert.strictEqual(t.title, '开会');
  assert.strictEqual(t.estMin, 90);
  assert.strictEqual(t.importance, 'high');
});
test('录入：明确写了起止时间（14点-17点）时自动按区间算时长并保留开始时刻，无需再选做多久', () => {
  const t = Parser.parseTaskLine('明天下午14点-17点参加需要参加志愿者活动', { now: NOW });
  assert.strictEqual(t.title, '参加需要参加志愿者活动');
  assert.strictEqual(t.estMin, 180);       // 3 小时，不再默认 30 分钟
  assert.strictEqual(t.startMin, 840);      // 14:00
  assert.strictEqual(hm(t.deadline), '17:00');
  const t2 = Parser.parseTaskLine('明天下午2点到5点参加志愿者活动', { now: NOW });
  assert.strictEqual(t2.estMin, 180);
  assert.strictEqual(t2.startMin, 840);
  assert.strictEqual(hm(t2.deadline), '17:00');
  const t3 = Parser.parseTaskLine('明天14:00-17:00 参加志愿者活动', { now: NOW });
  assert.strictEqual(t3.estMin, 180);
  assert.strictEqual(t3.startMin, 840);
  assert.strictEqual(hm(t3.deadline), '17:00');
});
test('录入：只写「下午/晚上」这类模糊时段词不算明确起止，时长仍用默认（不误算成整个时段）', () => {
  const t = Parser.parseTaskLine('明天下午参加志愿者活动', { now: NOW });
  assert.strictEqual(t.estMin, 30);
  assert.strictEqual(t.startMin, null);
});
test('voice：纠错保留小数点（1.5小时 不会被标点清理拆成 1 5小时）', () => {
  assert.strictEqual(Voice.normalize('明天上午九点开会一个半小时 重要'), '明天上午9点开会1.5小时 重要');
  assert.strictEqual(Voice.normalize('看报告 2.5小时'), '看报告 2.5小时');
  // 句末句号仍会被清理
  assert.strictEqual(Voice.normalize('明天下午2点到4点空出来。'), '明天下午2点到4点空出来');
});
test('voice：纠错幂等（已整理文本再次 normalize 不变，用于核对态手动修改后再确认）', () => {
  ['明天上午9点开会1.5小时 重要', '明天下午2点到4点 空出来 别排任务', '后天下午3点写周报 45分钟 高'].forEach((s) => {
    assert.strictEqual(Voice.normalize(s), s);
  });
});

console.log('\n[7] 手动固定时段（任务锁定）');
function lockOf(date, startMin, endMin) { return { date, startMin, endMin }; }
test('固定时段：低优任务固定在 10:00–11:00，高优任务先排 09:00–10:00，其余避让', () => {
  const A = mkTask('A', '低优但固定', 'low', 60);
  A.lock = lockOf('2026-12-30', 600, 660);
  const B = mkTask('B', '高优任务', 'high', 60);
  const C = mkTask('C', '中优任务', 'medium', 60);
  const r = sched([A, B, C]);
  assert.strictEqual(hm(r.placements.A.start), '10:00');
  assert.strictEqual(hm(r.placements.A.end), '11:00');
  assert.strictEqual(r.placements.A.locked, true);
  assert.ok(r.placements.A.reason.includes('手动固定'));
  assert.strictEqual(hm(r.placements.B.start), '09:00');
  assert.strictEqual(hm(r.placements.B.end), '10:00');
  assert.strictEqual(hm(r.placements.C.start), '11:00');
  assert.strictEqual(r.unplaced.length, 0);
});
test('固定时段：可固定在工作时段之外（20:00–21:00）', () => {
  const A = mkTask('A', '晚上健身', 'low', 60);
  A.lock = lockOf('2026-12-30', 20 * 60, 21 * 60);
  const r = sched([A]);
  assert.strictEqual(hm(r.placements.A.start), '20:00');
  assert.strictEqual(hm(r.placements.A.end), '21:00');
  assert.strictEqual(r.placements.A.dayKey, '2026-12-30');
});
test('固定时段：已经过去的 lock 失效，任务回到自动排程', () => {
  const A = mkTask('A', '昨天的固定', 'low', 60);
  A.lock = lockOf('2026-12-28', 600, 660);
  const r = sched([A]);
  // NOW 是 12/29 21:00 → 自动排到 12/30 09:00 之后（低优顺延到 10:00 起也无妨，只需不在过去）
  assert.ok(Date.parse(r.placements.A.start) > NOW.getTime());
  assert.ok(!r.placements.A.locked);
  assert.ok(r.placements.A.dayKey === '2026-12-30' || r.placements.A.dayKey === '2026-12-31');
});
test('固定时段：不受排程窗口（7 天）限制，远期固定也能落位展示', () => {
  const A = mkTask('A', '远期体检', 'medium', 60);
  A.lock = lockOf('2027-01-08', 9 * 60, 10 * 60);
  const r = sched([A]);
  assert.strictEqual(r.placements.A.dayKey, '2027-01-08');
  assert.strictEqual(hm(r.placements.A.start), '09:00');
  assert.ok(r.placements.A.dayLabel.includes('1/8'));
});
test('固定时段：与进行中保护重排兼容，锁定的任务仍留在固定时段', () => {
  const t0 = new Date(2026, 11, 30, 9, 0, 0);
  const A = mkTask('A', '正在做的任务', 'high', 120);
  const B = mkTask('B', '固定任务', 'low', 60);
  B.lock = lockOf('2026-12-30', 15 * 60, 16 * 60);
  const first = Scheduler.scheduleWithProtection({ tasks: [A, B], events: [], blocks: [], settings: SETTINGS, now: t0 }, null);
  assert.strictEqual(hm(first.placements.A.start), '09:00');
  assert.strictEqual(hm(first.placements.B.start), '15:00');
  // 10:00 再重排：A 进行中保持原位，B 仍固定在 15:00
  const r = Scheduler.scheduleWithProtection({ tasks: [A, B], events: [], blocks: [], settings: SETTINGS, now: new Date(2026, 11, 30, 10, 0, 0) }, first);
  assert.strictEqual(hm(r.placements.A.start), '09:00');
  assert.strictEqual(hm(r.placements.B.start), '15:00');
});
test('固定时段：进行中的任务被手动改到新固定时段时，按新固定时段落位', () => {
  const t0 = new Date(2026, 11, 30, 9, 0, 0);
  const A = mkTask('A', '进行中任务', 'high', 120);
  const first = sched([A], [], [], t0);
  assert.strictEqual(hm(first.placements.A.start), '09:00');
  A.lock = lockOf('2026-12-30', 16 * 60, 17 * 60);
  const r = Scheduler.scheduleWithProtection({ tasks: [A], events: [], blocks: [], settings: SETTINGS, now: new Date(2026, 11, 30, 9, 40, 0) }, first);
  assert.strictEqual(hm(r.placements.A.start), '16:00');
  assert.strictEqual(hm(r.placements.A.end), '17:00');
  assert.strictEqual(r.placements.A.locked, true);
});
test('固定时段：无效 lock（结束早于开始 / 日期非法）被忽略，按普通任务排', () => {
  const A = mkTask('A', '非法锁', 'low', 60);
  A.lock = lockOf('2026-12-30', 660, 600);
  const r = sched([A]);
  assert.ok(r.placements.A && !r.placements.A.locked);
  assert.notStrictEqual(r.placements.A.dayKey + ' ' + hm(r.placements.A.start), '2026-12-30 10:00');
});
test('只锁日期（8.26）：「明天看电影」不排到今天，落在明天', () => {
  // NOW = 2026-12-29 周二 21:00，明天 = 12-30
  const A = mkTask('A', '看电影', 'high', 30);
  A.onDate = new Date(2026, 11, 30, 0, 0, 0).toISOString(); // 明天
  A.deadline = new Date(2026, 11, 30, 23, 59, 0).toISOString();
  const r = sched([A]);
  assert.ok(r.placements.A, '应能排入');
  assert.strictEqual(r.placements.A.dayKey, '2026-12-30', '不应排到今天');
  assert.ok(r.placements.A.reason.includes('按你指定的日期安排'), 'reason 应说明按指定日期安排');
});
test('只锁日期（8.26）：无 onDate 的高优任务仍按重要度正常排（不误伤）', () => {
  // 用白天时间点验证：无 onDate 的高优任务应优先排入黄金时段，不受 onDate 逻辑影响
  const now2 = new Date(2026, 11, 30, 10, 0, 0); // 12-30 周三 10:00
  const B = mkTask('B', '写代码', 'high', 30);
  B.deadline = new Date(2026, 11, 30, 23, 59, 0).toISOString();
  const r = Scheduler.schedule({ tasks: [B], events: [], blocks: [], settings: SETTINGS, now: now2 });
  assert.strictEqual(r.placements.B.dayKey, '2026-12-30', '无 onDate 应排当天');
  assert.strictEqual(hm(r.placements.B.start), '10:00');
});
test('只锁日期（8.26）：指定日期当天排不下则顺延到之后，而非之前', () => {
  // 明天（12-30）已被固定日程占满，onDate 任务应顺延到 12-31 而非 12-29
  const A = mkTask('A', '看电影', 'medium', 60);
  A.onDate = new Date(2026, 11, 30, 0, 0, 0).toISOString();
  // 12-30 全天被固定日程占满
  const busy = { id: 'ev1', title: '满', kind: 'event', date: '2026-12-30', startMin: 0, endMin: 24 * 60 };
  const r = sched([A], [busy]);
  assert.ok(r.placements.A);
  assert.ok(r.placements.A.dayKey >= '2026-12-30', '应排在指定日期当天或之后，不能排到之前');
  assert.notStrictEqual(r.placements.A.dayKey, '2026-12-29');
});
test('只锁日期（8.27）：执行日当天排不下时顺延，而非被伪截止拦截成 unplaced(deadline)', () => {
  // 现在 12-29 周二 21:00，onDate=今天且今天剩余不足 300 分钟（21:00 后不足）→ 应顺延到明天
  // 修复前：parser 会给「今天」任务附加「今天 23:59」伪截止，导致今天排不下时被硬截止拦截为 unplaced(deadline)
  const A = mkTask('A', '看电影', 'medium', 300);
  A.onDate = new Date(2026, 11, 29, 0, 0, 0).toISOString(); // 今天
  // 关键：不给 deadline（8.27 修复后 parser 不再生成当天 23:59 伪截止）
  const r = sched([A]);
  assert.ok(r.placements.A, '应能顺延排入明天，而非因伪截止 unplaced');
  assert.strictEqual(r.placements.A.dayKey, '2026-12-30', '今天排不下应顺延到明天');
});

test('重复任务：每天固定同一时段，逐日展开到排程窗口内', () => {
  const A = mkTask('A', '写周报', 'medium', 30);
  A.repeat = { freq: 'daily', weekdays: [], startMin: 540, endMin: 570 };
  const r = sched([A]);
  assert.ok(r.expansions && r.expansions.A);
  assert.ok(r.expansions.A.length >= 6); // 窗口 7 天内每天一条（今天 21:00 已过 09:00，从明天起）
  assert.ok(r.placements.A && r.placements.A.locked);
  // 主落位是展开里的第一条
  assert.strictEqual(r.placements.A.dayKey, r.expansions.A[0].dayKey);
  assert.ok(r.placements.A.reason.includes('每天固定'));
});

test('重复任务：每周某天固定，只在命中星期展开', () => {
  const A = mkTask('A', '客户回访', 'medium', 60);
  A.repeat = { freq: 'weekly', weekdays: [4], startMin: 900, endMin: 960 }; // 周四 15:00
  const r = sched([A]); // NOW=2026-12-29 周二，本周四=12/31
  assert.ok(r.expansions && r.expansions.A);
  assert.strictEqual(r.expansions.A.length, 1);
  const d = new Date(r.expansions.A[0].start);
  assert.strictEqual(d.getDay(), 4);
  assert.ok(r.expansions.A[0].reason.includes('每周固定'));
});

test('重复任务：无效 repeat（结束早于开始 / weekly 无星期）回退普通排程', () => {
  const A = mkTask('A', '非法重复', 'low', 60);
  A.repeat = { freq: 'weekly', weekdays: [], startMin: 600, endMin: 540 };
  const r = sched([A]);
  assert.ok(!r.expansions || !r.expansions.A);
  assert.ok(r.placements.A);
});

test('重复任务：占用的时段让其他任务避让', () => {
  const A = mkTask('A', '每天写周报', 'medium', 30);
  A.repeat = { freq: 'daily', weekdays: [], startMin: 540, endMin: 570 };
  const B = mkTask('B', '高优任务', 'high', 60);
  const r = sched([A, B]);
  assert.ok(r.placements.B);
  // B 不应与 A 的 09:00–09:30 重叠（在同一天）
  const aDay = r.expansions.A[0].dayKey;
  const bDay = r.placements.B.dayKey;
  if (aDay === bDay) {
    const overlap = !(r.placements.B.endMin <= r.expansions.A[0].startMin || r.placements.B.startMin >= r.expansions.A[0].endMin);
    assert.strictEqual(overlap, false);
  }
});

console.log('\n[8] 到点提醒与专注计时');
const R_SETTINGS = { remindStart: true, remindDeadlineMin: 30, remindStartLeadMin: 0 };

test('到点提醒：任务开始时触发一次（到点后 3 分钟内），未到点不触发', () => {
  const A = mkTask('A', '写周报', 'high', 60);
  const sch = sched([A]);
  const startMs = Date.parse(sch.placements.A.start);
  assert.strictEqual(Reminders.collect(startMs - 1000, { schedule: sch, tasks: [A], events: [], settings: R_SETTINGS, fired: {} }).length, 0);
  const items = Reminders.collect(startMs + 5000, { schedule: sch, tasks: [A], events: [], settings: R_SETTINGS, fired: {} });
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].kind, 'task-start');
  assert.ok(/写周报/.test(items[0].title));
  assert.ok(/重要度 高/.test(items[0].body));
  // 超过 3 分钟窗口不再提醒
  assert.strictEqual(Reminders.collect(startMs + 4 * 60 * 1000, { schedule: sch, tasks: [A], events: [], settings: R_SETTINGS, fired: {} }).length, 0);
});
test('到点提醒：已提醒过（fired 有 key）不重复；已完成任务不提醒', () => {
  const A = mkTask('A', '写周报', 'high', 60);
  const sch = sched([A]);
  const startMs = Date.parse(sch.placements.A.start);
  const first = Reminders.collect(startMs + 1000, { schedule: sch, tasks: [A], events: [], settings: R_SETTINGS, fired: {} });
  assert.strictEqual(first.length, 1);
  const fired = {};
  fired[first[0].key] = startMs + 1000;
  assert.strictEqual(Reminders.collect(startMs + 2000, { schedule: sch, tasks: [A], events: [], settings: R_SETTINGS, fired }).length, 0);
  A.done = true;
  assert.strictEqual(Reminders.collect(startMs + 2000, { schedule: sch, tasks: [A], events: [], settings: R_SETTINGS, fired: {} }).length, 0);
});
test('到点提醒：固定日程开始时提醒（专注时段不提醒）', () => {
  const ev = { id: 'e1', title: '见客户', date: '2026-12-30', startMin: 14 * 60, endMin: 15 * 60, kind: 'event' };
  const focusEv = { id: 'f1', title: '专注时段', date: '2026-12-30', startMin: 14 * 60, endMin: 15 * 60, kind: 'focus' };
  const at = new Date(2026, 11, 30, 14, 0, 20).getTime();
  const items = Reminders.collect(at, { schedule: { placements: {} }, tasks: [], events: [ev, focusEv], settings: R_SETTINGS, fired: {} });
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].kind, 'event-start');
  assert.ok(/见客户/.test(items[0].title));
  assert.ok(/14:00–15:00/.test(items[0].body));
});
test('到点提醒：关闭到点提醒后任务/日程开始均不提醒', () => {
  const A = mkTask('A', '写周报', 'high', 60);
  const sch = sched([A]);
  const startMs = Date.parse(sch.placements.A.start);
  const items = Reminders.collect(startMs + 1000, { schedule: sch, tasks: [A], events: [], settings: { remindStart: false, remindDeadlineMin: 0 }, fired: {} });
  assert.strictEqual(items.length, 0);
});
test('开始前提醒：进入开始前 5 分钟区间触发一次，附带下一项距离提示', () => {
  const A = mkTask('A', '写周报', 'high', 60);
  const B = mkTask('B', '开会', 'high', 30);
  const sch = sched([A, B]);
  const startMs = Date.parse(sch.placements.A.start);
  const lead = { remindStart: false, remindDeadlineMin: 0, remindStartLeadMin: 5 };
  // 开始前 6 分钟不触发
  assert.strictEqual(Reminders.collect(startMs - 6 * 60000, { schedule: sch, tasks: [A, B], events: [], settings: lead, fired: {} }).length, 0);
  // 开始前 3 分钟触发提前提醒
  const items = Reminders.collect(startMs - 3 * 60000, { schedule: sch, tasks: [A, B], events: [], settings: lead, fired: {} });
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].kind, 'task-start-lead');
  assert.ok(/即将开始/.test(items[0].title));
  assert.ok(/还有 3 分钟/.test(items[0].body));
  assert.ok(/下一项/.test(items[0].body));
  // 已提醒过不重复
  const fired = {};
  fired[items[0].key] = startMs - 3 * 60000;
  assert.strictEqual(Reminders.collect(startMs - 2 * 60000, { schedule: sch, tasks: [A, B], events: [], settings: lead, fired }).length, 0);
  // 到点后不再触发提前提醒（而是到点提醒，但这里 remindStart=false 故为 0）
  assert.strictEqual(Reminders.collect(startMs + 1000, { schedule: sch, tasks: [A, B], events: [], settings: lead, fired: {} }).length, 0);
});
test('开始前提醒：下一项为最后一项时不带「下一项」提示；关闭（0 分钟）不提醒', () => {
  const A = mkTask('A', '写周报', 'high', 60);
  const sch = sched([A]);
  const startMs = Date.parse(sch.placements.A.start);
  const lead = { remindStart: false, remindDeadlineMin: 0, remindStartLeadMin: 5 };
  const items = Reminders.collect(startMs - 2 * 60000, { schedule: sch, tasks: [A], events: [], settings: lead, fired: {} });
  assert.strictEqual(items.length, 1);
  assert.ok(!/下一项/.test(items[0].body));
  const off = { remindStart: false, remindDeadlineMin: 0, remindStartLeadMin: 0 };
  assert.strictEqual(Reminders.collect(startMs - 2 * 60000, { schedule: sch, tasks: [A], events: [], settings: off, fired: {} }).length, 0);
});
test('截止提醒：进入截止前 30 分钟提醒一次，到截止时刻再提醒一次', () => {
  const ddl = new Date(2026, 11, 30, 18, 0, 0);
  const A = mkTask('A', '交周报', 'high', 60, ddl);
  const base = { schedule: { placements: {} }, tasks: [A], events: [], settings: { remindStart: false, remindDeadlineMin: 30 }, fired: {} };
  assert.strictEqual(Reminders.collect(ddl.getTime() - 31 * 60000, base).length, 0);
  const soon = Reminders.collect(ddl.getTime() - 20 * 60000, base);
  assert.strictEqual(soon.length, 1);
  assert.strictEqual(soon[0].kind, 'deadline-soon');
  assert.ok(/还有 20 分钟/.test(soon[0].body));
  const fired = {};
  fired[soon[0].key] = 1;
  assert.strictEqual(Reminders.collect(ddl.getTime() - 10 * 60000, Object.assign({}, base, { fired })).length, 0);
  const nowItems = Reminders.collect(ddl.getTime() + 1000, Object.assign({}, base, { fired }));
  assert.strictEqual(nowItems.length, 1);
  assert.strictEqual(nowItems[0].kind, 'deadline-now');
  assert.ok(/已到截止时间/.test(nowItems[0].title));
});

test('截止提醒：已完成任务不提醒；关闭截止提醒（0 分钟）不提醒', () => {
  const ddl = new Date(2026, 11, 30, 18, 0, 0);
  const A = mkTask('A', '交周报', 'high', 60, ddl);
  A.done = true;
  const ctxA = { schedule: { placements: {} }, tasks: [A], events: [], settings: { remindStart: false, remindDeadlineMin: 30 }, fired: {} };
  assert.strictEqual(Reminders.collect(ddl.getTime() - 10 * 60000, ctxA).length, 0);
  const B = mkTask('B', '交周报', 'high', 60, ddl);
  const off = { schedule: { placements: {} }, tasks: [B], events: [], settings: { remindStart: false, remindDeadlineMin: 0 }, fired: {} };
  assert.strictEqual(Reminders.collect(ddl.getTime() - 10 * 60000, off).length, 0);
  assert.strictEqual(Reminders.collect(ddl.getTime() + 1000, off).length, 0);
});
test('已提醒记录：pruneFired 清理超过 7 天的 key，保留近期记录', () => {
  const now = 1767000000000;
  const fired = { keep: now - 1000, old: now - 8 * 24 * 3600 * 1000, bad: 'x' };
  const out = Reminders.pruneFired(fired, now);
  assert.strictEqual(out.keep, now - 1000);
  assert.ok(!('old' in out));
  assert.ok(!('bad' in out));
});
test('专注计时：已专注/剩余时长计算（含暂停时间与超时截断）', () => {
  const t0 = 1767000000000;
  const f = { taskId: 'A', startedAt: t0, durationSec: 1800, pausedAt: null, pausedTotalMs: 0 };
  assert.strictEqual(Reminders.focusElapsedMs(f, t0 + 60000), 60000);
  assert.strictEqual(Reminders.focusRemainingMs(f, t0 + 60000), 1740000);
  // 暂停后：暂停期间剩余时间不再减少
  const paused = Object.assign({}, f, { pausedAt: t0 + 10 * 60000 });
  assert.strictEqual(Reminders.focusRemainingMs(paused, t0 + 30 * 60000), 1800000 - 10 * 60000);
  // 继续后累计暂停 5 分钟
  const resumed = Object.assign({}, f, { pausedAt: null, pausedTotalMs: 5 * 60000 });
  assert.strictEqual(Reminders.focusElapsedMs(resumed, t0 + 15 * 60000), 10 * 60000);
  // 超时截断
  assert.strictEqual(Reminders.focusRemainingMs(f, t0 + 99999999), 0);
});
test('专注计时：normalizeFocus 丢弃不合法 / 已超时 / 任务已完成或缺失的记录', () => {
  const now = 1767000000000;
  const tasks = [{ id: 'A', title: '写周报', done: false }, { id: 'B', title: '已完成', done: true }];
  const base = { taskId: 'A', startedAt: now - 60000, durationSec: 1800, pausedAt: null, pausedTotalMs: 0 };
  const ok = Reminders.normalizeFocus(base, tasks, now);
  assert.ok(ok && ok.taskId === 'A' && ok.durationSec === 1800);
  assert.strictEqual(Reminders.normalizeFocus(Object.assign({}, base, { taskId: 'B' }), tasks, now), null);
  assert.strictEqual(Reminders.normalizeFocus(Object.assign({}, base, { taskId: 'zz' }), tasks, now), null);
  assert.strictEqual(Reminders.normalizeFocus(Object.assign({}, base, { startedAt: now - 2000000 }), tasks, now), null);
  assert.strictEqual(Reminders.normalizeFocus(Object.assign({}, base, { durationSec: 10 }), tasks, now), null);
  assert.strictEqual(Reminders.normalizeFocus(null, tasks, now), null);
});

console.log('\n[9] 语音静音端点自动结束（VAD 判定）');
const VAD_OPTS = { threshold: 0.012, silenceMs: 3000 };
function vadRun(frames, opts) {
  const o = opts || VAD_OPTS;
  const st = { hasSpeech: false, lastVoiceAt: null, startedAt: frames.length ? frames[0][1] : 0 };
  let firedAt = -1;
  frames.forEach(function (fr) {
    if (firedAt < 0 && VoiceCtl.vadStep(st, fr[0], fr[1], o)) firedAt = fr[1];
  });
  return firedAt;
}

test('静音端点：一直没检测到说话（纯环境噪音）不自动结束', () => {
  const frames = [];
  for (let t = 0; t <= 8000; t += 100) frames.push([0.002, t]);
  assert.strictEqual(vadRun(frames), -1);
});
test('静音端点：说话后连续静音 3 秒自动结束', () => {
  const frames = [];
  for (let t = 0; t <= 500; t += 100) frames.push([0.05, t]);
  for (let t = 600; t <= 4000; t += 100) frames.push([0.001, t]);
  assert.strictEqual(vadRun(frames), 3500);
});
test('静音端点：静音不足 3 秒又说话 → 重新计时，不误切长停顿后的继续说话', () => {
  const frames = [];
  for (let t = 0; t <= 300; t += 100) frames.push([0.05, t]);
  for (let t = 400; t <= 3200; t += 100) frames.push([0.001, t]); // 静音 2.9s → 未触发
  frames.push([0.05, 3300]); // 又说话了
  for (let t = 3400; t <= 6000; t += 100) frames.push([0.001, t]); // 末尾只静音 2.7s
  assert.strictEqual(vadRun(frames), -1);
});
test('静音端点：录音总时长不足 1 秒不自动结束', () => {
  const st = { hasSpeech: false, lastVoiceAt: null, startedAt: 0 };
  const o = { threshold: 0.012, silenceMs: 500 };
  assert.strictEqual(VoiceCtl.vadStep(st, 0.05, 0, o), false);
  assert.strictEqual(VoiceCtl.vadStep(st, 0.001, 600, o), false);  // 已静音 600ms 但总时长仅 600ms
  assert.strictEqual(VoiceCtl.vadStep(st, 0.001, 1200, o), true);  // 总时长 ≥ 1s 且静音 ≥ 500ms
});
test('静音端点：silenceMs=0（关闭）时永不自动结束', () => {
  const st = { hasSpeech: true, lastVoiceAt: 0, startedAt: 0 };
  assert.strictEqual(VoiceCtl.vadStep(st, 0.0001, 99999, { threshold: 0.012, silenceMs: 0 }), false);
});

console.log('\n[10] 截止日期与排程风险检查');
function codesOf(issues) { return issues.map(i => i.code); }
test('无法在截止前排入 → danger（unplaced-deadline），消息带截止时间与预计时长', () => {
  const A = mkTask('A', '写方案', 'high', 300, new Date(2026, 11, 30, 17, 0, 0));
  const sch = sched([A]);
  const h = Health.analyze(sch, [A], SETTINGS, [], [], NOW.getTime());
  assert.strictEqual(h.level, 'danger');
  assert.ok(h.issues.some(i => i.code === 'unplaced-deadline' && i.level === 'danger' && i.taskId === 'A'));
  const msg = h.issues.find(i => i.code === 'unplaced-deadline').message;
  assert.ok(msg.includes('写方案') && msg.includes('12/30 17:00') && msg.includes('5 小时'), msg);
});
test('已超期任务 → danger（overdue），提示尽快完成或调整截止', () => {
  const B = mkTask('B', '过期任务', 'medium', 60, new Date(2026, 11, 28, 18, 0, 0));
  const sch = sched([B]);
  const h = Health.analyze(sch, [B], SETTINGS, [], [], NOW.getTime());
  assert.ok(codesOf(h.issues).includes('overdue'));
  assert.ok(h.issues.find(i => i.code === 'overdue').message.includes('已超过截止时间'));
});
test('手动固定时段晚于截止 → deadline-missed（danger）', () => {
  const C = mkTask('C', '锁定任务', 'medium', 90, new Date(2026, 11, 30, 12, 0, 0));
  C.lock = { date: '2026-12-30', startMin: 11 * 60, endMin: 12 * 60 + 30 };
  const sch = sched([C]);
  const h = Health.analyze(sch, [C], SETTINGS, [], [], NOW.getTime());
  assert.ok(h.issues.some(i => i.code === 'deadline-missed' && i.level === 'danger'));
  assert.ok(h.issues.find(i => i.code === 'deadline-missed').message.includes('截止 12/30 12:00'));
});
test('固定时段与固定日程重叠 / 与其他固定任务重叠 / 占用午休 / 非工作时段 → 逐项提醒', () => {
  const C = mkTask('C', '锁定任务', 'medium', 120);
  C.lock = { date: '2026-12-30', startMin: 11 * 60 + 30, endMin: 13 * 60 + 30 };
  const D = mkTask('D', '另一个', 'low', 60);
  D.lock = { date: '2026-12-30', startMin: 12 * 60, endMin: 13 * 60 };
  const ev = [{ id: 'e1', title: '见客户', date: '2026-12-30', startMin: 11 * 60 + 30, endMin: 13 * 60, kind: 'event' }];
  const sch = sched([C, D], ev);
  const h = Health.analyze(sch, [C, D], SETTINGS, ev, [], NOW.getTime());
  const cs = codesOf(h.issues);
  assert.ok(cs.includes('conflict'), '应提示与固定日程冲突');
  assert.ok(cs.includes('overlap'), '应提示两个固定任务重叠');
  assert.ok(cs.includes('lunch'), '应提示占用午休');
  const ok = mkTask('O', '太早任务', 'medium', 60);
  ok.lock = { date: '2026-12-30', startMin: 8 * 60, endMin: 9 * 60 };
  const sch2 = sched([ok]);
  const h2 = Health.analyze(sch2, [ok], SETTINGS, [], [], NOW.getTime());
  assert.ok(codesOf(h2.issues).includes('outside-hours'));
});
test('任务太多导致当天排满 → day-overload（warn）', () => {
  const many = [];
  for (let i = 0; i < 5; i++) many.push(mkTask('T' + i, '任务' + i, 'medium', 90));
  const sch = sched(many);
  const h = Health.analyze(sch, many, SETTINGS, [], [], NOW.getTime());
  assert.ok(h.issues.some(i => i.code === 'day-overload' && i.level === 'warn' && i.message.includes('安排过满')));
});
test('正常排程无风险：level=ok、无 issues', () => {
  const tasks = [mkTask('A', '写周报', 'high', 60, new Date(2026, 11, 30, 18, 0, 0)), mkTask('B', '回邮件', 'medium', 30)];
  const sch = sched(tasks);
  const h = Health.analyze(sch, tasks, SETTINGS, [], [], NOW.getTime());
  assert.strictEqual(h.level, 'ok');
  assert.strictEqual(h.issues.length, 0);
  assert.deepStrictEqual(h.counts, { danger: 0, warn: 0, total: 0 });
});
test('newIssues：只返回新出现的风险（按 key 去重）', () => {
  const A = mkTask('A', '写方案', 'high', 300, new Date(2026, 11, 30, 17, 0, 0));
  const before = Health.analyze(sched([A]), [A], SETTINGS, [], [], NOW.getTime());
  const before2 = Health.analyze(sched([A]), [A], SETTINGS, [], [], NOW.getTime());
  assert.strictEqual(Health.newIssues(before, before2).length, 0);
  assert.strictEqual(Health.newIssues({ issues: [] }, before).length, before.issues.length);
  // 新增一个会导致风险的任务后：只保留新 key
  const A2 = mkTask('A2', '来不及的任务', 'high', 300, new Date(2026, 11, 30, 17, 0, 0));
  const after = Health.analyze(sched([A, A2]), [A, A2], SETTINGS, [], [], NOW.getTime());
  const added = Health.newIssues(before, after);
  assert.ok(added.length > 0);
  assert.ok(added.every(i => i.taskId === 'A2'));
});

console.log('\n[11] 临时有事 / 手动延后时的风险提醒');
test('临时有事导致任务顺延超过截止：AI 回复带 ⚠ 提醒，方案含风险列表与摘要', () => {
  const A = mkTask('A', '写方案', 'high', 240, new Date(2026, 11, 30, 17, 0, 0));
  const st = chatState([A]);
  assert.strictEqual(hm(st.schedule.placements.A.start), '13:00');
  const res = Chat.buildPlan('临时明天14:00-16:00见客户，帮我重排', st, NOW);
  assert.ok(res.plan);
  assert.ok(res.reply.includes('⚠ 注意：'), res.reply);
  assert.ok(res.reply.includes('「写方案」无法在截止前排入'));
  assert.ok(res.reply.includes('截止 12/30 17:00'));
  assert.ok(res.plan.summary.includes('风险'), res.plan.summary);
  assert.ok(res.plan.risks.some(r => r.code === 'unplaced-deadline' && r.taskId === 'A'));
  assert.strictEqual(res.plan.risk, 1);
  // 方案未确认前原任务仍在原时段
  assert.ok(st.schedule.placements.A);
});
test('临时有事不影响截止：回复不出现风险提醒，方案风险列表为空', () => {
  const C = mkTask('C', '整理纪要', 'medium', 60);
  const st = chatState([C]);
  const res = Chat.buildPlan('临时周四14:00-15:30见客户', st, NOW);
  assert.ok(res.plan);
  assert.ok(!res.reply.includes('⚠'));
  assert.strictEqual(res.plan.risks.length, 0);
  assert.ok(res.plan.summary.includes('排程无变化'));
});
test('原本就存在的风险：新操作没有引入新风险时回复不重复警告，但方案仍展示风险', () => {
  const A = mkTask('A', '写方案', 'high', 300, new Date(2026, 11, 30, 17, 0, 0));
  const st = chatState([A]);
  const res = Chat.buildPlan('临时周四14:00-15:30见客户', st, NOW);
  assert.ok(res.plan);
  assert.ok(res.plan.risks.some(r => r.code === 'unplaced-deadline'));
  assert.ok(!res.reply.includes('⚠ 注意：'), res.reply);
});
function simulateDelay(tasks, targetId, date, startMin, endMin, events, blocks) {
  const next = tasks.map(t => t.id === targetId ? Object.assign({}, t, { lock: { date, startMin, endMin } }) : t);
  const evs = events || [], blks = blocks || [];
  const before = sched(tasks, evs, blks);
  const after = Scheduler.scheduleWithProtection({ tasks: next, events: evs, blocks: blks, settings: SETTINGS, now: NOW }, before);
  const hb = Health.analyze(before, tasks, SETTINGS, evs, blks, NOW.getTime());
  const ha = Health.analyze(after, next, SETTINGS, evs, blks, NOW.getTime());
  return { before, after, added: Health.newIssues(hb, ha), healthAfter: ha };
}
test('手动延后超过截止：预览出现 deadline-missed 等提醒', () => {
  const tasks = [mkTask('A', '写方案', 'medium', 60, new Date(2026, 11, 30, 12, 0, 0))];
  const r = simulateDelay(tasks, 'A', '2026-12-30', 11 * 60 + 30, 12 * 60 + 30);
  const cs = codesOf(r.added);
  assert.ok(cs.includes('deadline-missed'), '应提示晚于截止');
  assert.ok(cs.includes('lunch'), '应提示占用午休');
  assert.ok(r.added.find(i => i.code === 'deadline-missed').message.includes('手动固定的时段晚于截止时间'));
});
test('手动延后挤占时段导致其他任务来不及：提醒波及的任务无法在截止前排入', () => {
  const T = mkTask('T', '例会材料', 'high', 60, new Date(2026, 11, 30, 12, 0, 0));
  T.createdAt = new Date(2026, 11, 29, 9, 0, 0).toISOString();
  const U = mkTask('U', '方案评审', 'medium', 120, new Date(2026, 11, 30, 12, 0, 0));
  U.createdAt = new Date(2026, 11, 29, 10, 0, 0).toISOString();
  const tasks = [T, U];
  const base = sched(tasks);
  assert.strictEqual(hm(base.placements.T.start), '09:00');
  assert.strictEqual(hm(base.placements.U.start), '10:00');
  const r = simulateDelay(tasks, 'T', '2026-12-30', 10 * 60, 11 * 60);
  assert.ok(r.after.unplaced.some(u => u.taskId === 'U' && u.reason === 'deadline'), 'U 应因时段被打断而排不下');
  const hit = r.added.find(i => i.code === 'unplaced-deadline' && i.taskId === 'U');
  assert.ok(hit, '应提醒「方案评审」被连带影响');
  assert.ok(hit.message.includes('方案评审') && hit.message.includes('截止 12/30 12:00'));
});
test('手动延后到固定日程时段 / 非工作时段：分别提示冲突与非工作时段；正常延后无提醒', () => {
  const tasks = [mkTask('A', '普通任务', 'medium', 60)];
  const ev = [{ id: 'e1', title: '见客户', date: '2026-12-30', startMin: 14 * 60, endMin: 15 * 60, kind: 'event' }];
  const r1 = simulateDelay(tasks, 'A', '2026-12-30', 14 * 60, 15 * 60, ev);
  assert.ok(codesOf(r1.added).includes('conflict'));
  const r2 = simulateDelay(tasks, 'A', '2026-12-30', 8 * 60, 9 * 60);
  assert.ok(codesOf(r2.added).includes('outside-hours'));
  const r3 = simulateDelay(tasks, 'A', '2026-12-30', 10 * 60, 11 * 60);
  assert.strictEqual(r3.added.length, 0);
  assert.strictEqual(r3.healthAfter.level, 'ok');
});

console.log('\n[12] 大模型适配（提示词 / 返回校验 / 多指令合并）');
const AI_NOW = new Date(2026, 11, 30, 11, 20, 0); // 2026-12-30 周三 11:20
test('AI：extractJson 支持代码块围栏与前后说明文字，非 JSON 返回 null', () => {
  assert.deepStrictEqual(AI.extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepStrictEqual(AI.extractJson('结果如下：\n```json\n{"tasks":[]}\n```\n完成'), { tasks: [] });
  assert.strictEqual(AI.extractJson('不是 JSON'), null);
  assert.strictEqual(AI.extractJson('[1,2]'), null);
  assert.strictEqual(AI.extractJson(''), null);
});
test('AI：parseDeadlineLocal 只接受本地时间字符串；无时区按本地时间解析，非法归 null', () => {
  const a = AI.parseDeadlineLocal('2026-12-31T15:00', AI_NOW);
  assert.strictEqual(new Date(a).getHours(), 15);
  assert.strictEqual(new Date(a).getMinutes(), 0);
  const b = AI.parseDeadlineLocal('2026-12-31', AI_NOW);
  assert.strictEqual(new Date(b).getHours(), 23);
  assert.strictEqual(new Date(b).getMinutes(), 59);
  const c = AI.parseDeadlineLocal('2026-12-31 18:30:00', AI_NOW);
  assert.strictEqual(new Date(c).getHours(), 18);
  assert.strictEqual(new Date(c).getMinutes(), 30);
  assert.strictEqual(AI.parseDeadlineLocal('2026-02-31T10:00', AI_NOW), null);
  assert.strictEqual(AI.parseDeadlineLocal(null, AI_NOW), null);
  assert.strictEqual(AI.parseDeadlineLocal('无', AI_NOW), null);
  const z = AI.parseDeadlineLocal('2026-12-31T07:00:00Z', AI_NOW);
  assert.strictEqual(new Date(z).toISOString(), '2026-12-31T07:00:00.000Z');
});
test('AI：录入解析请求包含当前日期表 / 默认重要度 / 输入文本，开启 JSON 模式', () => {
  const req = AI.parseRequest('后天前交周报 2h 高', { now: AI_NOW, defaultImportance: 'low', defaultEstMin: 30 });
  assert.strictEqual(req.task, 'parse');
  assert.strictEqual(req.json, true);
  assert.strictEqual(req.messages[0].role, 'system');
  assert.ok(req.messages[0].content.includes('2026-12-30 周三'));
  assert.ok(req.messages[0].content.includes('2027-01-08')); // 未来 10 天日期表
  assert.ok(req.messages[0].content.includes('默认值 low'));
  assert.ok(req.messages[1].content.includes('后天前交周报 2h 高'));
});
test('AI：normalizeParseResult 规整标题/时长/重要度/截止，并处理默认值与空任务', () => {
  const r = AI.normalizeParseResult(JSON.stringify({
    tasks: [
      { title: '  把季度复盘发给老板 ', estMin: 123, importance: 'HIGH', deadline: '2026-12-31T15:00' },
      { title: '买猫粮', estMin: 0 },
      { title: '', estMin: 30 },
      { title: '写周报', estMin: 9999, importance: '中', deadline: '坏日期' }
    ]
  }), { now: AI_NOW, defaultImportance: 'medium', defaultEstMin: 30 });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.tasks.length, 3);
  assert.strictEqual(r.tasks[0].title, '把季度复盘发给老板');
  assert.strictEqual(r.tasks[0].estMin, 125); // 取整到 5 的倍数
  assert.strictEqual(r.tasks[0].importance, 'high');
  assert.strictEqual(new Date(r.tasks[0].deadline).getHours(), 15);
  assert.strictEqual(r.tasks[1].estMin, 30); // 0 → 默认时长
  assert.strictEqual(r.tasks[1].importance, 'medium');
  assert.strictEqual(r.tasks[1].deadline, null);
  assert.strictEqual(r.tasks[2].estMin, 1440); // 上限
  assert.strictEqual(r.tasks[2].importance, 'medium');
  assert.strictEqual(r.tasks[2].deadline, null);
  const empty = AI.normalizeParseResult('{"tasks":[]}', { now: AI_NOW });
  assert.strictEqual(empty.ok, true);
  assert.strictEqual(empty.tasks.length, 0);
  assert.strictEqual(AI.normalizeParseResult('不是 JSON', {}).ok, false);
  assert.strictEqual(AI.normalizeParseResult('{"foo":1}', {}).ok, false);
  assert.strictEqual(AI.normalizeParseResult('{"tasks":[{"title":""}]}', {}).ok, false);
});
test('AI：normalizeParseResult 解析执行日 onDate（「明天出去看电影」→ onDate，非 deadline）', () => {
  // AI_NOW = 2026-12-30（见上方定义），「明天」= 12-31
  const r = AI.normalizeParseResult(JSON.stringify({
    tasks: [
      { title: '出去看电影', estMin: 90, importance: 'medium', onDate: '2026-12-31', deadline: null },
      { title: '交周报', estMin: 60, importance: 'medium', onDate: null, deadline: '2026-12-31T23:59' }
    ]
  }), { now: AI_NOW, defaultImportance: 'medium', defaultEstMin: 30 });
  assert.strictEqual(r.ok, true);
  // 执行日：onDate 存在，deadline 为 null
  assert.ok(r.tasks[0].onDate, '执行日任务应有 onDate');
  assert.strictEqual(r.tasks[0].deadline, null, '执行日任务 deadline 应为 null');
  assert.strictEqual(Scheduler.dateKey(new Date(r.tasks[0].onDate)), '2026-12-31');
  // 截止语义：onDate 不存在，deadline 有值
  assert.strictEqual(r.tasks[1].onDate, undefined, '截止语义任务不应有 onDate');
  assert.ok(r.tasks[1].deadline, '截止语义任务应有 deadline');
});
test('AI：normalizeParseResult 同时给 onDate 与 deadline 时 onDate 优先', () => {
  const r = AI.normalizeParseResult(JSON.stringify({
    tasks: [
      { title: '看电影', estMin: 90, importance: 'medium', onDate: '2026-12-31', deadline: '2026-12-31T23:59' }
    ]
  }), { now: AI_NOW, defaultImportance: 'medium', defaultEstMin: 30 });
  assert.ok(r.tasks[0].onDate, 'onDate 应保留');
  assert.strictEqual(r.tasks[0].deadline, null, '两者冲突时 onDate 优先，deadline 置 null');
});
test('AI：对话解析请求带上任务清单 / 固定日程 / 待补充追问，并开启 JSON 模式', () => {
  const ctx = {
    now: AI_NOW,
    tasks: [{ id: 't1', title: '写周报', importance: 'high', estMin: 60, deadline: new Date(2026, 11, 31, 18, 0).toISOString(), done: false }],
    events: [{ id: 'e1', title: '见客户', date: '2026-12-31', startMin: 14 * 60, endMin: 15 * 60, kind: 'event' }],
    blocks: [{ id: 'b1', label: '空出时段', date: '2026-12-31', startMin: 9 * 60, endMin: 10 * 60 }],
    settings: { workStart: '09:00', workEnd: '18:00', lunchStart: '12:00', lunchEnd: '13:00', peakStart: '09:00', peakEnd: '11:00', skipWeekends: true },
    schedule: { placements: { t1: { dayLabel: '明天(12/31)', timeRange: '09:00–10:00' } } },
    pendingAsk: { kind: 'event-time', title: '见客户', dayRaw: '明天' }
  };
  const req = AI.chatRequest('把周报改高，另外周四开会', ctx);
  assert.strictEqual(req.task, 'chat');
  assert.strictEqual(req.json, true);
  const sys = req.messages[0].content;
  assert.ok(sys.includes('「写周报」'));
  assert.ok(sys.includes('当前排期 明天(12/31) 09:00–10:00'));
  assert.ok(sys.includes('见客户') && sys.includes('空出'));
  assert.ok(sys.includes('上一轮系统追问'));
  assert.ok(sys.includes('周末不排程：开'));
  assert.strictEqual(req.messages[1].content, '把周报改高，另外周四开会');
});
test('AI：normalizeChatResult 支持 commands / 单条 command / reply，拒绝空与非法结果', () => {
  const a = AI.normalizeChatResult('{"kind":"commands","commands":["明天 9:00-10:00 空出来","按重要程度重排"]}');
  assert.strictEqual(a.ok, true);
  assert.strictEqual(a.kind, 'commands');
  assert.deepStrictEqual(a.commands, ['明天 9:00-10:00 空出来', '按重要程度重排']);
  const b = AI.normalizeChatResult('{"command":"明天 14:00-15:00 见客户"}');
  assert.strictEqual(b.ok, true);
  assert.deepStrictEqual(b.commands, ['明天 14:00-15:00 见客户']);
  const c = AI.normalizeChatResult('{"kind":"reply","reply":"好的，收到～"}');
  assert.strictEqual(c.ok, true);
  assert.strictEqual(c.kind, 'reply');
  assert.strictEqual(c.reply, '好的，收到～');
  const many = AI.normalizeChatResult('{"kind":"commands","commands":["a","b","c","d","e","f"]}');
  assert.strictEqual(many.commands.length, 4);
  assert.strictEqual(AI.normalizeChatResult('{"kind":"commands","commands":[]}').ok, false);
  assert.strictEqual(AI.normalizeChatResult('{"kind":"reply","reply":"   "}').ok, false);
  assert.strictEqual(AI.normalizeChatResult('{"kind":"unknown"}').ok, false);
  assert.strictEqual(AI.normalizeChatResult('乱说').ok, false);
});
test('AI：语音整理请求与结果校验（JSON / 纯文本兜底），非文本返回失败', () => {
  const req = AI.polishRequest('明天下午三点呃去交周报', { now: AI_NOW });
  assert.strictEqual(req.task, 'polish');
  assert.ok(req.messages[0].content.includes('语音识别'));
  assert.ok(req.messages[1].content.includes('明天下午三点呃去交周报'));
  assert.strictEqual(AI.normalizePolishResult('{"text":"明天下午三点去交周报。"}').text, '明天下午三点去交周报。');
  assert.strictEqual(AI.normalizePolishResult('明天下午三点去交周报。').text, '明天下午三点去交周报。');
  assert.strictEqual(AI.normalizePolishResult('{"text":""}').ok, false);
  assert.strictEqual(AI.normalizePolishResult('').ok, false);
});
test('Chat.composeCommands：多条指令顺序应用并合并成一个方案（含状态累积与差异汇总）', () => {
  const base = chatState([mkTask('T', '周报', 'low', 60)]);
  const res = Chat.composeCommands(['周三 09:00-10:00 见客户', '把「周报」设为高'], base, NOW);
  assert.ok(res.plan);
  assert.strictEqual(res.plan.state.events.length, 1);
  assert.strictEqual(res.plan.state.events[0].title, '见客户');
  assert.strictEqual(res.plan.state.tasks.find(t => t.id === 'T').importance, 'high');
  assert.strictEqual(res.plan.changes.length, 1);
  assert.ok(res.reply.includes('见客户') && res.reply.includes('周报'));
  assert.ok(res.plan.changes[0].to, '差异应基于最初排程计算');
  const single = Chat.composeCommands(['把「周报」设为高'], base, NOW);
  assert.strictEqual(single.plan.intent, 'importance');
  const ask = Chat.composeCommands(['周四 见客户'], base, NOW);
  assert.strictEqual(ask.plan, null);
  assert.strictEqual(ask.ask.kind, 'event-time');
  const replyOnly = Chat.composeCommands(['今天 18:00 交报告'], base, NOW);
  assert.strictEqual(replyOnly.plan, null);
  assert.ok(replyOnly.reply.length > 0);
});
test('Chat 事件标题兜底：自定义事项保留原话；无法归类仍为「临时事务」', () => {
  const base = chatState([]);
  const r1 = Chat.buildPlan('周三 15:00-17:00 临时去银行办贷款', base, AI_NOW);
  assert.ok(r1.plan);
  assert.strictEqual(r1.plan.state.events[0].title, '银行办贷款');
  const r2 = Chat.buildPlan('周四 09:00-11:00 去医院体检', base, AI_NOW);
  assert.strictEqual(r2.plan.state.events[0].title, '体检');
  const r3 = Chat.buildPlan('临时周四有事', base, AI_NOW);
  assert.strictEqual(r3.ask.title, '临时事务');
});
test('Parser：支持绝对日期（1月5日 / 2027-01-02）与「下周X / 本周X」真实语义', () => {
  const a = Parser.parseDayToken('1月5日 交报告', AI_NOW); // 今天 2026-12-30，已过 → 2027-01-05
  assert.strictEqual(a.kind, 'date');
  assert.strictEqual(a.date.getFullYear(), 2027);
  assert.strictEqual(a.date.getMonth(), 0);
  assert.strictEqual(a.date.getDate(), 5);
  const b = Parser.parseDayToken('2027-01-02 交报告', AI_NOW);
  assert.strictEqual(b.date.getMonth(), 0);
  assert.strictEqual(b.date.getDate(), 2);
  // 今天周三：下周三是 1/6（+7），本周五是 1/1（+2），下周一是 1/4（+5）
  assert.strictEqual(Parser.parseDayToken('下周三开会', AI_NOW).date.getDate(), 6);
  assert.strictEqual(Parser.parseDayToken('本周五开会', AI_NOW).date.getDate(), 1);
  assert.strictEqual(Parser.parseDayToken('下周一开会', AI_NOW).date.getDate(), 4);
  // 解析整行：截止应落在 1 月 5 日 18:00
  const t = Parser.parseTaskLine('1月5日 18:00 前 交年度报告 3h 高', { now: AI_NOW, defaultImportance: 'medium' });
  assert.strictEqual(t.title, '交年度报告');
  assert.strictEqual(t.importance, 'high');
  assert.strictEqual(new Date(t.deadline).getMonth(), 0);
  assert.strictEqual(new Date(t.deadline).getDate(), 5);
  assert.strictEqual(new Date(t.deadline).getHours(), 18);
});

console.log('\n[13] 大模型配置与密钥安全（主进程 llm-client）');
test('LlmClient：密钥脱敏；未配置用户密钥时回退种子配置；setConfig 写入用户目录且不回传明文', () => {
  const fs = require('fs'), os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-test-'));
  const seedDir = path.join(dir, 'seed'); const userDir = path.join(dir, 'user');
  fs.mkdirSync(seedDir); fs.mkdirSync(userDir);
  fs.writeFileSync(path.join(seedDir, 'llm.local.json'), JSON.stringify({ enabled: true, baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiKey: 'sk-seed-1234567890' }));
  LlmClient.configure({ userDataDir: userDir, projectRoot: seedDir });
  const cfg0 = LlmClient.getPublicConfig();
  assert.strictEqual(cfg0.hasKey, true);
  assert.strictEqual(cfg0.keySource, 'seed');
  assert.ok(cfg0.keyMasked.startsWith('sk-') && cfg0.keyMasked.endsWith('7890'));
  assert.ok(!JSON.stringify(cfg0).includes('sk-seed-1234567890'), '公开配置不得包含明文密钥');
  assert.strictEqual(LlmClient.maskKey('sk-abcdefgh'), 'sk-••••efgh');
  // 保存新密钥 / 模型 / 地址
  const saved = LlmClient.setConfig({ apiKey: 'sk-user-key-000000', model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com/v1/' });
  assert.strictEqual(saved.ok, true);
  assert.strictEqual(saved.config.keySource, 'user');
  assert.strictEqual(saved.config.model, 'deepseek-chat');
  assert.strictEqual(saved.config.baseUrl, 'https://api.deepseek.com/v1');
  assert.ok(!JSON.stringify(saved).includes('sk-user-key-000000'));
  assert.ok(fs.existsSync(path.join(userDir, 'llm-config.json')));
  // apiKey 留空不覆盖已有密钥
  const saved2 = LlmClient.setConfig({ model: 'deepseek-flash', apiKey: '' });
  assert.strictEqual(saved2.config.model, 'deepseek-flash');
  assert.strictEqual(LlmClient.getConfig().apiKey, 'sk-user-key-000000');
  // 停用标记可保存
  LlmClient.setConfig({ enabled: false });
  assert.strictEqual(LlmClient.getPublicConfig().enabled, false);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  // 恢复真实目录配置，避免影响后续
  LlmClient.configure({ userDataDir: path.join(os.tmpdir(), 'llm-test-restore-none'), projectRoot: path.join(__dirname, '..') });
});

console.log('\n[14] 拖拽改期（时间映射与目标计算）');
test('Drag.snapMin：按 15 分钟吸附并限制在 0..1440', () => {
  assert.strictEqual(DragReschedule.snapMin(542), 540);
  assert.strictEqual(DragReschedule.snapMin(548), 555);
  assert.strictEqual(DragReschedule.snapMin(-10), 0);
  assert.strictEqual(DragReschedule.snapMin(1500), 1440);
  assert.strictEqual(DragReschedule.snapMin(542, 30), 540);
});
test('Drag.resolveTarget：命中时间行上半 → 行起点；下半 → 行终点', () => {
  const rows = [{ startMin: 540, endMin: 600, top: 100, bottom: 150 }];
  const a = DragReschedule.resolveTarget({ pointerY: 110, dayTop: 100, rows, workStart: 540, duration: 45 });
  assert.strictEqual(a.startMin, 540);
  assert.strictEqual(a.endMin, 585);
  assert.strictEqual(a.anchor, rows[0]);
  const b = DragReschedule.resolveTarget({ pointerY: 140, dayTop: 100, rows, workStart: 540, duration: 45 });
  assert.strictEqual(b.startMin, 600);
  assert.strictEqual(b.endMin, 645);
});
test('Drag.resolveTarget：行间空白线性插值并吸附到 15 分钟', () => {
  const rows = [
    { startMin: 540, endMin: 600, top: 100, bottom: 150 },
    { startMin: 660, endMin: 720, top: 250, bottom: 300 }
  ];
  const mid = DragReschedule.resolveTarget({ pointerY: 200, dayTop: 100, rows, workStart: 540, duration: 30 });
  assert.strictEqual(mid.startMin, 630); // 600 + (660-600)*0.5
  const near = DragReschedule.resolveTarget({ pointerY: 175, dayTop: 100, rows, workStart: 540, duration: 30 });
  assert.strictEqual(near.startMin, 615);
});
test('Drag.resolveTarget：空日期从工作开始时间按像素换算；只有上方行时顺延', () => {
  const empty = DragReschedule.resolveTarget({ pointerY: 148, dayTop: 100, rows: [], workStart: 540, duration: 30 });
  assert.strictEqual(empty.startMin, 600); // 48px = 1 小时
  const after = DragReschedule.resolveTarget({ pointerY: 198, dayTop: 100, rows: [{ startMin: 540, endMin: 600, top: 100, bottom: 150 }], workStart: 540, duration: 30 });
  assert.strictEqual(after.startMin, 660);
});
test('Drag.resolveTarget：结果不越过当天 24:00（钳制结束时间）', () => {
  const r = DragReschedule.resolveTarget({ pointerY: 900, dayTop: 100, rows: [], workStart: 540, duration: 60 });
  assert.strictEqual(r.endMin, 1440);
  assert.strictEqual(r.startMin, 1380);
});

console.log('\n[15] 今日可投入上限（todayBudget）');
test('预算 60 分钟：高优 45 先占今天，中/低优顺延到明天并写明原因', () => {
  const now = new Date(2026, 11, 29, 9, 0, 0);
  const today = Scheduler.dateKey(now);
  const tasks = [mkTask('h', '高优任务', 'high', 45), mkTask('m', '中优任务', 'medium', 45), mkTask('l', '低优任务', 'low', 30)];
  const r = Scheduler.schedule({
    tasks, events: [], blocks: [], now,
    settings: Object.assign({}, SETTINGS, { todayBudget: { date: today, maxMin: 60 } })
  });
  assert.strictEqual(r.placements.h.dayKey, today);
  assert.strictEqual(r.placements.m.dayKey, '2026-12-30');
  assert.strictEqual(r.placements.l.dayKey, '2026-12-30');
  assert.ok(/今日可投入 1 小时 已排满/.test(r.placements.m.reason), r.placements.m.reason);
  assert.ok(/今日可投入 1 小时 已排满/.test(r.placements.l.reason), r.placements.l.reason);
  // 今天只排了 45 分钟，不超过预算 60
  const todayMin = Object.keys(r.placements).filter(function (id) { return r.placements[id].dayKey === today; })
    .reduce(function (s, id) { return s + (r.placements[id].endMin - r.placements[id].startMin); }, 0);
  assert.strictEqual(todayMin, 45);
});
test('预算比高优任务还短：高优也顺延，原因写「今日可投入 30 分钟」', () => {
  const now = new Date(2026, 11, 29, 9, 0, 0);
  const today = Scheduler.dateKey(now);
  const r = Scheduler.schedule({
    tasks: [mkTask('h', '大任务', 'high', 45)], events: [], blocks: [], now,
    settings: Object.assign({}, SETTINGS, { todayBudget: { date: today, maxMin: 30 } })
  });
  assert.strictEqual(r.placements.h.dayKey, '2026-12-30');
  assert.ok(/今日可投入 30 分钟 已排满/.test(r.placements.h.reason), r.placements.h.reason);
});
test('手动固定时段计入今日额度但不被预算拦截', () => {
  const now = new Date(2026, 11, 29, 9, 0, 0);
  const today = Scheduler.dateKey(now);
  const locked = mkTask('lk', '固定任务', 'medium', 60);
  locked.lock = { date: today, startMin: 9 * 60, endMin: 10 * 60 };
  const r = Scheduler.schedule({
    tasks: [locked, mkTask('h', '自动任务', 'high', 30)], events: [], blocks: [], now,
    settings: Object.assign({}, SETTINGS, { todayBudget: { date: today, maxMin: 60 } })
  });
  assert.strictEqual(r.placements.lk.dayKey, today);
  assert.strictEqual(r.placements.lk.locked, true);
  assert.strictEqual(r.placements.h.dayKey, '2026-12-30');
});
test('预算日期不是今天则自动失效（隔天恢复不限）', () => {
  const now = new Date(2026, 11, 29, 9, 0, 0);
  const today = Scheduler.dateKey(now);
  const r = Scheduler.schedule({
    tasks: [mkTask('h', '高优任务', 'high', 45), mkTask('m', '中优任务', 'medium', 45)], events: [], blocks: [], now,
    settings: Object.assign({}, SETTINGS, { todayBudget: { date: '2026-12-28', maxMin: 60 } })
  });
  assert.strictEqual(r.placements.h.dayKey, today);
  assert.strictEqual(r.placements.m.dayKey, today);
});
test('进行中的任务计入今日额度（scheduleWithProtection）', () => {
  const now = new Date(2026, 11, 29, 10, 0, 0);
  const today = Scheduler.dateKey(now);
  const a = mkTask('a', '进行中任务', 'high', 45);
  const b = mkTask('b', '后续任务', 'medium', 30);
  const oldSch = {
    placements: { a: { start: new Date(2026, 11, 29, 9, 30, 0).toISOString(), end: new Date(2026, 11, 29, 10, 15, 0).toISOString(), dayKey: today, startMin: 570, endMin: 615, timeRange: '09:30–10:15' } },
    unplaced: []
  };
  const base = Object.assign({}, SETTINGS);
  const withBudget = Scheduler.scheduleWithProtection({
    tasks: [a, b], events: [], blocks: [], now,
    settings: Object.assign({}, base, { todayBudget: { date: today, maxMin: 60 } })
  }, oldSch);
  assert.strictEqual(withBudget.placements.a.startMin, 570); // 进行中任务不被挪动
  assert.strictEqual(withBudget.placements.b.dayKey, '2026-12-30'); // 45 + 30 > 60，顺延
  const noBudget = Scheduler.scheduleWithProtection({
    tasks: [a, b], events: [], blocks: [], now, settings: base
  }, oldSch);
  assert.strictEqual(noBudget.placements.b.dayKey, today); // 没有预算时能排进今天
});
test('预算导致今天的截止来不及：进入 unplaced(deadline)', () => {
  const now = new Date(2026, 11, 29, 9, 0, 0);
  const today = Scheduler.dateKey(now);
  const t = mkTask('h', '今天要交', 'high', 45, new Date(2026, 11, 29, 18, 0, 0));
  const r = Scheduler.schedule({
    tasks: [t], events: [], blocks: [], now,
    settings: Object.assign({}, SETTINGS, { todayBudget: { date: today, maxMin: 30 } })
  });
  assert.ok(!r.placements.h);
  assert.strictEqual(r.unplaced[0].taskId, 'h');
  assert.strictEqual(r.unplaced[0].reason, 'deadline');
});
test('健康检查：手动固定/进行中导致今日超过上限 → today-budget 提醒；无上限不提醒', () => {
  const now = new Date(2026, 11, 29, 9, 0, 0);
  const today = Scheduler.dateKey(now);
  const locked = mkTask('lk', '固定大任务', 'medium', 120);
  locked.lock = { date: today, startMin: 9 * 60, endMin: 11 * 60 };
  const settings = Object.assign({}, SETTINGS, { todayBudget: { date: today, maxMin: 60 } });
  const r = Scheduler.schedule({ tasks: [locked], events: [], blocks: [], settings, now });
  const h = Health.analyze(r, [locked], settings, [], [], now.getTime());
  assert.ok(h.issues.some(function (i) { return i.code === 'today-budget' && i.level === 'warn'; }));
  const h2 = Health.analyze(r, [locked], SETTINGS, [], [], now.getTime());
  assert.ok(!h2.issues.some(function (i) { return i.code === 'today-budget'; }));
});

console.log('\n[16] 数据持久化与崩溃恢复（data-store）');
function withTmpStore(fn, opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'float-store-test-'));
  try { fn(dir, DataStore.createStore(dir, 'data.json', opts)); }
  finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ } }
}
test('保存后可读回，且不残留 .tmp 临时文件', () => withTmpStore((dir, store) => {
  assert.strictEqual(store.save({ tasks: [{ id: 't1', title: '写周报' }], settings: { useLLM: true } }), true);
  const got = store.load();
  assert.strictEqual(got.tasks[0].id, 't1');
  assert.strictEqual(got.settings.useLLM, true);
  assert.ok(!fs.existsSync(store.tmp));
}));
test('再次保存会备份上一版；主文件损坏时回退到 .bak 并隔离损坏文件', () => withTmpStore((dir, store) => {
  assert.strictEqual(store.save({ v: 1 }), true);
  assert.strictEqual(store.save({ v: 2 }), true);
  assert.ok(fs.existsSync(store.backup));
  assert.strictEqual(store.load().v, 2);
  fs.writeFileSync(store.file, '{ broken json', 'utf8');
  const got = store.load();
  assert.ok(got, '应从备份读回');
  assert.strictEqual(got.v, 1);
  const corrupts = fs.readdirSync(dir).filter((n) => n.indexOf('data.json.corrupt-') === 0);
  assert.strictEqual(corrupts.length, 1);
}));
test('主文件损坏且没有备份 → 返回 null，不抛出异常', () => withTmpStore((dir, store) => {
  fs.writeFileSync(store.file, 'not json at all', 'utf8');
  assert.strictEqual(store.load(), null);
}));
test('主文件被删除时不会复活旧备份', () => withTmpStore((dir, store) => {
  store.save({ v: 1 });
  store.save({ v: 2 });
  assert.ok(fs.existsSync(store.backup));
  fs.unlinkSync(store.file);
  assert.strictEqual(store.load(), null);
}));
test('数据超出大小上限时拒绝保存，且不破坏原数据与不残留 .tmp', () => withTmpStore((dir, store) => {
  assert.strictEqual(store.save({ v: 1 }), true);
  assert.strictEqual(store.save({ v: 2, pad: 'x'.repeat(500) }), false);
  assert.strictEqual(store.load().v, 1);
  assert.ok(!fs.existsSync(store.tmp));
}, { maxBytes: 200 }));
test('读取到非对象 JSON（数组 / 字符串）视为无效', () => withTmpStore((dir, store) => {
  fs.writeFileSync(store.file, '[1,2,3]', 'utf8');
  assert.strictEqual(store.load(), null);
  fs.writeFileSync(store.file, '"hello"', 'utf8');
  assert.strictEqual(store.load(), null);
}));

console.log('\n[17] 多屏 / 分辨率变化时窗口回位（window-geom）');
const AREA_A = { x: 0, y: 0, width: 1920, height: 1040 };
const AREA_B = { x: 1920, y: 0, width: 1920, height: 1040 };
test('窗口完整位于工作区内 → 不需要调整', () => {
  assert.strictEqual(WindowGeom.ensureVisible({ x: 100, y: 100, width: 480, height: 780 }, [AREA_A]), null);
  assert.strictEqual(WindowGeom.ensureVisible({ x: 2000, y: 40, width: 480, height: 780 }, [AREA_A, AREA_B]), null);
});
test('副屏被拔掉后窗口移回主屏工作区内', () => {
  const fix = WindowGeom.ensureVisible({ x: 2600, y: 80, width: 480, height: 780 }, [AREA_A]);
  assert.deepStrictEqual(fix, { x: 1440, y: 80 });
});
test('大幅移出屏幕（负坐标 / 超出底部）的窗口被拉回', () => {
  const fix = WindowGeom.ensureVisible({ x: -400, y: 2000, width: 480, height: 780 }, [AREA_A]);
  assert.deepStrictEqual(fix, { x: 0, y: 260 });
});
test('只露出很小一部分的窗口也会被拉回（避免点不到）', () => {
  const fix = WindowGeom.ensureVisible({ x: 1900, y: 100, width: 480, height: 780 }, [AREA_A]);
  assert.deepStrictEqual(fix, { x: 1440, y: 100 });
  // 细条模式（52×164）贴边吸附时仍在工作区内，不会被误拉走
  assert.strictEqual(WindowGeom.ensureVisible({ x: 1868, y: 300, width: 52, height: 164 }, [AREA_A]), null);
});

console.log('\n[18] 语音模型按需加载（不占用常驻内存）');
test('状态探测不加载模型：peekStatus 可用但不触发实际加载', () => {
  assert.strictEqual(VoiceRecognizer.status().available, false); // 尚未加载
  const peek = VoiceRecognizer.peekStatus();
  assert.strictEqual(peek.available, true);
  assert.strictEqual(peek.loaded, false);
  assert.strictEqual(peek.deferred, true);
  assert.strictEqual(VoiceRecognizer.status().available, false); // peek 不会让模型常驻
});
test('模型未加载时 stop / cancel / release 均安全不抛异常', () => {
  assert.deepStrictEqual(VoiceRecognizer.cancelSession(), { ok: true });
  assert.deepStrictEqual(VoiceRecognizer.stopSession(), { ok: true, text: '' });
  VoiceRecognizer.release();
  assert.strictEqual(VoiceRecognizer.status().available, false);
});

console.log('\n[19] 截图识别与每周固定日程');
const IS = ImageSchedule;
const NOW2 = new Date(2026, 11, 29, 21, 0, 0); // 2026-12-29 周二 21:00
const WEEK_EV = { id: 'w_math', title: '高等数学', kind: 'event', date: '2026-12-29', startMin: 480, endMin: 580, repeat: 'weekly', weekdays: [1, 3], source: 'image' };
function wSeg(text, x0, y0, x1, y1) { return { text, bbox: { x0, y0, x1, y1 } }; }

test('每周重复日程：weekdayOfKey / unitOccursOn 按星期生效，受起始日与 until 约束', () => {
  assert.strictEqual(Scheduler.weekdayOfKey('2026-12-30'), 3);
  assert.strictEqual(Scheduler.weekdayOfKey('2027-01-04'), 1);
  assert.strictEqual(Scheduler.unitOccursOn(WEEK_EV, '2026-12-30'), true);  // 周三 12/30
  assert.strictEqual(Scheduler.unitOccursOn(WEEK_EV, '2027-01-04'), true);  // 周一 1/4
  assert.strictEqual(Scheduler.unitOccursOn(WEEK_EV, '2026-12-31'), false); // 周四
  assert.strictEqual(Scheduler.unitOccursOn(WEEK_EV, '2026-12-28'), false); // 起始日之前（周一 12/28）
  assert.strictEqual(Scheduler.unitOccursOn(Object.assign({}, WEEK_EV, { until: '2026-12-31' }), '2027-01-04'), false);
  assert.strictEqual(Scheduler.unitsOnDay([WEEK_EV], '2026-12-30').length, 1);
});

test('排程空档只扣除当天生效的每周固定时段', () => {
  const bd = Scheduler.buildDays(new Date(2026, 11, 30, 7, 0, 0), SETTINGS, [WEEK_EV], []);
  const wed = bd.days.find(d => d.key === '2026-12-30');
  const thu = bd.days.find(d => d.key === '2026-12-31');
  const ws = Scheduler.parseHM(SETTINGS.workStart, 540);
  assert.strictEqual(wed.busy.length, 1);
  assert.strictEqual(thu.busy.length, 0);
  // 周三 08:00–09:40 的课程不能被排进任务（工作时段从 ws 开始，若 ws<580 则第一段空档从 580 开始）
  assert.ok(!wed.free.some(iv => iv.startMin < 580 && iv.endMin > ws), '周三空档仍包含课程时段');
  assert.ok(thu.free.some(iv => iv.startMin === ws), '周四不应受周三课程影响');
});

test('排程结果与每周固定时段不重叠（周四 08:00–09:40 以外的相邻日期也生效）', () => {
  const ev = { id: 'w2', title: '线性代数', kind: 'event', date: '2026-12-29', startMin: 600, endMin: 700, repeat: 'weekly', weekdays: [2, 4] };
  const tasks = [mkTask('t1', '写方案', 'high', 120)];
  const now = new Date(2026, 11, 30, 9, 0, 0); // 周三 09:00
  const r = Scheduler.schedule({ tasks, events: [ev], blocks: [], settings: SETTINGS, now });
  const p = r.placements.t1;
  assert.ok(p);
  assert.ok(p.dayKey !== '2026-12-31' || (p.endMin <= 600 || p.startMin >= 700), '周四 10:00–11:40 不应被任务占用');
  // 仅靠 7 天窗口内逐天核对：任何一天命中（周二/周四）时都不能重叠
  assert.ok(!(Scheduler.weekdayOfKey(p.dayKey) === 2 || Scheduler.weekdayOfKey(p.dayKey) === 4) || p.endMin <= 600 || p.startMin >= 700);
});

test('截图解析：列表式课表 → 每周条目 + 节次估时标注', () => {
  const res = IS.analyze('课程表\n周一\n第1-2节\n高等数学\n周三\n第3-4节\n线性代数', { now: NOW2 });
  assert.strictEqual(res.kind, 'weekly');
  assert.strictEqual(res.items.length, 2);
  const a = res.items.find(x => x.title === '高等数学'), b = res.items.find(x => x.title === '线性代数');
  assert.deepStrictEqual(a.weekdays, [1]);
  assert.strictEqual(a.repeat, true);
  assert.strictEqual(a.startMin, 480);
  assert.strictEqual(a.endMin, 580);
  assert.strictEqual(a.periodEstimated, true);
  assert.deepStrictEqual(b.weekdays, [3]);
  assert.strictEqual(b.startMin, 600);
  assert.strictEqual(b.endMin, 700);
  assert.ok(res.notes.some(n => /高校作息估算/.test(n)));
});

test('截图解析：网格版式按词坐标归列（含「周 三」被拆开的表头）', () => {
  const gridOcr = {
    text: '课程表\n周一 周二 周 三 周 四\n第1-2节 高等数学 大学物理\n第3-4节 线性代数 英语',
    lines: [
      { text: '课程表', words: [wSeg('课程表', 350, 10, 470, 40)] },
      { text: '周一 周二 周 三 周 四', words: [wSeg('周一', 180, 70, 240, 100), wSeg('周二', 380, 70, 440, 100), wSeg('周', 580, 70, 610, 100), wSeg('三', 610, 70, 640, 100), wSeg('周四', 780, 70, 840, 100)] },
      { text: '第1-2节 高等数学 大学物理', words: [wSeg('第1-2节', 20, 150, 110, 180), wSeg('高等数学', 160, 150, 280, 180), wSeg('大学物理', 560, 150, 680, 180)] },
      { text: '第3-4节 线性代数 英语', words: [wSeg('第3-4节', 20, 230, 110, 260), wSeg('线性代数', 360, 230, 480, 260), wSeg('英语', 760, 230, 820, 260)] }
    ]
  };
  const res = IS.analyze(gridOcr, { now: NOW2 });
  assert.strictEqual(res.kind, 'weekly');
  assert.strictEqual(res.items.length, 4);
  const byName = {};
  res.items.forEach(it => { byName[it.title] = it; });
  assert.deepStrictEqual(byName['高等数学'].weekdays, [1]);
  assert.deepStrictEqual(byName['大学物理'].weekdays, [3]);
  assert.deepStrictEqual(byName['线性代数'].weekdays, [2]);
  // 「周 三」拆成两个片段时合并回「周三」，「周 四」同理归到第 4 列
  assert.deepStrictEqual(byName['英语'].weekdays, [4]);
  assert.strictEqual(res.items.every(it => it.periodEstimated === true), true);
});

test('截图解析：网格版式 + 节次行标签被 OCR 拆成「第 / 5-6 / 节」也不会误当课程名', () => {
  const ocr = {
    text: '周一 周三\n第 5-6 节 节 程序设计 数据结构',
    lines: [
      { text: '周一 周三', words: [wSeg('周一', 180, 60, 240, 90), wSeg('周三', 580, 60, 640, 90)] },
      { text: '第 5-6 节 节 程序设计 数据结构', words: [wSeg('第', 20, 140, 50, 170), wSeg('5-6', 55, 140, 90, 170), wSeg('节', 95, 140, 120, 170), wSeg('程序设计', 160, 140, 280, 170), wSeg('数据结构', 560, 140, 680, 170)] }
    ]
  };
  const res = IS.analyze(ocr, { now: NOW2 });
  assert.strictEqual(res.kind, 'weekly');
  assert.deepStrictEqual(res.items.map(it => it.title).sort(), ['数据结构', '程序设计']);
  assert.ok(res.items.every(it => it.startMin === 840 && it.endMin === 940));
});

test('截图解析：一次性日程（日期 / 明天 / 星期 + 时间）', () => {
  const r1 = IS.analyze('12月31日 14:00-15:30 项目评审会', { now: NOW2 });
  assert.strictEqual(r1.kind, 'single');
  assert.strictEqual(r1.items.length, 1);
  assert.strictEqual(r1.items[0].date, '2026-12-31');
  assert.strictEqual(r1.items[0].startMin, 840);
  assert.strictEqual(r1.items[0].endMin, 930);
  assert.strictEqual(r1.items[0].repeat, false);
  const r2 = IS.analyze('明天 09:30 年度复盘会议', { now: NOW2 });
  assert.strictEqual(r2.kind, 'single');
  assert.strictEqual(r2.items[0].date, '2026-12-30');
  assert.strictEqual(r2.items[0].startMin, 570);
  assert.strictEqual(r2.items[0].endMin, 630); // 只写开始时间默认 1 小时
  const r3 = IS.analyze('周四 14:00-15:30 见客户', { now: NOW2 });
  assert.strictEqual(r3.kind, 'single');
  assert.strictEqual(r3.items[0].date, '2026-12-31'); // 周二之后最近一次周四
});

test('截图解析：用户说明优先 ——「只排本周一次」把每周课表转成最近一次', () => {
  const res = IS.analyze('周一\n第1-2节\n高等数学\n周三\n第1-2节\n线性代数', { now: NOW2, hint: '只排本周一次' });
  assert.strictEqual(res.kind, 'single');
  assert.strictEqual(res.items.length, 2);
  const a = res.items.find(x => x.title === '高等数学'), b = res.items.find(x => x.title === '线性代数');
  assert.strictEqual(a.repeat, false);
  assert.strictEqual(a.date, '2027-01-04'); // 周一 12/28 已过 → 下一个周一
  assert.strictEqual(b.date, '2026-12-30'); // 最近一次周三
});

test('截图解析：没有时间信息 → kind none + 提示；只有标题不硬凑', () => {
  const r1 = IS.analyze('这是一个购物清单\n牛奶 鸡蛋 面包', { now: NOW2 });
  assert.strictEqual(r1.kind, 'none');
  assert.strictEqual(r1.items.length, 0);
  assert.ok(r1.warnings.length >= 1);
  const r2 = IS.analyze('', { now: NOW2 });
  assert.strictEqual(r2.kind, 'none');
  assert.ok(r2.warnings.some(w => /没有识别到文字/.test(w)));
});

test('截图解析：toEvents 生成固定日程结构（每周 / 单次）并清洗标题', () => {
  const res = IS.analyze('周一 第1-2节 高等数学（必修）\n12月31日 14:00-15:30 评审会', { now: NOW2 });
  const evs = IS.toEvents(res.items, { now: NOW2, uid: (p) => p + '_' + Math.random().toString(36).slice(2, 6) });
  assert.strictEqual(evs.length, 2);
  const wk = evs.find(e => e.repeat === 'weekly');
  const sg = evs.find(e => !e.repeat);
  assert.deepStrictEqual(wk.weekdays, [1]);
  assert.strictEqual(wk.date, '2026-12-29');
  assert.strictEqual(wk.kind, 'event');
  assert.strictEqual(wk.source, 'image');
  assert.strictEqual(wk.title, '高等数学(必修)');
  assert.strictEqual(sg.date, '2026-12-31');
  assert.strictEqual(sg.kind, 'event');
  assert.strictEqual(sg.startMin, 840);
  assert.strictEqual(sg.endMin, 930);
  assert.strictEqual(sg.weekdays, undefined);
});

test('截图解析：filterNewItems 按星期逐天去重（部分重复只保留缺的星期）', () => {
  const existing = [{ id: 'e1', title: '高等数学', kind: 'event', date: '2026-12-29', startMin: 480, endMin: 580, repeat: 'weekly', weekdays: [1] }];
  const items = [{ title: '高等数学', weekdays: [1, 3], startMin: 480, endMin: 580, repeat: true }, { title: '线性代数', weekdays: [2], startMin: 600, endMin: 700, repeat: true }];
  const out = IS.filterNewItems(existing, items, { now: NOW2 });
  assert.strictEqual(out.skipped, 0); // 高等数学还有周三可加，不算整体跳过
  assert.strictEqual(out.items.length, 2);
  assert.deepStrictEqual(out.items[0].weekdays, [3]);
  const out2 = IS.filterNewItems(existing, [{ title: '高等数学', weekdays: [1], startMin: 480, endMin: 580, repeat: true }], { now: NOW2 });
  assert.strictEqual(out2.items.length, 0);
  assert.strictEqual(out2.skipped, 1);
});

test('截图解析：describeItem / summaryText 展示文案', () => {
  assert.strictEqual(IS.describeItem({ repeat: true, weekdays: [1, 3], startMin: 480, endMin: 580, date: '2026-12-29' }), '每周一、三 08:00–09:40');
  assert.strictEqual(IS.describeItem({ repeat: false, weekdays: [], date: '2026-12-31', startMin: 840, endMin: 930 }), '12/31 周四 14:00–15:30');
  const res = IS.analyze('周一\n第1-2节\n高等数学\n周三\n第1-2节\n线性代数', { now: NOW2 });
  assert.ok(/每周课程表 · 2 门 \/ 2 个时段（周一、周三）/.test(IS.summaryText(res)));
});

test('对话：截图识别结果生成待确认方案（含固定日程明细），确认前不改动状态', () => {
  const st = { tasks: [mkTask('A', '完成项目方案初稿', 'high', 120)], events: [], blocks: [], settings: SETTINGS, schedule: { placements: {}, unplaced: [] } };
  st.schedule = Scheduler.scheduleWithProtection({ tasks: st.tasks, events: [], blocks: [], settings: SETTINGS, now: NOW2 }, null);
  const items = [
    { title: '高等数学', weekdays: [1, 3], startMin: 480, endMin: 580, repeat: true },
    { title: '线性代数', weekdays: [2], startMin: 600, endMin: 700, repeat: true }
  ];
  const res = Chat.addScheduleItems(st, items, { note: '按固定课程表识别为每周重复日程' }, NOW2);
  assert.strictEqual(res.intent, 'image');
  assert.ok(res.plan);
  assert.strictEqual(st.events.length, 0); // 未确认前原状态不变
  assert.strictEqual(res.plan.state.events.length, 2);
  assert.deepStrictEqual(res.plan.addedEvents.map(e => e.title).sort(), ['线性代数', '高等数学']);
  assert.strictEqual(res.plan.addedEvents[0].repeat, true);
  assert.deepStrictEqual(res.plan.addedEvents.find(e => e.repeat).weekdays.length > 0, true);
  assert.ok(/已从截图识别出 2 个每周固定时段/.test(res.reply));
  assert.ok(res.reply.includes('「高等数学」每周一、三 08:00–09:40'));
  assert.ok(res.reply.includes('确认后会避开这些时间重新排程'));
  assert.ok(res.reply.includes('按固定课程表识别为每周重复日程'));
  assert.strictEqual(res.skipped, 0);
  // 方案里的任务不能被排进周六? 只要不落在周一/三 08:00–09:40 与周二 10:00–11:40 即可
  Object.values(res.plan.schedule.placements).forEach(p => {
    const wd = Scheduler.weekdayOfKey(p.dayKey);
    if (wd === 1 || wd === 3) assert.ok(p.endMin <= 480 || p.startMin >= 580, '周一/三 08:00–09:40 被任务占用');
    if (wd === 2) assert.ok(p.endMin <= 600 || p.startMin >= 700, '周二 10:00–11:40 被任务占用');
  });
});

test('对话：重复放入同一张课表 → 自动跳过重复项；全部重复则不给方案', () => {
  const st = { tasks: [], events: [WEEK_EV], blocks: [], settings: SETTINGS, schedule: { placements: {}, unplaced: [] } };
  st.schedule = Scheduler.scheduleWithProtection({ tasks: [], events: st.events, blocks: [], settings: SETTINGS, now: NOW2 }, null);
  const dupOnly = Chat.addScheduleItems(st, [{ title: '高等数学', weekdays: [1, 3], startMin: 480, endMin: 580, repeat: true }], {}, NOW2);
  assert.strictEqual(dupOnly.plan, null);
  assert.strictEqual(dupOnly.skipped, 1);
  assert.ok(/已经在固定日程里了/.test(dupOnly.reply));
  const mixed = Chat.addScheduleItems(st, [
    { title: '高等数学', weekdays: [1, 3], startMin: 480, endMin: 580, repeat: true },
    { title: '大学物理', weekdays: [4], startMin: 600, endMin: 700, repeat: true }
  ], {}, NOW2);
  assert.ok(mixed.plan);
  assert.strictEqual(mixed.skipped, 1);
  assert.ok(/已跳过 1 项与现有日程重复的条目/.test(mixed.reply));
  assert.strictEqual(mixed.plan.state.events.length, 2);
  assert.deepStrictEqual(mixed.plan.addedEvents.map(e => e.title), ['大学物理']);
});

test('对话：多天每周日程的取消只去掉目标星期，唯一星期时整条移除', () => {
  const ev = { id: 'w_multi', title: '高等数学', kind: 'event', date: '2026-12-29', startMin: 480, endMin: 580, repeat: 'weekly', weekdays: [1, 3], source: 'image' };
  const st = { tasks: [], events: [ev], blocks: [], settings: SETTINGS, schedule: { placements: {}, unplaced: [] } };
  st.schedule = Scheduler.scheduleWithProtection({ tasks: [], events: st.events, blocks: [], settings: SETTINGS, now: NOW2 }, null);
  const res = Chat.buildPlan('取消周三 08:00-09:40 的高等数学', st, NOW2);
  assert.strictEqual(res.intent, 'cancel');
  assert.strictEqual(res.plan.state.events.length, 1);
  assert.deepStrictEqual(res.plan.state.events[0].weekdays, [1]);
  assert.ok(res.reply.includes('每周三 08:00–09:40「高等数学」'));
  assert.ok(res.reply.includes('每周一 08:00–09:40仍保留'));
  const ev1 = { id: 'w_one', title: '英语', kind: 'event', date: '2026-12-29', startMin: 600, endMin: 700, repeat: 'weekly', weekdays: [3], source: 'image' };
  const st2 = { tasks: [], events: [ev1], blocks: [], settings: SETTINGS, schedule: { placements: {}, unplaced: [] } };
  st2.schedule = Scheduler.scheduleWithProtection({ tasks: [], events: st2.events, blocks: [], settings: SETTINGS, now: NOW2 }, null);
  const res2 = Chat.buildPlan('取消周三 10:00-11:40 的英语', st2, NOW2);
  assert.strictEqual(res2.plan.state.events.length, 0);
});

test('对话：查询当天安排会列出每周固定日程并标注（每周）', () => {
  const st = { tasks: [], events: [WEEK_EV], blocks: [], settings: SETTINGS, schedule: { placements: {}, unplaced: [] } };
  st.schedule = Scheduler.scheduleWithProtection({ tasks: [], events: st.events, blocks: [], settings: SETTINGS, now: NOW2 }, null);
  const res = Chat.buildPlan('周三还有什么安排', st, NOW2);
  assert.strictEqual(res.intent, 'query');
  assert.ok(res.reply.includes('高等数学'));
  assert.ok(res.reply.includes('（每周）'));
  assert.ok(/08:00–09:40/.test(res.reply));
});

test('大模型截图理解：请求结构 / JSON 归一化（周几映射、日期换算、无效项）', () => {
  const ctx = { now: NOW2, settings: SETTINGS };
  const req = AI.imageScheduleRequest('周一\n第1-2节\n高等数学', '这是每周的课程表', ctx);
  assert.strictEqual(req.task, 'image_parse');
  assert.strictEqual(req.json, true);
  assert.ok(req.messages[1].content.includes('这是每周的课程表'));
  assert.ok(req.messages[0].content.includes('"kind":"weekly|single|none"'));
  const n1 = AI.normalizeImageScheduleResult(JSON.stringify({ kind: 'weekly', items: [{ title: '高等数学', weekdays: [1, 3], start: '08:00', end: '09:40' }], note: '按课表' }), ctx);
  assert.strictEqual(n1.ok, true);
  assert.strictEqual(n1.kind, 'weekly');
  assert.strictEqual(n1.items[0].repeat, true);
  assert.deepStrictEqual(n1.items[0].weekdays, [1, 3]);
  assert.strictEqual(n1.items[0].startMin, 480);
  assert.strictEqual(n1.items[0].endMin, 580);
  const n2 = AI.normalizeImageScheduleResult(JSON.stringify({ kind: 'weekly', items: [{ title: '值班', weekdays: [7], start: '09:00', end: '10:00' }] }), ctx);
  assert.deepStrictEqual(n2.items[0].weekdays, [0]); // 7=周日 → 0
  const n3 = AI.normalizeImageScheduleResult(JSON.stringify({ kind: 'single', items: [{ title: '评审会', date: '12月31日', time: '14:00-15:30' }] }), ctx);
  assert.strictEqual(n3.kind, 'single');
  assert.strictEqual(n3.items[0].date, '2026-12-31');
  assert.strictEqual(n3.items[0].startMin, 840);
  assert.strictEqual(n3.items[0].endMin, 930);
  const n4 = AI.normalizeImageScheduleResult(JSON.stringify({ kind: 'weekly', items: [{ title: '坏数据', start: '10:00', end: '09:00' }] }), ctx);
  assert.strictEqual(n4.ok, false); // 有 kind 但没有有效时间 → 交给本地规则
  const n5 = AI.normalizeImageScheduleResult(JSON.stringify({ kind: 'none', note: '这是一张聊天截图' }), ctx);
  assert.strictEqual(n5.ok, true);
  assert.strictEqual(n5.kind, 'none');
  assert.strictEqual(n5.items.length, 0);
  const n6 = AI.normalizeImageScheduleResult(JSON.stringify({ foo: 1 }), ctx);
  assert.strictEqual(n6.ok, false); // 既无 kind 也无 items → 格式异常，交给本地规则
  const n7 = AI.normalizeImageScheduleResult('不是 JSON', ctx);
  assert.strictEqual(n7.ok, false);
});

test('提醒：每周重复日程在命中的星期当天到点提醒，其他日期不提醒', () => {
  const st = { tasks: [], events: [WEEK_EV], blocks: [], settings: Object.assign({}, SETTINGS, { remindStart: true, remindDeadlineMin: 0 }), schedule: { placements: {}, unplaced: [] } };
  // 2026-12-30 周三 08:00:10 → 命中
  const hit = Reminders.collect(new Date(2026, 11, 30, 8, 0, 10).getTime(), { schedule: st.schedule, tasks: [], events: st.events, settings: st.settings, fired: {} });
  assert.strictEqual(hit.length, 1);
  assert.strictEqual(hit[0].kind, 'event-start');
  assert.ok(/高等数学/.test(hit[0].title));
  assert.ok(/每周固定/.test(hit[0].body));
  // 同一时刻再次检查：已提醒过 → 不重复
  const fired = {}; fired[hit[0].key] = 1;
  assert.strictEqual(Reminders.collect(new Date(2026, 11, 30, 8, 0, 10).getTime(), { schedule: st.schedule, tasks: [], events: st.events, settings: st.settings, fired }).length, 0);
  // 周四 08:00：不提醒
  const thu = Reminders.collect(new Date(2026, 11, 31, 8, 0, 10).getTime(), { schedule: st.schedule, tasks: [], events: st.events, settings: st.settings, fired: {} });
  assert.strictEqual(thu.length, 0);
  // 下周一 1/4 08:00：命中，key 带当天日期与上次不同
  const mon = Reminders.collect(new Date(2027, 0, 4, 8, 0, 10).getTime(), { schedule: st.schedule, tasks: [], events: st.events, settings: st.settings, fired });
  assert.strictEqual(mon.length, 1);
  assert.notStrictEqual(mon[0].key, hit[0].key);
});

console.log('\n[20] 未完成续排（进度 / 某天多出时间 / 智能与自选下次继续）');

test('剩余时长：doneMin 扣减后只按剩余分钟排程', () => {
  const t = { id: 't1', title: '写实验报告', estMin: 90, importance: 'medium', deadline: null, done: false, doneMin: 30 };
  assert.strictEqual(Scheduler.remainingOf(t), 60);
  const sch = sched([t], [], [], NOW2);
  const p = sch.placements.t1;
  assert.strictEqual(p.endMin - p.startMin, 60); // 12/30 09:00–10:00
  assert.strictEqual(p.dayKey, '2026-12-30');
  assert.strictEqual(p.startMin, 540);
  // 完成分钟数超过总时长 / 不足 5 分钟时兜底
  assert.strictEqual(Scheduler.remainingOf({ estMin: 30, doneMin: 999 }), 5);
  assert.strictEqual(Scheduler.remainingOf({ estMin: 30, doneMin: 0 }), 30);
});

test('某天额外可用时段：延长下班后可排入，且不改变原工作时段', () => {
  const busy = [{ id: 'ev', title: '全天培训', kind: 'event', date: '2026-12-30', startMin: 540, endMin: 1080 }];
  const t = { id: 't2', title: '补交材料', estMin: 60, importance: 'medium', deadline: new Date(2026, 11, 30, 20, 0, 0).toISOString(), done: false };
  const base = Object.assign({}, SETTINGS, { dayExtras: [] });
  const sch0 = Scheduler.schedule({ tasks: [t], events: busy, blocks: [], settings: base, now: NOW2 });
  assert.ok(!sch0.placements.t2);
  assert.strictEqual(sch0.unplaced[0].reason, 'deadline');
  const withExtra = Object.assign({}, SETTINGS, { dayExtras: [{ date: '2026-12-30', startMin: 1080, endMin: 1200 }] });
  const sch1 = Scheduler.schedule({ tasks: [t], events: busy, blocks: [], settings: withExtra, now: NOW2 });
  assert.ok(sch1.placements.t2);
  assert.strictEqual(sch1.placements.t2.dayKey, '2026-12-30');
  assert.strictEqual(sch1.placements.t2.startMin, 1080);
  assert.strictEqual(sch1.placements.t2.endMin, 1140);
  // normalizeDayExtras 过滤非法条目
  const ne = Scheduler.normalizeDayExtras([{ date: 'bad', startMin: 1, endMin: 2 }, { date: '2026-12-30', startMin: 1080, endMin: 1080 }, { date: '2026-12-30', startMin: 1080, endMin: 1200 }]);
  assert.strictEqual(ne.length, 1);
  assert.strictEqual(ne[0].endMin, 1200);
});

test('风险检查：额外时段内的安排不算非工作时段 / 占午休', () => {
  const t = { id: 't3', title: '加班整理', estMin: 60, importance: 'medium', deadline: null, done: false, lock: { date: '2026-12-30', startMin: 1080, endMin: 1140 } };
  const settings = Object.assign({}, SETTINGS, { dayExtras: [] });
  let sch = Scheduler.schedule({ tasks: [t], events: [], blocks: [], settings, now: NOW2 });
  let h = Health.analyze(sch, [t], settings, [], [], NOW2.getTime());
  assert.ok(h.issues.some(i => i.code === 'outside-hours'));
  const settings2 = Object.assign({}, SETTINGS, { dayExtras: [{ date: '2026-12-30', startMin: 1080, endMin: 1200 }] });
  sch = Scheduler.schedule({ tasks: [t], events: [], blocks: [], settings: settings2, now: NOW2 });
  h = Health.analyze(sch, [t], settings2, [], [], NOW2.getTime());
  assert.ok(!h.issues.some(i => i.code === 'outside-hours'));
  // 午休也排：12:00–13:00 额外时段内不算占午休
  const t4 = { id: 't4', title: '午休赶工', estMin: 30, importance: 'medium', deadline: null, done: false, lock: { date: '2026-12-30', startMin: 720, endMin: 750 } };
  const s3 = Object.assign({}, SETTINGS, { dayExtras: [{ date: '2026-12-30', startMin: 720, endMin: 780 }] });
  const sch3 = Scheduler.schedule({ tasks: [t4], events: [], blocks: [], settings: s3, now: NOW2 });
  const h3 = Health.analyze(sch3, [t4], s3, [], [], NOW2.getTime());
  assert.ok(!h3.issues.some(i => i.code === 'lunch'));
  // 未覆盖时仍提示午休
  const h4 = Health.analyze(sch3, [t4], Object.assign({}, SETTINGS), [], [], NOW2.getTime());
  assert.ok(h4.issues.some(i => i.code === 'lunch'));
});

test('进度换算：剩余分钟 → doneMin（至少保留 5 分钟）', () => {
  const p1 = Unfinished.progressPatch({ estMin: 60 }, 25);
  assert.strictEqual(p1.doneMin, 35);
  assert.strictEqual(p1.remainingMin, 25);
  const p2 = Unfinished.progressPatch({ estMin: 60, doneMin: 20 }, 40);
  assert.strictEqual(p2.doneMin, 20);
  const p3 = Unfinished.progressPatch({ estMin: 60 }, 1);
  assert.strictEqual(p3.remainingMin, 5);
  assert.strictEqual(p3.doneMin, 55);
});

test('智能继续：截止前排得下 → 直接给出预计时段', () => {
  const t = { id: 't5', title: '写报告', estMin: 90, importance: 'medium', deadline: null, done: false, doneMin: 0 };
  const pv = Unfinished.previewSmart({ task: t, tasks: [t], events: [], blocks: [], settings: SETTINGS, now: NOW2, remainingMin: 90 });
  assert.strictEqual(pv.ok, true);
  assert.strictEqual(pv.status, 'ok');
  assert.strictEqual(pv.placement.dayKey, '2026-12-30');
  assert.ok(/预计 .*09:00–10:30/.test(pv.headline));
  assert.strictEqual(pv.suggestions.length, 0);
});

test('智能继续：截止前排不下 → 先告知原因并给出「多出时间」方案（提前开始）', () => {
  const t = { id: 't6', title: '补作业', estMin: 60, importance: 'medium', deadline: new Date(2026, 11, 30, 9, 30, 0).toISOString(), done: false };
  const ev = [{ id: 'e1', title: '考试', kind: 'event', date: '2026-12-30', startMin: 540, endMin: 720 }];
  const pv = Unfinished.previewSmart({ task: t, tasks: [t], events: ev, blocks: [], settings: SETTINGS, now: NOW2, remainingMin: 60 });
  assert.strictEqual(pv.ok, false);
  assert.strictEqual(pv.status, 'deadline');
  assert.ok(pv.message.includes('截止'));
  assert.ok(pv.message.includes('还差 1 小时'));
  assert.strictEqual(pv.gap.freeMin, 0);
  assert.ok(pv.suggestions.length >= 1);
  const s0 = pv.suggestions[0];
  assert.strictEqual(s0.extra.startMin, 480); // 提前到 08:00
  assert.strictEqual(s0.extra.endMin, 540);
  assert.ok(s0.label.includes('多出时间'));
  assert.ok(s0.sub.includes('截止前'));
  // 点了「让那天多出时间」后 → 排得下且在截止前
  const pv2 = Unfinished.previewSmart({ task: t, tasks: [t], events: ev, blocks: [], settings: SETTINGS, now: NOW2, remainingMin: 60, pendingExtras: [s0.extra] });
  assert.strictEqual(pv2.ok, true);
  assert.strictEqual(pv2.placement.dayKey, '2026-12-30');
  assert.strictEqual(pv2.placement.startMin, 480);
  assert.strictEqual(pv2.placement.endMin, 540);
  assert.ok(Date.parse(pv2.placement.end) <= Date.parse(t.deadline));
  // 也可选择放宽截止时间
  assert.ok(pv.relax && pv.relax.iso);
  const pv3 = Unfinished.previewSmart({ task: t, tasks: [t], events: ev, blocks: [], settings: SETTINGS, now: NOW2, remainingMin: 60, relaxDeadlineIso: pv.relax.iso });
  assert.strictEqual(pv3.ok, true);
  assert.ok(Date.parse(pv3.placement.end) <= Date.parse(pv.relax.iso) + 60000);
});

test('智能继续：没有多余空档（容量不足）→ 询问让某天多出时间并可选延后下班', () => {
  const tiny = Object.assign({}, SETTINGS, { workStart: '09:00', workEnd: '09:35', lunchStart: '09:00', lunchEnd: '09:05', peakStart: '09:00', peakEnd: '09:20' });
  const t = { id: 't7', title: '做实验', estMin: 60, importance: 'medium', deadline: null, done: false };
  const pv = Unfinished.previewSmart({ task: t, tasks: [t], events: [], blocks: [], settings: tiny, now: NOW2, remainingMin: 40 });
  assert.strictEqual(pv.ok, false);
  assert.strictEqual(pv.status, 'capacity');
  assert.ok(pv.message.includes('没有连续'));
  assert.ok(pv.suggestions.length >= 1);
  const late = pv.suggestions.find(s => s.preset.indexOf('延后下班') >= 0);
  assert.ok(late, '应给出延后下班方案');
  assert.ok(late.extra.endMin > 575);
  const pv2 = Unfinished.previewSmart({ task: t, tasks: [t], events: [], blocks: [], settings: tiny, now: NOW2, remainingMin: 40, pendingExtras: [late.extra] });
  assert.strictEqual(pv2.ok, true);
  assert.strictEqual(pv2.placement.endMin - pv2.placement.startMin, 40);
});

test('智能继续：截止已过 → 告知无法在截止前完成，可放宽截止到预计完成时间', () => {
  const t = { id: 't8', title: '交表格', estMin: 60, importance: 'medium', deadline: new Date(2026, 10, 29, 18, 0, 0).toISOString(), done: false };
  const pv = Unfinished.previewSmart({ task: t, tasks: [t], events: [], blocks: [], settings: SETTINGS, now: NOW2, remainingMin: 45 });
  assert.strictEqual(pv.ok, false);
  assert.strictEqual(pv.status, 'overdue');
  assert.ok(pv.message.includes('截止时间已过'));
  assert.strictEqual(pv.suggestions.length, 0);
  assert.ok(pv.relax && pv.relax.iso);
  const pv2 = Unfinished.previewSmart({ task: t, tasks: [t], events: [], blocks: [], settings: SETTINGS, now: NOW2, remainingMin: 45, relaxDeadlineIso: pv.relax.iso });
  assert.strictEqual(pv2.ok, true);
  assert.ok(pv2.headline.includes('截止前'));
});

test('自选时间：结束晚于截止被硬性拦截（可先放宽截止）；不晚于截止才可确认', () => {
  const t = { id: 't9', title: '写方案', estMin: 90, importance: 'medium', deadline: new Date(2026, 11, 30, 10, 30, 0).toISOString(), done: false };
  const m1 = Unfinished.previewManual({ task: t, tasks: [t], events: [], blocks: [], settings: SETTINGS, now: NOW2, remainingMin: 60, manualStart: '2026-12-30T10:00' });
  assert.strictEqual(m1.ok, false);
  assert.ok(m1.error.includes('晚于截止时间'));
  assert.strictEqual(m1.canRelax, true);
  assert.ok(m1.relaxIso);
  // 放宽到结束时间后可行
  const m2 = Unfinished.previewManual({ task: t, tasks: [t], events: [], blocks: [], settings: SETTINGS, now: NOW2, remainingMin: 60, manualStart: '2026-12-30T10:00', relaxDeadlineIso: m1.relaxIso });
  assert.strictEqual(m2.ok, true);
  assert.ok(m2.headline.includes('截止前'));
  // 早于当前 / 超过 24:00
  const m3 = Unfinished.previewManual({ task: t, tasks: [t], events: [], blocks: [], settings: SETTINGS, now: NOW2, remainingMin: 60, manualStart: '2026-12-29T08:00' });
  assert.strictEqual(m3.ok, false);
  assert.ok(m3.error.includes('不能早于当前时间'));
  const m4 = Unfinished.previewManual({ task: t, tasks: [t], events: [], blocks: [], settings: SETTINGS, now: NOW2, remainingMin: 90, manualStart: '2026-12-30T23:00', relaxDeadlineIso: new Date(2026, 11, 31, 2, 0, 0).toISOString() });
  assert.strictEqual(m4.ok, false);
  assert.ok(m4.error.includes('24:00'));
});

test('自选时间：休息时段 / 与固定日程冲突会提醒；已被额外时段覆盖则不提示', () => {
  const t = { id: 't10', title: '整理资料', estMin: 60, importance: 'medium', deadline: null, done: false };
  const ev = [{ id: 'e2', title: '例会', kind: 'event', date: '2026-12-30', startMin: 1080, endMin: 1170 }];
  // 19:00–20:00：无额外时段 → 非工作时段 + 与例会（18:00–19:30）重叠
  const m1 = Unfinished.previewManual({ task: t, tasks: [t], events: ev, blocks: [], settings: SETTINGS, now: NOW2, remainingMin: 60, manualStart: '2026-12-30T19:00' });
  assert.strictEqual(m1.ok, true);
  const codes1 = m1.warnings.map(w => w.code);
  assert.ok(codes1.includes('outside-hours'));
  assert.ok(codes1.includes('conflict'));
  // 用户同意延长 18:00–20:00 后，19:00–20:00 不再提示非工作时段（仍与例会冲突）
  const m2 = Unfinished.previewManual({
    task: t, tasks: [t], events: ev, blocks: [], settings: SETTINGS, now: NOW2, remainingMin: 60,
    manualStart: '2026-12-30T19:00', pendingExtras: [{ date: '2026-12-30', startMin: 1080, endMin: 1200 }]
  });
  assert.strictEqual(m2.ok, true);
  assert.ok(!m2.warnings.some(w => w.code === 'outside-hours'));
  assert.ok(m2.warnings.some(w => w.code === 'conflict'));
});

test('风险提示按剩余时长计算（已完成部分不再重复计入）', () => {
  const t = { id: 't11', title: '大作业', estMin: 90, doneMin: 30, importance: 'medium', deadline: new Date(2026, 11, 30, 9, 30, 0).toISOString(), done: false };
  const ev = [{ id: 'e3', title: '考试', kind: 'event', date: '2026-12-30', startMin: 540, endMin: 720 }];
  const sch = Scheduler.schedule({ tasks: [t], events: ev, blocks: [], settings: SETTINGS, now: NOW2 });
  assert.ok(!sch.placements.t11);
  assert.strictEqual(sch.unplaced[0].estMin, 60);
  const h = Health.analyze(sch, [t], SETTINGS, ev, [], NOW2.getTime());
  const iss = h.issues.find(i => i.code === 'unplaced-deadline');
  assert.ok(iss && iss.message.includes('1 小时') && !iss.message.includes('1 小时 30 分钟'));
});

console.log('\n[21] 整体行程总览（按天汇总 / 未排入 / 风险归属 / 展示范围 / 迷你时间条）');
const OV_NOW = new Date(2026, 11, 30, 10, 0, 0); // 2026-12-30 周三 10:00
const OV_SETTINGS = Object.assign({}, Scheduler.DEFAULT_SETTINGS, { skipWeekends: false });

test('按天分组：任务 / 固定日程 / 空出 / 延长可用 / 每周重复日程都在对应天', () => {
  const tasks = [
    { id: 'v1', title: '写周报', estMin: 60, importance: 'high', deadline: null, done: false, createdAt: OV_NOW.toISOString() },
    { id: 'v2', title: '整理资料', estMin: 90, importance: 'medium', deadline: null, done: false, createdAt: OV_NOW.toISOString() }
  ];
  const events = [
    { id: 'ev1', title: '健身', kind: 'event', date: '2026-12-30', startMin: 1200, endMin: 1260 },
    { id: 'ev2', title: '英语课', kind: 'event', repeat: 'weekly', weekdays: [5], startMin: 1140, endMin: 1200 } // 周五 2027-01-01
  ];
  const blocks = [{ id: 'bk1', date: '2026-12-31', startMin: 840, endMin: 900, label: '空出' }];
  const dayExtras = [{ id: 'x1', date: '2026-12-31', startMin: 1080, endMin: 1170, title: '延长可用时段' }];
  const settings = Object.assign({}, OV_SETTINGS, { dayExtras });
  const sch = Scheduler.scheduleWithProtection({ tasks, events, blocks, settings, now: OV_NOW });
  const m = Overview.build({ schedule: sch, tasks, events, blocks, dayExtras, settings: OV_SETTINGS, nowMs: OV_NOW.getTime() });
  assert.strictEqual(m.days.length, 7);
  assert.strictEqual(m.days[0].key, '2026-12-30');
  assert.strictEqual(m.days[0].isToday, true);
  assert.strictEqual(m.days[0].rel, '今天');
  assert.strictEqual(m.days[1].rel, '明天');
  assert.strictEqual(m.days[2].rel, '后天');
  assert.strictEqual(m.days[3].rel, '');
  assert.strictEqual(m.days[0].weekStartKey, '2026-12-28');
  assert.strictEqual(m.days[0].weekEndKey, '2027-01-03');
  assert.ok(m.days[0].rows.some(r => r.type === 'event' && r.title === '健身'));
  const tom = m.days.find(d => d.key === '2026-12-31');
  assert.ok(tom.rows.some(r => r.type === 'block' && r.title === '空出'));
  assert.ok(tom.rows.some(r => r.type === 'extra' && r.startMin === 1080 && r.endMin === 1170));
  const fri = m.days.find(d => d.key === '2027-01-01');
  assert.ok(fri.rows.some(r => r.type === 'event' && r.repeat === 'weekly' && r.title === '英语课'));
  assert.ok(!tom.rows.some(r => r.repeat === 'weekly'));
  // 每天的 rows 按开始时间排序
  m.days.forEach(d => {
    for (let i = 1; i < d.rows.length; i++) assert.ok(d.rows[i].startMin >= d.rows[i - 1].startMin);
  });
  assert.strictEqual(m.stats.plannedCount, 2);
  assert.strictEqual(m.stats.unplacedCount, 0);
  assert.ok(m.stats.remainMin === 150);
});

test('未排入的待办：区分 deadline / capacity 并带风险文案', () => {
  const tasks = [
    { id: 'u1', title: '写周报', estMin: 60, importance: 'high', deadline: null, done: false },
    { id: 'u2', title: '加急稿', estMin: 120, importance: 'high', deadline: new Date(2026, 11, 30, 10, 30, 0).toISOString(), done: false },
    { id: 'u3', title: '大作业', estMin: 90, importance: 'medium', deadline: null, done: false }
  ];
  const events = [{ id: 'full', title: '全天培训', kind: 'event', date: '2026-12-30', startMin: 0, endMin: 1440 }];
  const settings = Object.assign({}, OV_SETTINGS, { horizonDays: 1 });
  const sch = Scheduler.scheduleWithProtection({ tasks, events, blocks: [], settings, now: OV_NOW });
  const m = Overview.build({ schedule: sch, tasks, events, blocks: [], settings, nowMs: OV_NOW.getTime() });
  assert.strictEqual(m.stats.activeTasks, 3);
  assert.strictEqual(m.stats.plannedCount, 0);
  assert.strictEqual(m.stats.unplacedCount, 3);
  const u2 = m.unplaced.find(u => u.taskId === 'u2');
  assert.strictEqual(u2.reason, 'deadline');
  assert.strictEqual(u2.level, 'danger');
  assert.ok(u2.message.includes('无法在截止前排入'));
  const u1 = m.unplaced.find(u => u.taskId === 'u1');
  assert.strictEqual(u1.reason, 'capacity');
  assert.ok(u1.message.includes('近期可用空档不足'));
  assert.strictEqual(m.stats.riskTotal, 3);
  assert.strictEqual(m.stats.riskDanger, 1);
});

test('风险归到对应那天与任务行；完成进度按剩余时长计入', () => {
  const over = { id: 'p1', title: '过期任务', estMin: 60, importance: 'high', deadline: new Date(2026, 11, 29, 18, 0, 0).toISOString(), done: false, createdAt: OV_NOW.toISOString() };
  const sch1 = Scheduler.scheduleWithProtection({ tasks: [over], events: [], blocks: [], settings: OV_SETTINGS, now: OV_NOW });
  const m1 = Overview.build({ schedule: sch1, tasks: [over], events: [], blocks: [], settings: OV_SETTINGS, nowMs: OV_NOW.getTime() });
  assert.strictEqual(m1.days[0].riskLevel, 'danger');
  assert.ok(m1.days[0].risks.some(it => it.code === 'overdue'));
  const row = m1.days[0].rows.find(r => r.type === 'task' && r.taskId === 'p1');
  assert.ok(row && row.risks.some(it => it.code === 'overdue'));
  // 已完成 90 / 120 分钟 → 只按剩余 30 分钟排入与统计
  const prog = { id: 'p2', title: '大作业', estMin: 120, doneMin: 90, importance: 'medium', deadline: null, done: false, createdAt: OV_NOW.toISOString() };
  const sch2 = Scheduler.scheduleWithProtection({ tasks: [prog], events: [], blocks: [], settings: OV_SETTINGS, now: OV_NOW });
  const m2 = Overview.build({ schedule: sch2, tasks: [prog], events: [], blocks: [], settings: OV_SETTINGS, nowMs: OV_NOW.getTime() });
  const r2 = m2.days[0].rows.find(r => r.taskId === 'p2');
  assert.ok(r2 && r2.endMin - r2.startMin === 30);
  assert.strictEqual(r2.doneMin, 90);
  assert.strictEqual(m2.days[0].sumMin, 30);
  assert.strictEqual(m2.stats.remainMin, 30);
});

test('展示范围：有更远安排自动延伸（最多 21 天），更晚的只给提示', () => {
  const farKey = Scheduler.dateKey(new Date(2026, 11, 30 + 10)); // 2027-01-09
  const ev = [{ id: 'far', title: '远期活动', kind: 'event', date: farKey, startMin: 600, endMin: 660 }];
  const m = Overview.build({
    schedule: { placements: {}, unplaced: [] }, tasks: [], events: ev, blocks: [], settings: OV_SETTINGS, nowMs: OV_NOW.getTime()
  });
  assert.strictEqual(m.days.length, 11);
  assert.strictEqual(m.days[m.days.length - 1].key, farKey);
  assert.strictEqual(m.beyond, null);
  // 超过 21 天：只展示前 21 天，并提示更晚还有安排
  const far2 = Scheduler.dateKey(new Date(2026, 11, 30 + 30));
  const ev2 = ev.concat([{ id: 'far2', title: '更远活动', kind: 'event', date: far2, startMin: 600, endMin: 660 }]);
  const m2 = Overview.build({
    schedule: { placements: {}, unplaced: [] }, tasks: [], events: ev2, blocks: [], settings: OV_SETTINGS, nowMs: OV_NOW.getTime()
  });
  assert.strictEqual(m2.days.length, Overview.HARD_DAYS);
  assert.ok(m2.beyond && m2.beyond.count === 1 && m2.beyond.lastKey === far2);
});

test('只有每周重复日程也能展示；完全没有任何安排时 days 为空', () => {
  const ev = [{ id: 'wk', title: '英语课', kind: 'event', repeat: 'weekly', weekdays: [5], startMin: 1140, endMin: 1200 }];
  const m = Overview.build({ schedule: { placements: {}, unplaced: [] }, tasks: [], events: ev, blocks: [], settings: OV_SETTINGS, nowMs: OV_NOW.getTime() });
  assert.strictEqual(m.days.length, 7);
  assert.strictEqual(m.days.filter(d => d.rows.some(r => r.repeat === 'weekly')).length, 1);
  const m0 = Overview.build({ schedule: { placements: {}, unplaced: [] }, tasks: [], events: [], blocks: [], settings: OV_SETTINGS, nowMs: OV_NOW.getTime() });
  assert.strictEqual(m0.days.length, 0);
  assert.strictEqual(m0.stats.activeTasks, 0);
  assert.ok(m0.bar.end > m0.bar.start);
});

test('周末不排程：空白周末标为 skipped；有固定日程的周末不算空闲', () => {
  const settings = Object.assign({}, OV_SETTINGS, { skipWeekends: true });
  const task = { id: 's1', title: '低优任务', estMin: 30, importance: 'low', deadline: null, done: false, createdAt: OV_NOW.toISOString() };
  const events = [{ id: 'sat', title: '周六聚会', kind: 'event', date: '2027-01-02', startMin: 600, endMin: 660 }];
  const sch = Scheduler.schedule({ tasks: [task], events, blocks: [], settings, now: OV_NOW });
  const m = Overview.build({ schedule: sch, tasks: [task], events, blocks: [], settings, nowMs: OV_NOW.getTime() });
  const sat = m.days.find(d => d.key === '2027-01-02');
  const sun = m.days.find(d => d.key === '2027-01-03');
  assert.ok(sat && sun);
  assert.strictEqual(sat.isWeekend, true);
  assert.strictEqual(sun.isEmpty, true);
  assert.strictEqual(sun.skipped, true);
  assert.strictEqual(sat.isEmpty, false);
  assert.strictEqual(sat.taskCount, 0);
  assert.ok(sat.rows.some(r => r.type === 'event'));
});

test('迷你时间条：范围覆盖工作时段并自动扩展到超出部分；周起始按周一', () => {
  const events = [{ id: 'early', title: '早班车', kind: 'event', date: '2026-12-30', startMin: 420, endMin: 480 }];
  const m = Overview.build({ schedule: { placements: {}, unplaced: [] }, tasks: [], events, blocks: [], settings: OV_SETTINGS, nowMs: OV_NOW.getTime() });
  assert.strictEqual(m.bar.start, 420);   // 07:00 早于工作时段 09:00
  assert.strictEqual(m.bar.end, 1080);    // 工作时段结束 18:00
  assert.strictEqual(m.hours.workStart, 540);
  assert.strictEqual(m.hours.workEnd, 1080);
  assert.strictEqual(m.hours.lunchStart, 720);
  assert.strictEqual(Overview.weekStartKeyOf('2026-12-30'), '2026-12-28');
  assert.strictEqual(Overview.weekStartKeyOf('2027-01-04'), '2027-01-04');
  assert.strictEqual(Overview.weekStartKeyOf('2027-01-03'), '2026-12-28');
});

console.log('\n[22] 对话栏多截图 + 图注 + 文字补充综合识别（8.22）');

test('节次时间表：两种写法都能换算成精确时间；含星期/日期或无关的话不当作时间表', () => {
  const lg = IS.extractPeriodLegend('我们学校作息时间：第1-2节 8:00-9:40；第3-4节 10:00-11:40；第5-6节 14:00-15:40');
  assert.ok(lg && lg.ranges.length === 3);
  assert.deepStrictEqual(lg.ranges.map(r => [r.a, r.b, r.startMin, r.endMin]), [[1, 2, 480, 580], [3, 4, 600, 700], [5, 6, 840, 940]]);
  const lg2 = IS.extractPeriodLegend('8:00-9:40 第1-2节；10:00-11:40 第3-4节');
  assert.deepStrictEqual(lg2.ranges.map(r => [r.a, r.b, r.startMin, r.endMin]), [[1, 2, 480, 580], [3, 4, 600, 700]]);
  assert.strictEqual(IS.extractPeriodLegend('周一 第1-2节 8:00-9:40'), null); // 含星期 → 是日程不是时间表
  assert.strictEqual(IS.extractPeriodLegend('今天好累，不想排课，随便记一下'), null);
  assert.strictEqual(IS.extractPeriodLegend(''), null);
});

test('综合识别：图1/图2 两张课表 + 补上的作息时间表 → 各时段按时间表换算，不再估算', () => {
  const res = IS.analyzeMany([
    { key: '图1', ocr: '课程表\n周一\n第1-2节\n高等数学\n周三\n第3-4节\n大学英语', caption: '这是每周的课程表' },
    { key: '图2', ocr: '周五\n第5-6节\n线性代数', caption: '' }
  ], { hint: '我们学校作息时间：第1-2节 8:00-9:40；第3-4节 10:00-11:40；第5-6节 14:00-15:40', now: NOW2 });
  assert.strictEqual(res.kind, 'weekly');
  assert.strictEqual(res.legendUsed, true);
  assert.strictEqual(res.items.length, 3);
  const math = res.items.find(x => x.title === '高等数学');
  const eng = res.items.find(x => x.title === '大学英语');
  const lin = res.items.find(x => x.title === '线性代数');
  assert.deepStrictEqual([math.startMin, math.endMin], [480, 580]);
  assert.deepStrictEqual([eng.startMin, eng.endMin], [600, 700]);
  assert.deepStrictEqual([lin.startMin, lin.endMin], [840, 940]);
  assert.ok(res.items.every(x => x.periodEstimated === false));
  assert.deepStrictEqual(res.items.map(x => x.from).sort(), ['图1', '图1', '图2']);
  assert.ok(res.notes.some(n => /已按你补充的节次时间表换算上课时间/.test(n) && /1-2节 08:00–09:40/.test(n)));
  assert.ok(!res.notes.some(n => /高校作息估算/.test(n)));
  assert.ok(/每周课程表 · 3 门 \/ 3 个时段（周一、周三、周五）/.test(IS.summaryText(res)));
});

test('文字说明也能当日程来源：一次性（日期+时间）与每周（星期+时间）分开识别，指令句不误判', () => {
  const t1 = IS.analyzeTextSchedule('12月31日 14:00-15:30 项目评审会', { now: NOW2 });
  assert.strictEqual(t1.kind, 'single');
  assert.strictEqual(t1.items[0].title, '项目评审会');
  assert.strictEqual(t1.items[0].date, '2026-12-31');
  assert.deepStrictEqual([t1.items[0].startMin, t1.items[0].endMin], [840, 930]);
  assert.strictEqual(t1.items[0].repeat, false);
  const t2 = IS.analyzeTextSchedule('周一 08:00-09:40 高数；周三 10:00-11:40 是大学英语', { now: NOW2 });
  assert.strictEqual(t2.kind, 'weekly');
  assert.deepStrictEqual(t2.items.map(x => [x.title, x.weekdays[0], x.startMin]), [['高数', 1, 480], ['大学英语', 3, 600]]);
  // 指令句：「帮我排一下写报告」「别排东西」「留空休息」都不是日程
  const kept = IS.stripInstructionClauses('这周挺忙的\n周三 14:00-15:00 帮我排一下写报告\n周五 18:00-19:00 别排东西\n周四 12:00-13:00 留空休息\n周一 08:00-09:40 是高等数学');
  assert.deepStrictEqual(kept, ['周一 08:00-09:40 是高等数学']);
});

test('多张截图合并：同一门课出现在两张图里只保留一条并标注「图1+图2」', () => {
  const res = IS.analyzeMany([
    { key: '图1', ocr: '课程表\n周一\n第1-2节\n高等数学', caption: '' },
    { key: '图2', ocr: '周一\n第1-2节\n高等数学', caption: '' }
  ], { hint: '两张是同一张课表的不同截图', now: NOW2 });
  assert.strictEqual(res.items.length, 1);
  assert.strictEqual(res.items[0].title, '高等数学');
  assert.strictEqual(res.items[0].from, '图1+图2');
  assert.deepStrictEqual(res.items[0].weekdays, [1]);
});

test('图注/说明校正截图时间：以说明为准并保留原识别记录；多星期条目只校正其中一天', () => {
  const res = IS.analyzeMany([
    { key: '图1', ocr: '课程表\n周一\n第1-2节\n高等数学\n周三\n第3-4节\n大学英语', caption: '这是每周的课程表' }
  ], { hint: '第1-2节 8:00-9:40\n第3-4节 10:00-11:40\n周一 8:15-9:50 高等数学', now: NOW2 });
  const math = res.items.find(x => x.title === '高等数学');
  assert.deepStrictEqual([math.startMin, math.endMin], [495, 590]);
  assert.strictEqual(math.from, '图1+说明');
  assert.strictEqual(math.periodEstimated, false);
  assert.ok(res.notes.some(n => /「高等数学」已按你的说明(校正|换算)为 08:15–09:50（原识别 08:00–09:40）/.test(n)));

  const res2 = IS.analyzeMany([
    { key: '图1', ocr: '课程表\n周一、周三\n第1-2节\n高等数学', caption: '' }
  ], { hint: '第1-2节 8:00-9:40\n周三 8:10-9:50 高等数学', now: NOW2 });
  assert.strictEqual(res2.items.length, 2);
  const mon = res2.items.find(x => x.weekdays.length === 1 && x.weekdays[0] === 1);
  const wed = res2.items.find(x => x.weekdays.length === 1 && x.weekdays[0] === 3);
  assert.deepStrictEqual([mon.startMin, mon.endMin, mon.from], [480, 580, '图1']);
  assert.deepStrictEqual([wed.startMin, wed.endMin, wed.from], [490, 590, '图1+说明']);
  assert.ok(res2.notes.some(n => /换算为 08:10–09:50（原识别 08:00–09:40）/.test(n)));
});

test('不同来源同名但时间不一致（都是明确时间）→ 两条都保留并给出冲突提醒', () => {
  const res = IS.analyzeMany([
    { key: '图1', ocr: '课程表\n周一\n08:00-09:40\n高等数学', caption: '' },
    { key: '图2', ocr: '课程表\n周一\n10:00-11:40\n高等数学', caption: '' }
  ], { hint: '', now: NOW2 });
  assert.strictEqual(res.items.length, 2);
  assert.ok(res.warnings.some(w => /「高等数学」在不同来源里的时间不一致（08:00–09:40 \/ 10:00–11:40）/.test(w)));
});

test('同时有每周课表与一次性会议：kind=weekly 但条目按各自类型保留，摘要分别计数', () => {
  const res = IS.analyzeMany([
    { key: '图1', ocr: '课程表\n周一\n第1-2节\n高等数学\n周三\n第1-2节\n大学英语', caption: '' }
  ], { hint: '第1-2节 8:00-9:40\n周三 10:00-11:40 大学英语\n12月31日 14:00-15:30 项目评审会', now: NOW2 });
  assert.strictEqual(res.kind, 'weekly');
  assert.strictEqual(res.textItems, 2);
  assert.strictEqual(res.items.length, 3);
  const single = res.items.find(x => x.title === '项目评审会');
  assert.strictEqual(single.repeat, false);
  assert.strictEqual(single.date, '2026-12-31');
  assert.deepStrictEqual([single.startMin, single.endMin, single.from], [840, 930, '说明']);
  assert.strictEqual(IS.summaryText(res), '每周课程表 · 2 门 / 2 个时段（周一、周三）；另 1 项一次性日程');
});

test('「只排本周一次」同样作用于多图综合结果：每周条目转成最近一次', () => {
  const res = IS.analyzeMany([
    { key: '图1', ocr: '课程表\n周一\n第1-2节\n高等数学\n周三\n第1-2节\n大学英语', caption: '' }
  ], { hint: '只排本周一次', now: NOW2 });
  assert.strictEqual(res.kind, 'single');
  assert.strictEqual(res.items.length, 2);
  assert.ok(res.items.every(x => x.repeat === false && x.date));
  const eng = res.items.find(x => x.title === '大学英语');
  const math = res.items.find(x => x.title === '高等数学');
  assert.strictEqual(eng.date, '2026-12-30'); // 最近的周三
  assert.strictEqual(math.date, '2027-01-04'); // 周一 12/28 已过
  assert.ok(res.notes.some(n => /只排最近一次/.test(n)));
});

test('截图与说明都看不出时间安排时：不生成条目并给出明确原因', () => {
  const res = IS.analyzeMany([{ key: '图1', ocr: '今天天气不错，出去走走', caption: '' }], { hint: '', now: NOW2 });
  assert.strictEqual(res.kind, 'none');
  assert.strictEqual(res.items.length, 0);
  assert.ok(res.warnings.some(w => /没有从截图或说明里识别到明确的时间安排/.test(w)));
});

test('大模型多截图请求：逐图编号 + 图注 + 整体说明，系统提示约定跨图去重与「说明优先」', () => {
  const ctx = { now: NOW2, settings: SETTINGS };
  const req = AI.multiImageScheduleRequest([
    { label: '图1', text: '课程表\n周一 第1-2节 高等数学', caption: '这是每周的课程表' },
    { label: '图2', text: '周五 第5-6节 线性代数', caption: '' }
  ], '第1-2节 8:00-9:40\n第5-6节 14:00-15:40', ctx);
  assert.strictEqual(req.task, 'image_parse');
  assert.strictEqual(req.json, true);
  const sys = req.messages[0].content, user = req.messages[1].content;
  assert.ok(req.messages.length === 2 && req.messages[0].role === 'system' && req.messages[1].role === 'user');
  assert.ok(/多截图/.test(sys) && /【图1】/.test(sys));
  assert.ok(/跨图/.test(sys) && /优先/.test(sys));
  assert.ok(user.includes('【图1】OCR 文字：') && user.includes('【图2】OCR 文字：'));
  assert.ok(user.includes('图1 的补充说明：这是每周的课程表'));
  assert.ok(user.includes('用户整体说明：第1-2节 8:00-9:40\n第5-6节 14:00-15:40'));
  const req2 = AI.multiImageScheduleRequest([{ label: '图1', text: '周一 第1-2节 高等数学' }], '', ctx);
  assert.ok(req2.messages[1].content.includes('用户整体说明：（未填写）'));
  // 旧单图请求保持原格式
  const single = AI.imageScheduleRequest('周一\n第1-2节\n高等数学', '这是每周的课程表', ctx);
  assert.ok(single.messages[1].content.includes('截图 OCR 文字：'));
});

test('大模型返回归一化：同一结果里 weekly 与 single 混合、逐项判类型、M/D 日期也认', () => {
  const ctx = { now: NOW2, settings: SETTINGS };
  const n1 = AI.normalizeImageScheduleResult(JSON.stringify({
    kind: 'weekly',
    items: [
      { title: '高等数学', weekdays: [1], start: '08:00', end: '09:40' },
      { title: '项目评审会', date: '12/31', time: '14:00-15:30' },
      { title: '体检', date: '2027-01-05', start: '09:00', end: '10:00' }
    ],
    note: '课表 + 会议'
  }), ctx);
  assert.strictEqual(n1.ok, true);
  assert.strictEqual(n1.kind, 'weekly');
  assert.strictEqual(n1.items.length, 3);
  assert.deepStrictEqual(n1.items.map(x => x.repeat), [true, false, false]);
  assert.strictEqual(n1.items[1].date, '2026-12-31');
  assert.strictEqual(n1.items[2].date, '2027-01-05');
  assert.ok(n1.items.every(x => x.source === 'llm'));
  const n2 = AI.normalizeImageScheduleResult(JSON.stringify({ kind: 'weekly', items: [{ title: '值班', date: '12月31日', start: '09:00', end: '11:00' }] }), ctx);
  assert.strictEqual(n2.ok, true);
  assert.strictEqual(n2.kind, 'single'); // 只有 date 没有星期 → 一次性
  assert.strictEqual(n2.items[0].repeat, false);
  const n3 = AI.normalizeImageScheduleResult(JSON.stringify({
    kind: 'single',
    items: [{ title: '大学英语', weekdays: [3], start: '10:00', end: '11:40' }, { title: '面试', date: '2027-01-02', start: '15:00', end: '16:00' }]
  }), ctx);
  assert.strictEqual(n3.kind, 'weekly'); // 有每周项 → 混合类型按 weekly 承载
  assert.deepStrictEqual(n3.items.map(x => [x.title, x.repeat]), [['大学英语', true], ['面试', false]]);
});

test('对话：多来源方案文案带来源与条目来源标签，确认前不改动状态', () => {
  const st = { tasks: [], events: [], blocks: [], settings: SETTINGS, schedule: { placements: {}, unplaced: [] } };
  st.schedule = Scheduler.scheduleWithProtection({ tasks: [], events: [], blocks: [], settings: SETTINGS, now: NOW2 }, null);
  const res = Chat.addScheduleItems(st, [
    { title: '高等数学', weekdays: [1], startMin: 480, endMin: 580, repeat: true, from: '图1' },
    { title: '项目评审会', weekdays: [], date: '2026-12-31', startMin: 840, endMin: 930, repeat: false, from: '说明' }
  ], { note: '已按你补充的节次时间表换算上课时间', origin: '2 张截图和文字说明' }, NOW2);
  assert.strictEqual(res.intent, 'image');
  assert.ok(res.plan);
  assert.strictEqual(st.events.length, 0);
  assert.ok(res.reply.startsWith('已从 2 张截图和文字说明 识别出 1 个每周固定时段、1 项一次性日程：'));
  assert.ok(res.reply.includes('「高等数学」每周一 08:00–09:40'));
  assert.ok(res.reply.includes('「项目评审会」12/31 周四 14:00–15:30'));
  assert.ok(res.reply.includes('已按你补充的节次时间表换算上课时间'));
  assert.deepStrictEqual(res.plan.addedEvents.map(e => [e.title, e.from]), [['高等数学', '图1'], ['项目评审会', '说明']]);
  const events = res.plan.state.events;
  assert.ok(events.some(e => e.title === '项目评审会' && e.repeat === undefined && e.date === '2026-12-31'));
  assert.ok(events.some(e => e.title === '高等数学' && e.repeat === 'weekly' && e.weekdays.join(',') === '1'));
});

test('对话：多来源全部与现有日程重复时不生成方案，并说明是从哪批内容识别到的', () => {
  const st = { tasks: [], events: [WEEK_EV], blocks: [], settings: SETTINGS, schedule: { placements: {}, unplaced: [] } };
  st.schedule = Scheduler.scheduleWithProtection({ tasks: [], events: st.events, blocks: [], settings: SETTINGS, now: NOW2 }, null);
  const res = Chat.addScheduleItems(st, [{ title: '高等数学', weekdays: [1, 3], startMin: 480, endMin: 580, repeat: true, from: '图1' }], { origin: '2 张截图' }, NOW2);
  assert.strictEqual(res.plan, null);
  assert.strictEqual(res.skipped, 1);
  assert.ok(res.reply.startsWith('从 2 张截图 识别到的日程已经在固定日程里了'));
});

test('单行说明：作息时间表与「周一 8:15-9:50 高数」连着写（输入框不能换行）也能正确断句', () => {
  const hint = '我们学校作息时间：第1-2节 8:00-9:40；第3-4节 10:00-11:40；第5-6节 14:00-15:40周一 8:15-9:50 高等数学';
  const lg = IS.extractPeriodLegend(hint);
  assert.ok(lg && lg.ranges.length === 3);
  const res = IS.analyzeMany([
    { key: '图1', ocr: { text: '周一 第1-2节 高等数学\n周三 第1-2节 大学英语' }, caption: '' },
    { key: '图2', ocr: { text: '周五 第5-6节 线性代数' }, caption: '' }
  ], { hint: hint, now: NOW2 });
  const math = res.items.find(x => x.title === '高等数学');
  const eng = res.items.find(x => x.title === '大学英语');
  const lin = res.items.find(x => x.title === '线性代数');
  assert.deepStrictEqual([math.startMin, math.endMin, math.from], [495, 590, '图1+说明']);
  assert.deepStrictEqual([eng.startMin, eng.endMin, eng.from], [480, 580, '图1']);
  assert.deepStrictEqual([lin.startMin, lin.endMin, lin.from], [840, 940, '图2']);
  assert.ok(res.notes.some(n => /已按你的说明校正为 08:15–09:50/.test(n)));
});

console.log('\n共通过 ' + passed + ' 项测试；失败：' + (process.exitCode ? '有' : '无'));
