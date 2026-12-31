/* 悬浮 AI 排程助手 · 渲染层交互逻辑 */
(function () {
  'use strict';

  var Scheduler = window.Scheduler;
  var Parser = window.Parser;
  var Chat = window.Chat;
  var Health = window.ScheduleHealth;
  var Reminders = window.Reminders;
  var AI = window.AI;
  var Drag = window.DragReschedule;
  var ImageSchedule = window.ImageSchedule;
  var Unfinished = window.Unfinished;
  var Overview = window.Overview;
  var api = window.api;

  // 全局错误只记录不中断界面（异常不会静默消失，排查时可从控制台 / 主进程 logs 看到）
  window.addEventListener('error', function (ev) {
    try { console.error('[window:error]', (ev && ev.message) || '', (ev && ev.filename) || '', (ev && ev.lineno) || ''); } catch (e) { /* ignore */ }
  });
  window.addEventListener('unhandledrejection', function (ev) {
    try { console.error('[window:unhandledrejection]', ev && ev.reason); } catch (e) { /* ignore */ }
  });

  var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  var IMP_LABEL = { high: '高', medium: '中', low: '低' };
  var IMP_CYCLE = { high: 'medium', medium: 'low', low: 'high' };

  var WELCOME = '你好，我是排程助手。\n直接告诉我情况，我来重新安排：\n· 「明天下午 2–4 点空出来，别排任务」\n· 「临时周四 14:00–15:30 见客户，帮我重排」\n· 「把阅读行业报告改成高优先级」\n· 「今天还有什么安排」\n信息没说全我会先反问，你补充一句就能接着排；所有调整都会先给出差异预览，确认后才生效，可随时撤销。';

  var CHIPS = [
    { label: '空出时段', text: '明天下午2-4点空出来，别排任务' },
    { label: '临时有事', text: '临时周四14:00-15:30见客户，帮我重排' },
    { label: '按重要度重排', text: '按重要程度重排，重要的先做' },
    { label: '留出专注', text: '明天上午留出专注时间' },
    { label: '看安排', text: '今天还有什么安排' }
  ];

  var EXAMPLE_INPUT = '明天 18:00 交周报 2h 高';

  var state = {
    settings: normalizeSettings(null),
    tasks: [],
    events: [],
    blocks: [],
    dayExtras: [],          // 某天额外增加的可用时段（为了让未完成任务在截止前完成而延长 / 提前 / 午休也排）：[{id,date,startMin,endMin,reason}]
    messages: [],
    schedule: null,
    pendingPlan: null,
    pendingAsk: null,
    focus: null,            // 专注计时：{ taskId, startedAt, durationSec, pausedAt, pausedTotalMs }
    reminderLog: {},        // 已触发的提醒（key → 时间戳），避免重复提醒
    undoStack: [],
    ui: {
      view: 'main',
      mode: 'expanded',
      pinned: false,
      railSide: 'right',
      inputText: '',
      inputImportance: 'high',
      parsed: null,
      parseSource: 'rules',   // rules | llm：当前解析确认卡来自哪里
      parseBusy: false,       // 大模型解析中
      parseBudget: 0,         // 解析确认卡里「今天最多做多久」（分钟，0=不限；确认时才写入设置）
      showParse: false,
      editing: null,
      delaying: null,         // 手动延后弹窗：{ taskId, startLocal }
      dragging: null,         // 时间轴拖拽改期：{ taskId, active, geometry, target, preview }
      chatBusy: false,        // 大模型思考中
      chatDraft: '',          // 对话输入框草稿（重新渲染时不丢失已输入文字）
      aiTesting: false,       // 连接检测中
      voicePolishBusy: false, // 语音文本 AI 整理中
      llmConfig: null,        // 主进程返回的脱敏大模型配置
      aiStatus: null,         // 最近一次连接检测：{ ok, msg, atMs, model, ms }
      voice: {
        status: null, error: '', hint: '', context: 'main',
        phase: 'idle',        // idle | live | review
        source: 'mic',        // mic | file
        fileName: '', durationSec: 0, baseline: '', recError: '', autoFix: false, progress: null
      },
      image: freshImageState(), // 截图识别复核卡（主界面）：{ busy, phase, dataUrl, thumbUrl, ocrText, items, ... }
      chatAttaches: [],         // 对话里待发送的多张截图：[{ dataUrl, thumbUrl, fileName, width, height, caption, ocr }]（最多 6 张）
      unfinished: null,         // 未完成续排弹窗：{ taskId, remainingMin, mode:'smart'|'manual', manualStart, pendingExtras:[], pendingRelax:'' }
      unfinishedAsk: [],        // 计划时段已结束、等待确认是否完成的提示队列：[{ taskId, dayLabel, timeRange, endMs }]
      ovOpen: {},               // 整体行程总览：每天手动展开/收起状态 { 'YYYY-MM-DD': true|false }
      ovOpenAll: null,          // 整体行程总览：「全部展开 / 全部收起」覆盖默认状态（null=默认只展开今天）
      updater: { state: 'idle', msg: '', percent: 0, version: '' },  // 自动更新：idle|checking|available|progress|downloaded|error|not-available
      appVersion: ''            // 当前版本号（打包版由主进程提供）
    }
  };

  var hotkeyInfo = { hotkey: 'Ctrl+Alt+T', registered: true };
  var lastView = null;
  var scrollMem = { main: 0, chat: 0, settings: 0, overview: 0 };

  /* ---------------- 基础工具 ---------------- */
  function uid(prefix) {
    return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function deepCopy(o) { return JSON.parse(JSON.stringify(o)); }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function padTime(v, fb) {
    var m = Scheduler.parseHM(v, null);
    return m == null ? fb : Scheduler.fmtMin(m);
  }
  function hmToMin(str) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(str || ''));
    return m ? (+m[1]) * 60 + (+m[2]) : NaN;
  }
  function fmtMin(min) { return Scheduler.fmtMin(min); }
  function fmtDur(min) {
    min = Math.max(0, Math.round(Number(min) || 0));
    if (min < 60) return min + ' 分钟';
    var h = Math.floor(min / 60), m = min % 60;
    return m ? (h + ' 小时 ' + m + ' 分钟') : (h + ' 小时');
  }
  function fmtDurChip(min) {
    min = Math.max(5, Math.round(Number(min) || 0));
    if (min < 60) return min + '分';
    var h = Math.floor(min / 60), m = min % 60;
    return m ? (h + '小时' + m + '分') : (h + '小时');
  }
  function todayKey() { return Scheduler.dateKey(new Date()); }
  /** 当前生效的「今日可投入上限」（分钟，0=不限）：仅当日期是今天才生效，隔天自动失效 */
  function todayBudgetMin() {
    var tb = state.settings && state.settings.todayBudget;
    if (!tb || tb.date !== todayKey()) return 0;
    var n = Math.round(Number(tb.maxMin) || 0);
    return n > 0 ? Math.min(1440, n) : 0;
  }
  function relDayLabel(key) {
    var p = String(key || '').split('-');
    if (p.length !== 3) return key || '';
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    var diff = Math.round((Scheduler.startOfDay(d) - Scheduler.startOfDay(new Date())) / 86400000);
    return diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : (WEEK[d.getDay()] + ' ' + (+p[1]) + '/' + (+p[2]));
  }
  function findTask(id) {
    for (var i = 0; i < state.tasks.length; i++) if (state.tasks[i].id === id) return state.tasks[i];
    return null;
  }
  var MIC_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="21"/><line x1="8" y1="21" x2="16" y2="21"/></svg>';
  var AUDIO_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
  var EDIT_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
  var DELAY_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="4 5 13 12 4 19 4 5"/><line x1="19" y1="5" x2="19" y2="19"/></svg>';
  var CLOCK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5"/><path d="M9 2h6"/></svg>';
  var DRAG_SVG = '<svg viewBox="0 0 10 14" fill="currentColor"><circle cx="2.5" cy="2.5" r="1.2"/><circle cx="7.5" cy="2.5" r="1.2"/><circle cx="2.5" cy="7" r="1.2"/><circle cx="7.5" cy="7" r="1.2"/><circle cx="2.5" cy="11.5" r="1.2"/><circle cx="7.5" cy="11.5" r="1.2"/></svg>';
  var IMAGE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>';

  function impSegsHTML(current, action) {
    var act = action || 'set-imp';
    return ['high', 'medium', 'low'].map(function (k) {
      return '<button class="seg' + (current === k ? ' active' : '') + '" data-action="' + act + '" data-imp="' + k + '">' + IMP_LABEL[k] + '</button>';
    }).join('');
  }
  function normalizeSettings(input) {
    var src = input || {};
    var out = {};
    ['workStart', 'workEnd', 'lunchStart', 'lunchEnd', 'peakStart', 'peakEnd'].forEach(function (k) {
      out[k] = padTime(src[k], Scheduler.DEFAULT_SETTINGS[k]);
    });
    out.skipWeekends = !!src.skipWeekends;
    out.autoCollapse = !!src.autoCollapse;
    out.pinned = !!src.pinned;
    out.defaultImportance = ['high', 'medium', 'low'].indexOf(src.defaultImportance) >= 0 ? src.defaultImportance : 'medium';
    // 到点提醒：默认开；截止提醒：默认提前 30 分钟（0 = 关闭）；语音停顿自动结束：默认开
    out.remindStart = src.remindStart === undefined ? true : !!src.remindStart;
    // 计划时段结束仍未完成时提醒（默认开）
    out.remindUnfinished = src.remindUnfinished === undefined ? true : !!src.remindUnfinished;
    var rdm = Number(src.remindDeadlineMin);
    out.remindDeadlineMin = isFinite(rdm) && rdm >= 0 ? Math.min(240, Math.round(rdm)) : Reminders.DEFAULT_DEADLINE_MIN;
    // 开始前提前提醒（默认 5 分钟，0 = 关闭）
    var rslm = Number(src.remindStartLeadMin);
    out.remindStartLeadMin = isFinite(rslm) && rslm >= 0 ? Math.min(120, Math.round(rslm)) : Reminders.DEFAULT_START_LEAD_MIN;
    out.voiceAutoStop = src.voiceAutoStop === undefined ? true : !!src.voiceAutoStop;
    // 大模型（DeepSeek）：默认开启；调用失败会自动回退本地规则
    out.useLLM = src.useLLM === undefined ? true : !!src.useLLM;
    // 今日可投入上限（仅当天有效，隔天自动失效）：{ date:'YYYY-MM-DD', maxMin }
    var tb = src.todayBudget;
    out.todayBudget = (tb && typeof tb === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(tb.date || '')) && Number(tb.maxMin) > 0)
      ? { date: String(tb.date), maxMin: Math.min(1440, Math.round(Number(tb.maxMin))) }
      : { date: '', maxMin: 0 };
    return out;
  }
  function schedulerSettings() {
    var s = state.settings;
    return {
      workStart: s.workStart, workEnd: s.workEnd,
      lunchStart: s.lunchStart, lunchEnd: s.lunchEnd,
      peakStart: s.peakStart, peakEnd: s.peakEnd,
      horizonDays: 7, skipWeekends: !!s.skipWeekends,
      todayBudget: s.todayBudget || { date: '', maxMin: 0 },
      dayExtras: state.dayExtras || []
    };
  }
  function fmtDeadline(iso) {
    if (!iso) return '无截止';
    var d = new Date(iso), now = new Date();
    var diff = Math.round((Scheduler.startOfDay(d) - Scheduler.startOfDay(now)) / 86400000);
    var day = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' :
      ((d.getMonth() + 1) + '/' + d.getDate() + ' ' + WEEK[d.getDay()]);
    return day + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  /** 对当前排程做一次风险检查（截止 / 排不下 / 冲突 / 过满） */
  function scheduleHealthFor(sch, events, blocks) {
    return Health.analyze(sch || { placements: {}, unplaced: [] }, state.tasks, schedulerSettings(),
      events || state.events || [], blocks || state.blocks || [], Date.now());
  }

  /* ---------------- 大模型（DeepSeek）调用封装 ---------------- */
  /** 这些错误代表「当前环境按设计不使用大模型」，回退本地规则时不需要打扰用户 */
  function isQuietAiError(code) {
    return code === 'disabled' || code === 'unavailable' || code === 'smoke-skip' || code === 'no-config';
  }
  /** 统一入口：测试可用 window.__llmMock(task, req) 注入假响应；冒烟默认走本地规则，避免真实网络影响断言 */
  async function callLLM(req) {
    if (!state.settings.useLLM) return { ok: false, code: 'disabled', error: '大模型已关闭' };
    if (typeof window.__llmMock === 'function') {
      try {
        var mr = await window.__llmMock(req.task, req);
        if (!mr || typeof mr !== 'object') return { ok: false, code: 'mock-bad', error: '模拟响应无效' };
        return mr;
      } catch (e) {
        return { ok: false, code: 'mock-error', error: String((e && e.message) || e) };
      }
    }
    if (!api || !api.llmChat) return { ok: false, code: 'unavailable', error: '当前环境不支持大模型调用' };
    if (api.isSmoke && !window.__llmLive) return { ok: false, code: 'smoke-skip', error: '冒烟模式使用本地规则' };
    try {
      var r = await api.llmChat(req);
      return r || { ok: false, code: 'empty-res', error: '大模型没有返回结果' };
    } catch (e) {
      return { ok: false, code: 'ipc', error: '调用大模型失败：' + String((e && e.message) || e) };
    }
  }
  function aiConfigured() {
    return !!(state.ui.llmConfig && state.ui.llmConfig.hasKey);
  }
  function aiEnabledForUse() {
    return !!(state.settings.useLLM && (typeof window.__llmMock === 'function' || aiConfigured() || (api && api.isSmoke)));
  }
  function parseAiCtx() {
    return { now: new Date(), defaultImportance: state.ui.inputImportance || state.settings.defaultImportance, defaultEstMin: 30 };
  }
  function chatAiCtx() {
    return {
      now: new Date(),
      tasks: state.tasks,
      events: state.events,
      blocks: state.blocks,
      settings: schedulerSettings(),
      schedule: state.schedule,
      pendingAsk: state.pendingAsk
    };
  }
  async function refreshLlmConfig() {
    if (!api || !api.llmGetConfig) { state.ui.llmConfig = null; return null; }
    try {
      var cfg = await api.llmGetConfig();
      state.ui.llmConfig = cfg || null;
    } catch (e) { console.warn('llm config load failed', e); }
    return state.ui.llmConfig;
  }

  /* ---------------- 持久化 ---------------- */
  var saveTimer = null;
  var MAX_MESSAGES = 300; // 对话历史上限，避免长期使用后数据文件与渲染量无限增长
  function trimMessages() {
    if (state.messages.length > MAX_MESSAGES) state.messages = state.messages.slice(-MAX_MESSAGES);
  }
  function serialize() {
    return {
      version: 1,
      settings: state.settings,
      tasks: state.tasks,
      events: state.events,
      blocks: state.blocks,
      dayExtras: state.dayExtras || [],
      messages: state.messages.length > MAX_MESSAGES ? state.messages.slice(-MAX_MESSAGES) : state.messages,
      pendingAsk: state.pendingAsk || null,
      focus: state.focus || null,
      reminderLog: state.reminderLog || {}
    };
  }
  function save() {
    trimMessages();
    syncFocusTicker();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      try { api.saveData(serialize()); } catch (e) { console.warn('save failed', e); }
    }, 120);
  }
  /** 退出 / 关闭窗口前把防抖中的最后一次修改同步写入磁盘 */
  function saveNowSync() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
      if (api.saveDataSync) api.saveDataSync(serialize());
      else if (api.saveData) api.saveData(serialize());
    } catch (e) { console.warn('save failed', e); }
  }
  window.addEventListener('beforeunload', function () { saveNowSync(); });

  /* ---------------- Toast ---------------- */
  var toastTimer = null;
  function toast(msg) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }

  /* ---------------- 到点提醒 ---------------- */
  /** 发送提醒：应用内 toast + 系统通知（无头/冒烟环境只记录到 window.__notifications，不弹真实系统通知） */
  function notifyUser(title, body) {
    window.__notifications = window.__notifications || [];
    window.__notifications.push({ title: title, body: body, at: Date.now() });
    try {
      if (!(api && api.isSmoke) && typeof Notification !== 'undefined' && Notification.permission !== 'denied') {
        var n = new Notification(title, { body: body });
        n.onclick = function () { try { if (api.recall) api.recall(); } catch (e) { /* ignore */ } };
      }
    } catch (e) { /* 系统通知不可用时只用应用内提示 */ }
    toast(title + ' · ' + body);
  }
  /** 检查并触发此刻应提醒的事项（任务/日程到点、截止临近、到点截止），同一事项只提醒一次 */
  function runReminderCheck(nowMs) {
    nowMs = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs : Date.now();
    if (!state.schedule || !state.tasks) return [];
    var items = [];
    try {
      items = Reminders.collect(nowMs, {
        schedule: state.schedule,
        tasks: state.tasks,
        events: state.events,
        settings: state.settings,
        fired: state.reminderLog
      });
    } catch (e) { console.warn('reminder check failed', e); return []; }
    if (!items.length) return [];
    items.forEach(function (it) {
      state.reminderLog[it.key] = nowMs;
      notifyUser(it.title, it.body);
    });
    state.reminderLog = Reminders.pruneFired(state.reminderLog, nowMs);
    save();
    return items;
  }

  /* ---------------- 专注计时 ---------------- */
  /** 任务被删除 / 已完成时自动清理专注状态 */
  function pruneFocus() {
    var f = state.focus;
    if (!f) return;
    var t = findTask(f.taskId);
    if (!t || t.done) {
      state.focus = null;
      save();
    }
  }
  function focusTimerText(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h ? (h + ':') : '') + pad2(m) + ':' + pad2(s);
  }
  function focusViewHTML(f, t) {
    var nowMs = Date.now();
    var totalMs = f.durationSec * 1000;
    var remMs = Reminders.focusRemainingMs(f, nowMs);
    var pct = Math.max(0, Math.min(100, Math.round((1 - remMs / totalMs) * 100)));
    var paused = !!f.pausedAt;
    return '<div class="card-top"><div class="card-brand"><i></i>专注计时</div>' +
      '<span class="card-state ' + (paused ? 'paused' : 'active') + '">' + (paused ? '已暂停' : '专注中') + '</span>' +
      '<div class="card-btns no-drag">' +
        '<button class="card-btn" data-action="card-expand" title="展开面板（专注计时继续）">' + CARD_EXPAND_SVG + '</button>' +
      '</div></div>' +
      '<div class="card-task">' + esc(t ? t.title : '任务') + '</div>' +
      '<div class="focus-row">' +
        '<span class="focus-clock" id="focusTime">' + focusTimerText(Math.ceil(remMs / 1000)) + '</span>' +
        '<span class="focus-side"><b id="focusPct">已专注 ' + pct + '%</b><span>计划 ' + esc(fmtDur(Math.round(f.durationSec / 60))) + '</span></span>' +
      '</div>' +
      '<div class="card-progress"><i id="focusBar" style="width:' + pct + '%"></i></div>' +
      '<div class="focus-actions no-drag">' +
        '<button class="fbtn" data-action="focus-toggle" title="' + (paused ? '继续专注计时' : '暂停专注计时') + '">' + (paused ? '继续' : '暂停') + '</button>' +
        '<button class="fbtn primary" data-action="focus-complete" title="完成任务并结束专注">完成任务</button>' +
        '<button class="fbtn ghost" data-action="focus-exit" title="结束专注计时（任务保留，不计为完成）">结束</button>' +
      '</div>';
  }
  /** 每秒刷新专注倒计时（只改文本与进度条，不重建 DOM） */
  var focusTickTimer = null;
  function stopFocusTicker() {
    if (focusTickTimer) { clearInterval(focusTickTimer); focusTickTimer = null; }
  }
  /** 专注计时（且未暂停）时才开启 1 秒定时器；平时不空转，减少后台唤醒与耗电 */
  function syncFocusTicker() {
    var need = !!(state.focus && !state.focus.pausedAt);
    if (need && !focusTickTimer) focusTickTimer = setInterval(updateFocusTick, 1000);
    else if (!need) stopFocusTicker();
  }
  function updateFocusTick() {
    var f = state.focus;
    if (!f || f.pausedAt) { stopFocusTicker(); return; }
    var remMs = Reminders.focusRemainingMs(f, Date.now());
    if (remMs <= 0) { stopFocusTicker(); finishFocusTimeUp(); return; }
    var timeEl = document.getElementById('focusTime');
    if (!timeEl) return;
    timeEl.textContent = focusTimerText(Math.ceil(remMs / 1000));
    var pct = Math.max(0, Math.min(100, Math.round((1 - remMs / (f.durationSec * 1000)) * 100)));
    var barEl = document.getElementById('focusBar');
    if (barEl) barEl.style.width = pct + '%';
    var pctEl = document.getElementById('focusPct');
    if (pctEl) pctEl.textContent = '已专注 ' + pct + '%';
  }
  /** 开始专注计时：窗口收起为悬浮卡片并显示倒计时；进行中的任务按计划剩余时长计时 */
  async function startFocus(taskId) {
    var t = findTask(taskId);
    if (!t) return;
    if (t.done) { toast('已完成的任务无需专注计时'); return; }
    if (state.focus && state.focus.taskId === taskId) {
      try { await api.setMode('card'); } catch (e) { /* ignore */ }
      toast('正在专注：' + t.title);
      return;
    }
    var now = Date.now();
    var durSec = Math.max(60, Math.round(Scheduler.remainingOf(t) * 60));
    var p = state.schedule && state.schedule.placements ? state.schedule.placements[taskId] : null;
    if (p) {
      var ps = Date.parse(p.start), pe = Date.parse(p.end);
      if (isFinite(ps) && isFinite(pe) && now >= ps && now < pe) durSec = Math.max(60, Math.round((pe - now) / 1000));
    }
    state.focus = { taskId: taskId, startedAt: now, durationSec: durSec, pausedAt: null, pausedTotalMs: 0 };
    save();
    render();
    try { await api.setMode('card'); } catch (e) { /* ignore */ }
    renderCard();
    toast('已开始专注：' + t.title);
  }
  function toggleFocusPause() {
    var f = state.focus;
    if (!f) return;
    var now = Date.now();
    if (f.pausedAt) {
      f.pausedTotalMs = (Number(f.pausedTotalMs) || 0) + Math.max(0, now - f.pausedAt);
      f.pausedAt = null;
    } else {
      f.pausedAt = now;
    }
    save();
    renderCard();
    toast(f.pausedAt ? '已暂停专注计时' : '继续专注计时');
  }
  /** 结束专注计时（保留任务，不计为完成） */
  function exitFocus() {
    var f = state.focus;
    if (!f) return;
    var focusedMin = Math.max(1, Math.round(Reminders.focusElapsedMs(f, Date.now()) / 60000));
    state.focus = null;
    save();
    render();
    toast('已结束专注计时（本次专注约 ' + focusedMin + ' 分钟）');
  }
  /** 专注中直接完成任务：标记完成并重排 */
  function completeFocusTask() {
    var f = state.focus;
    if (!f) return;
    var t = findTask(f.taskId);
    var focusedMin = Math.max(1, Math.round(Reminders.focusElapsedMs(f, Date.now()) / 60000));
    var cancelled = invalidatePending();
    var prev = state.schedule;
    if (t) t.done = true;
    state.focus = null;
    recomputeSchedule(prev);
    save();
    render();
    toast((cancelled ? '原待确认调整已作废；' : '') + (t ? '已完成：' + t.title + '（专注 ' + focusedMin + ' 分钟）' : '已结束专注'));
  }
  /** 专注倒计时归零：提醒并结束本次专注（不自动完成待办）；顺带检查是否需要在「完成了吗」卡片里记录进度 */
  function finishFocusTimeUp() {
    var f = state.focus;
    if (!f) return;
    var t = findTask(f.taskId);
    var title = t ? t.title : '任务';
    state.focus = null;
    save();
    notifyUser('专注计时结束', '「' + title + '」已专注 ' + Math.max(1, Math.round(f.durationSec / 60)) + ' 分钟，休息一下或记录完成进度继续安排。');
    try { checkUnfinishedSlots(Date.now()); } catch (e) { /* ignore */ }
    render();
  }

  /* ---------------- 排程重算 ---------------- */
  function recomputeSchedule(prevSchedule) {
    state.schedule = Scheduler.scheduleWithProtection({
      tasks: state.tasks,
      events: state.events,
      blocks: state.blocks,
      settings: schedulerSettings(),
      now: new Date()
    }, prevSchedule || null);
  }
  /** 复制当前排程并去掉某个任务的落位（让它可以按剩余时长重新智能安排，同时保留其他进行中任务的保护） */
  function scheduleWithoutTask(sch, taskId) {
    if (!sch || !sch.placements) return sch;
    var pl = {};
    Object.keys(sch.placements).forEach(function (id) { if (id !== taskId) pl[id] = sch.placements[id]; });
    return {
      placements: pl,
      orderedIds: (sch.orderedIds || []).filter(function (id) { return id !== taskId; }),
      unplaced: (sch.unplaced || []).filter(function (u) { return !u || u.taskId !== taskId; })
    };
  }

  /* ---------------- 未完成续排（规定时段内没做完 → 记录进度 → 智能 / 自选下次继续时间） ---------------- */
  function unfinishedOpts(u, override) {
    var t = findTask(u.taskId);
    var o = {
      task: t, tasks: state.tasks, events: state.events, blocks: state.blocks,
      settings: schedulerSettings(), now: new Date(),
      remainingMin: u.remainingMin, pendingExtras: u.pendingExtras || [],
      relaxDeadlineIso: u.pendingRelax || undefined, oldSchedule: state.schedule
    };
    return override ? Object.assign(o, override) : o;
  }
  function unfinishedPreview(u) {
    var t = findTask(u.taskId);
    if (!t) return null;
    try {
      if (u.mode === 'manual') return Unfinished.previewManual(Object.assign(unfinishedOpts(u), { manualStart: u.manualStart }));
      return Unfinished.previewSmart(unfinishedOpts(u));
    } catch (e) {
      console.error('unfinished preview failed', e);
      return { ok: false, error: '预览失败：' + ((e && e.message) || e), warnings: [], suggestions: [] };
    }
  }
  function openUnfinishedDialog(taskId, opts) {
    opts = opts || {};
    var t = findTask(taskId);
    if (!t) return;
    if (t.done) { toast('该任务已完成，无需继续安排'); return; }
    if (state.ui.editing) { state.ui.editing = null; renderEditModal(); }
    if (state.ui.delaying) { state.ui.delaying = null; renderDelayModal(); }
    var est = Math.max(5, Math.round(Number(t.estMin) || 30));
    var rem = Math.round(Number(opts.remainingMin));
    if (!isFinite(rem) || rem <= 0) rem = Scheduler.remainingOf(t);
    rem = Math.max(5, Math.min(est, rem));
    state.ui.unfinishedAsk = (state.ui.unfinishedAsk || []).filter(function (a) { return a.taskId !== taskId; });
    state.ui.unfinished = {
      taskId: taskId, remainingMin: rem, mode: 'smart', manualStart: '',
      pendingExtras: [], pendingRelax: '', source: opts.source || 'manual'
    };
    render();
    renderUnfinishedModal();
    var r = document.getElementById('unfinishedRemain');
    if (r) { try { r.focus(); r.select(); } catch (e) { /* ignore */ } }
  }
  function closeUnfinishedDialog() {
    if (!state.ui.unfinished) return;
    state.ui.unfinished = null;
    renderUnfinishedModal();
    render();
  }
  function setUnfinishedRemaining(min) {
    var u = state.ui.unfinished;
    var t = u && findTask(u.taskId);
    if (!u || !t) return;
    var est = Math.max(5, Math.round(Number(t.estMin) || 30));
    var rem = Math.round(Number(min));
    if (!isFinite(rem)) rem = Scheduler.remainingOf(t);
    u.remainingMin = Math.max(5, Math.min(est, rem));
    renderUnfinishedModal();
  }
  function setUnfinishedMode(mode) {
    var u = state.ui.unfinished;
    if (!u || (mode !== 'smart' && mode !== 'manual')) return;
    if (mode === 'manual' && !u.manualStart) {
      var pv = unfinishedPreview(Object.assign({}, u, { mode: 'smart' }));
      var p = pv && pv.placement;
      if (p && p.dayKey && typeof p.startMin === 'number') {
        u.manualStart = p.dayKey + 'T' + pad2(Math.floor(p.startMin / 60)) + ':' + pad2(p.startMin % 60);
      } else {
        var base = nextReasonableStart(Math.ceil(Date.now() / (5 * 60000)) * 5 * 60000, u.remainingMin);
        u.manualStart = msToLocalInput(base);
      }
    }
    u.mode = mode;
    renderUnfinishedModal();
  }
  function setUnfinishedManualStart(v) {
    var u = state.ui.unfinished;
    if (!u) return;
    u.manualStart = String(v || '');
    renderUnfinishedModal();
    var inp = document.getElementById('unfinishedManual');
    if (inp) { try { inp.focus(); } catch (e) { /* ignore */ } }
  }
  function toggleUnfinishedSuggestion(key) {
    var u = state.ui.unfinished;
    var t = u && findTask(u.taskId);
    if (!u || !t) return;
    var pv = unfinishedPreview(u);
    var chosen = null;
    ((pv && pv.suggestions) || []).forEach(function (s) { if (s.key === key) chosen = s; });
    if (!chosen) return;
    var extras = (u.pendingExtras || []).filter(function (x) {
      return !(x.date === chosen.extra.date && x.startMin === chosen.extra.startMin && x.endMin === chosen.extra.endMin);
    });
    extras.push(Object.assign({}, chosen.extra, {
      id: uid('x'), source: 'unfinished',
      reason: '为了让「' + t.title + '」在截止前完成，' + chosen.preset
    }));
    u.pendingExtras = extras;
    renderUnfinishedModal();
  }
  function applyUnfinishedRelax() {
    var u = state.ui.unfinished;
    if (!u) return;
    var pv = unfinishedPreview(u);
    var iso = pv && (pv.relax ? pv.relax.iso : (u.mode === 'manual' ? pv.relaxIso : null));
    if (!iso) return;
    u.pendingRelax = iso;
    renderUnfinishedModal();
  }
  function clearUnfinishedPending(kind) {
    var u = state.ui.unfinished;
    if (!u) return;
    if (kind === 'relax' || kind === 'all') u.pendingRelax = '';
    if (kind === 'extras' || kind === 'all') u.pendingExtras = [];
    renderUnfinishedModal();
  }
  function confirmUnfinished() {
    var u = state.ui.unfinished;
    if (!u) return;
    var t = findTask(u.taskId);
    if (!t) { closeUnfinishedDialog(); return; }
    var pv = unfinishedPreview(u);
    if (!pv || !pv.ok) {
      toast((pv && (pv.error || pv.message)) || '当前安排不可用，请调整后再确认');
      return;
    }
    var cancelled = invalidatePending();
    var prev = state.schedule;
    var est = Math.max(5, Math.round(Number(t.estMin) || 30));
    var doneMin = Math.max(0, Math.min(est, est - u.remainingMin));
    if (doneMin > 0) t.doneMin = doneMin; else delete t.doneMin;
    if (u.pendingRelax) t.deadline = u.pendingRelax;
    if (u.mode === 'manual') t.lock = { date: pv.date, startMin: pv.startMin, endMin: pv.endMin };
    else delete t.lock;
    var extraAdded = [];
    if (u.pendingExtras && u.pendingExtras.length) {
      var committed = (state.dayExtras || []).slice();
      u.pendingExtras.forEach(function (raw) {
        var ex = Scheduler.normalizeDayExtras([raw])[0];
        if (!ex) return;
        var dup = committed.some(function (c) { return c.date === ex.date && c.startMin === ex.startMin && c.endMin === ex.endMin; });
        if (dup) return;
        if (!ex.id || /^de_/.test(ex.id)) ex.id = uid('x');
        ex.source = 'unfinished';
        ex.reason = raw.reason || ('为了让「' + t.title + '」按时完成，增加了可用时间');
        committed.push(ex);
        extraAdded.push(ex);
      });
      state.dayExtras = committed;
    }
    state.ui.unfinished = null;
    // 智能安排：去掉该任务旧落位后重排，避免它已结束 / 进行中的旧时段被「进行中保护」继续占用
    recomputeSchedule(u.mode === 'smart' ? scheduleWithoutTask(prev, t.id) : prev);
    renderUnfinishedModal();
    save();
    render();
    var np = state.schedule && state.schedule.placements ? state.schedule.placements[t.id] : null;
    var head = '已记录「' + t.title + '」' + (doneMin > 0 ? '完成 ' + fmtDur(doneMin) + '，' : '') + '剩余 ' + fmtDur(u.remainingMin);
    var nextText;
    if (np) {
      var onTime = !t.deadline || Date.parse(np.end) <= Date.parse(t.deadline) + 1000;
      nextText = '；下次安排在 ' + np.dayLabel + ' ' + np.timeRange + (t.deadline ? (onTime ? '（截止前完成）' : '（⚠ 晚于截止）') : '');
    } else {
      nextText = '；当前排不进可用时段（见时间轴风险提醒）';
    }
    var tails = [];
    if (extraAdded.length) {
      tails.push('已为 ' + extraAdded.map(function (ex) { return Unfinished.dayLabelOf(ex.date, new Date()) + ' 增加 ' + fmtMin(ex.startMin) + '–' + fmtMin(ex.endMin) + ' 可排时间'; }).join('、'));
    }
    if (u.pendingRelax) tails.push('截止已放宽到 ' + fmtDeadline(u.pendingRelax));
    toast((cancelled ? '原待确认调整已作废；' : '') + head + nextText + (tails.length ? '；' + tails.join('；') : ''));
  }
  function markTaskDone(taskId) {
    var t = findTask(taskId);
    if (!t) return;
    var cancelled = invalidatePending();
    var prev = state.schedule;
    t.done = true;
    if (state.focus && state.focus.taskId === taskId) state.focus = null;
    state.ui.unfinishedAsk = (state.ui.unfinishedAsk || []).filter(function (a) { return a.taskId !== taskId; });
    if (state.ui.unfinished && state.ui.unfinished.taskId === taskId) { state.ui.unfinished = null; renderUnfinishedModal(); }
    recomputeSchedule(prev);
    save();
    render();
    toast((cancelled ? '原待确认调整已作废；' : '') + '已完成：' + t.title + (t.doneMin > 0 ? '（已记录完成 ' + fmtDur(t.doneMin) + '）' : ''));
  }
  function ignoreUnfinishedAsk(taskId) {
    state.ui.unfinishedAsk = (state.ui.unfinishedAsk || []).filter(function (a) { return a.taskId !== taskId; });
    render();
    toast('已忽略本次提醒，下次该任务时段结束时仍会提醒');
  }
  /**
   * 检查「计划时段已经结束但任务还没完成」的任务：每个落位只提醒一次（记录在 reminderLog），
   * 弹出待办卡片「完成了吗？」（可标记完成 / 记录进度并安排下次继续 / 先忽略）。
   */
  function checkUnfinishedSlots(nowMs) {
    if (state.settings.remindUnfinished === false) return [];
    if (typeof nowMs !== 'number' || !isFinite(nowMs)) nowMs = Date.now();
    if (!state.schedule || !state.schedule.placements) return [];
    var found = [];
    state.tasks.forEach(function (t) {
      if (!t || !t.id || t.done) return;
      var p = state.schedule.placements[t.id];
      if (!p || !p.end) return;
      var endMs = Date.parse(p.end);
      if (!isFinite(endMs)) return;
      if (endMs > nowMs) return;
      if (nowMs - endMs > 12 * 3600 * 1000) return; // 只提醒最近 12 小时内结束的
      if (state.ui.unfinished && state.ui.unfinished.taskId === t.id) return;
      if ((state.ui.unfinishedAsk || []).some(function (a) { return a.taskId === t.id; })) return;
      var key = 'unfinished:' + t.id + ':' + p.end;
      if (state.reminderLog[key]) return;
      state.reminderLog[key] = nowMs;
      var item = { taskId: t.id, title: t.title, dayLabel: p.dayLabel || '', timeRange: p.timeRange || '', endMs: endMs };
      state.ui.unfinishedAsk.push(item);
      found.push(item);
    });
    if (found.length) {
      state.reminderLog = Reminders.pruneFired(state.reminderLog, nowMs);
      var first = found[0];
      var extra = found.length > 1 ? ' 等 ' + found.length + ' 项' : '';
      notifyUser('计划时段已结束：' + first.title + extra + '，完成了吗？', '没做完可以记录已完成进度，再选择下次继续的时间（不会超过截止时间）。');
      save();
      render();
    }
    return found;
  }

  /* ---------------- 时间轴模型 ---------------- */
  function dayDiffOfKey(key) {
    var p = String(key).split('-');
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return Math.round((Scheduler.startOfDay(d) - Scheduler.startOfDay(new Date())) / 86400000);
  }
  function headingOfKey(key) {
    var p = String(key).split('-');
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    var diff = dayDiffOfKey(key);
    var label = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : WEEK[d.getDay()];
    return label + ' · ' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + WEEK[d.getDay()];
  }
  function displayContext() {
    var pending = state.pendingPlan;
    return {
      pending: pending,
      schedule: pending ? pending.schedule : state.schedule,
      events: pending ? (pending.state.events || []) : state.events,
      blocks: pending ? (pending.state.blocks || []) : state.blocks
    };
  }
  function buildTimelineModel() {
    var ctx = displayContext();
    var sch = ctx.schedule || { placements: {}, unplaced: [] };
    var dayMap = {};
    function addIfAny(key, row) { if (key) (dayMap[key] = dayMap[key] || []).push(row); }
    function add(key, row) {
      if (!key) return;
      (dayMap[key] = dayMap[key] || []).push(row);
    }
    var tasksById = {};
    state.tasks.forEach(function (t) { tasksById[t.id] = t; });

    Object.keys(sch.placements || {}).forEach(function (id) {
      var p = sch.placements[id];
      var t = tasksById[id];
      if (!t) return;
      // 重复任务由 expansions 逐日展开，主落位不在这里重复 add
      if (sch.expansions && sch.expansions[id]) return;
      add(p.dayKey, {
        type: 'task', taskId: id, title: t.title, importance: t.importance, done: !!t.done,
        locked: !!t.lock, deadline: t.deadline || null,
        repeat: (t.repeat && t.repeat.freq) ? t.repeat : null,
        doneMin: Math.max(0, Math.round(Number(t.doneMin) || 0)),
        startMin: p.startMin, endMin: p.endMin, reason: p.reason, overdue: !!p.overdue
      });
    });
    // 重复任务（每天 / 每周某天）的多天展开：主落位之外的其他天也各自显示一条
    Object.keys(sch.expansions || {}).forEach(function (id) {
      var list = sch.expansions[id];
      var t = tasksById[id];
      if (!t || !Array.isArray(list)) return;
      list.forEach(function (p) {
        add(p.dayKey, {
          type: 'task', taskId: id, title: t.title, importance: t.importance, done: !!t.done,
          locked: true, deadline: t.deadline || null,
          repeat: (t.repeat && t.repeat.freq) ? t.repeat : null,
          doneMin: Math.max(0, Math.round(Number(t.doneMin) || 0)),
          startMin: p.startMin, endMin: p.endMin, reason: p.reason, overdue: !!p.overdue
        });
      });
    });
    var nowDate = new Date();
    var nowStart = Scheduler.startOfDay(nowDate);
    ctx.events.forEach(function (ev) {
      if (!ev) return;
      var weekly = ev.repeat === 'weekly' && Array.isArray(ev.weekdays) && ev.weekdays.length > 0;
      if (weekly) {
        // 每周重复日程：在排程窗口（今天起 7 天）内逐天展开
        for (var off = 0; off < 7; off++) {
          var key = Scheduler.dateKey(Scheduler.addDays(nowStart, off));
          if (!Scheduler.unitOccursOn(ev, key)) continue;
          add(key, {
            type: ev.kind === 'focus' ? 'focus' : 'event',
            refId: ev.id,
            title: ev.title || (ev.kind === 'focus' ? '专注时段' : '固定日程'),
            startMin: ev.startMin, endMin: ev.endMin,
            repeat: 'weekly', weekdays: ev.weekdays
          });
        }
        return;
      }
      if (!ev.date) return;
      add(ev.date, {
        type: ev.kind === 'focus' ? 'focus' : 'event',
        refId: ev.id,
        title: ev.title || (ev.kind === 'focus' ? '专注时段' : '固定日程'),
        startMin: ev.startMin, endMin: ev.endMin
      });
    });
    ctx.blocks.forEach(function (b) {
      if (!b || !b.date) return;
      add(b.date, {
        type: 'block', refId: b.id, title: b.label || '空出时段',
        startMin: b.startMin, endMin: b.endMin
      });
    });
    // 某天额外增加的可用时段（未完成续排时确认延长 / 提前 / 午休也排）
    (state.dayExtras || []).forEach(function (x) {
      if (!x || !x.date) return;
      add(x.date, {
        type: 'extra', refId: x.id, title: x.title || '延长可用时段',
        startMin: x.startMin, endMin: x.endMin,
        reason: x.reason || '确认增加的额外可排时间（可点 × 恢复原作息）'
      });
    });

    var keys = Object.keys(dayMap).sort();
    // 周末不排程：把排程窗口内、被跳过的周六/周日也展示出来（仅有固定安排或直接标注休息）
    if (state.settings.skipWeekends) {
      var base = new Date();
      var added = false;
      for (var dOff = 0; dOff < 7; dOff++) {
        var dd = Scheduler.addDays(Scheduler.startOfDay(base), dOff);
        if (dd.getDay() !== 0 && dd.getDay() !== 6) continue;
        var k = Scheduler.dateKey(dd);
        if (dayMap[k] || keys.indexOf(k) >= 0) continue;
        keys.push(k); added = true;
      }
      if (added) keys.sort();
    }
    var nowKey = Scheduler.dateKey(new Date());
    return keys.map(function (k) {
      var rows = (dayMap[k] || []).sort(function (a, b) { return a.startMin - b.startMin; });
      var dt = Scheduler.keyToDate(k);
      var isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
      var isSkipped = !!state.settings.skipWeekends && isWeekend;
      if (isSkipped && rows.length === 0) {
        rows = [{
          type: 'rest', startMin: null, endMin: null,
          title: '周末休息',
          reason: '周末不排程已开启，周六、周日不安排任务，待办会自动顺延到下一个工作日'
        }];
      }
      return {
        key: k,
        heading: headingOfKey(k),
        skipped: isSkipped,
        isToday: k === nowKey,
        rows: rows
      };
    });
  }
  function affectedTags() {
    var map = {};
    if (state.pendingPlan) {
      state.pendingPlan.changes.forEach(function (ch) {
        var tag;
        if (ch.kind === 'added') tag = '新排入';
        else if (ch.kind === 'removed') tag = '移出';
        else tag = Date.parse(ch.to.start) < Date.parse(ch.from.start) ? '提前' : '顺延';
        map[ch.taskId] = tag;
      });
    }
    return map;
  }

  /* ---------------- 视图：主界面 ---------------- */
  function inputCardHTML() {
    var imp = state.ui.inputImportance;
    var segs = impSegsHTML(imp);
    return '<section class="card input-card">' +
      '<textarea id="inputBox" rows="2" spellcheck="false" placeholder="打字 / 粘贴待办，每行一条。例：明天 18:00 前交周报 2h 高">' + esc(state.ui.inputText) + '</textarea>' +
      '<div class="input-row">' +
        '<div class="seg-group"><span class="seg-label" title="新任务默认重要程度，会记住最后一次选择">重要程度</span>' + segs + '</div>' +
        '<div class="input-actions">' +
          '<button class="btn-ghost btn-mic" data-action="voice-start" title="语音录入：点一下开始说话，说完可修改识别文本再确认（本地离线识别）">' +
            MIC_SVG +
            '语音' +
          '</button>' +
          '<button class="btn-ghost btn-audio-import" data-action="voice-import" title="导入音频文件识别为文字（wav / mp3 / m4a / ogg 等），也可以直接把音频文件拖进窗口" aria-label="导入音频文件">' +
            AUDIO_SVG +
          '</button>' +
          '<button class="btn-ghost btn-audio-import" data-action="image-pick" title="截图识别：选择课程表 / 日程截图（png / jpg / webp / bmp），识别后先给你确认再排程，也可以直接把截图拖进窗口" aria-label="选择截图">' +
            IMAGE_SVG +
          '</button>' +
          '<button class="btn-ghost" data-action="paste" title="从剪贴板粘贴文本">粘贴</button>' +
          '<button class="btn-primary' + (state.ui.parseBusy ? ' busy' : '') + '" data-action="generate" title="解析输入并生成排程（Ctrl+Enter）"' + (state.ui.parseBusy ? ' disabled' : '') + '>' + (state.ui.parseBusy ? 'AI 解析中…' : '生成排程') + '</button>' +
        '</div>' +
      '</div>' +
    '</section>';
  }

  var DUR_PRESETS = [15, 30, 45, 60, 90, 120];
  var BUDGET_PRESETS = [0, 60, 120, 180, 240];
  var PARSE_TMP_PREFIX = '__pv_';

  /** 生成排程前的预演设置：带上确认卡里临时选择的「今天最多做多久」 */
  function parsePreviewSettings() {
    var s = schedulerSettings();
    var budget = Math.max(0, Math.round(Number(state.ui.parseBudget) || 0));
    s.todayBudget = { date: todayKey(), maxMin: budget };
    return s;
  }
  function tempTaskFromParsed(p, i, override) {
    var t = {
      id: PARSE_TMP_PREFIX + i,
      title: String(p.title || '').trim() || '未命名任务',
      estMin: Math.max(5, Math.round(Number(p.estMin) || 30)),
      importance: p.importance || 'medium',
      deadline: p.deadline || null,
      done: false,
      createdAt: new Date().toISOString()
    };
    // 与 confirmParse 保持一致：写明了开始时刻（起止「14点-17点」或单时刻「周三下午3点」）→ 预演时也固定，预览才对得上
    if (typeof p.startMin === 'number' && p.startMin >= 0 && p.deadline) {
      var ld = new Date(p.deadline);
      t.lock = {
        date: Scheduler.dateKey(ld),
        startMin: p.startMin,
        endMin: Math.min(1439, p.startMin + Math.max(5, Math.round(Number(p.estMin) || 30)))
      };
    } else if (p.onDate) {
      // 只锁日期（「明天看电影」→ 安排到明天，不指定时刻）→ 预演时也写 onDate，预览才对得上
      t.onDate = p.onDate;
    }
    return override ? Object.assign(t, override) : t;
  }
  /**
   * 排程预演：把待确认项临时加入当前排程模拟，返回每项预计时段 / 建议完成时间 / 风险 + 汇总。
   * 高优任务没设完成时间（或设的时间排不下）时，用「去掉该项截止后重排」的结束时刻作为建议完成时间。
   */
  function parsePreview() {
    var parsed = state.ui.parsed || [];
    if (!parsed.length) return null;
    var now = new Date();
    var settings = parsePreviewSettings();
    var temps = parsed.map(function (p, i) { return tempTaskFromParsed(p, i); });
    function simulate(list) {
      return Scheduler.scheduleWithProtection({
        tasks: state.tasks.concat(list),
        events: state.events, blocks: state.blocks,
        settings: settings, now: now
      }, state.schedule);
    }
    var sim = simulate(temps);
    var allTasks = state.tasks.concat(temps);
    var health = Health.analyze(sim, allTasks, settings, state.events, state.blocks, now.getTime());
    var items = parsed.map(function (p, i) {
      var id = PARSE_TMP_PREFIX + i;
      var pl = sim.placements[id] || null;
      var un = (sim.unplaced || []).filter(function (u) { return u.taskId === id; })[0] || null;
      var issues = health.issues.filter(function (it) { return it.taskId === id || (it.taskIds && it.taskIds.indexOf(id) >= 0); });
      var suggest = null;
      var isHigh = (p.importance || 'medium') === 'high';
      if (isHigh && (!p.deadline || !pl)) {
        var alt = temps.map(function (t, j) { return j === i ? Object.assign({}, t, { deadline: null }) : t; });
        var simAlt = simulate(alt);
        var plAlt = simAlt.placements[id];
        if (plAlt) suggest = plAlt.end;
      }
      return { idx: i, placement: pl, unplaced: un, issues: issues, suggestDeadline: suggest };
    });
    var dayOrder = [];
    var dayMap = {};
    var bad = 0, totalMin = 0;
    items.forEach(function (it, i) {
      var est = Math.max(5, Math.round(Number(parsed[i].estMin) || 30));
      totalMin += est;
      if (it.placement) {
        var k = it.placement.dayKey;
        if (!dayMap[k]) { dayMap[k] = { key: k, count: 0, min: 0 }; dayOrder.push(k); }
        dayMap[k].count++;
        dayMap[k].min += est;
      } else bad++;
    });
    dayOrder.sort();
    return {
      items: items, bad: bad, totalMin: totalMin,
      days: dayOrder.map(function (k) { return dayMap[k]; }),
      budget: Math.max(0, Math.round(Number(state.ui.parseBudget) || 0))
    };
  }

  function parseCardHTML() {
    var pv = parsePreview();
    if (!pv) return '';
    var now = new Date();
    var budget = pv.budget;
    var budgetChips = BUDGET_PRESETS.map(function (m) {
      var label = m === 0 ? '不限' : ((m / 60) + ' 小时');
      return '<button class="pchip' + (budget === m ? ' on' : '') + '" data-action="parse-budget" data-min="' + m + '" title="' +
        (m === 0 ? '不限制今天的总时长' : ('今天最多投入 ' + fmtDur(m) + '，超出按重要度顺延到明天（仅今天生效）')) + '">' + label + '</button>';
    }).join('');
    // 高优「完成时间」快捷选项：今天下班前（未过时）/ 明天中午 / 明天下班前
    var we = hmToMin(state.settings.workEnd);
    if (!isFinite(we)) we = 18 * 60;
    var noon = 12 * 60;
    var todayEnd = new Date(now.getTime()); todayEnd.setHours(Math.floor(we / 60), we % 60, 0, 0);
    var tm = Scheduler.addDays(Scheduler.startOfDay(now), 1);
    var tomorrowNoon = new Date(tm.getTime()); tomorrowNoon.setHours(Math.floor(noon / 60), noon % 60, 0, 0);
    var tomorrowEnd = new Date(tm.getTime()); tomorrowEnd.setHours(Math.floor(we / 60), we % 60, 0, 0);
    var quickOpts = [];
    if (todayEnd.getTime() > now.getTime() + 15 * 60000) quickOpts.push(todayEnd.toISOString());
    quickOpts.push(tomorrowNoon.toISOString(), tomorrowEnd.toISOString());

    var items = state.ui.parsed.map(function (p, i) {
      var it = pv.items[i];
      var imp = p.importance || 'medium';
      var isHigh = imp === 'high';
      var est = Math.max(5, Math.round(Number(p.estMin) || 30));
      var durList = DUR_PRESETS.indexOf(est) >= 0 ? DUR_PRESETS.slice() : [est].concat(DUR_PRESETS);
      var durChips = durList.map(function (m) {
        return '<button class="pchip' + (est === m ? ' on' : '') + '" data-action="parse-dur" data-idx="' + i + '" data-min="' + m + '" title="预计做 ' + fmtDur(m) + '">' + esc(fmtDurChip(m)) + '</button>';
      }).join('');
      // 自定义时长：输入任意分钟数（不限于预设选项）
      var durCustom = '<span class="parse-custom" title="自定义时长（分钟），回车或失焦生效，不限于上面的选项">' +
        '<input class="parse-dur-custom" type="number" min="5" max="480" step="5" data-idx="' + i + '" value="' + est + '" placeholder="分钟">分</span>';
      var dlLabel = p.deadline ? fmtDeadline(p.deadline) : '';
      var ddlRow = '';
      // 自定义完成时间：直接输入任意时刻（保留截止日期，只改时分），高/中/低优通用
      var ddlTime = '';
      if (p.deadline) {
        var dd = new Date(p.deadline);
        ddlTime = '<span class="parse-custom" title="自定义完成时间（保留日期，只改时分），回车或失焦生效">' +
          '<input type="time" class="parse-ddl-time" data-idx="' + i + '" value="' + pad2(dd.getHours()) + ':' + pad2(dd.getMinutes()) + '" aria-label="完成时间"></span>';
      }
      if (isHigh) {
        var matchedQuick = false;
        var quickChips = quickOpts.map(function (iso) {
          var on = p.deadline && Math.abs(Date.parse(p.deadline) - Date.parse(iso)) < 60000;
          if (on) matchedQuick = true;
          return '<button class="pchip' + (on ? ' on' : '') + '" data-action="parse-ddl" data-idx="' + i + '" data-at="' + esc(iso) + '" title="把完成时间设为 ' + esc(fmtDeadline(iso)) + '">' + esc(fmtDeadline(iso)) + '</button>';
        }).join('');
        var curChip = (p.deadline && !matchedQuick)
          ? '<span class="pchip on ro" title="当前完成时间">' + esc(dlLabel) + '</span>' : '';
        var sugChip = '';
        if (it.suggestDeadline) {
          var sugLabel = (p.deadline && !it.placement ? '改用建议 ' : '建议完成时间 ') + fmtDeadline(it.suggestDeadline);
          sugChip = '<button class="pchip suggest" data-action="parse-ddl-adopt" data-idx="' + i + '" data-at="' + esc(it.suggestDeadline) + '" title="按当前排程估算的可行完成时间，点击采用为完成时间">' + esc(sugLabel) + '</button>';
        }
        var clearBtn = p.deadline ? '<button class="pd-link" data-action="parse-ddl-clear" data-idx="' + i + '" title="清除完成时间，交给系统按重要度智能安排">清除</button>' : '';
        ddlRow = '<div class="parse-ddl"><span class="pd-label">完成时间</span>' +
          '<span class="pchips">' + quickChips + curChip + sugChip + '</span>' + ddlTime + clearBtn + '</div>';
      } else if (p.deadline) {
        ddlRow = '<div class="parse-ddl"><span class="pd-label">完成时间</span>' +
          '<span class="pchips"><span class="pchip ro" title="原文里写的截止时间；中等 / 低优由系统智能安排">' + esc(dlLabel) + '</span></span>' +
          ddlTime +
          '<button class="pd-link" data-action="parse-ddl-clear" data-idx="' + i + '" title="清除原文里的截止时间，完全交给系统智能安排">清除</button></div>';
      }
      var prevText = '', prevCls = '';
      var hasFixedStart = (typeof p.startMin === 'number' && p.startMin >= 0 && p.deadline);
      var hasOnDate = !hasFixedStart && !!p.onDate; // 只写了日期、无时刻且非截止语义（「明天看电影」→ 安排到那天）
      // 固定方式选项（仅对写明了开始时刻的任务显示）：仅一次 / 每天 / 每周某天
      var repeatRow = '';
      if (hasFixedStart) {
        var curRep = p.repeat || null;
        var repChips = ['once', 'daily', 'weekly'].map(function (freq) {
          var label = freq === 'once' ? '仅一次' : (freq === 'daily' ? '每天' : '每周');
          var on = freq === 'once' ? !curRep : (curRep && curRep.freq === freq);
          return '<button class="pchip' + (on ? ' on' : '') + '" data-action="parse-repeat" data-idx="' + i + '" data-freq="' + freq + '" title="' +
            (freq === 'once' ? '只固定这一次' : (freq === 'daily' ? '每天同一时段都固定（如每天 9 点写周报）' : '每周某天同一时段固定（可多选星期）')) + '">' + label + '</button>';
        }).join('');
        var wdChips = '';
        if (curRep && curRep.freq === 'weekly') {
          wdChips = WEEK.map(function (w, wd) {
            var on = (curRep.weekdays || []).indexOf(wd) >= 0;
            return '<button class="pchip sm' + (on ? ' on' : '') + '" data-action="parse-repeat-wd" data-idx="' + i + '" data-wd="' + wd + '">' + w + '</button>';
          }).join('');
        }
        repeatRow = '<div class="parse-ddl"><span class="pd-label">固定方式</span><span class="pchips">' + repChips + '</span>' +
          (wdChips ? '<span class="pchips wd">' + wdChips + '</span>' : '') + '</div>';
      }
      if (it.placement) {
        var at = '→ ' + relDayLabel(it.placement.dayKey) + ' ' + it.placement.timeRange;
        if (hasFixedStart) {
          // 写明了开始时刻（起止「14点-17点」/ 单时刻「周三下午3点」）：按原文时间固定，不再智能挪动
          prevCls = 'ok';
          prevText = '🔒 ' + at + ' · 已按你写的时间固定';
        } else if (hasOnDate) {
          // 只写了日期（「明天看电影」）：安排在指定那天，具体时段仍智能排
          prevCls = 'ok';
          prevText = '📅 ' + at + ' · 按你指定的日期安排（不排到之前）';
        } else if (isHigh) {
          prevCls = 'ok';
          prevText = at + (p.deadline ? (' · ✓ 可在 ' + dlLabel + ' 前完成') : ' · 暂未设完成时间，先按重要度排');
        } else {
          prevCls = 'ok';
          prevText = at + (p.deadline ? (' · 系统智能安排（截止 ' + dlLabel + '）') : ' · 系统智能安排');
        }
      } else if (it.unplaced && it.unplaced.reason === 'deadline') {
        prevCls = 'bad';
        prevText = '⚠ 截止 ' + dlLabel + ' 前排不下（预计需 ' + fmtDur(est) + '）' +
          (it.suggestDeadline ? (' · 建议完成时间 ' + fmtDeadline(it.suggestDeadline)) : ' · 可放宽完成时间或缩短时长');
      } else {
        prevCls = 'bad';
        prevText = '⚠ 近期空档不足，暂时排不下（预计需 ' + fmtDur(est) + '）';
      }
      var impHint = isHigh ? '高优：建议自己定完成时间' : (imp === 'medium' ? '中等：交给系统智能安排' : '低优：交给系统智能安排（顺延让位）');
      return '<div class="parse-item">' +
        '<div class="parse-top">' +
          '<input class="parse-title" data-idx="' + i + '" value="' + esc(p.title) + '" spellcheck="false">' +
          '<button class="parse-del" data-action="parse-remove" data-idx="' + i + '" title="移除这一项">&times;</button>' +
        '</div>' +
        '<div class="parse-meta">' +
          '<button class="imp-badge clickable ' + imp + '" data-action="parse-cycle-imp" data-idx="' + i + '" title="点击切换重要程度">' + IMP_LABEL[imp] + '</button>' +
          '<span class="parse-imp-hint">' + esc(impHint) + '</span>' +
        '</div>' +
        '<div class="parse-durs"><span class="pd-label">做多久</span><span class="pchips">' + durChips + durCustom + '</span></div>' +
        ddlRow +
        repeatRow +
        '<div class="parse-prev ' + prevCls + '">' + esc(prevText) + '</div>' +
      '</div>';
    }).join('');

    var sumParts = pv.days.map(function (d) {
      return relDayLabel(d.key) + ' ' + d.count + ' 项（' + fmtDur(d.min) + '）';
    });
    var summary = '预演：' + (sumParts.length ? sumParts.join(' · ') : '暂无排入');
    if (pv.bad) summary += ' · ⚠ ' + pv.bad + ' 项排不下';
    if (budget > 0) summary += ' · 今日最多 ' + fmtDur(budget) + '（超出顺延）';

    var srcPill = state.ui.parseSource === 'llm'
      ? '<span class="pill-ai" title="由 DeepSeek 大模型解析，失败会自动回退本地规则">AI 大模型解析</span>'
      : '<span class="pill-indigo" title="由本地规则解析（未开启大模型或大模型暂不可用）">本地规则解析</span>';
    return '<section class="card parse-card">' +
      '<div class="card-head">' + srcPill + '<span class="head-hint">确认后才加入排程 · 可改标题 / 时长 / 完成时间</span></div>' +
      '<div class="parse-budget"><span class="pd-label" title="今天还能投入的总时长（仅今天生效）；超出按重要度顺延到明天">今天最多做多久</span><span class="pchips">' + budgetChips + '</span></div>' +
      '<div class="parse-list">' + items + '</div>' +
      '<div class="parse-summary' + (pv.bad ? ' bad' : '') + '">' + esc(summary) + '</div>' +
      '<div class="parse-actions">' +
        '<button class="btn-ghost" data-action="parse-cancel">取消</button>' +
        '<button class="btn-primary" data-action="parse-confirm">确认加入并排程（' + state.ui.parsed.length + '）</button>' +
      '</div>' +
    '</section>';
  }

  /* ---------------- 截图识别 → 复核确认卡 → 加入固定日程 ---------------- */
  function isImageFile(file) {
    if (!file) return false;
    if (file.type && file.type.indexOf('image/') === 0) return true;
    return /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i.test(file.name || '');
  }
  function fileToDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result || '')); };
      fr.onerror = function () { reject(new Error('无法读取图片文件')); };
      fr.readAsDataURL(file);
    });
  }
  function loadImageEl(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('图片格式无法解析')); };
      img.src = src;
    });
  }
  function drawScaled(img, w, h, maxDim, type, quality) {
    var scale = Math.min(1, maxDim / Math.max(w, h || 1));
    var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
    var c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    var g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch); // 透明背景填白，避免 OCR 读不到深色/透明内容
    g.drawImage(img, 0, 0, cw, ch);
    return { url: c.toDataURL(type || 'image/png', quality), width: cw, height: ch };
  }
  /** 读取截图：OCR 用图（过大时等比缩小）+ 展示用缩略图 */
  async function prepareImageFile(file) {
    var orig = await fileToDataUrl(file);
    var out = { dataUrl: orig, thumbUrl: '', width: 0, height: 0 };
    try {
      var img = await loadImageEl(orig);
      var w = img.naturalWidth || img.width || 0, h = img.naturalHeight || img.height || 0;
      if (!w || !h) return out;
      out.width = w; out.height = h;
      try { out.thumbUrl = drawScaled(img, w, h, 360, 'image/jpeg', 0.85).url; } catch (eT) { out.thumbUrl = ''; }
      var big = (file.size || 0) > 5 * 1024 * 1024;
      var maxDim = big ? 1600 : 2200;
      // 过大的图、动图/位图特殊格式统一转成白底 PNG 再识别，速度和成功率更稳
      if (Math.max(w, h) > maxDim || big || /^data:image\/(gif|bmp|tiff)/i.test(orig)) {
        try {
          var scaled = drawScaled(img, w, h, maxDim, 'image/png');
          out.dataUrl = scaled.url; out.width = scaled.width; out.height = scaled.height;
        } catch (eS) { /* 缩放失败时保留原图，交给主进程 OCR 判断大小 */ }
      }
    } catch (e) { /* 浏览器解不了的格式：原样交给主进程 OCR，由它返回明确错误 */ }
    return out;
  }
  function freshImageState(overrides) {
    var base = {
      busy: false, phase: 'idle', context: 'main',
      dataUrl: '', thumbUrl: '', fileName: '', width: 0, height: 0,
      hint: '', ocrText: '', ocrOriginal: '', ocrLines: null, ocrConfidence: 0, ocrLineCount: 0,
      kind: 'none', items: [], notes: [], warnings: [], source: 'rules', error: ''
    };
    if (overrides) Object.keys(overrides).forEach(function (k) { base[k] = overrides[k]; });
    return base;
  }
  var imageJobSeq = 0;
  function resetImageState() {
    imageJobSeq++;
    state.ui.image = freshImageState();
  }
  async function ocrImageData(dataUrl) {
    if (!api || !api.ocrImage) return { ok: false, code: 'unavailable', error: '当前环境不支持截图识别' };
    try {
      var r = await api.ocrImage(dataUrl);
      return r || { ok: false, code: 'failed', error: '截图识别没有返回结果' };
    } catch (e) {
      return { ok: false, code: 'ipc', error: '截图识别失败：' + String((e && e.message) || e) };
    }
  }
  /**
   * 理解截图内容：先用本地规则（始终可用、不联网），开启大模型且可用时再让大模型理解；
   * 大模型失败 / 没给出有效日程时自动回退本地规则并说明。
   */
  async function analyzeImageText(ocr, hint, opts) {
    var safeOcr = (typeof ocr === 'string') ? { text: ocr } : (ocr || {});
    return analyzeImagesText([{ key: '截图', ocr: safeOcr, caption: '' }], hint, opts);
  }
  function editableImageItems(result) {
    return (result && result.items ? result.items : []).map(function (it) {
      var weekly = !!it.repeat && Array.isArray(it.weekdays) && it.weekdays.length > 0;
      return {
        title: it.title || '',
        repeat: weekly,
        weekdays: (it.weekdays || []).slice().sort(),
        date: it.date || '',
        startMin: it.startMin,
        endMin: it.endMin,
        periodEstimated: !!it.periodEstimated,
        checked: true,
        source: it.source || ''
      };
    });
  }
  function applyImageResult(img, res) {
    img.kind = res.kind || 'none';
    img.source = res.source || 'rules';
    img.items = editableImageItems(res);
    img.notes = (res.notes || []).slice();
    img.warnings = (res.warnings || []).slice();
    if (res.fallbackNote) img.notes.push(res.fallbackNote);
    img.error = '';
  }
  function nextDateForWeekday(wd, endMin, now) {
    now = now || new Date();
    var today = Scheduler.startOfDay(now);
    var diff = (wd - now.getDay() + 7) % 7;
    var nowMin = now.getHours() * 60 + now.getMinutes();
    if (diff === 0 && Number(endMin) <= nowMin) diff = 7;
    return Scheduler.dateKey(Scheduler.addDays(today, diff));
  }
  function weekdayChipText(it) {
    var wds = (it.weekdays || []).slice().sort();
    if (it.repeat && wds.length) return '每周' + wds.map(function (w) { return WEEK[w].replace(/^周/, ''); }).join('、');
    var d = it.date ? ImageSchedule.keyToDate(it.date) : null;
    if (d && !isNaN(d.getTime())) return '仅一次 · ' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + WEEK[d.getDay()];
    return '仅一次';
  }
  function selectedImageItems() {
    var img = state.ui.image;
    if (!img || !img.items) return [];
    var out = [];
    img.items.forEach(function (it) {
      if (!it || !it.checked) return;
      var title = String(it.title || '').trim();
      if (!title) return;
      var startMin = Math.max(0, Math.min(1439, Math.round(Number(it.startMin) || 0)));
      var endMin = Math.max(0, Math.min(1439, Math.round(Number(it.endMin) || 0)));
      if (!(endMin > startMin)) return;
      if (it.repeat && it.weekdays && it.weekdays.length) {
        out.push({ title: title, weekdays: it.weekdays.slice().sort(), startMin: startMin, endMin: endMin, repeat: true, periodEstimated: !!it.periodEstimated, source: 'image' });
      } else {
        out.push({ title: title, weekdays: [], date: it.date || todayKey(), startMin: startMin, endMin: endMin, repeat: false, periodEstimated: !!it.periodEstimated, source: 'image' });
      }
    });
    return out;
  }
  /** 影响预演：把勾选的日程临时加入当前排程模拟，返回新增日程 / 任务时段变化 / 新增风险与汇总文案 */
  function imagePreview(items) {
    var now = new Date();
    var filtered = ImageSchedule.filterNewItems(state.events, items || [], { now: now });
    var fresh = filtered.items;
    var out = {
      fresh: fresh, skipped: filtered.skipped, added: [], changes: [], newRisks: [],
      summary: '', summaryCls: '', weeklyN: 0, singleN: 0
    };
    if (!items || !items.length) { out.summary = '未勾选任何条目'; return out; }
    if (!fresh.length) {
      out.summary = '这些日程已经全部在固定日程里了（时间与标题相同），无需重复添加';
      out.summaryCls = 'ok';
      return out;
    }
    var settings = schedulerSettings();
    var added = ImageSchedule.toEvents(fresh, { now: now, uid: function (p) { return p + '_pv'; } });
    var nextEvents = state.events.concat(added);
    var oldSch = state.schedule || Scheduler.scheduleWithProtection({ tasks: state.tasks, events: state.events, blocks: state.blocks, settings: settings, now: now }, null);
    var newSch = Scheduler.scheduleWithProtection({ tasks: state.tasks, events: nextEvents, blocks: state.blocks, settings: settings, now: now }, oldSch);
    var changes = [];
    state.tasks.forEach(function (t) {
      var a = oldSch.placements && oldSch.placements[t.id];
      var b = newSch.placements && newSch.placements[t.id];
      if (a && !b) changes.push({ taskId: t.id, kind: 'removed', title: t.title, from: a, to: null });
      else if (!a && b) changes.push({ taskId: t.id, kind: 'added', title: t.title, from: null, to: b });
      else if (a && b && a.start !== b.start) changes.push({ taskId: t.id, kind: 'moved', title: t.title, from: a, to: b });
    });
    var newRisks = [];
    try {
      var oldHealth = Health.analyze(oldSch, state.tasks, settings, state.events, state.blocks, now.getTime());
      var newHealth = Health.analyze(newSch, state.tasks, settings, nextEvents, state.blocks, now.getTime());
      newRisks = Health.newIssues(oldHealth, newHealth) || [];
    } catch (e) { newRisks = []; }
    out.added = added; out.changes = changes; out.newRisks = newRisks;
    out.weeklyN = added.filter(function (e) { return e.repeat === 'weekly'; }).length;
    out.singleN = added.length - out.weeklyN;
    var parts = [];
    parts.push('加入 ' + added.length + ' 项固定日程' +
      (out.weeklyN || out.singleN
        ? '（' + [out.weeklyN ? (out.weeklyN + ' 个每周时段') : '', out.singleN ? (out.singleN + ' 项一次性日程') : ''].filter(Boolean).join('、') + '）'
        : ''));
    parts.push(changes.length ? (changes.length + ' 项任务时段将调整') : '现有任务时段不变');
    parts.push(newRisks.length ? ('⚠ 新增 ' + newRisks.length + ' 项排程风险') : '没有新增风险');
    out.summary = parts.join(' · ');
    out.summaryCls = newRisks.some(function (r) { return r.level === 'danger'; }) ? 'bad' : 'ok';
    return out;
  }
  function imageHeadlineHTML(img) {
    if (img.busy) return '<div class="img-headline">正在识别截图内容…</div>';
    if (img.error) return '<div class="img-headline bad">没能识别这张截图</div>';
    var items = img.items || [];
    if (!items.length) return '<div class="img-headline">未识别到可排程的时间安排</div>';
    var hasWeekly = items.some(function (it) { return it.repeat; });
    var hasSingle = items.some(function (it) { return !it.repeat; });
    var kindText = hasWeekly && hasSingle ? '判断为每周重复 + 一次性日程'
      : (hasWeekly ? (img.kind === 'weekly' ? '判断为每周课程表 / 每周固定日程' : '判断为每周重复日程') : '判断为一次性日程');
    return '<div class="img-headline">' + esc(kindText) + '</div>' +
      '<div class="img-subline">' + esc(ImageSchedule.summaryText({ kind: img.kind, items: items })) + '</div>';
  }
  function imageCardHTML() {
    var img = state.ui.image;
    if (!img || img.phase === 'idle') return '';
    var thumb = img.thumbUrl || img.dataUrl || '';
    var items = img.items || [];
    var selected = selectedImageItems();
    var pv = (img.busy || img.error) ? null : imagePreview(selected);

    var srcPill;
    if (img.busy) {
      srcPill = '<span class="pill-indigo">' + (img.phase === 'ocr' ? '识别文字中…' : (img.phase === 'parse' ? '理解内容中…' : '读取截图中…')) + '</span>';
    } else if (img.error) {
      srcPill = '<span class="pill-indigo">截图识别</span>';
    } else if (img.source === 'llm') {
      srcPill = '<span class="pill-ai" title="由 DeepSeek 大模型理解截图内容；文字由本地离线 OCR 识别">AI 识别截图</span>';
    } else {
      srcPill = '<span class="pill-indigo" title="由本地离线 OCR + 本地规则识别（未开启大模型或大模型暂不可用）">本地识别截图</span>';
    }

    var html = '<section class="card parse-card img-card">' +
      '<div class="card-head">' + srcPill +
        '<span class="head-hint">' + (img.busy ? '请稍候…' : '确认后才加入排程 · 可改条目与时间') + '</span>' +
        '<button class="img-close" data-action="image-cancel" title="关闭截图识别（Esc）">&times;</button>' +
      '</div>';

    if (thumb) {
      var metaBits = [];
      if (img.fileName) metaBits.push(img.fileName);
      if (img.width && img.height) metaBits.push(img.width + '×' + img.height);
      if (!img.busy && !img.error && img.ocrLineCount) {
        metaBits.push('识别到 ' + img.ocrLineCount + ' 行文字' + (img.ocrConfidence ? ' · 置信度 ' + img.ocrConfidence + '%' : ''));
      }
      html += '<div class="img-top">' +
        '<img class="img-thumb" src="' + esc(thumb) + '" alt="截图缩略图">' +
        '<div class="img-summary">' + imageHeadlineHTML(img) +
          (metaBits.length ? '<div class="img-meta">' + esc(metaBits.join(' · ')) + '</div>' : '') +
        '</div>' +
      '</div>';
    }

    if (img.busy) {
      html += '<div class="img-busy"><span class="thinking-dots"><i></i><i></i><i></i></span>' +
        '<span>' + (img.phase === 'ocr' ? '正在本地识别截图文字（首次需加载文字模型，约 2–5 秒）…'
          : (img.phase === 'parse' ? '正在判断这是课程表还是日程，并整理时间…' : '正在读取截图…')) + '</span></div>' +
        '<div class="img-privacy">截图只在本机处理，不会上传；只有开启大模型时才会把识别出的文字发给模型理解。</div>' +
        '<div class="parse-actions"><button class="btn-ghost" data-action="image-cancel">取消</button></div>' +
      '</section>';
      return html;
    }

    if (img.error) {
      html += '<div class="img-error">⚠ ' + esc(img.error) + '</div>' +
        '<div class="img-privacy">截图只在本机识别，不会上传。常见原因：截图太小 / 文字太模糊 / 图片过大（超过 12MB）。</div>' +
        '<div class="parse-actions">' +
          '<button class="btn-ghost" data-action="image-pick">重新选择图片</button>' +
          '<button class="btn-ghost" data-action="image-cancel">取消</button>' +
        '</div>' +
      '</section>';
      return html;
    }

    (img.warnings || []).forEach(function (w) { html += '<div class="img-note warn">⚠ ' + esc(w) + '</div>'; });
    (img.notes || []).forEach(function (n) { html += '<div class="img-note">· ' + esc(n) + '</div>'; });
    if (pv && pv.skipped > 0) html += '<div class="img-note">· 已自动跳过 ' + pv.skipped + ' 项与现有固定日程重复的条目</div>';

    if (items.length) {
      html += '<div class="parse-list img-list">' + items.map(function (it, i) {
        var checked = it.checked ? ' checked' : '';
        var kindCls = it.repeat ? 'weekly' : 'single';
        var invalid = !(Number(it.endMin) > Number(it.startMin));
        return '<div class="parse-item img-item' + (it.checked ? '' : ' off') + '">' +
          '<div class="parse-top img-item-top">' +
            '<input type="checkbox" class="img-check" data-idx="' + i + '"' + checked + ' title="勾选后才会加入排程">' +
            '<input class="parse-title img-title" data-idx="' + i + '" value="' + esc(it.title) + '" spellcheck="false" placeholder="日程标题">' +
            '<button class="parse-del" data-action="img-remove" data-idx="' + i + '" title="移除这一项">&times;</button>' +
          '</div>' +
          '<div class="img-item-meta">' +
            '<button class="pchip kind-chip ' + kindCls + '" data-action="img-toggle-kind" data-idx="' + i + '" title="点击切换「每周重复 / 仅一次」">' + esc(weekdayChipText(it)) + '</button>' +
            '<span class="img-time-wrap">' +
              '<input type="time" class="img-time" data-idx="' + i + '" data-f="start" value="' + fmtMin(it.startMin) + '" title="开始时间" aria-label="开始时间">' +
              '<span class="img-time-sep">–</span>' +
              '<input type="time" class="img-time" data-idx="' + i + '" data-f="end" value="' + fmtMin(it.endMin) + '" title="结束时间" aria-label="结束时间">' +
            '</span>' +
            (it.periodEstimated ? '<span class="img-est" title="原文只写了节次，按常见高校作息估算，可改成实际时间">节次估时</span>' : '') +
            (invalid ? '<span class="img-est bad">结束需晚于开始</span>' : '') +
          '</div>' +
        '</div>';
      }).join('') + '</div>';
    } else {
      html += '<div class="img-none">没有可加入的日程。可以修改下面的 OCR 文字（例如补上漏识别的星期与时间）后点「重新识别」，或换一张更清晰的截图。</div>';
    }

    html += '<details class="img-ocr-wrap">' +
      '<summary>OCR 文字（识别不准可修改后重新识别）</summary>' +
      '<textarea id="imageOcrEdit" class="img-ocr" rows="3" spellcheck="false" placeholder="截图识别出的文字会显示在这里，也可以直接手动输入时间安排">' + esc(img.ocrText || '') + '</textarea>' +
      '<div class="img-hint-row">' +
        '<input id="imageHint" class="img-hint" type="text" value="' + esc(img.hint || '') + '" placeholder="补充说明，例如：这是每周的课程表；或补上截图里没有的时间（第1-2节 8:00–9:40 / 周一 8:50–10:25 高数）" autocomplete="off" spellcheck="false">' +
        '<button class="btn-mini" data-action="image-reparse" title="按当前 OCR 文字与补充说明重新判断">重新识别</button>' +
      '</div>' +
      '<div class="img-ocr-tip">修改 OCR 文字后重新识别：未改动的行仍按原位置解析，新增或改动的行按纯文本解析，时间也可在上面逐项修改。</div>' +
    '</details>';

    if (pv) {
      html += '<div class="img-prev ' + esc(pv.summaryCls || '') + '">' +
        '<div class="img-prev-head">影响预演：' + esc(pv.summary) + '</div>';
      if (pv.changes.length) {
        html += pv.changes.slice(0, 4).map(function (ch) {
          var kindLabel, cls, times;
          if (ch.kind === 'removed') {
            kindLabel = '移出'; cls = 'removed';
            times = placementLabel(ch.from) + '（原时段释放，加入日程后重新排入）';
          } else if (ch.kind === 'added') {
            kindLabel = '排入'; cls = 'added';
            times = placementLabel(ch.to);
          } else {
            var earlier = Date.parse(ch.to.start) < Date.parse(ch.from.start);
            kindLabel = earlier ? '提前' : '顺延'; cls = 'moved';
            times = placementLabel(ch.from) + ' → ' + placementLabel(ch.to);
          }
          return '<div class="img-prev-row"><span class="chg-kind ' + cls + '">' + kindLabel + '</span>' +
            '<span class="img-prev-task">' + esc(ch.title) + '</span>' +
            '<span class="img-prev-time">' + esc(times) + '</span></div>';
        }).join('');
        if (pv.changes.length > 4) html += '<div class="img-prev-more">…另有 ' + (pv.changes.length - 4) + ' 项任务时段调整</div>';
      }
      if (pv.newRisks.length) {
        html += pv.newRisks.slice(0, 3).map(function (r) {
          return '<div class="img-prev-risk ' + esc(r.level || 'warn') + '">⚠ ' + esc(r.message) + '</div>';
        }).join('');
        if (pv.newRisks.length > 3) html += '<div class="img-prev-more">…另有 ' + (pv.newRisks.length - 3) + ' 项新风险</div>';
      }
      html += '</div>';
    }

    var freshN = pv ? pv.fresh.length : selected.length;
    var canConfirm = selected.length > 0 && freshN > 0;
    html += '<div class="parse-actions">' +
      '<button class="btn-ghost" data-action="image-pick" title="换一张截图重新识别">换一张</button>' +
      '<button class="btn-ghost" data-action="image-cancel">取消</button>' +
      '<button class="btn-primary" data-action="image-confirm"' + (canConfirm ? '' : ' disabled') + ' title="确认把勾选的日程加入固定日程并重排普通任务">确认加入并重排（' + freshN + '）</button>' +
    '</div>' +
    '</section>';
    return html;
  }
  var imagePickTarget = 'main';
  function pickImageFor(target) {
    imagePickTarget = target === 'chat' ? 'chat' : 'main';
    var el = document.getElementById('imageFileInput');
    if (!el) { toast('当前环境不支持选择图片'); return; }
    el.value = '';
    try { el.multiple = (imagePickTarget === 'chat'); } catch (e) { /* ignore */ }
    el.click();
  }
  function imagePick() { pickImageFor('main'); }
  function toggleImageKind(idx) {
    var img = state.ui.image;
    var it = img && img.items && img.items[idx];
    if (!it) return;
    if (it.repeat) {
      it.repeat = false;
      if (!it.date) {
        var wd = (it.weekdays && it.weekdays.length) ? it.weekdays[0] : new Date().getDay();
        it.date = nextDateForWeekday(wd, it.endMin, new Date());
      }
    } else {
      it.repeat = true;
      if (!it.weekdays || !it.weekdays.length) {
        var d = it.date ? ImageSchedule.keyToDate(it.date) : new Date();
        it.weekdays = [d.getDay()];
      }
    }
    render();
  }
  function removeImageItem(idx) {
    var img = state.ui.image;
    if (!img || !img.items || !img.items[idx]) return;
    img.items.splice(idx, 1);
    render();
  }
  function cancelImage() {
    if (!state.ui.image || state.ui.image.phase === 'idle') return;
    resetImageState();
    render();
    toast('已放弃本次截图识别');
  }
  function confirmImage() {
    var img = state.ui.image;
    if (!img || img.busy || img.phase === 'idle') return;
    var items = selectedImageItems();
    if (!items.length) { toast('没有可加入的日程：请至少勾选一项，并确认结束时间晚于开始时间'); return; }
    var pv = imagePreview(items);
    if (!pv.fresh.length) { toast('截图里的日程已经全部在固定日程里了，无需重复添加'); return; }
    var now = new Date();
    var added = ImageSchedule.toEvents(pv.fresh, { now: now, uid: uid });
    if (!added.length) { toast('没有可加入的日程'); return; }
    var cancelled = invalidatePending();
    var prev = state.schedule;
    state.events = state.events.concat(added);
    recomputeSchedule(prev);
    resetImageState();
    save();
    render();
    var weeklyN = added.filter(function (e) { return e.repeat === 'weekly'; }).length;
    var singleN = added.length - weeklyN;
    var head = '已加入 ' + added.length + ' 项固定日程' +
      (weeklyN || singleN ? '（' + [weeklyN ? (weeklyN + ' 个每周时段') : '', singleN ? (singleN + ' 项一次性日程') : ''].filter(Boolean).join('、') + '）' : '') +
      '，普通任务已重排避开这些时间';
    var h = scheduleHealthFor(state.schedule);
    var warnTail = h.counts.danger > 0 ? '；⚠ ' + h.issues[0].message : (h.counts.warn > 0 ? '；提醒：' + h.issues[0].message : '');
    toast((cancelled ? '原待确认调整已作废；' : '') + head + (pv.changes.length ? '，' + pv.changes.length + ' 项任务时段有调整' : '') + warnTail);
  }
  /** 拖入 / 选择截图 → 读取 → 本地 OCR → 本地规则（+ 可选大模型）理解 → 复核确认卡 */
  async function startImageFromFile(file) {
    if (!file) return;
    if (!isImageFile(file)) { toast('请选择图片文件（支持 png / jpg / webp / bmp）'); return; }
    if (state.ui.image.busy) { toast('上一张截图还在识别中，请稍候'); return; }
    if (state.ui.view === 'card' || state.ui.mode !== 'expanded') {
      try { await api.setMode('expanded'); } catch (e) { /* ignore */ }
    }
    var jobId = ++imageJobSeq;
    var img = freshImageState({ busy: true, phase: 'reading', context: 'main', fileName: file.name || '截图' });
    state.ui.image = img;
    state.ui.view = 'main';
    scrollMem.main = 0;
    render();

    var prep = null, prepErr = '';
    try { prep = await prepareImageFile(file); } catch (e) { prep = null; prepErr = (e && e.message) || String(e); }
    if (jobId !== imageJobSeq) return;
    if (!prep || !prep.dataUrl) {
      img.busy = false; img.phase = 'review';
      img.error = '读取图片失败' + (prepErr ? '：' + prepErr : '，请确认文件是有效的图片');
      render();
      return;
    }
    img.dataUrl = prep.dataUrl;
    img.thumbUrl = prep.thumbUrl || prep.dataUrl;
    img.width = prep.width || 0; img.height = prep.height || 0;
    img.phase = 'ocr';
    render();

    var ocr = await ocrImageData(img.dataUrl);
    if (jobId !== imageJobSeq) return;
    if (!ocr || !ocr.ok) {
      img.busy = false; img.phase = 'review';
      img.error = (ocr && ocr.error) || '截图识别失败，请换一张更清晰的截图';
      render();
      return;
    }
    img.ocrText = String(ocr.text || '');
    img.ocrOriginal = img.ocrText;
    img.ocrLines = ocr.lines || null;
    img.ocrConfidence = Number(ocr.confidence) || 0;
    img.ocrLineCount = (ocr.lines && ocr.lines.length) || 0;
    img.phase = 'parse';
    render();

    var res = null;
    try { res = await analyzeImageText({ text: img.ocrText, lines: img.ocrLines }, img.hint || '', { now: new Date() }); } catch (e2) { res = null; }
    if (jobId !== imageJobSeq) return;
    img.busy = false;
    img.phase = 'review';
    if (!res) { img.error = '截图内容理解失败，请重试'; render(); return; }
    applyImageResult(img, res);
    render();
  }
  /** 手改 OCR 文字后重新理解：未改动的行沿用原词坐标（课表网格才能继续按列对齐），新增/改动的行按纯文本解析 */
  function linesForEditedOcr(editedText, origLines) {
    var byText = {};
    (origLines || []).forEach(function (l) {
      if (!l) return;
      var k = String(l.text || '').replace(/\s+/g, ' ').trim();
      if (k && !byText[k]) byText[k] = l;
    });
    return String(editedText || '').split('\n').map(function (raw) {
      var norm = raw.replace(/\s+/g, ' ').trim();
      if (!norm) return null;
      if (byText[norm]) return byText[norm];
      return { text: raw, words: [] };
    }).filter(Boolean);
  }
  /** 按当前 OCR 文字（可手改）与补充说明重新理解 */
  async function imageReparse() {
    var img = state.ui.image;
    if (!img || img.busy || img.phase === 'idle') return;
    if (!String(img.ocrText || '').trim()) { toast('OCR 文字为空：可以先在文本框里补上截图里的时间，再点「重新识别」'); return; }
    var jobId = ++imageJobSeq;
    img.busy = true; img.phase = 'parse'; img.error = '';
    render();
    var ocrArg;
    if (img.ocrLines && img.ocrLines.length) {
      ocrArg = (img.ocrText === img.ocrOriginal)
        ? { text: img.ocrText, lines: img.ocrLines }
        : { text: img.ocrText, lines: linesForEditedOcr(img.ocrText, img.ocrLines) };
    } else {
      ocrArg = { text: img.ocrText };
    }
    var res = null;
    try { res = await analyzeImageText(ocrArg, img.hint || '', { now: new Date() }); } catch (e) { res = null; }
    if (jobId !== imageJobSeq) return;
    img.busy = false; img.phase = 'review';
    if (!res) { img.error = '重新识别失败，请稍后再试'; render(); return; }
    applyImageResult(img, res);
    render();
    toast('已按当前文字和说明重新识别');
  }

  /* ---------------- 对话附件：多张截图 + 说明 → 综合识别 → 待确认方案（8.22） ---------------- */
  var CHAT_MAX_IMAGES = 6;
  async function attachChatImages(files) {
    var list = Array.prototype.slice.call(files || []).filter(isImageFile);
    if (!list.length) { toast('请选择图片文件（支持 png / jpg / webp / bmp）'); return; }
    if (state.ui.chatBusy) { toast('上一条还在思考中，请稍候'); return; }
    var cur = state.ui.chatAttaches || (state.ui.chatAttaches = []);
    var room = Math.max(0, CHAT_MAX_IMAGES - cur.length);
    if (!room) { toast('最多一次添加 ' + CHAT_MAX_IMAGES + ' 张截图，可先发送或移除部分后再添加'); return; }
    var take = list.slice(0, room);
    var ignored = list.length - take.length;
    var added = 0, failed = 0;
    for (var i = 0; i < take.length; i++) {
      try {
        var prep = await prepareImageFile(take[i]);
        if (!prep || !prep.dataUrl) { failed++; continue; }
        cur.push({
          dataUrl: prep.dataUrl,
          thumbUrl: prep.thumbUrl || prep.dataUrl,
          fileName: take[i].name || ('截图' + (cur.length + 1)),
          width: prep.width || 0, height: prep.height || 0,
          caption: '', ocr: null
        });
        added++;
      } catch (e) { failed++; }
    }
    render();
    scrollChatBottom();
    if (added) {
      var msg = '已添加 ' + added + ' 张截图（' + cur.length + '/' + CHAT_MAX_IMAGES + '）：可给每张图加一句说明，或直接在输入框补充文字，再发送';
      if (ignored) msg += '；超出上限的 ' + ignored + ' 张已忽略';
      if (failed) msg += '；' + failed + ' 张读取失败';
      toast(msg);
      var ci = document.getElementById('chatInput');
      if (ci) ci.focus();
    } else {
      toast('读取图片失败' + (failed ? '（' + failed + ' 张）' : ''));
    }
  }
  function attachChatImage(file) { return attachChatImages([file]); }
  function removeChatAttach(idx) {
    var cur = state.ui.chatAttaches || [];
    var i = parseInt(idx, 10);
    if (!(i >= 0 && i < cur.length)) return;
    cur.splice(i, 1);
    render();
    scrollChatBottom();
  }
  function clearChatAttaches() {
    if (!state.ui.chatAttaches || !state.ui.chatAttaches.length) return;
    state.ui.chatAttaches = [];
    render();
    scrollChatBottom();
  }

  /**
   * 综合理解多张截图与文字说明（规则引擎始终可用；开启大模型时优先大模型，失败/无效自动回退规则）。
   * sources: [{ key:'图1', ocr:{text, lines}|string, caption?:'' }]
   */
  async function analyzeImagesText(sources, hint, opts) {
    opts = opts || {};
    var now = opts.now || new Date();
    var hintText = String(hint || '').trim();
    var safeSources = (Array.isArray(sources) ? sources : []).map(function (s, i) {
      var ocr = (s && s.ocr) || '';
      if (typeof ocr === 'string') ocr = { text: ocr };
      return { key: String((s && s.key) || ('图' + (i + 1))), ocr: ocr, caption: String((s && s.caption) || '').trim() };
    });
    var ruleRes = ImageSchedule.analyzeMany(safeSources, { hint: hintText, now: now });
    var out = {
      kind: ruleRes.kind, items: ruleRes.items || [], notes: (ruleRes.notes || []).slice(),
      warnings: (ruleRes.warnings || []).slice(), source: 'rules', fallbackNote: '',
      legendUsed: !!ruleRes.legendUsed, textItems: ruleRes.textItems || 0
    };
    if (state.settings.useLLM && aiEnabledForUse()) {
      var ctx = { now: now, settings: schedulerSettings() };
      var multiMode = safeSources.length > 1 || safeSources.some(function (s) { return !!s.caption; }) ||
        (ruleRes.textItems || 0) > 0 || !!ruleRes.legendUsed;
      var r = null;
      try {
        if (!multiMode && safeSources.length === 1) {
          r = await callLLM(AI.imageScheduleRequest(String((safeSources[0].ocr && safeSources[0].ocr.text) || ''), hintText, ctx));
        } else {
          var llmImages = safeSources.map(function (s) {
            return { label: s.key, text: String((s.ocr && s.ocr.text) || ''), caption: s.caption };
          });
          r = await callLLM(AI.multiImageScheduleRequest(llmImages, hintText, ctx));
        }
      } catch (e) { r = null; }
      var norm = (r && r.ok) ? AI.normalizeImageScheduleResult(r.content, ctx) : null;
      if (norm && norm.ok && norm.items && norm.items.length) {
        var withFrom = norm.items.map(function (it) {
          var hit = null;
          (ruleRes.items || []).forEach(function (ri) {
            if (hit || !ri.from) return;
            if (ri.title === it.title && ri.startMin === it.startMin && ri.endMin === it.endMin) hit = ri;
          });
          return hit ? Object.assign({}, it, { from: hit.from }) : it;
        });
        return { kind: norm.kind, items: withFrom, notes: norm.note ? [norm.note] : [], warnings: [], source: 'llm', fallbackNote: '' };
      }
      if (norm && norm.ok && norm.kind === 'none') {
        if (out.items.length) {
          out.notes.push('大模型判断截图里没有可排程的时间' + (norm.note ? '（' + norm.note + '）' : '') + '，下面是本地规则识别的结果，请核对');
          return out;
        }
        return { kind: 'none', items: [], notes: norm.note ? [norm.note] : [], warnings: [], source: 'llm', fallbackNote: '' };
      }
      if (out.items.length) {
        if (r && r.ok) out.fallbackNote = '大模型没有给出完整的日程，已用本地规则识别';
        else if (r && !isQuietAiError(r.code)) out.fallbackNote = '大模型暂不可用，已用本地规则识别';
      } else if (r && r.ok) {
        out.fallbackNote = '大模型没有整理出有效日程，已用本地规则识别';
      } else if (r && !isQuietAiError(r.code)) {
        out.fallbackNote = '大模型暂不可用，已用本地规则识别';
      }
    }
    return out;
  }

  async function sendChatWithImages(attaches, text) {
    var list = (attaches || []).slice(0, CHAT_MAX_IMAGES);
    if (!list.length) return;
    var cleanText = String(text || '').trim();
    var thumbs = list.map(function (a) { return a.thumbUrl || a.dataUrl || ''; });
    state.messages.push({
      id: uid('msg'), role: 'user',
      text: cleanText || ('（发送了 ' + list.length + ' 张截图）'),
      images: thumbs, imageCount: list.length,
      image: thumbs.length === 1 ? thumbs[0] : ''
    });
    state.ui.chatBusy = true;
    var pendingId = uid('msg');
    state.messages.push({ id: pendingId, role: 'ai', text: '正在本地识别截图文字…', pending: true });
    save(); render(); scrollChatBottom();
    function setPending(t) {
      for (var i = 0; i < state.messages.length; i++) {
        if (state.messages[i].id === pendingId) { state.messages[i].text = t; break; }
      }
      render();
      scrollChatBottom();
    }
    function dropPending() {
      state.messages = state.messages.filter(function (m) { return m.id !== pendingId; });
      state.ui.chatBusy = false;
    }
    function keepForRetry() {
      if (!(state.ui.chatAttaches && state.ui.chatAttaches.length)) state.ui.chatAttaches = list;
      if (!state.ui.chatDraft && cleanText) state.ui.chatDraft = cleanText;
      render();
    }
    // 1) 逐张本地 OCR（单张失败不影响其它）
    var okList = [], failed = [];
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      a.label = '图' + (i + 1);
      if (!a.ocr) {
        setPending('正在本地识别截图 ' + (i + 1) + '/' + list.length + ' 的文字…');
        var ocr = null;
        try { ocr = await ocrImageData(a.dataUrl); } catch (eOcr) { ocr = { ok: false, error: String((eOcr && eOcr.message) || eOcr) }; }
        a.ocr = ocr || { ok: false, error: '识别失败' };
      }
      if (a.ocr && a.ocr.ok) okList.push(a);
      else { failed.push({ label: a.label, error: (a.ocr && a.ocr.error) || '识别失败' }); a.ocr = null; }
    }
    if (!okList.length) {
      dropPending();
      keepForRetry();
      state.messages.push({
        id: uid('msg'), role: 'ai',
        text: '这 ' + list.length + ' 张截图都没能识别成功：' + failed.slice(0, 3).map(function (f) { return f.label + '（' + f.error + '）'; }).join('；') +
          '\n可以换更清晰、文字更大的截图重发；截图仍保留在输入框上方，也可以直接在输入框里告诉我时间安排（例如：第1-2节 8:00–9:40；周一 8:00–9:40 高等数学）。'
      });
      save(); render(); scrollChatBottom();
      return;
    }
    // 2) 综合理解（多图 OCR + 每张图说明 + 整体文字说明）
    setPending('正在理解 ' + okList.length + ' 张截图' + (cleanText ? '和文字说明' : '') + '…');
    var sources = okList.map(function (a) {
      return { key: a.label, ocr: { text: (a.ocr && a.ocr.text) || '', lines: (a.ocr && a.ocr.lines) || null }, caption: String(a.caption || '').trim() };
    });
    var res = null;
    try { res = await analyzeImagesText(sources, cleanText, { now: new Date() }); } catch (eAn) { res = null; }
    dropPending();
    if (!res) {
      keepForRetry();
      state.messages.push({ id: uid('msg'), role: 'ai', text: '抱歉，分析这些截图时出了点问题，请稍后再试或改用文字说明。' });
      save(); render(); scrollChatBottom();
      return;
    }
    var notes = (res.notes || []).slice();
    if (failed.length) notes.push('已跳过 ' + failed.map(function (f) { return f.label + '（识别失败）'; }).join('、'));
    if (!res.items || !res.items.length) {
      keepForRetry();
      var warn = (res.warnings && res.warnings[0]) || '没有从截图和说明里识别到明确的时间安排（需要包含星期或日期，以及时间或节次）。';
      state.messages.push({
        id: uid('msg'), role: 'ai', source: res.source === 'llm' ? 'llm' : 'rules',
        text: '我没能从这些内容里确定可以加入的日程：' + warn +
          '\n可以试试：① 给每张图加一句说明（如「这是每周的课程表」）；② 在输入框补上截图里没有的时间，例如「第1-2节 8:00–9:40，第3-4节 10:00–11:40」或「周一 8:00–9:40 高等数学」；③ 重新截一张更清晰的图。'
      });
      save(); render(); scrollChatBottom();
      return;
    }
    // 3) 生成待确认方案（不直接改排程）
    if (res.fallbackNote) notes.push(res.fallbackNote);
    var originParts = [okList.length > 1 ? (okList.length + ' 张截图') : '截图'];
    if (cleanText) originParts.push('文字说明');
    var origin = originParts.join('和');
    var planRes = null;
    try {
      planRes = Chat.addScheduleItems(ruleChatState(), res.items.map(function (it) {
        return { title: it.title, weekdays: it.weekdays || [], date: it.date || '', startMin: it.startMin, endMin: it.endMin, repeat: !!it.repeat, from: it.from || '' };
      }), { note: notes.slice(0, 4).join('；'), origin: origin }, new Date());
    } catch (e3) { planRes = null; }
    if (!planRes) {
      keepForRetry();
      state.messages.push({ id: uid('msg'), role: 'ai', text: '抱歉，生成待确认方案时出了点问题，请再试一次。' });
      save(); render(); scrollChatBottom();
      return;
    }
    state.ui.chatBusy = false;
    commitChatResult(planRes, res.source === 'llm' ? 'llm' : 'rules');
    if (res.fallbackNote) toast(res.fallbackNote);
  }

  function pendingBannerHTML() {
    var p = state.pendingPlan;
    var hasRisk = (Number(p.risk) || 0) > 0 || (p.risks && p.risks.length > 0);
    return '<div class="pending-banner' + (hasRisk ? ' has-risk' : '') + '">' +
      '<div class="pb-text"><b>AI 调整待确认' + (hasRisk ? ' · ⚠ 有风险' : '') + '</b><span>' + esc(p.summary || '') + '</span></div>' +
      '<div class="pb-actions">' +
        '<button class="btn-mini ghost" data-action="goto-chat">查看</button>' +
        '<button class="btn-mini primary" data-action="apply-plan">确认应用</button>' +
        '<button class="btn-mini ghost" data-action="cancel-plan">撤销</button>' +
      '</div>' +
    '</div>';
  }

  function emptyHTML() {
    var total = state.tasks.length;
    var allDone = total > 0 && state.tasks.every(function (t) { return t.done; });
    var title = total === 0 ? '还没有任务' : (allDone ? '全部任务已完成' : '当前没有可排的任务');
    var desc = total === 0
      ? '在上方输入或粘贴待办，选好重要程度后点「生成排程」，会按重要程度把任务排进可用空档；也可以去「AI 对话」直接说情况。'
      : '已完成的任务不再占用时段，新增待办后会自动排入空档。';
    return '<div class="empty">' +
      '<div class="empty-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg></div>' +
      '<div class="empty-title">' + title + '</div>' +
      '<div class="empty-desc">' + desc + '</div>' +
      (total === 0 ? '<button class="btn-ghost" data-action="fill-example">填入示例：' + esc(EXAMPLE_INPUT) + '</button>' : '') +
    '</div>';
  }

  function trowHTML(row, aff, riskMap) {
    var timeCol = '<div class="trow-time"><span class="t-start">' + fmtMin(row.startMin) + '</span><span class="t-end">' + fmtMin(row.endMin) + '</span></div>';
    if (row.type === 'task') {
      var cls = row.overdue ? 'urgent' : (row.importance === 'high' ? 'deep' : row.importance === 'medium' ? 'regular' : 'frag');
      var tag = aff[row.taskId];
      var risk = riskMap ? riskMap[row.taskId] : null;
      var focusing = !!(state.focus && state.focus.taskId === row.taskId && !row.done);
      var ddlHtml = '';
      if (row.deadline) {
        var dlMs = Date.parse(row.deadline);
        var dlRisk = !!(risk && /deadline|overdue/.test(risk.code));
        var ddlCls = '';
        if (dlRisk || (isFinite(dlMs) && dlMs < Date.now())) ddlCls = ' over';
        else if (isFinite(dlMs) && dlMs - Date.now() <= 36 * 3600 * 1000) ddlCls = ' soon';
        ddlHtml = '<button class="ddl-chip' + ddlCls + '" data-action="edit-task" data-task="' + esc(row.taskId) + '" title="截止时间（点击修改）' + (risk ? '：' + esc(risk.message) : '') + '">' +
          (dlRisk ? '⚠ ' : '') + '截止 ' + esc(fmtDeadline(row.deadline)) + '</button>';
      }
      var draggable = !row.done && !state.pendingPlan;
      return '<div class="trow ' + cls + (row.done ? ' done' : '') + (tag ? ' affected' : '') + (risk ? ' has-risk' : '') +
        (draggable ? ' draggable-task' : '') + '" data-task-id="' + esc(row.taskId) + '" data-start-min="' + row.startMin + '" data-end-min="' + row.endMin + '">' +
        (draggable ? '<span class="task-drag" title="按住拖动改期（拖到目标时段松手，可跨天；有风险会先预览）">' + DRAG_SVG + '</span>' : '') +
        timeCol +
        '<div class="trow-main">' +
          '<div class="trow-top">' +
            '<span class="trow-title">' + esc(row.title) + '</span>' +
            (tag ? '<span class="tag tag-aff">' + esc(tag) + '</span>' : '') +
            (row.locked ? '<span class="tag tag-lock">固定</span>' : '') +
            (row.repeat ? '<span class="tag tag-weekly" title="重复任务：每天 / 每周固定同一时段">' + (row.repeat.freq === 'daily' ? '每天' : '每周' + (row.repeat.weekdays || []).map(function (w) { return WEEK[w].replace(/^周/, ''); }).join('、')) + '</span>' : '') +
            (focusing ? '<span class="tag tag-focus">专注中</span>' : '') +
            (row.doneMin > 0 ? '<button class="prog-chip" data-action="unfinished-open" data-task="' + esc(row.taskId) + '" title="已记录完成 ' + esc(fmtDur(row.doneMin)) + '（原计划 ' + esc(fmtDur(Number((findTask(row.taskId) || {}).estMin) || 0)) + '）· 点击更新进度或安排下次继续">剩 ' + esc(fmtDur(Math.max(5, (Number((findTask(row.taskId) || {}).estMin) || 0) - row.doneMin))) + '</button>' : '') +
            '<button class="imp-badge clickable ' + row.importance + '" data-action="cycle-imp" data-task="' + esc(row.taskId) + '" title="点击切换重要程度并重排">' + IMP_LABEL[row.importance] + '</button>' +
            (!row.done ? '<button class="task-delay" data-action="task-delay" data-task="' + esc(row.taskId) + '" title="手动延后（超过截止或排程不合理时会提醒）">' + DELAY_SVG + '</button>' : '') +
            (!row.done ? '<button class="task-focus' + (focusing ? ' active' : '') + '" data-action="start-focus" data-task="' + esc(row.taskId) + '" title="开始专注计时（窗口收起为悬浮卡片并显示倒计时）">' + CLOCK_SVG + '</button>' : '') +
            '<button class="task-edit" data-action="edit-task" data-task="' + esc(row.taskId) + '" title="编辑任务（标题 / 重要度 / 时长 / 截止 / 固定时段 / 删除）">' + EDIT_SVG + '</button>' +
            '<button class="done-check' + (row.done ? ' checked' : '') + '" data-action="toggle-done" data-task="' + esc(row.taskId) + '" title="' + (row.done ? '取消完成' : '标记完成') + '">' + (row.done ? '&#10003;' : '') + '</button>' +
          '</div>' +
          '<div class="trow-reason">' + ddlHtml + esc(row.reason || '') + '</div>' +
        '</div>' +
      '</div>';
    }
    if (row.type === 'event') {
      var evTag = row.repeat === 'weekly'
        ? '<span class="tag tag-weekly" title="每周重复的固定日程（由截图识别或对话加入），会占用这些星期的同一时段">每周' + (row.weekdays || []).map(function (w) { return WEEK[w].replace(/^周/, ''); }).join('、') + '</span>'
        : '<span class="tag tag-fixed">固定日程</span>';
      return '<div class="trow event' + (row.repeat === 'weekly' ? ' weekly' : '') + '" data-start-min="' + row.startMin + '" data-end-min="' + row.endMin + '">' + timeCol +
        '<div class="trow-main"><div class="trow-top"><span class="trow-title">' + esc(row.title) + '</span>' + evTag +
        slotDelHTML(row, 'event') + '</div></div>' +
      '</div>';
    }
    if (row.type === 'rest') {
      return '<div class="trow rest">' +
        '<div class="trow-time"><span class="t-start">休息</span></div>' +
        '<div class="trow-main"><div class="trow-top"><span class="trow-title">' + esc(row.title) + '</span><span class="tag tag-rest">周末不排程</span></div>' +
        '<div class="trow-reason">' + esc(row.reason) + '</div></div>' +
      '</div>';
    }
    if (row.type === 'focus') {
      return '<div class="trow focus" data-start-min="' + row.startMin + '" data-end-min="' + row.endMin + '">' + timeCol +
        '<div class="trow-main"><div class="trow-top"><span class="trow-title">' + esc(row.title) + '</span><span class="tag tag-focus">专注时段</span>' +
        slotDelHTML(row, 'event') + '</div>' +
        '<div class="trow-reason">该时段不排任务</div></div>' +
      '</div>';
    }
    if (row.type === 'extra') {
      return '<div class="trow extra" data-start-min="' + row.startMin + '" data-end-min="' + row.endMin + '">' + timeCol +
        '<div class="trow-main"><div class="trow-top"><span class="trow-title">' + esc(row.title) + '</span><span class="tag tag-extra">延长可用</span>' +
        slotDelHTML(row, 'extra') + '</div>' +
        '<div class="trow-reason">' + esc(row.reason || '') + '</div></div>' +
      '</div>';
    }
    return '<div class="trow block" data-start-min="' + row.startMin + '" data-end-min="' + row.endMin + '">' + timeCol +
      '<div class="trow-main"><div class="trow-top"><span class="trow-title">' + esc(row.title) + '</span><span class="tag tag-fixed">空出</span>' +
      slotDelHTML(row, 'block') + '</div>' +
      '<div class="trow-reason">该时段不排任务</div></div>' +
    '</div>';
  }
  function slotDelHTML(row, kind) {
    if (!row.refId || state.pendingPlan) return '';
    var what = kind === 'extra'
      ? '延长可用时段（恢复原作息）'
      : (kind === 'block' ? '空出时段' : (row.type === 'focus' ? '专注时段' : (row.repeat === 'weekly' ? '每周固定日程（所有重复日期）' : '固定日程')));
    return '<button class="slot-del" data-action="remove-slot" data-kind="' + kind + '" data-id="' + esc(row.refId) + '" title="移除该' + what + '并重排">&times;</button>';
  }

  function timelineHTML() {
    var ctx = displayContext();
    var model = buildTimelineModel();
    var aff = affectedTags();
    var health = Health.analyze(ctx.schedule || { placements: {}, unplaced: [] }, state.tasks, schedulerSettings(), ctx.events, ctx.blocks, Date.now());
    var riskByTask = {};
    health.issues.forEach(function (it) { if (it.taskId && !riskByTask[it.taskId]) riskByTask[it.taskId] = it; });
    var activeTasks = state.tasks.filter(function (t) { return !t.done; });
    var doneCount = state.tasks.length - activeTasks.length;
    var remainMin = activeTasks.reduce(function (s, t) { return s + Scheduler.remainingOf(t); }, 0);
    var extraDays = {};
    (state.dayExtras || []).forEach(function (x) { if (x && x.date) extraDays[x.date] = true; });

    var tlTitle = '时间轴';
    if (model.length) {
      var diff = dayDiffOfKey(model[0].key);
      tlTitle = diff === 0 ? '今日时间轴' : diff === 1 ? '明日时间轴' : '排程时间轴';
    }

    var html = '<section class="timeline">';
    html += '<div class="section-head"><h2>' + tlTitle + '</h2><span class="sec-sub">高优占精力高峰 ' + esc(state.settings.peakStart) + '–' + esc(state.settings.peakEnd) +
      (state.settings.skipWeekends ? ' · 周末不排程' : '') + '</span></div>';

    var hasRows = model.some(function (d) { return d.rows.some(function (r) { return r.type !== 'rest'; }); });
    if (!hasRows) {
      html += emptyHTML();
    } else {
      model.forEach(function (day) {
        var taskRows = day.rows.filter(function (r) { return r.type === 'task'; });
        var sumMin = taskRows.reduce(function (s, r) { return s + (r.endMin - r.startMin); }, 0);
        var meta = taskRows.length ? (taskRows.length + ' 项 · 约 ' + fmtDur(sumMin)) : (day.skipped ? '周末不排程' : '固定安排');
        var dayBudget = day.isToday ? todayBudgetMin() : 0;
        if (dayBudget > 0) meta += ' · 今日上限 ' + fmtDur(dayBudget);
        if (extraDays[day.key]) meta += ' · 延长可用';
        html += '<div class="day-group' + (day.skipped ? ' weekend-skip' : '') + (day.isToday ? ' is-today' : '') + '" data-date="' + esc(day.key) + '"><div class="day-head"><span class="day-label">' + esc(day.heading) + '</span><span class="day-meta">' + esc(meta) + '</span></div>';
        day.rows.forEach(function (row) { html += trowHTML(row, aff, riskByTask); });
        html += '</div>';
      });
    }

    // 统一风险 / 提醒面板：截止排不下、超期、与固定日程冲突、当天过满等
    if (health.issues.length) {
      var dangerN = health.counts.danger;
      var warnN = health.counts.warn;
      html += '<div class="overload' + (dangerN ? '' : ' soft') + '">' +
        '<div class="overload-title"><span class="warn-dot">!</span>' +
        (dangerN ? ('排程风险 ' + health.issues.length + ' 项' + (warnN ? '（其中 ' + dangerN + ' 项较严重）' : '')) : ('排程提醒 ' + health.issues.length + ' 项')) +
        '</div>';
      health.issues.forEach(function (it) {
        var tk = it.taskId ? findTask(it.taskId) : null;
        var acts = '';
        if (tk && !tk.done) {
          acts = '<span class="ov-acts">' +
            '<button class="risk-act" data-action="edit-task" data-task="' + esc(tk.id) + '" title="编辑任务（调整截止 / 重要度 / 时长 / 固定时段）">编辑</button>' +
            '<button class="risk-act" data-action="task-delay" data-task="' + esc(tk.id) + '" title="手动延后该任务">延后</button>' +
          '</span>';
        }
        html += '<div class="overload-item ' + esc(it.level) + '" data-code="' + esc(it.code) + '">' +
          '<span class="ov-msg">· ' + esc(it.message) + '</span>' + acts + '</div>';
      });
      html += '</div>';
    }

    if (state.tasks.length) {
      html += '<div class="tl-stats"><span>已完成 ' + doneCount + ' / ' + state.tasks.length + '</span><span>' +
        (activeTasks.length ? '待办预计还需 ' + fmtDur(remainMin) : '全部完成') + '</span></div>';
    }
    html += '</section>';
    return html;
  }

  function renderMainHTML() {
    var html = '<div class="view view-main">';
    html += inputCardHTML();
    if (state.ui.image && state.ui.image.phase !== 'idle') html += imageCardHTML();
    if (state.ui.showParse && state.ui.parsed && state.ui.parsed.length) html += parseCardHTML();
    if (state.pendingPlan) html += pendingBannerHTML();
    html += unfinishedAskBannerHTML();
    html += timelineHTML();
    html += '<div class="foot-hint">拖动任务左侧 ⋮⋮ 可改期（跨天、先预览提醒）· 点重要度角标可改等级 · Ctrl+Alt+T 召回 / 展开</div>';
    html += '</div>';
    return html;
  }

  /* ---------------- 视图：整体行程总览 ---------------- */
  function overviewModel() {
    var ctx = displayContext();
    return Overview.build({
      schedule: ctx.schedule || { placements: {}, unplaced: [] },
      tasks: state.tasks,
      events: ctx.events || [],
      blocks: ctx.blocks || [],
      dayExtras: state.dayExtras || [],
      settings: schedulerSettings(),
      nowMs: Date.now()
    });
  }
  function overviewDayOpen(key) {
    var map = state.ui.ovOpen || {};
    if (Object.prototype.hasOwnProperty.call(map, key)) return !!map[key];
    if (state.ui.ovOpenAll === true) return true;
    if (state.ui.ovOpenAll === false) return false;
    return key === todayKey();
  }
  function ovShortDate(key) {
    var d = Scheduler.keyToDate(key);
    return (d.getMonth() + 1) + '/' + d.getDate();
  }
  function overviewBarHTML(rows, bar, hours) {
    var span = Math.max(1, bar.end - bar.start);
    function pct(min) { return Math.max(0, Math.min(100, (min - bar.start) / span * 100)); }
    var html = '<span class="ov-bar" aria-hidden="true">';
    // 工作时段浅底 + 午休（更浅）作为参照
    var ws = Math.max(bar.start, hours.workStart), we = Math.min(bar.end, hours.workEnd);
    if (we > ws) html += '<i class="ov-band work" style="left:' + pct(ws).toFixed(2) + '%;width:' + Math.max(0, pct(we) - pct(ws)).toFixed(2) + '%"></i>';
    var ls = Math.max(bar.start, hours.lunchStart), le = Math.min(bar.end, hours.lunchEnd);
    if (le > ls) html += '<i class="ov-band lunch" style="left:' + pct(ls).toFixed(2) + '%;width:' + Math.max(0, pct(le) - pct(ls)).toFixed(2) + '%"></i>';
    rows.forEach(function (r) {
      if (typeof r.startMin !== 'number' || typeof r.endMin !== 'number') return;
      var l = pct(r.startMin), rr = pct(r.endMin);
      var w = Math.max(rr - l, 1.5);
      if (l + w > 100) w = Math.max(0.8, 100 - l);
      var cls = r.type === 'task'
        ? ('task ' + (r.importance || 'medium') + (r.overdue ? ' over' : ''))
        : r.type;
      var tip = r.title + ' ' + fmtMin(r.startMin) + '–' + fmtMin(r.endMin);
      html += '<i class="ov-blk ' + cls + '" style="left:' + l.toFixed(2) + '%;width:' + w.toFixed(2) + '%" title="' + esc(tip) + '"></i>';
    });
    html += '</span>';
    return html;
  }
  function ovRowHTML(r, riskByTask) {
    var time = '<span class="ov-row-time">' + fmtMin(r.startMin) + '–' + fmtMin(r.endMin) + '</span>';
    if (r.type === 'task') {
      var cls = r.overdue ? 'urgent' : (r.importance === 'high' ? 'deep' : r.importance === 'medium' ? 'regular' : 'frag');
      var tags = '';
      var risks = (riskByTask && riskByTask[r.taskId]) || r.risks || [];
      if (risks.length) {
        var lv = risks.some(function (x) { return x.level === 'danger'; }) ? 'danger' : 'warn';
        tags += '<span class="ov-tag ' + lv + '" title="' + esc(risks.map(function (x) { return x.message || x.code; }).join('；')) + '">' + (lv === 'danger' ? '⚠ 风险' : '提醒') + '</span>';
      }
      if (r.deadline) {
        var dlMs = Date.parse(r.deadline);
        var late = isFinite(dlMs) && dlMs < Date.now();
        tags += '<span class="ov-tag ddl' + (late ? ' over' : '') + '" title="截止时间">' + esc(fmtDeadline(r.deadline)) + '</span>';
      }
      if (r.locked) tags += '<span class="ov-tag">固定</span>';
      if (r.doneMin > 0) tags += '<span class="ov-tag prog">剩 ' + esc(fmtDurChip(Math.max(5, (r.estMin || 0) - r.doneMin))) + '</span>';
      return '<div class="ov-row task ' + cls + '" data-action="edit-task" data-task="' + esc(r.taskId) + '" title="点击编辑该任务（标题 / 重要度 / 时长 / 截止）">' +
        time + '<span class="ov-dot"></span><span class="ov-row-title">' + esc(r.title) + '</span>' + tags + '</div>';
    }
    var kind = r.type === 'event' ? (r.repeat === 'weekly' ? '每周' : '日程')
      : (r.type === 'focus' ? '专注' : (r.type === 'block' ? '空出' : '延长'));
    return '<div class="ov-row ' + esc(r.type) + '" title="' + esc(r.title + ' ' + fmtMin(r.startMin) + '–' + fmtMin(r.endMin)) + '">' +
      time + '<span class="ov-dot"></span><span class="ov-row-title">' + esc(r.title) + '</span><span class="ov-tag fixed">' + kind + '</span></div>';
  }
  function overviewHTML() {
    var model = overviewModel();
    var stats = model.stats;
    var html = '<div class="view view-overview">';
    if (!model.days.length && !model.unplaced.length) {
      html += '<div class="empty">' +
        '<div class="empty-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="3"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg></div>' +
        '<div class="empty-title">还没有可展示的行程</div>' +
        '<div class="empty-desc">在「排程」页添加待办或固定日程后，这里会按周汇总从今天开始每一天的安排：每天一条迷你时间条，点开可看当天明细。</div>' +
        '</div></div>';
      return html;
    }

    // 顶部汇总
    var rangeLabel = stats.rangeStart === stats.rangeEnd
      ? ovShortDate(stats.rangeStart)
      : (ovShortDate(stats.rangeStart) + ' – ' + ovShortDate(stats.rangeEnd));
    html += '<section class="card ov-sum">';
    if (state.pendingPlan) {
      html += '<div class="ov-pending">当前预览的是<b>待确认方案</b>（尚未生效）<button class="ov-link" data-action="goto-chat">去对话确认 →</button></div>';
    }
    html += '<div class="ov-kpis">' +
      '<div class="ov-kpi"><b>' + stats.activeTasks + '</b><span>待办</span></div>' +
      '<div class="ov-kpi"><b>' + esc(stats.remainMin > 0 ? fmtDurChip(stats.remainMin) : '0分') + '</b><span>还需</span></div>' +
      '<div class="ov-kpi"><b>' + stats.plannedCount + '</b><span>已排入</span></div>' +
      '<div class="ov-kpi' + (stats.unplacedCount ? ' bad' : '') + '"><b>' + stats.unplacedCount + '</b><span>未排入</span></div>' +
    '</div>';
    html += '<div class="ov-sum-sub"><span>' + esc(rangeLabel) + ' · 共 ' + model.days.length + ' 天</span>' +
      (stats.riskTotal
        ? '<span class="ov-risk ' + (stats.riskDanger ? 'danger' : 'warn') + '">风险 ' + stats.riskTotal + ' 项</span>'
        : '<span class="ov-risk ok">无风险</span>') +
    '</div></section>';

    // 未排入的待办
    if (model.unplaced.length) {
      html += '<section class="ov-unplaced"><div class="ov-unplaced-head">未能排入的待办（' + model.unplaced.length + '）</div>';
      model.unplaced.forEach(function (u) {
        html += '<div class="ov-unp ' + (u.level === 'danger' ? 'danger' : 'warn') + '">' +
          '<div class="ov-unp-main"><b>' + esc(u.title) + '</b><span>' + esc(u.message || '') + '</span></div>' +
          '<button class="risk-act" data-action="edit-task" data-task="' + esc(u.taskId) + '">调整</button>' +
        '</div>';
      });
      html += '</section>';
    }

    var allOpen = model.days.length > 0 && model.days.every(function (d) { return overviewDayOpen(d.key); });
    html += '<div class="section-head ov-head"><h2>整体行程</h2>' +
      '<button class="ov-link" data-action="overview-all">' + (allOpen ? '全部收起' : '全部展开') + '</button></div>';

    // 按周分组
    var weeks = [];
    model.days.forEach(function (d) {
      var w = weeks.length ? weeks[weeks.length - 1] : null;
      if (!w || w.weekStartKey !== d.weekStartKey) {
        w = { weekStartKey: d.weekStartKey, weekEndKey: d.weekEndKey, days: [] };
        weeks.push(w);
      }
      w.days.push(d);
    });
    var riskByTask = {};
    model.days.forEach(function (d) {
      (d.risks || []).forEach(function (it) {
        if (it.taskId) (riskByTask[it.taskId] = riskByTask[it.taskId] || []).push(it);
      });
    });
    var todayWeek = model.weekStartKey;
    var nextWeek = Scheduler.dateKey(Scheduler.addDays(Scheduler.keyToDate(todayWeek), 7));
    weeks.forEach(function (w) {
      var wl = w.weekStartKey === todayWeek ? '本周' : (w.weekStartKey === nextWeek ? '下周' : '');
      html += '<div class="ov-week"><div class="ov-week-head"><b>' + (wl || '那一周') + '</b><span>' +
        esc(ovShortDate(w.weekStartKey) + ' – ' + ovShortDate(w.weekEndKey)) + '</span></div>';
      w.days.forEach(function (d) {
        var open = overviewDayOpen(d.key);
        var meta = d.taskCount
          ? (d.taskCount + ' 项 · ' + fmtDurChip(d.sumMin))
          : (d.isEmpty ? (d.skipped ? '周末不排程' : '空闲') : '仅固定安排');
        html += '<div class="ov-day' + (d.isToday ? ' is-today' : '') + (d.isEmpty ? ' is-empty' : '') +
          (d.riskLevel ? ' risk-' + d.riskLevel : '') + '" data-date="' + esc(d.key) + '">' +
          '<button class="ov-day-head" data-action="overview-toggle" data-date="' + esc(d.key) + '" aria-expanded="' + (open ? 'true' : 'false') + '" title="点击' + (open ? '收起' : '展开') + '当天明细">' +
            '<span class="ov-date"><b>' + esc(d.rel || d.dowLabel) + '</b><i>' + esc(d.short + (d.rel ? ' ' + d.dowLabel : '')) + '</i></span>' +
            overviewBarHTML(d.rows, model.bar, model.hours) +
            '<span class="ov-meta">' + (d.riskLevel ? '<em class="ov-flag ' + d.riskLevel + '">!</em>' : '') + esc(meta) + '</span>' +
            '<span class="ov-chev' + (open ? ' on' : '') + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg></span>' +
          '</button>';
        if (open) {
          html += '<div class="ov-day-body">';
          if (d.isEmpty) {
            html += '<div class="ov-none">' + (d.skipped ? '周末不排程（周六、周日不安排任务，待办自动顺延）' : '当天没有安排，可以用来处理待办或休息') + '</div>';
          } else {
            d.rows.forEach(function (r) { html += ovRowHTML(r, riskByTask); });
            (d.risks || []).forEach(function (it) {
              html += '<div class="ov-day-risk ' + esc(it.level || 'warn') + '">· ' + esc(it.message || '') + '</div>';
            });
          }
          html += '<button class="ov-goto" data-action="goto-day" data-date="' + esc(d.key) + '">在「排程」时间轴中查看 ' + esc(d.rel || d.short) + ' →</button>';
          html += '</div>';
        }
        html += '</div>';
      });
      html += '</div>';
    });
    if (model.beyond) {
      html += '<div class="ov-beyond">另有 ' + model.beyond.count + ' 天更晚的安排（最晚 ' + esc(ovShortDate(model.beyond.lastKey)) + '），可在「排程」时间轴或对话里查看。</div>';
    }
    html += '<div class="tl-stats"><span>点某天展开当天明细 · 点任务可直接编辑</span><span>共 ' + stats.activeTasks + ' 项待办</span></div>';
    html += '</div>';
    return html;
  }
  function gotoOverviewDay(key) {
    if (!key) return;
    state.ui.view = 'main';
    render();
    setTimeout(function () {
      var groups = document.querySelectorAll('#viewRoot .day-group[data-date]');
      for (var i = 0; i < groups.length; i++) {
        if (groups[i].dataset.date !== key) continue;
        var g = groups[i];
        try { g.scrollIntoView({ block: 'start' }); } catch (e) { try { g.scrollIntoView(); } catch (e2) { /* ignore */ } }
        var head = g.querySelector('.day-head') || g;
        head.classList.remove('flash');
        void head.offsetWidth;
        head.classList.add('flash');
        setTimeout(function () { head.classList.remove('flash'); }, 1900);
        break;
      }
    }, 30);
  }

  /* ---------------- 视图：AI 对话 ---------------- */
  function placementLabel(p) {
    return p ? (p.dayLabel + ' ' + p.timeRange) : '';
  }
  function planCardHTML(m) {
    var plan = m.plan;
    var status = m.planStatus || 'pending';
    var taskMap = {};
    ((plan.state && plan.state.tasks) || []).forEach(function (t) { if (t && t.id) taskMap[t.id] = t; });
    var rows = '';
    // 截图/对话加入的固定日程（每周重复或一次性）单独列出
    if (plan.addedEvents && plan.addedEvents.length) {
      rows += plan.addedEvents.slice(0, 6).map(function (ev) {
        var desc = ImageSchedule.describeItem({ repeat: !!ev.repeat, weekdays: ev.weekdays || [], startMin: ev.startMin, endMin: ev.endMin, date: ev.date || '' });
        return '<div class="change-row">' +
          '<span class="chg-kind added">日程</span>' +
          '<div class="chg-body"><div class="chg-title">' + esc(ev.title) + '</div><div class="chg-times">' + esc(desc) +
            (ev.from ? '<span class="chg-src" title="识别来源">' + esc(ev.from) + '</span>' : '') + '</div></div>' +
        '</div>';
      }).join('');
      if (plan.addedEvents.length > 6) rows += '<div class="plan-none">等共 ' + plan.addedEvents.length + ' 项固定日程</div>';
    }
    var chgRows = '';
    if (plan.changes && plan.changes.length) {
      chgRows = plan.changes.slice(0, 8).map(function (ch) {
        var kindLabel, kindClass, times;
        if (ch.kind === 'added') {
          kindLabel = '排入'; kindClass = 'added'; times = placementLabel(ch.to);
        } else if (ch.kind === 'removed') {
          kindLabel = '移出'; kindClass = 'removed'; times = placementLabel(ch.from) + '（原时段释放）';
        } else {
          var earlier = Date.parse(ch.to.start) < Date.parse(ch.from.start);
          kindLabel = earlier ? '提前' : '顺延'; kindClass = 'moved';
          times = placementLabel(ch.from) + ' → ' + placementLabel(ch.to);
        }
        // 变更行标注截止时间；顺延后晚于截止或已超期用红色提示
        var tk = taskMap[ch.taskId];
        var ddlHtml = '';
        if (tk && tk.deadline) {
          var dlMs = Date.parse(tk.deadline);
          var toEnd = ch.to ? Date.parse(ch.to.end) : NaN;
          var late = isFinite(dlMs) && ((isFinite(toEnd) && toEnd > dlMs + 60000) || dlMs < Date.now());
          ddlHtml = ' <span class="chg-ddl' + (late ? ' over' : '') + '">' + (late ? '⚠ ' : '') + '截止 ' + esc(fmtDeadline(tk.deadline)) + '</span>';
        }
        return '<div class="change-row">' +
          '<span class="chg-kind ' + kindClass + '">' + kindLabel + '</span>' +
          '<div class="chg-body"><div class="chg-title">' + esc(ch.title) + '</div><div class="chg-times">' + esc(times) + ddlHtml + '</div></div>' +
        '</div>';
      }).join('');
      if (plan.changes.length > 8) chgRows += '<div class="plan-none">等共 ' + plan.changes.length + ' 项改动</div>';
    }
    if (chgRows) rows += chgRows;
    else if (rows) rows += '<div class="plan-none">现有任务时段不变，普通任务已避开这些时间</div>';
    else rows = '<div class="plan-none">本次没有需要移动的任务</div>';

    // 风险提醒：超截止 / 排不下 / 时段冲突 / 当天过满 / 已超期
    var risksHtml = '';
    if (plan.risks && plan.risks.length) {
      risksHtml = '<div class="plan-risks">' +
        '<div class="plan-risks-title">⚠ 风险提醒 ' + plan.risks.length + ' 项' + (status === 'pending' ? '（确认前请留意）' : '') + '</div>' +
        plan.risks.slice(0, 5).map(function (r) {
          return '<div class="plan-risk ' + esc(r.level) + '">· ' + esc(r.message) + '</div>';
        }).join('') +
        (plan.risks.length > 5 ? '<div class="plan-risk">…另有 ' + (plan.risks.length - 5) + ' 项</div>' : '') +
      '</div>';
    }

    var actions = '';
    if (status === 'pending' && state.pendingPlan && state.pendingPlan.messageId === m.id) {
      actions = '<button class="btn-mini primary" data-action="apply-plan">确认应用</button>' +
        '<button class="btn-mini ghost" data-action="cancel-plan">撤销</button>';
    } else if (status === 'applied') {
      var canUndo = state.undoStack.some(function (e) { return e.msgId === m.id; });
      actions = '<span class="plan-status-txt">已应用到时间轴</span>' +
        (canUndo ? '<button class="btn-mini ghost" data-action="undo">撤销</button>' : '');
    } else if (status === 'cancelled') {
      actions = '<span class="plan-status-txt">已撤销，未改动排程</span>';
    } else if (status === 'superseded') {
      actions = '<span class="plan-status-txt">已被新的调整替代</span>';
    } else if (status === 'undone') {
      actions = '<span class="plan-status-txt">已撤销，排程已恢复</span>';
    }

    return '<div class="plan-card ' + status + '">' +
      '<div class="plan-summary"><span class="p-dot"></span>' + esc(plan.summary || '') + '</div>' +
      '<div class="plan-changes">' + rows + '</div>' +
      risksHtml +
      (actions ? '<div class="plan-actions">' + actions + '</div>' : '') +
    '</div>';
  }
  function messageHTML(m) {
    if (m.role === 'user') {
      var imgs = Array.isArray(m.images) && m.images.length ? m.images : (m.image ? [m.image] : []);
      if (imgs.length) {
        return '<div class="msg user"><div class="bubble">' +
          '<div class="msg-imgs' + (imgs.length === 1 ? ' one' : '') + '">' + imgs.map(function (src, idx) {
            return '<img class="msg-img" src="' + esc(src) + '" alt="发送的截图 ' + (idx + 1) + '" title="图' + (idx + 1) + '">';
          }).join('') + '</div>' +
          '<span>' + esc(m.text || '') + '</span>' +
        '</div></div>';
      }
      return '<div class="msg user"><div class="bubble">' + esc(m.text) + '</div></div>';
    }
    if (m.pending) {
      return '<div class="msg ai"><div class="ai-avatar">AI</div><div class="ai-body">' +
        '<div class="bubble thinking"><span class="thinking-dots"><i></i><i></i><i></i></span>' + esc(m.text) + '</div>' +
      '</div></div>';
    }
    var srcTag = '';
    if (m.source === 'llm') {
      srcTag = '<div class="msg-src"><span class="msg-src-pill">' + esc((state.ui.llmConfig && state.ui.llmConfig.model) || 'DeepSeek') + '</span> 理解并排程</div>';
    } else if (m.source === 'rules' && state.settings.useLLM) {
      srcTag = '<div class="msg-src"><span class="msg-src-pill rule">本地规则</span></div>';
    }
    return '<div class="msg ai"><div class="ai-avatar">AI</div><div class="ai-body">' +
      '<div class="bubble">' + esc(m.text) + '</div>' + srcTag + (m.plan ? planCardHTML(m) : '') +
    '</div></div>';
  }
  function renderChatHTML() {
    var activeCount = state.tasks.filter(function (t) { return !t.done; }).length;
    var ctxText = '已接入 ' + activeCount + ' 项待办 · 可用 ' + state.settings.workStart + '–' + state.settings.workEnd;
    var msgs = state.messages.map(messageHTML).join('');
    var chips = CHIPS.map(function (c) {
      return '<button class="chip" data-action="chip" data-text="' + esc(c.text) + '" title="' + esc(c.text) + '">' + esc(c.label) + '</button>';
    }).join('');
    var attaches = state.ui.chatAttaches || [];
    var attachHtml = attaches.length
      ? '<div class="chat-attach">' +
          attaches.map(function (a, i) {
            return '<div class="chat-attach-item">' +
              '<span class="chat-attach-thumb-wrap"><img class="chat-attach-thumb" src="' + esc(a.thumbUrl || a.dataUrl || '') + '" alt="待发送截图 ' + (i + 1) + '"><span class="chat-attach-idx">图' + (i + 1) + '</span></span>' +
              '<input class="chat-attach-cap" type="text" data-idx="' + i + '" maxlength="90" autocomplete="off" spellcheck="false" value="' + esc(a.caption || '') + '" placeholder="图' + (i + 1) + ' 的说明（可选），如：这是每周课程表 / 作息时间表">' +
              '<button class="chat-attach-del" data-action="chat-image-remove" data-idx="' + i + '" title="移除图' + (i + 1) + '">&times;</button>' +
            '</div>';
          }).join('') +
          '<div class="chat-attach-foot"><span>已添加 ' + attaches.length + '/' + CHAT_MAX_IMAGES + ' 张 · 点图片按钮或拖入可继续添加 · 发送后先给出待确认方案，不会直接改动排程</span>' +
          '<button class="chat-attach-clear" data-action="chat-image-clear" title="清空全部截图">清空</button></div>' +
        '</div>'
      : '';
    var chatPlaceholder = attaches.length
      ? '补充说明或时间表（如：第1-2节 8:00–9:40；周一 8:00–9:40 高数），然后发送'
      : '说明情况，或添加多张截图：可一次加多张图，每张图还能写一句说明';
    return '<div class="chat-view">' +
      '<div class="chat-ctx"><span class="ctx-dot"></span>' + esc(ctxText) + '</div>' +
      '<div class="chat-msgs" id="chatMsgs">' + msgs + '</div>' +
      '<div class="chat-chips">' + chips + '</div>' +
      attachHtml +
      '<div class="chat-input-row">' +
        '<input id="chatInput" type="text" autocomplete="off" spellcheck="false" placeholder="' + esc(chatPlaceholder) + '" value="' + esc(state.ui.chatDraft || '') + '"' + (state.ui.chatBusy ? ' disabled' : '') + '>' +
        '<button class="chat-mic chat-img-pick" data-action="chat-image-pick" title="添加截图（可多选，最多 ' + CHAT_MAX_IMAGES + ' 张）：拖入或选择课程表、日程、作息时间表截图，发送后先给出待确认方案" aria-label="添加截图">' + IMAGE_SVG + '</button>' +
        '<button class="chat-mic" data-action="voice-chat-start" title="语音输入：说出你想怎么调整排程（本地离线识别）" aria-label="语音输入">' + MIC_SVG + '</button>' +
        '<button class="btn-primary' + (state.ui.chatBusy ? ' busy' : '') + '" data-action="chat-send"' + (state.ui.chatBusy ? ' disabled' : '') + '>' + (state.ui.chatBusy ? '思考中…' : '发送') + '</button>' +
      '</div>' +
    '</div>';
  }
  function scrollChatBottom() {
    var el = document.getElementById('chatMsgs');
    if (el) el.scrollTop = el.scrollHeight;
  }

  /* ---------------- 语音录入与音频导入 ---------------- */
  var voiceCtl = null;
  var voiceStatusCache = null;
  var voiceFileJob = null; // 音频文件识别任务：{ cancelled: boolean }

  function voiceSupported() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }
  function voiceCardHint() {
    var st = state.ui.voice.status;
    if (!st) return '正在检查语音引擎状态…';
    if (st.available) return '识别引擎：<b>已就绪</b>（离线 Vosk 中文模型）。麦克风或音频文件均可识别。';
    return '<span class="voice-err">识别引擎不可用：' + esc(st.error || '未找到离线语音模型') + '</span>';
  }
  function voiceTimerText(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    return pad2(Math.floor(sec / 60)) + ':' + pad2(sec % 60);
  }
  function voiceFmtDuration(sec) {
    sec = Math.max(0, Number(sec) || 0);
    if (sec < 60) return (Math.round(sec * 10) / 10) + ' 秒';
    var m = Math.floor(sec / 60), s = Math.round(sec % 60);
    return m + ' 分 ' + pad2(s) + ' 秒';
  }
  function ensureVoiceCtl() {
    if (voiceCtl) return voiceCtl;
    voiceCtl = new window.VoiceCtl({
      start: function (info) {
        state.ui.voice.error = '';
        state.ui.voice.hint = info && info.recognizer === 'webkit' ? '离线引擎不可用，已切换为浏览器语音识别' : '';
        updateVoiceOverlay();
      },
      text: function () {
        state.ui.voice.hint = '';
        updateVoiceOverlay();
      },
      level: function (lv) {
        var wave = document.getElementById('voiceWave');
        if (wave) wave.style.setProperty('--lv', String(Math.max(0.15, lv)));
      },
      tick: function (t) {
        if (state.ui.voice.phase !== 'live' || state.ui.voice.source !== 'mic') return;
        var el = document.getElementById('voiceTimer');
        if (el) el.textContent = voiceTimerText(t.elapsed);
      },
      error: function (msg) {
        state.ui.voice.error = msg || '';
        if (msg) state.ui.voice.hint = msg;
        updateVoiceOverlay();
        if (msg) toast(msg);
      },
      autostop: function () {
        // 静音端点自动结束：仅麦克风实时录音、且仍处于聆听态时触发（文件识别不走这里）
        if (state.ui.voice.phase !== 'live' || state.ui.voice.source !== 'mic') return;
        if (!voiceCtl || voiceCtl.state !== 'recording') return;
        toast('检测到停顿，已自动结束录音');
        stopVoiceRecording();
      },
      state: function () {
        updateVoiceOverlay();
      }
    });
    // 供冒烟脚本/调试查看录音器状态（不影响业务逻辑）
    window.__voiceCtl = voiceCtl;
    return voiceCtl;
  }
  /** 浮层实时字幕的占位提示（按来源与上下文切换） */
  function voicePlaceholderText() {
    var v = state.ui.voice;
    if (v.source === 'file') return '正在识别音频中的语音内容…';
    return v.context === 'chat'
      ? '请说出你的调整需求，例如：明天下午两点到四点空出来别排任务'
      : '请说话，例如：明天下午两点到四点空出来别排任务';
  }
  /** 核对态：根据文本框当前内容刷新标题、提示、来源信息与「还原」按钮 */
  function refreshVoiceReviewState() {
    var v = state.ui.voice;
    var editEl = document.getElementById('voiceEdit');
    var val = editEl ? editEl.value : '';
    var trimmed = val.trim();
    var stEl = document.getElementById('voiceState');
    if (stEl) {
      if (v.recError) stEl.textContent = '识别失败 · 可重新' + (v.source === 'file' ? '选择音频' : '录音');
      else if (!trimmed) stEl.textContent = '未识别到内容 · 可手动输入';
      else stEl.textContent = v.source === 'file' ? '音频识别完成 · 可修改' : '识别完成 · 可修改';
    }
    var hintEl = document.getElementById('voiceHint2');
    if (hintEl) {
      if (v.recError) {
        hintEl.textContent = '识别失败：' + v.recError + '。可以点「重新' + (v.source === 'file' ? '选择音频' : '录音') + '」再试一次，或直接在文本框中输入内容后按 Ctrl+Enter 确认。';
      } else if (!trimmed) {
        hintEl.textContent = '没有识别到有效内容。可以重新' + (v.source === 'file' ? '选择音频' : '录音') + '，或直接在文本框中输入要记录的内容（Ctrl+Enter 确认，Esc 放弃）。';
      } else if (v.context === 'chat') {
        hintEl.textContent = '可直接修改识别文本；确认后会发送给 AI 排程对话继续处理（Ctrl+Enter 确认，Esc 放弃）。';
      } else {
        hintEl.textContent = '可直接修改识别文本；确认后按内容自动处理：调整排程 → 生成 AI 差异方案待确认，其他待办 → 生成解析确认卡（Ctrl+Enter 确认，Esc 放弃）。';
      }
    }
    var metaEl = document.getElementById('voiceMeta');
    if (metaEl) {
      var parts = [];
      parts.push(v.source === 'file' ? ('音频：' + (v.fileName || '未命名')) : '麦克风录音');
      if (v.durationSec) parts.push('时长 ' + voiceFmtDuration(v.durationSec));
      if (val !== v.baseline) parts.push('已手动修改');
      else if (trimmed && v.autoFix) parts.push('已自动整理口语表达');
      metaEl.textContent = parts.join(' · ');
    }
    var restore = document.getElementById('voiceRestore');
    if (restore) restore.hidden = !(!!v.baseline && val !== v.baseline);
    var polishBtn = document.getElementById('voicePolishBtn');
    if (polishBtn) {
      var canPolish = !!state.settings.useLLM && !v.recError;
      polishBtn.hidden = !canPolish;
      polishBtn.disabled = !!state.ui.voicePolishBusy || !trimmed;
      polishBtn.textContent = state.ui.voicePolishBusy ? '整理中…' : 'AI 整理';
      polishBtn.title = state.ui.voicePolishBusy ? '正在用大模型整理文本…' : '用大模型修正同音错别字、补全标点（保留日期/时间/任务名，可还原识别结果）';
    }
    var confirmBtn = document.getElementById('voiceConfirmBtn');
    if (confirmBtn) {
      var toChat = v.context === 'chat';
      confirmBtn.textContent = toChat ? '确认并发送' : '确认使用';
      confirmBtn.title = toChat ? '使用修改后的文本并发送给 AI 排程对话（Ctrl+Enter）' : '使用修改后的文本（Ctrl+Enter）';
      confirmBtn.classList.toggle('is-empty', !trimmed);
    }
  }
  function updateVoiceOverlay() {
    var ov = document.getElementById('voiceOverlay');
    if (!ov) return;
    var v = state.ui.voice;
    if (v.phase === 'idle') { ov.hidden = true; return; }
    ov.hidden = false;
    ov.dataset.phase = v.phase;
    ov.dataset.source = v.source;

    var liveEl = document.getElementById('voiceLive');
    var reviewEl = document.getElementById('voiceReview');
    if (liveEl) liveEl.hidden = v.phase !== 'live';
    if (reviewEl) reviewEl.hidden = v.phase !== 'review';

    var processing = !!(voiceCtl && voiceCtl.state === 'processing');
    var stopBtn = document.getElementById('voiceStopBtn');
    var confirmBtn = document.getElementById('voiceConfirmBtn');
    var rerecordBtn = document.getElementById('voiceRerecordBtn');
    var repickBtn = document.getElementById('voiceRepickBtn');
    var cancelBtn = document.getElementById('voiceCancelBtn');
    if (stopBtn) {
      stopBtn.hidden = !(v.phase === 'live' && v.source === 'mic');
      stopBtn.disabled = processing;
      stopBtn.textContent = processing ? '识别中…' : '完成';
    }
    if (confirmBtn) confirmBtn.hidden = v.phase !== 'review';
    if (rerecordBtn) rerecordBtn.hidden = !(v.phase === 'review' && v.source === 'mic');
    if (repickBtn) repickBtn.hidden = !(v.phase === 'review' && v.source === 'file');
    if (cancelBtn) {
      cancelBtn.textContent = v.phase === 'review' ? '放弃' : '取消';
      cancelBtn.title = v.phase === 'review' ? '放弃本次识别结果（Esc）' : '取消本次录音（Esc）';
    }

    var stEl = document.getElementById('voiceState');
    if (stEl && v.phase === 'live') {
      if (v.source === 'file') stEl.textContent = '正在识别音频…';
      else if (voiceCtl && voiceCtl.state === 'starting') stEl.textContent = '正在准备…';
      else if (processing) stEl.textContent = '正在识别…';
      else stEl.textContent = '正在聆听…';
    }

    var timerEl = document.getElementById('voiceTimer');
    if (timerEl) {
      if (v.phase === 'review') timerEl.textContent = voiceTimerText(v.durationSec);
      else if (v.source === 'file') timerEl.textContent = Math.round((Number(v.progress) || 0) * 100) + '%';
    }

    // 声波（麦克风）/ 进度条（音频文件）
    var waveEl = document.getElementById('voiceWave');
    var progEl = document.getElementById('voiceProgress');
    var barEl = document.getElementById('voiceProgressBar');
    var fileLive = v.phase === 'live' && v.source === 'file';
    if (waveEl) waveEl.hidden = fileLive || v.phase !== 'live';
    if (progEl) progEl.hidden = !fileLive;
    if (barEl) barEl.style.width = Math.round((Number(v.progress) || 0) * 100) + '%';

    // 实时字幕：已确认文本（实色）+ 正在识别的临时文本（浅色）
    var caption = document.getElementById('voiceText');
    if (caption) {
      var finalTxt = '', partTxt = '';
      if (v.phase === 'live' && voiceCtl) {
        finalTxt = String(voiceCtl.finalText || '');
        partTxt = String(voiceCtl.partialText || '');
        if (finalTxt && partTxt.indexOf(finalTxt) === 0) partTxt = partTxt.slice(finalTxt.length).trim();
      }
      var phEl = document.getElementById('voicePlaceholder');
      var fnEl = document.getElementById('voiceFinal');
      var ptEl = document.getElementById('voicePartial');
      if (phEl) { phEl.textContent = voicePlaceholderText(); phEl.hidden = !!(finalTxt || partTxt); }
      if (fnEl) fnEl.textContent = finalTxt;
      if (ptEl) ptEl.textContent = partTxt ? ((finalTxt ? ' ' : '') + partTxt) : '';
      caption.classList.toggle('has-text', !!(finalTxt || partTxt));
      caption.scrollTop = caption.scrollHeight;
    }

    var hintEl = document.getElementById('voiceHint');
    if (hintEl) {
      var defHint = '';
      if (v.phase === 'live') {
        if (v.source === 'file') defHint = '正在解析音频，识别出的文字会实时显示；稍候可修改后使用。';
        else if (processing) defHint = '正在整理识别结果…';
        else if (state.settings.voiceAutoStop) defHint = '说话内容会实时显示；说完停顿约 3 秒会自动结束（也可点「完成」或按 Enter），之后可修改识别结果再使用。';
        else defHint = '说话内容会实时显示，点「完成」或按 Enter 结束，之后可修改识别结果再使用。';
      }
      hintEl.textContent = v.hint || defHint;
    }

    if (v.phase === 'review') refreshVoiceReviewState();
  }
  function closeVoiceOverlay() {
    var ov = document.getElementById('voiceOverlay');
    if (ov) ov.hidden = true;
    var editEl = document.getElementById('voiceEdit');
    if (editEl) editEl.value = '';
    var caption = document.getElementById('voiceText');
    if (caption) caption.classList.remove('has-text');
    var fnEl = document.getElementById('voiceFinal');
    if (fnEl) fnEl.textContent = '';
    var ptEl = document.getElementById('voicePartial');
    if (ptEl) ptEl.textContent = '';
    var hintEl = document.getElementById('voiceHint');
    if (hintEl) hintEl.textContent = '';
    var hintEl2 = document.getElementById('voiceHint2');
    if (hintEl2) hintEl2.textContent = '';
    var timer = document.getElementById('voiceTimer');
    if (timer) timer.textContent = '00:00';
  }
  function resetVoiceSession() {
    var v = state.ui.voice;
    if (voiceFileJob) { voiceFileJob.cancelled = true; voiceFileJob = null; }
    v.phase = 'idle';
    v.source = 'mic';
    v.context = 'main';
    v.fileName = '';
    v.durationSec = 0;
    v.baseline = '';
    v.recError = '';
    v.autoFix = false;
    v.progress = null;
    v.hint = '';
    v.error = '';
    state.ui.voicePolishBusy = false;
  }
  /** 把键盘焦点从开始录音的按钮移到浮层本身，避免按 Enter 结束录音时又触发原按钮 */
  function focusVoicePanel() {
    var panel = document.getElementById('voicePanel');
    if (!panel) return;
    try { panel.focus({ preventScroll: true }); } catch (e) { try { panel.focus(); } catch (e2) { /* ignore */ } }
  }
  async function openVoiceOverlayAndStart(context, opts) {
    if (voiceCtl && voiceCtl.state === 'recording') { toast('已经在录音中'); return; }
    if (state.ui.voice.phase === 'live' && state.ui.voice.source === 'file') { toast('正在识别音频，请先取消或等待完成'); return; }
    if (!voiceSupported()) { toast('当前环境不支持麦克风采集'); return; }
    if (state.ui.view === 'card' || state.ui.mode !== 'expanded') {
      try { await api.setMode('expanded'); } catch (e) { /* ignore */ }
    }
    if (voiceFileJob) { voiceFileJob.cancelled = true; voiceFileJob = null; }
    var ctl = ensureVoiceCtl();
    var v = state.ui.voice;
    v.phase = 'live';
    v.source = 'mic';
    v.context = context === 'chat' ? 'chat' : 'main';
    v.error = '';
    v.hint = '';
    v.recError = '';
    v.fileName = '';
    v.durationSec = 0;
    v.baseline = '';
    v.autoFix = false;
    v.progress = null;
    if (ctl) {
      ctl.finalText = ''; ctl.partialText = '';
      ctl.autoStopSilenceMs = state.settings.voiceAutoStop ? 3000 : 0;
    }
    var editEl = document.getElementById('voiceEdit');
    if (editEl) editEl.value = '';
    var timer = document.getElementById('voiceTimer');
    if (timer) timer.textContent = '00:00';
    // 先显示浮层再请求麦克风，避免系统权限弹窗期间界面无反馈
    updateVoiceOverlay();
    var stEl = document.getElementById('voiceState');
    if (stEl) stEl.textContent = '正在准备…';
    var r = await ctl.start();
    if (r && r.ok === false) {
      // 重新录音失败（权限被拒 / 麦克风被占用 / 引擎不可用）时，保留上一次的识别结果，避免白丢内容
      var keep = opts && opts.keepReview;
      if (keep) {
        enterVoiceReview({
          source: keep.source || 'mic',
          context: keep.context || 'main',
          fileName: keep.fileName || '',
          durationSec: keep.durationSec || 0,
          baseline: keep.baseline || '',
          error: keep.recError || '',
          autoFix: !!keep.autoFix,
          editValue: keep.editValue
        });
        toast('无法开始新的录音，已保留上次识别结果');
        return;
      }
      resetVoiceSession();
      closeVoiceOverlay();
      return;
    }
    updateVoiceOverlay();
    focusVoicePanel();
  }
  /** 结束麦克风录音 → 识别 → 进入核对态（不直接生效） */
  async function stopVoiceRecording() {
    if (!voiceCtl || voiceCtl.state !== 'recording') return;
    var context = state.ui.voice.context || 'main';
    var durationSec = Math.max(0.1, (Date.now() - (voiceCtl.t0 || Date.now())) / 1000);
    state.ui.voice.hint = '';
    updateVoiceOverlay();
    var r = await voiceCtl.stop();
    if (!r) r = { text: '', normalized: '', error: '识别失败' };
    var raw = String(r.text || '').trim();
    // 引擎没给出最终文本但已有临时字幕时，保留下来供核对修改，而不是直接给空白框
    if (!raw && voiceCtl && voiceCtl.partialText) raw = String(voiceCtl.partialText || '').trim();
    var text = String(r.normalized || raw || '').trim();
    enterVoiceReview({
      source: 'mic',
      context: context,
      baseline: text,
      durationSec: durationSec,
      error: r.error || '',
      autoFix: !!text && raw !== text
    });
  }
  /** 进入核对态：显示可编辑的识别结果与重新录音 / 重新选择音频按钮 */
  function enterVoiceReview(opts) {
    opts = opts || {};
    var v = state.ui.voice;
    v.phase = 'review';
    v.source = opts.source || 'mic';
    v.context = opts.context || v.context || 'main';
    v.fileName = opts.fileName || '';
    v.durationSec = opts.durationSec || 0;
    v.baseline = opts.baseline || '';
    v.recError = opts.error || '';
    v.autoFix = !!opts.autoFix;
    v.hint = '';
    v.error = '';
    v.progress = 1;
    var editEl = document.getElementById('voiceEdit');
    if (editEl) editEl.value = opts.editValue != null ? String(opts.editValue) : v.baseline;
    var label = document.getElementById('voiceReviewLabel');
    if (label) label.textContent = v.source === 'file' ? '音频识别结果（可直接修改）' : '识别结果（可直接修改）';
    updateVoiceOverlay();
    if (editEl) {
      try { editEl.focus(); editEl.setSelectionRange(editEl.value.length, editEl.value.length); } catch (e) { /* ignore */ }
    }
  }
  /** 确认使用核对后的文本：先按内容再次整理口语，再按上下文分流 */
  function confirmVoiceReview() {
    var v = state.ui.voice;
    var editEl = document.getElementById('voiceEdit');
    var text = editEl ? String(editEl.value || '').trim() : '';
    if (!text) {
      toast('内容为空：请先说点什么，或直接在文本框中输入文字');
      if (editEl) { try { editEl.focus(); } catch (e) { /* ignore */ } }
      return;
    }
    if (window.Voice && window.Voice.normalize) {
      try {
        var norm = window.Voice.normalize(text);
        if (norm && norm.trim()) text = norm.trim();
      } catch (e) { /* ignore */ }
    }
    var context = v.context || 'main';
    resetVoiceSession();
    closeVoiceOverlay();
    applyVoiceText(text, context);
  }
  /** 重新录音：保留来源上下文（录入页 / 对话页），丢弃当前识别结果；开始失败时恢复上一次核对内容 */
  async function rerecordVoice() {
    var v = state.ui.voice;
    var context = v.context || 'main';
    if (!voiceSupported()) { toast('当前环境不支持麦克风采集'); return; }
    var editEl = document.getElementById('voiceEdit');
    var keep = v.phase === 'review' ? {
      source: v.source || 'mic',
      context: context,
      fileName: v.fileName || '',
      durationSec: v.durationSec || 0,
      baseline: v.baseline || '',
      editValue: editEl ? String(editEl.value || '') : (v.baseline || ''),
      recError: v.recError || '',
      autoFix: !!v.autoFix
    } : null;
    var modified = !!(keep && keep.editValue !== keep.baseline);
    if (voiceCtl && voiceCtl.state !== 'idle') {
      try { await voiceCtl.cancel(); } catch (e) { /* ignore */ }
    }
    await openVoiceOverlayAndStart(context, keep ? { keepReview: keep } : null);
    if (modified && state.ui.voice.phase === 'live') toast('已丢弃修改，重新开始录音');
  }
  /** 用大模型整理核对框里的文本：修正同音错别字 / 补标点，保留原意；不自动确认 */
  async function polishVoiceText() {
    var v = state.ui.voice;
    if (v.phase !== 'review') return;
    if (state.ui.voicePolishBusy) return;
    var editEl = document.getElementById('voiceEdit');
    var text = editEl ? String(editEl.value || '').trim() : '';
    if (!text) { toast('内容为空，先在文本框中输入或重新录音'); return; }
    if (!state.settings.useLLM) { toast('已关闭大模型，可在「设置 → AI 大模型」开启'); return; }
    state.ui.voicePolishBusy = true;
    refreshVoiceReviewState();
    var req = AI.polishRequest(text, { now: new Date() });
    var r = await callLLM(req);
    state.ui.voicePolishBusy = false;
    if (state.ui.voice.phase !== 'review') return; // 整理期间用户已取消/确认
    var norm = (r && r.ok) ? AI.normalizePolishResult(r.content) : null;
    if (!norm || !norm.ok) {
      refreshVoiceReviewState();
      var errMsg = (r && !r.ok && r.error) ? r.error : ((norm && norm.error) || '请稍后重试');
      toast('AI 整理失败：' + errMsg);
      return;
    }
    var el2 = document.getElementById('voiceEdit');
    if (el2) {
      el2.value = norm.text;
      if (state.ui.voice.phase === 'review') refreshVoiceReviewState();
      try { el2.focus(); el2.setSelectionRange(el2.value.length, el2.value.length); } catch (e) { /* ignore */ }
    }
    toast('已用 AI 整理文本，可继续修改或点「还原识别结果」');
  }
  /** 撤销手动修改，恢复为刚识别出的文本 */
  function restoreVoiceBaseline() {
    var v = state.ui.voice;
    var editEl = document.getElementById('voiceEdit');
    if (!editEl) return;
    editEl.value = v.baseline || '';
    refreshVoiceReviewState();
    try { editEl.focus(); editEl.setSelectionRange(editEl.value.length, editEl.value.length); } catch (e) { /* ignore */ }
  }
  /** 把最终确认的文本按上下文分流：对话 → AI 方案；含改排程意图 → 对话；其他 → 录入框 + 解析确认卡 */
  function applyVoiceText(text, context) {
    text = String(text || '').trim();
    if (!text) { toast('内容为空'); return; }
    context = context || 'main';
    var oneLine = text.replace(/\s*\n+\s*/g, ' ');
    if (context === 'chat') {
      state.ui.view = 'chat';
      render();
      toast('已识别：' + oneLine + '（已发送给 AI 排程对话）');
      sendChat(oneLine);
      return;
    }
    // 语音说的若是改排程（AI 对话）的话术，直接交给对话引擎走差异预览或追问澄清，而不是当普通待办解析
    var hadPendingAsk = !!state.pendingAsk;
    var chatRes = null;
    try {
      chatRes = Chat.buildPlan(text, {
        tasks: state.tasks,
        events: state.events,
        blocks: state.blocks,
        settings: schedulerSettings(),
        schedule: state.schedule,
        pendingAsk: state.pendingAsk
      }, new Date());
    } catch (e) { chatRes = null; }
    // 已有未答完的追问时，只有真正生成的方案才走对话（否则会把普通待办误当成补充回答）
    var toChat = !!(chatRes && (chatRes.plan || (chatRes.ask && !hadPendingAsk)));
    if (toChat) {
      state.ui.view = 'chat';
      render();
      toast('已识别：' + oneLine + (chatRes.plan ? '（已生成 AI 排程方案）' : '（已发给 AI 排程对话继续确认）'));
      sendChat(oneLine);
      return;
    }
    // 回填录入框并自动解析（生成解析确认卡）
    var cur = state.ui.inputText || '';
    state.ui.inputText = (cur && !/\s$/.test(cur) ? cur + '\n' : cur) + text;
    state.ui.view = 'main';
    render();
    var box = document.getElementById('inputBox');
    if (box) box.value = state.ui.inputText;
    toast('已识别：' + text);
    handleGenerate();
  }
  async function cancelVoice() {
    var v = state.ui.voice;
    var wasReview = v.phase === 'review';
    var wasFileLive = v.phase === 'live' && v.source === 'file';
    if (voiceFileJob) { voiceFileJob.cancelled = true; voiceFileJob = null; }
    if (wasFileLive) {
      try { if (api.voiceCancel) await api.voiceCancel(); } catch (e) { /* ignore */ }
    }
    if (voiceCtl && voiceCtl.state !== 'idle') {
      try { await voiceCtl.cancel(); } catch (e) { /* ignore */ }
    }
    resetVoiceSession();
    closeVoiceOverlay();
    toast(wasReview ? '已放弃本次识别结果' : '已取消录音');
  }

  /* ---------------- 音频文件导入识别 ---------------- */
  function isAudioFile(file) {
    if (!file) return false;
    if (file.type && file.type.indexOf('audio/') === 0) return true;
    return /\.(wav|mp3|m4a|m4b|aac|ogg|oga|opus|flac|webm|amr)$/i.test(file.name || '');
  }
  /** Float32（任意采样率）→ 16kHz Int16 PCM（线性抽样） */
  function resampleToPcm16k(input, srcRate) {
    var rate = Number(srcRate) || 44100;
    var ratio = rate / 16000;
    var outLen = Math.max(0, Math.floor(input.length / ratio));
    var pcm = new Int16Array(outLen);
    for (var i = 0; i < outLen; i++) {
      var g = i * ratio, i0 = Math.floor(g), f = g - i0;
      var a = input[i0] || 0;
      var b = i0 + 1 < input.length ? input[i0 + 1] : a;
      var val = a + (b - a) * f;
      if (val > 1) val = 1; else if (val < -1) val = -1;
      pcm[i] = val < 0 ? Math.round(val * 0x8000) : Math.round(val * 0x7fff);
    }
    return pcm;
  }
  /** 多声道混成单声道 */
  function mixToMono(audioBuffer) {
    var ch = audioBuffer.numberOfChannels || 1;
    var len = audioBuffer.length;
    if (ch <= 1) return audioBuffer.getChannelData(0);
    var out = new Float32Array(len);
    for (var c = 0; c < ch; c++) {
      var data = audioBuffer.getChannelData(c);
      for (var i = 0; i < len; i++) out[i] += data[i] || 0;
    }
    for (var k = 0; k < len; k++) out[k] /= ch;
    return out;
  }
  function decodeAudioArrayBuffer(arrayBuffer) {
    return new Promise(function (resolve, reject) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { reject(new Error('当前环境不支持音频解码')); return; }
      var actx;
      try { actx = new AC(); } catch (e) { reject(new Error('音频解码初始化失败')); return; }
      var settled = false;
      function done(buf) {
        if (settled) return;
        settled = true;
        try { if (actx && actx.close) actx.close(); } catch (e) { /* ignore */ }
        if (!buf) reject(new Error('音频解码失败'));
        else resolve(buf);
      }
      function fail(err) {
        if (settled) return;
        settled = true;
        try { if (actx && actx.close) actx.close(); } catch (e) { /* ignore */ }
        reject(new Error('音频解码失败：' + ((err && err.message) || '格式不受支持或文件已损坏')));
      }
      try {
        var p = actx.decodeAudioData(arrayBuffer, done, fail);
        if (p && typeof p.then === 'function') p.then(done, fail);
      } catch (e) {
        fail(e);
      }
    });
  }
  function voicePickFile() {
    var input = document.getElementById('voiceFileInput');
    if (!input) return;
    try { input.value = ''; } catch (e) { /* ignore */ }
    input.click();
  }
  /** 导入（或拖入）音频文件：解码 → 16k PCM 分块推送离线识别 → 实时字幕 → 核对态 */
  async function startVoiceFromFile(file) {
    if (!file) return;
    if (!isAudioFile(file)) {
      toast('请选择音频文件（支持 wav / mp3 / m4a / ogg / flac / webm 等）');
      return;
    }
    if (voiceCtl && (voiceCtl.state === 'recording' || voiceCtl.state === 'starting')) {
      toast('正在录音，请先结束录音再导入音频');
      return;
    }
    if (state.ui.voice.phase === 'live' && state.ui.voice.source === 'file') {
      toast('正在识别音频，请稍候或先取消');
      return;
    }
    if (!api || !api.voiceStart || !api.voiceChunk || !api.voiceStop) {
      toast('当前环境不支持音频识别');
      return;
    }
    if (state.ui.view === 'card' || state.ui.mode !== 'expanded') {
      try { await api.setMode('expanded'); } catch (e) { /* ignore */ }
    }
    var context = state.ui.view === 'chat' ? 'chat' : 'main';
    var status = null;
    try { status = await api.voiceStatus(); } catch (e) { status = null; }
    if (status) state.ui.voice.status = status;
    if (!status || !status.available) {
      toast('语音识别引擎不可用：' + ((status && status.error) || '未找到离线语音模型'));
      return;
    }

    // 复用同一个 VoiceCtl 承接实时字幕（音频文件不经过麦克风采集，只需要它的文本累积与回调）
    ensureVoiceCtl();
    if (voiceFileJob) voiceFileJob.cancelled = true;
    var job = { cancelled: false };
    voiceFileJob = job;

    var v = state.ui.voice;
    v.phase = 'live';
    v.source = 'file';
    v.context = context;
    v.fileName = file.name || '音频文件';
    v.durationSec = 0;
    v.baseline = '';
    v.recError = '';
    v.autoFix = false;
    v.hint = '';
    v.error = '';
    v.progress = 0;
    if (voiceCtl) { voiceCtl.finalText = ''; voiceCtl.partialText = ''; }
    var editEl = document.getElementById('voiceEdit');
    if (editEl) editEl.value = '';
    var timer = document.getElementById('voiceTimer');
    if (timer) timer.textContent = '0%';
    updateVoiceOverlay();
    focusVoicePanel();

    var started = false;
    try {
      var buf = await file.arrayBuffer();
      var audioBuf = await decodeAudioArrayBuffer(buf);
      if (job.cancelled || voiceFileJob !== job) return;
      var dur = Number(audioBuf.duration) || 0;
      if (dur > 300) throw new Error('音频过长（' + Math.round(dur) + ' 秒），目前最多支持 5 分钟的音频');
      var mono = mixToMono(audioBuf);
      var pcm = resampleToPcm16k(mono, audioBuf.sampleRate || 44100);
      if (!pcm.length) throw new Error('音频内容为空，无法识别');
      var startRes = await api.voiceStart();
      if (!startRes || !startRes.ok) throw new Error((startRes && startRes.error) || '语音识别引擎启动失败');
      started = true;
      v.durationSec = dur;

      var CHUNK = 1600; // 100ms @16k
      var BATCH = 10;   // 每批 1 秒音频：主进程按顺序同步识别后回传该批字幕，避免 invoke 抢在异步 chunk 之前结束识别
      var total = Math.ceil(pcm.length / CHUNK);
      var canFeed = !!(api && api.voiceFeed);
      for (var i = 0; i < total; i += BATCH) {
        if (job.cancelled || voiceFileJob !== job) break;
        var count = Math.min(BATCH, total - i);
        var batch = new Int16Array(count * CHUNK);
        for (var b = 0; b < count; b++) {
          var startAt = (i + b) * CHUNK;
          var endAt = Math.min(pcm.length, startAt + CHUNK);
          batch.set(pcm.subarray(startAt, endAt), b * CHUNK);
        }
        if (canFeed) {
          var feedRes = await api.voiceFeed(batch.buffer);
          if (job.cancelled || voiceFileJob !== job) break;
          if (feedRes && feedRes.ok === false) throw new Error(feedRes.error || '识别出错');
          if (voiceCtl && feedRes) {
            if (feedRes.final) {
              voiceCtl.finalText = voiceCtl.finalText ? (voiceCtl.finalText + ' ' + feedRes.final).trim() : String(feedRes.final).trim();
              voiceCtl.partialText = '';
            }
            if (feedRes.partial) voiceCtl.partialText = String(feedRes.partial).trim();
          }
        } else {
          // 兼容不支持 voiceFeed 的环境：逐块异步推送
          for (var c = 0; c < count; c++) {
            api.voiceChunk(batch.slice(c * CHUNK, (c + 1) * CHUNK).buffer);
          }
          await new Promise(function (res) { setTimeout(res, 20); });
        }
        v.progress = Math.min(1, (i + count) / total);
        updateVoiceOverlay();
      }
      if (job.cancelled || voiceFileJob !== job) {
        if (started) { try { await api.voiceCancel(); } catch (e2) { /* ignore */ } }
        return;
      }
      v.progress = 1;
      updateVoiceOverlay();
      var stopRes = await api.voiceStop();
      started = false;
      if (job.cancelled || voiceFileJob !== job) return;
      if (stopRes && stopRes.ok === false) throw new Error(stopRes.error || '识别失败');
      var rawText = String((stopRes && stopRes.text) || '').trim();
      // 识别过程中 Vosk 可能已通过批量结果吐出分段 final（result() 会消费掉），这里合并兜底
      if (!rawText && voiceCtl) {
        rawText = [voiceCtl.finalText, voiceCtl.partialText].filter(Boolean).join(' ').trim();
      }
      var text = rawText;
      if (text && window.Voice && window.Voice.normalize) {
        try { var norm = window.Voice.normalize(text); if (norm) text = norm; } catch (e3) { /* ignore */ }
      }
      voiceFileJob = null;
      enterVoiceReview({
        source: 'file',
        context: context,
        fileName: file.name || '音频文件',
        durationSec: dur,
        baseline: text,
        error: '',
        autoFix: !!text && rawText !== text
      });
    } catch (err) {
      if (started) { try { await api.voiceCancel(); } catch (e4) { /* ignore */ } }
      if (job.cancelled || voiceFileJob !== job) return;
      voiceFileJob = null;
      // 解码 / 识别失败也留在核对态：可重新选择音频或手动输入，而不是关掉浮层让用户从头再拖一次
      var errMsg = (err && err.message) ? err.message : '音频识别失败';
      enterVoiceReview({
        source: 'file',
        context: context,
        fileName: v.fileName || file.name || '音频文件',
        durationSec: v.durationSec || 0,
        baseline: '',
        error: errMsg,
        autoFix: false
      });
      toast(errMsg);
    }
  }
  async function checkVoice() {
    var res = { mic: false, engine: false, error: '' };
    try {
      var st = await api.voiceStatus({ load: true });
      state.ui.voice.status = st;
      res.engine = !!(st && st.available);
      if (!res.engine) res.error = (st && st.error) || '离线语音引擎不可用';
    } catch (e) { res.error = '无法获取语音引擎状态'; }
    try {
      if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
        var devs = await navigator.mediaDevices.enumerateDevices();
        res.mic = devs.some(function (d) { return d.kind === 'audioinput'; });
        if (!res.mic) res.error = res.error || '未检测到麦克风设备';
      }
    } catch (e2) { /* ignore */ }
    render();
    if (res.engine && res.mic) toast('语音引擎与麦克风均可用');
    else if (!res.mic) toast('未检测到麦克风设备，录音功能需插入麦克风');
    else toast(res.error || '语音引擎不可用');
    return res;
  }

  /* ---------------- 视图：设置 ---------------- */
  /** 设置页「AI 大模型」卡片的配置状态行 */
  function llmCardStatusText() {
    var cfg = state.ui.llmConfig;
    if (!cfg) return '正在读取大模型配置…';
    if (!cfg.hasKey) return '⚠ 尚未配置 API Key：当前只能使用本地规则；请在下方填写 DeepSeek API Key 并保存。';
    var from = cfg.keySource === 'user' ? '本机设置' : (cfg.keySource === 'env' ? '环境变量' : '本地配置');
    return '● 已配置 DeepSeek 密钥（' + esc(cfg.keyMasked) + ' · ' + from + '）· 模型 ' + esc(cfg.model) + (cfg.enabled ? '' : ' · 配置已停用');
  }
  /* ---------------- 设置页 · 自动更新 ---------------- */
  function updaterCardHTML() {
    var u = state.ui.updater;
    var ver = state.ui.appVersion || '';
    var verLine = ver ? ('当前版本 <b>v' + esc(ver) + '</b>') : '';
    var body = '';
    if (u.state === 'checking') body = '<div class="set-hint">正在检查更新…</div>';
    else if (u.state === 'available') body = '<div class="set-warn">发现新版本 <b>v' + esc(u.version) + '</b>，可立即更新。</div><div class="set-btns"><button class="btn-ghost" data-action="updater-download">立即下载更新</button><button class="btn-ghost" data-action="updater-check">稍后再说</button></div>';
    else if (u.state === 'progress') body = '<div class="set-hint">正在下载更新… ' + (u.percent || 0) + '%</div>';
    else if (u.state === 'downloaded') body = '<div class="set-ok">更新已下载完成（v' + esc(u.version) + '）。</div><div class="set-btns"><button class="btn-ghost" data-action="updater-install">立即重启并安装</button></div>';
    else if (u.state === 'error') body = '<div class="set-warn">' + esc(u.msg || '检查更新失败') + '</div>';
    else if (u.state === 'not-available') body = '<div class="set-hint">当前已是最新版本。</div>';
    else body = '<div class="set-hint">' + (verLine ? verLine + ' · ' : '') + '应用会在启动后自动检查更新；也可手动检查。</div>';
    return body +
      '<div class="set-btns">' +
        '<button class="btn-ghost" data-action="updater-check"' + (u.state === 'checking' || u.state === 'progress' ? ' disabled' : '') + '>检查更新</button>' +
      '</div>' +
      '<div class="set-hint">更新走 <b>GitHub Releases</b> 发布源，需要网络可达。安装包下载完成后会提示重启安装，数据会自动保留。</div>';
  }

  function handleUpdaterEvent(evt, payload) {
    var u = state.ui.updater;
    if (evt === 'checking') { u.state = 'checking'; u.msg = ''; u.percent = 0; }
    else if (evt === 'available') { u.state = 'available'; u.version = payload.version || ''; }
    else if (evt === 'not-available') { u.state = 'not-available'; u.msg = ''; }
    else if (evt === 'progress') { u.state = 'progress'; u.percent = payload.percent || 0; }
    else if (evt === 'downloaded') { u.state = 'downloaded'; u.version = payload.version || u.version; toast('更新已下载完成，可重启安装'); }
    else if (evt === 'error') { u.state = 'error'; u.msg = payload.message || '更新出错'; }
    if (state.ui.view === 'settings') render();
  }

  function renderSettingsHTML() {
    var s = state.settings;
    function field(label, key) {
      return '<label class="set-field">' + label + '<input type="time" data-setting="' + key + '" value="' + esc(s[key]) + '"></label>';
    }
    return '<div class="view view-settings">' +
      '<div class="set-card"><div class="set-title">作息与可用时段</div>' +
        '<div class="set-grid">' + field('工作开始', 'workStart') + field('工作结束', 'workEnd') +
          field('午休开始', 'lunchStart') + field('午休结束', 'lunchEnd') +
          field('专注高峰开始', 'peakStart') + field('专注高峰结束', 'peakEnd') + '</div>' +
        '<div class="set-hint">午休与工作时段之外不排任务；高优任务优先占用专注高峰' + (s.skipWeekends ? '；当前已开启「周末不排程」，周六、周日不安排任务，任务会顺延到下一个工作日' : '') + '。修改后立即按新规则重排。</div>' +
      '</div>' +
      '<div class="set-card"><div class="set-title">排程规则（重要程度驱动）</div>' +
        '<ul class="rule-list">' +
          '<li><b>高</b>：优先占用专注高峰 ' + esc(s.peakStart) + '–' + esc(s.peakEnd) + '，放不下再排当天其他时段</li>' +
          '<li><b>中</b>：按顺序填入剩余空档</li>' +
          '<li><b>低</b>：顺延让位，最后填入空档</li>' +
          '<li>临近截止（36 小时内）或已超期的任务<b>插队优先</b>；截止时间是硬上限，排不下会单独提示</li>' +
          '<li>临时有事 / 空出时段导致任务顺延超过截止、排不下或当天过满时，时间轴与 AI 方案都会给出<b>风险提醒</b></li>' +
          '<li>任务行「延后」可手动推迟：若超过截止、与固定日程冲突或挤占其他任务导致来不及，会在确认前提醒</li>' +
          '<li>在任务编辑弹窗里<b>手动固定时段</b>的任务优先于 AI 排程，重排时保持不动</li>' +
          '<li><b>今天最多做多久</b>：限制今天自动排入的总时长，超出按重要程度 / 截止顺序顺延到明天（仅今天生效）</li>' +
        '</ul>' +
        '<div class="set-row"><span class="set-row-label">今天最多做多久</span><div class="pchips">' +
          BUDGET_PRESETS.map(function (m) {
            var cur = todayBudgetMin();
            var label = m === 0 ? '不限' : ((m / 60) + ' 小时');
            return '<button class="pchip' + (cur === m ? ' on' : '') + '" data-action="set-today-budget" data-min="' + m + '">' + label + '</button>';
          }).join('') +
        '</div></div>' +
        '<div class="set-hint">仅今天生效，隔天自动恢复「不限」。超出预算的任务按重要程度顺延到明天；手动固定时段与进行中的任务不会被挪动，但会占用额度。也可以在「生成排程」的确认卡里临时选择。</div>' +
        '<div class="set-row"><span class="set-row-label">新任务默认重要程度</span><div class="seg-group">' + impSegsHTML(s.defaultImportance) + '</div></div>' +
        '<div class="set-hint">默认使用「中」；在录入区切换重要程度也会记住最后一次选择。</div>' +
        '<label class="switch-row"><input type="checkbox" data-setting="skipWeekends"' + (s.skipWeekends ? ' checked' : '') + '><span>周末不排程（周六、周日不安排任务，自动顺延到下一个工作日）</span></label>' +
        '<label class="switch-row"><input type="checkbox" data-setting="autoCollapse"' + (s.autoCollapse ? ' checked' : '') + '><span>失去焦点时自动收起为悬浮卡片</span></label>' +
      '</div>' +
      '<div class="set-card"><div class="set-title">提醒与专注</div>' +
        '<label class="switch-row"><input type="checkbox" data-setting="remindStart"' + (s.remindStart ? ' checked' : '') + '><span>到点提醒（任务 / 固定日程开始时提醒）</span></label>' +
        '<label class="switch-row"><input type="checkbox" data-setting="remindUnfinished"' + (s.remindUnfinished !== false ? ' checked' : '') + '><span>计划时段结束仍未完成时提醒（弹出「完成了吗」卡片：可记录进度、安排下次继续）</span></label>' +
        '<div class="set-row"><span class="set-row-label">截止提醒</span>' +
          '<select class="set-select" data-setting="remindDeadlineMin">' +
            [['0', '关闭'], ['15', '提前 15 分钟'], ['30', '提前 30 分钟'], ['60', '提前 60 分钟']].map(function (o) {
              return '<option value="' + o[0] + '"' + (String(s.remindDeadlineMin) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
            }).join('') +
          '</select>' +
        '</div>' +
        '<div class="set-row"><span class="set-row-label">开始前提醒</span>' +
          '<select class="set-select" data-setting="remindStartLeadMin">' +
            [['0', '关闭'], ['5', '提前 5 分钟'], ['10', '提前 10 分钟'], ['15', '提前 15 分钟'], ['30', '提前 30 分钟']].map(function (o) {
              return '<option value="' + o[0] + '"' + (String(s.remindStartLeadMin) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
            }).join('') +
          '</select>' +
        '</div>' +
        '<div class="set-hint">提醒会以<b>系统通知 + 应用内提示</b>出现，窗口收起为悬浮卡片或隐藏到后台时也会提醒。到点提醒只在到点后 3 分钟内触发一次；开始前提醒在进入「开始前 N 分钟」区间触发一次，会顺带提示「下一项 X 点开始，还有约 N」；截止提醒在进入「截止前 N 分钟」与到达截止时刻各提醒一次；已完成的任务不提醒。</div>' +
        '<div class="set-hint"><b>没做完怎么办</b>：计划时段结束仍未完成时会提醒并出现「完成了吗」卡片；点「没做完，继续安排」后可选择完成了多少、下次何时继续（智能安排或自己选时间），<b>前提是不能超过截止时间</b>。若截止前排不下或没有多余空档，会先告知原因并询问是否让那一天多出时间（延长下班 / 提前开始 / 午休也排），确认后才会增加当天的可排时段，可在时间轴上移除。</div>' +
        '<div class="set-hint"><b>专注计时</b>：在时间轴任务行点时钟按钮（或悬浮卡片上的时钟）开始，窗口会收起为悬浮卡片并显示大号倒计时，可暂停 / 继续 / 完成任务 / 结束；倒计时归零会再提醒一次（不会自动把任务标记完成）。</div>' +
      '</div>' +
      '<div class="set-card"><div class="set-title">语音录入</div>' +
        '<div class="set-hint">录音或导入音频文件后由本地离线引擎（Vosk 中文小模型）识别为文字；识别时会实时显示说话内容，结束后可修改文本、重新录音 / 重新选择音频，确认后才会回填录入框或发给 AI 对话。语音不经过网络。首次录音会加载模型（约 0.3 秒）。</div>' +
        '<label class="switch-row"><input type="checkbox" data-setting="voiceAutoStop"' + (s.voiceAutoStop ? ' checked' : '') + '><span>说完停顿约 3 秒自动结束录音（不用再点「完成」；检测到说话后才生效）</span></label>' +
        '<div class="set-hint">' + voiceCardHint() + '</div>' +
        '<div class="set-btns">' +
          '<button class="btn-ghost" data-action="voice-check">检测麦克风与识别引擎</button>' +
          '<button class="btn-ghost" data-action="voice-start">开始语音录入</button>' +
          '<button class="btn-ghost" data-action="voice-import">导入音频文件</button>' +
        '</div>' +
      '</div>' +
      '<div class="set-card"><div class="set-title">窗口与召回</div>' +
        '<div class="set-hint">全局快捷键 <b>' + esc(hotkeyInfo.hotkey) + '</b>：随时召回并展开面板。把面板拖到屏幕左右边缘会自动吸附成细条，点击细条恢复为悬浮卡片；开启顶部「置顶锁定」后不会自动吸附。</div>' +
        (hotkeyInfo.registered === false ? '<div class="set-warn">全局快捷键注册失败（可能被其他程序占用）。可重启应用重试，或通过窗口按钮操作。</div>' : '') +
        '<div class="set-btns">' +
          '<button class="btn-ghost" data-action="create-shortcut">创建桌面快捷方式</button>' +
          '<button class="btn-ghost" data-action="snap-rail">吸附到右边缘</button>' +
          '<button class="btn-ghost" data-action="to-card">收起为悬浮卡片</button>' +
          '<button class="btn-ghost" data-action="test-expand">展开面板</button>' +
        '</div>' +
        '<div class="set-hint">「创建桌面快捷方式」会在桌面生成「悬浮 AI 排程助手」图标（已存在则更新指向），双击即可启动；安装版安装时也会自动创建桌面与开始菜单快捷方式。</div>' +
        '<div class="set-btns">' +
          '<button class="btn-danger-ghost" data-action="quit-app">退出应用</button>' +
        '</div>' +
        '<div class="set-hint">「退出应用」会先保存数据、释放全局快捷键后完全退出（不再占用任何资源）；顶部隐藏按钮只是收进后台，可用 <b>' + esc(hotkeyInfo.hotkey) + '</b> 召回。应用不会写入开机自启，也不会修改系统设置。</div>' +
      '</div>' +
      '<div class="set-card"><div class="set-title">AI 大模型（DeepSeek）</div>' +
        '<div class="ai-status ' + (state.ui.llmConfig && state.ui.llmConfig.hasKey ? 'ok' : 'warn') + '">' + llmCardStatusText() + '</div>' +
        '<label class="switch-row"><input type="checkbox" data-setting="useLLM"' + (s.useLLM ? ' checked' : '') + '><span>录入解析、AI 对话与语音整理优先使用大模型（调用失败自动回退本地规则）</span></label>' +
        '<div class="set-hint">大模型负责理解自然语言：拆分待办、把口语整理成排程指令、修正语音识别文本；<b>排程计算、差异预览、风险检查与确认流程仍由本地引擎完成</b>，模型不会直接改数据。密钥只保存在本机、只在主进程读取；关闭开关后完全使用本地规则、不联网。</div>' +
        '<div class="ai-form">' +
          '<label class="set-field ai-field"><span>API Key</span><input id="llmKeyInput" type="password" autocomplete="off" spellcheck="false" placeholder="' + (state.ui.llmConfig && state.ui.llmConfig.hasKey ? ('已保存（' + esc(state.ui.llmConfig.keyMasked) + '），留空表示不修改') : 'sk-...') + '"></label>' +
          '<div class="set-row ai-row">' +
            '<label class="set-field ai-field"><span>模型</span><input id="llmModelInput" type="text" spellcheck="false" value="' + esc(state.ui.llmConfig ? state.ui.llmConfig.model : 'deepseek-flash') + '" placeholder="deepseek-flash"></label>' +
            '<label class="set-field ai-field"><span>接口地址</span><input id="llmBaseInput" type="text" spellcheck="false" value="' + esc(state.ui.llmConfig ? state.ui.llmConfig.baseUrl : 'https://api.deepseek.com') + '" placeholder="https://api.deepseek.com"></label>' +
          '</div>' +
        '</div>' +
        '<div class="set-btns">' +
          '<button class="btn-ghost" data-action="llm-save">保存 AI 设置</button>' +
          '<button class="btn-ghost" data-action="llm-test"' + (state.ui.aiTesting ? ' disabled' : '') + '>' + (state.ui.aiTesting ? '检测中…' : '检测连接') + '</button>' +
        '</div>' +
        (state.ui.aiStatus ? '<div class="ai-test ' + (state.ui.aiStatus.ok ? 'ok' : 'err') + '">' + esc(state.ui.aiStatus.msg) + '</div>' : '') +
      '</div>' +
      '<div class="set-card"><div class="set-title">关于与更新</div>' +
        updaterCardHTML() +
      '</div>' +
      '<div class="set-card"><div class="set-title">数据</div>' +
        '<div class="set-hint">任务、对话与设置保存在本机用户数据目录；开启大模型时，待办文本 / 对话内容 / 语音识别文本会发送给 DeepSeek 用于理解（密钥与数据文件本身不会上传）。</div>' +
        '<div class="set-btns">' +
          '<button class="btn-ghost" data-action="seed-demo">恢复示例任务</button>' +
          '<button class="btn-danger-ghost" data-action="clear-data">清空任务与对话</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  /* ---------------- 视图：悬浮卡片 / 吸附条 ---------------- */
  function getCardModel() {
    var sch = state.schedule;
    var nowMs = Date.now();
    if (!sch || !sch.placements) return { current: null, next: null };
    var list = [];
    Object.keys(sch.placements).forEach(function (id) {
      var p = sch.placements[id];
      var t = findTask(id);
      if (t && !t.done) list.push({ p: p, task: t });
    });
    list.sort(function (a, b) { return Date.parse(a.p.start) - Date.parse(b.p.start); });
    var current = null, upcoming = [];
    list.forEach(function (it) {
      var s = Date.parse(it.p.start), e = Date.parse(it.p.end);
      if (s <= nowMs && nowMs < e) current = it;
      else if (s > nowMs) upcoming.push(it);
    });
    return { current: current, next: upcoming[0] || null };
  }
  var CARD_CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  var CARD_EXPAND_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  function cardTopHTML(stateText, stateClass, withComplete) {
    // 状态标签做成可点的：进行中 / 空闲 → 展开面板；下一项 → 展开并定位到该任务（见 card-open-next）
    var act = stateClass === '' ? 'card-open-next' : 'card-expand';
    var pillTitle = act === 'card-open-next'
      ? '展开面板并定位到下一项（也可点右侧展开按钮）'
      : '展开面板查看完整时间轴';
    return '<div class="card-top"><div class="card-brand"><i></i>排程助手</div>' +
      '<button class="card-state act ' + stateClass + '" data-action="' + act + '" title="' + pillTitle + '" aria-label="' + pillTitle + '">' + stateText + '</button>' +
      '<div class="card-btns no-drag">' +
        (withComplete ? '<button class="card-btn focus" data-action="focus-start-current" title="开始专注计时">' + CLOCK_SVG + '</button>' : '') +
        (withComplete ? '<button class="card-btn done" data-action="card-complete" title="完成当前任务">' + CARD_CHECK_SVG + '</button>' : '') +
        '<button class="card-btn" data-action="card-expand" title="展开面板">' + CARD_EXPAND_SVG + '</button>' +
      '</div></div>';
  }
  /** 在主界面时间轴里定位并短暂高亮某任务（供悬浮卡片「下一项」跳转） */
  function locateTaskRow(taskId, tries) {
    if (!taskId) return;
    var rows = document.querySelectorAll('#viewRoot .trow[data-task-id]');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].dataset.taskId !== taskId) continue;
      var row = rows[i];
      try { row.scrollIntoView({ block: 'center' }); } catch (e) { try { row.scrollIntoView(); } catch (e2) { /* ignore */ } }
      row.classList.remove('flash');
      void row.offsetWidth; // 重启动画
      row.classList.add('flash');
      setTimeout(function () { row.classList.remove('flash'); }, 1900);
      return;
    }
    if ((tries || 0) < 8) setTimeout(function () { locateTaskRow(taskId, (tries || 0) + 1); }, 60);
  }
  function renderCard() {
    var el = document.getElementById('card');
    if (!el) return;
    // 专注计时优先：显示大号倒计时 + 暂停 / 完成任务 / 结束
    if (state.focus) {
      var ft = findTask(state.focus.taskId);
      if (ft && !ft.done) {
        el.innerHTML = focusViewHTML(state.focus, ft);
        return;
      }
      state.focus = null;
    }
    var m = getCardModel();
    var nowMs = Date.now();
    var html;

    if (m.current) {
      var p = m.current.p, t = m.current.task;
      var s = Date.parse(p.start), e = Date.parse(p.end);
      var pct = Math.max(0, Math.min(100, Math.round((nowMs - s) / (e - s) * 100)));
      var leftMin = Math.max(1, Math.ceil((e - nowMs) / 60000));
      html = cardTopHTML('进行中', 'active', true) +
        '<div class="card-task">' + esc(t.title) + '</div>' +
        '<div class="card-meta"><span>' + esc(p.timeRange) + '</span><span class="remain">剩余 ' + esc(fmtDur(leftMin)) + '</span></div>' +
        '<div class="card-progress"><i style="width:' + pct + '%"></i></div>' +
        '<div class="card-next">' + (m.next
          ? '<b>下一项</b> ' + esc(m.next.p.dayLabel.split(' ')[0] + ' ' + m.next.p.timeRange) + ' · ' + esc(m.next.task.title)
          : '之后暂无其他安排') + '</div>';
    } else if (m.next) {
      var np = m.next.p, nt = m.next.task;
      var diffMin = Math.max(1, Math.ceil((Date.parse(np.start) - nowMs) / 60000));
      var dayWord = np.dayLabel.split(' ')[0];
      var whenText;
      if (dayDiffOfKey(np.dayKey) === 0) {
        whenText = diffMin >= 60
          ? '还有 ' + Math.floor(diffMin / 60) + ' 小时 ' + (diffMin % 60) + ' 分钟'
          : '还有 ' + diffMin + ' 分钟';
      } else {
        whenText = '预计 ' + fmtDur(Scheduler.remainingOf(nt));
      }
      html = cardTopHTML('下一项', '', false) +
        '<div class="card-task">' + esc(nt.title) + '</div>' +
        '<div class="card-meta"><span>' + esc(dayWord + ' ' + np.timeRange) + '</span><span class="remain">' + esc(whenText) + '</span></div>' +
        '<div class="card-progress"><i style="width:0%"></i></div>' +
        '<div class="card-next"><b>提示</b> 点击右上角展开查看完整时间轴</div>';
    } else {
      html = cardTopHTML('空闲', 'idle', false) +
        '<div class="card-task">当前没有待办</div>' +
        '<div class="card-meta"><span>展开面板添加一条待办即可开始排程</span></div>' +
        '<div class="card-empty-hint">Ctrl+Alt+T 可随时展开面板</div>';
    }
    el.innerHTML = html;
  }
  function renderRail() {
    var el = document.getElementById('rail');
    if (!el) return;
    var arrow = state.ui.railSide === 'left' ? '&rsaquo;' : '&lsaquo;';
    el.innerHTML = '<div class="rail-arrow">' + arrow + '</div><div class="rail-text">排程助手</div><div class="rail-dot"></div>';
  }

  /* ---------------- 总渲染 ---------------- */
  function render() {
    pruneFocus();
    // 已被删除或已完成的任务不再提示「完成了吗」
    state.ui.unfinishedAsk = (state.ui.unfinishedAsk || []).filter(function (a) {
      var t = findTask(a.taskId);
      return !!(t && !t.done);
    });
    document.body.dataset.mode = state.ui.mode;
    document.body.dataset.view = state.ui.view;
    document.body.dataset.railSide = state.ui.railSide;

    var root = document.getElementById('viewRoot');
    if (lastView) scrollMem[lastView] = root.scrollTop;

    var pinBtn = document.getElementById('btnPin');
    pinBtn.classList.toggle('active', !!state.ui.pinned);
    pinBtn.title = state.ui.pinned
      ? '已锁定停靠：拖到屏幕边缘不会吸附（点击解除）'
      : '锁定停靠（开启后拖到屏幕边缘也不会吸附）';

    var tabs = document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('active', tabs[i].dataset.tab === state.ui.view);
    document.getElementById('chatBadge').hidden = !state.pendingPlan;

    if (state.ui.view === 'main') {
      root.classList.remove('chat-mode');
      root.innerHTML = renderMainHTML();
      root.scrollTop = scrollMem.main || 0;
    } else if (state.ui.view === 'overview') {
      root.classList.remove('chat-mode');
      root.innerHTML = overviewHTML();
      root.scrollTop = scrollMem.overview || 0;
    } else if (state.ui.view === 'chat') {
      root.classList.add('chat-mode');
      root.innerHTML = renderChatHTML();
      scrollChatBottom();
    } else {
      root.classList.remove('chat-mode');
      root.innerHTML = renderSettingsHTML();
      root.scrollTop = scrollMem.settings || 0;
    }

    renderCard();
    renderRail();
    renderEditModal();
    renderDelayModal();
    renderUnfinishedModal();
    lastView = state.ui.view;
  }

  /* ---------------- 待确认方案失效 ---------------- */
  function invalidatePending() {
    if (!state.pendingPlan) return false;
    var msg = state.messages.find(function (m) { return m.id === state.pendingPlan.messageId; });
    if (msg) msg.planStatus = 'superseded';
    state.pendingPlan = null;
    return true;
  }

  /* ---------------- 录入与解析 ---------------- */
  async function pasteClipboard() {
    try {
      var txt = await api.readClipboard();
      if (!txt || !txt.trim()) { toast('剪贴板里没有文字'); return; }
      var cur = state.ui.inputText || '';
      state.ui.inputText = (cur && !/\s$/.test(cur) ? cur + '\n' : cur) + txt.trim();
      var ta = document.getElementById('inputBox');
      if (ta) { ta.value = state.ui.inputText; ta.focus(); }
      toast('已粘贴剪贴板内容');
    } catch (e) {
      toast('读取剪贴板失败');
    }
  }
  async function handleGenerate() {
    var text = (state.ui.inputText || '').trim();
    if (!text) {
      toast('先输入一条待办，例如：明天 18:00 交周报 2h 高');
      var box = document.getElementById('inputBox');
      if (box) box.focus();
      return;
    }
    if (state.ui.parseBusy) return;

    var parsed = null;
    var viaLLM = false;
    var llmNote = '';
    if (state.settings.useLLM) {
      state.ui.parseBusy = true;
      render();
      var req = AI.parseRequest(text, parseAiCtx());
      var r = await callLLM(req);
      var norm = (r && r.ok) ? AI.normalizeParseResult(r.content, parseAiCtx()) : null;
      state.ui.parseBusy = false;
      if (norm && norm.ok) {
        parsed = norm.tasks;
        viaLLM = true;
        if (!parsed.length) {
          state.ui.parsed = null;
          state.ui.parseBudget = 0;
          state.ui.showParse = false;
          render();
          toast('没有识别到待办任务；如果是想调整排程，请到「AI 对话」里说');
          return;
        }
      } else if (r && r.ok) {
        llmNote = '大模型返回格式异常，已用本地规则解析';
      } else if (r && !isQuietAiError(r.code)) {
        llmNote = '大模型暂不可用，已用本地规则解析';
      }
    }

    if (!parsed) {
      try {
        parsed = Parser.parseInput(text, { now: new Date(), defaultImportance: state.ui.inputImportance });
      } catch (e) {
        console.error(e);
        state.ui.parseBusy = false;
        render();
        toast('解析失败，请换一种写法');
        return;
      }
    }
    if (!parsed.length) {
      state.ui.parsed = null;
      state.ui.parseBudget = 0;
      state.ui.showParse = false;
      render();
      toast(llmNote ? (llmNote + '；没有识别到有效内容') : '没有识别到有效内容');
      return;
    }
    state.ui.parsed = parsed;
    state.ui.parseSource = viaLLM ? 'llm' : 'rules';
    state.ui.parseBudget = todayBudgetMin(); // 确认卡默认沿用当前生效的今日上限（不含则 0=不限）
    state.ui.showParse = true;
    scrollMem.main = 0;
    render();
    if (llmNote) toast(llmNote);
  }
  function confirmParse() {
    var parsed = state.ui.parsed || [];
    if (!parsed.length) return;
    var cancelled = invalidatePending();
    var nowIso = new Date().toISOString();
    var highNoDeadline = 0;
    // 先构建任务对象（含手动固定 lock），检测「手动固定时段 vs 已智能安排时段」的冲突
    var newTasks = [];
    parsed.forEach(function (p) {
      var title = String(p.title || '').trim() || '未命名任务';
      if ((p.importance || 'medium') === 'high' && !p.deadline) highNoDeadline++;
      var task = {
        id: uid('t'),
        title: title,
        estMin: Math.max(5, Math.round(Number(p.estMin) || 30)),
        importance: p.importance || 'medium',
        deadline: p.deadline || null,
        done: false,
        createdAt: nowIso
      };
      // 写明了开始时刻的：固定在该时段（startMin 到 startMin+时长），不再让系统智能挪动
      // 两种情况都会带 startMin：① 明确起止「14点-17点」（时长=差值）；② 单时刻「周三下午3点」（时长=默认或用户填写）
      if (typeof p.startMin === 'number' && p.startMin >= 0 && p.deadline) {
        var ld = new Date(p.deadline);
        var sm = p.startMin;
        var em = Math.min(1439, sm + Math.max(5, Math.round(Number(p.estMin) || 30)));
        // 用户选了「每天 / 每周某天」→ 写任务级 repeat（逐日展开）；否则单次 lock
        if (p.repeat && (p.repeat.freq === 'daily' || (p.repeat.freq === 'weekly' && (p.repeat.weekdays || []).length))) {
          task.repeat = {
            freq: p.repeat.freq,
            weekdays: p.repeat.freq === 'weekly' ? (p.repeat.weekdays || []).slice() : [],
            startMin: sm,
            endMin: em
          };
        } else {
          task.lock = {
            date: Scheduler.dateKey(ld),
            startMin: sm,
            endMin: em
          };
        }
      } else if (p.onDate) {
        // 只写了日期、无时刻且非截止语义（「明天看电影」→ 安排到明天，不锁具体时刻）
        task.onDate = p.onDate;
      }
      newTasks.push(task);
    });

    // 冲突检测：手动固定 / 重复固定时段与现有「智能安排」落位重叠时，询问是否覆盖
    // （覆盖 → 手动固定优先，被冲突的智能安排任务自动避让重排；不覆盖 → 该任务放弃固定，交给智能排程）
    var placements = (state.schedule && state.schedule.placements) || {};
    var conflictNames = [];
    newTasks.forEach(function (task) {
      if (!task.lock) return;
      var hit = null;
      Object.keys(placements).some(function (tid) {
        var old = findTask(tid);
        var pl = placements[tid];
        if (!old || old.done || old.lock || old.repeat || !pl) return false; // 只针对智能安排的落位
        if (pl.dayKey !== task.lock.date) return false;
        if (task.lock.startMin < pl.endMin && pl.startMin < task.lock.endMin) { hit = old.title + ' ' + pl.timeRange; return true; }
        return false;
      });
      if (hit) conflictNames.push('「' + task.title + '」的固定时段与已智能安排的「' + hit + '」冲突');
    });
    if (conflictNames.length) {
      var okOverride = window.confirm(
        conflictNames.join('；') + '。\n\n是否覆盖？\n• 确定：以手动固定时段为准，冲突的任务自动避让重排；\n• 取消：该任务不固定，交给智能排程。'
      );
      if (!okOverride) {
        newTasks.forEach(function (task) {
          if (task.lock) { delete task.lock; task.onDate = null; }
        });
      }
    }

    newTasks.forEach(function (task) {
      state.tasks.push(task);
    });
    var budget = Math.max(0, Math.round(Number(state.ui.parseBudget) || 0));
    state.settings.todayBudget = { date: todayKey(), maxMin: budget };
    var count = parsed.length;
    state.ui.parsed = null;
    state.ui.showParse = false;
    state.ui.parseBudget = 0;
    state.ui.inputText = '';
    recomputeSchedule(state.schedule);
    save();
    render();
    var healthAfter = scheduleHealthFor(state.schedule);
    var warnTail = healthAfter.counts.danger > 0 ? '；⚠ ' + healthAfter.issues[0].message : (healthAfter.counts.warn > 0 ? '；提醒：' + healthAfter.issues[0].message : '');
    var budgetTail = budget > 0 ? '（今日可投入 ' + fmtDur(budget) + '，超出顺延）' : '';
    var highTail = highNoDeadline > 0 ? '；' + highNoDeadline + ' 项高优未设完成时间，已按重要度智能安排' : '';
    toast((cancelled ? '原待确认调整已作废；' : '') + '已加入 ' + count + ' 项，并按重要程度排程' + budgetTail + highTail + warnTail);
  }

  /* ---------------- 任务操作 ---------------- */
  function toggleDone(taskId) {
    var t = findTask(taskId);
    if (!t) return;
    var cancelled = invalidatePending();
    var prev = state.schedule;
    t.done = !t.done;
    recomputeSchedule(prev);
    save();
    render();
    toast((cancelled ? '原 AI 待确认调整已作废；' : '') + (t.done ? '已完成：' : '已恢复待办：') + t.title);
  }
  function cycleImportance(taskId) {
    var t = findTask(taskId);
    if (!t) return;
    if (t.done) { toast('已完成的任务无需调整重要度，可先取消完成'); return; }
    var cancelled = invalidatePending();
    var prev = state.schedule;
    var before = prev && prev.placements ? prev.placements[taskId] : null;
    t.importance = IMP_CYCLE[t.importance] || 'medium';
    recomputeSchedule(prev);
    var after = state.schedule && state.schedule.placements ? state.schedule.placements[taskId] : null;
    var moveText = '';
    if (before && after && before.start !== after.start) {
      moveText = '；排程 ' + before.dayLabel + ' ' + before.timeRange + ' → ' + after.dayLabel + ' ' + after.timeRange;
    } else if (after) {
      moveText = '；时段不变 ' + after.dayLabel + ' ' + after.timeRange;
    }
    save();
    render();
    toast((cancelled ? '原 AI 待确认调整已作废；' : '') + '「' + t.title + '」重要度改为' + IMP_LABEL[t.importance] + moveText);
  }
  /* 手动移除固定日程 / 空出时段 / 专注时段 / 延长可用时段（时间轴上的 × 按钮） */
  function removeSlot(kind, id) {
    if (!kind || !id) return;
    var cancelled = invalidatePending();
    var prev = state.schedule;
    var label = '';
    if (kind === 'extra') {
      var ex = (state.dayExtras || []).find(function (x) { return x.id === id; });
      if (!ex) return;
      label = '延长可用时段';
      state.dayExtras = (state.dayExtras || []).filter(function (x) { return x.id !== id; });
      recomputeSchedule(prev);
      save();
      render();
      toast((cancelled ? '原待确认调整已作废；' : '') + '已移除' + label + '，恢复原作息并重排');
      return;
    }
    if (kind === 'block') {
      var b = state.blocks.find(function (x) { return x.id === id; });
      label = '空出时段';
      state.blocks = state.blocks.filter(function (x) { return x.id !== id; });
      if (!b) return;
    } else {
      var ev = state.events.find(function (x) { return x.id === id; });
      if (!ev) return;
      label = ev.kind === 'focus' ? '专注时段' : (ev.repeat === 'weekly' ? '每周固定日程' : '固定日程');
      state.events = state.events.filter(function (x) { return x.id !== id; });
    }
    recomputeSchedule(prev);
    save();
    render();
    toast((cancelled ? '原 AI 待确认调整已作废；' : '') + '已移除' + label + '，任务已重新排入空档');
  }
  function completeCurrent() {
    var m = getCardModel();
    if (!m.current) return;
    var cancelled = invalidatePending();
    var prev = state.schedule;
    m.current.task.done = true;
    recomputeSchedule(prev);
    save();
    render();
    toast((cancelled ? '原 AI 待确认调整已作废；' : '') + '已完成：' + m.current.task.title);
  }

  /* ---------------- 任务编辑弹窗（画板 H） ---------------- */
  function isoToLocalInput(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function localInputToIso(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(v || ''));
    if (!m) return null;
    var d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, 0);
    return isNaN(d.getTime()) ? null : d.toISOString();
  }
  function editModalHTML() {
    var e = state.ui.editing;
    if (!e) return '';
    var editTask = findTask(e.taskId);
    var editDoneMin = editTask ? Math.max(0, Math.round(Number(editTask.doneMin) || 0)) : 0;
    return '<div class="edit-panel glass" role="dialog" aria-label="编辑任务">' +
      '<div class="edit-head"><span class="edit-title">编辑任务</span>' +
        '<button class="slot-del" data-action="edit-cancel" title="关闭（Esc）">&times;</button></div>' +
      '<label class="edit-field"><span>标题</span><input id="editTitle" type="text" value="' + esc(e.title) + '" spellcheck="false" placeholder="任务标题"></label>' +
      '<div class="edit-field"><span>重要程度</span><div class="seg-group">' + impSegsHTML(e.importance, 'edit-imp') + '</div></div>' +
      '<div class="edit-row">' +
        '<label class="edit-field"><span>预计时长（分钟）</span><input id="editEst" type="number" min="5" step="5" value="' + esc(String(e.estMin)) + '"></label>' +
        '<label class="edit-field"><span>截止时间（可留空）</span><input id="editDeadline" type="datetime-local" value="' + esc(e.deadlineLocal) + '"></label>' +
      '</div>' +
      (editDoneMin > 0
        ? '<div class="edit-hint">已记录完成 ' + esc(fmtDur(editDoneMin)) + '，剩余 ' + esc(fmtDur(Scheduler.remainingOf(editTask))) + ' 分钟参与排程；修改预计时长会按新的总时长重新计算剩余。</div>'
        : '') +
      '<label class="switch-row edit-lock-toggle"><input type="checkbox" id="editLockEnabled"' + (e.lockEnabled ? ' checked' : '') + '><span>手动固定时段（优先于 AI 排程，重排时保持不动）</span></label>' +
      '<div class="edit-lock-fields"' + (e.lockEnabled ? '' : ' hidden') + '>' +
        '<label class="edit-field"><span>重复方式</span><select id="editRepeatFreq">' +
          '<option value="once"' + (e.repeatFreq === 'once' ? ' selected' : '') + '>仅这一次</option>' +
          '<option value="daily"' + (e.repeatFreq === 'daily' ? ' selected' : '') + '>每天（同一时段）</option>' +
          '<option value="weekly"' + (e.repeatFreq === 'weekly' ? ' selected' : '') + '>每周某天（可多选）</option>' +
        '</select></label>' +
        '<div class="edit-row edit-wd-row"' + (e.repeatFreq === 'weekly' ? '' : ' hidden') + '>' +
          '<span class="edit-field-label">星期</span><span class="pchips wd">' +
          WEEK.map(function (w, wd) {
            var on = (e.repeatWeekdays || []).indexOf(wd) >= 0;
            return '<button class="pchip sm' + (on ? ' on' : '') + '" data-action="edit-repeat-wd" data-wd="' + wd + '">' + w + '</button>';
          }).join('') +
          '</span>' +
        '</div>' +
        '<label class="edit-field"><span>固定日期（仅「仅这一次」需要）</span><input id="editLockDate" type="date" value="' + esc(e.lockDate) + '"' + (e.repeatFreq === 'once' ? '' : ' disabled') + '></label>' +
        '<div class="edit-row">' +
          '<label class="edit-field"><span>开始时间</span><input id="editLockStart" type="time" value="' + esc(e.lockStart) + '"></label>' +
          '<label class="edit-field"><span>结束时间</span><input id="editLockEnd" type="time" value="' + esc(e.lockEnd) + '"></label>' +
        '</div>' +
      '</div>' +
      '<div class="edit-hint">固定后该任务落在指定日期与时段，其他任务自动避让；选「每天 / 每周」会在未来 7 天逐日展开同一时段；取消勾选即可恢复按重要程度自动排程。</div>' +
      '<div class="edit-warn" id="editWarn" hidden></div>' +
      '<div class="edit-actions">' +
        '<button class="btn-ghost" data-action="edit-unfinished" data-task="' + esc(e.taskId) + '" title="没做完？记录已完成进度，再选择下次继续的时间（不会超过截止时间）">没做完？续排</button>' +
        '<button class="btn-danger-ghost" data-action="edit-delete">删除任务</button>' +
        '<span class="edit-spacer"></span>' +
        '<button class="btn-ghost" data-action="edit-cancel">取消</button>' +
        '<button class="btn-primary" data-action="edit-save">保存并重排</button>' +
      '</div>' +
    '</div>';
  }
  function renderEditModal() {
    var el = document.getElementById('editModal');
    if (!el) return;
    if (!state.ui.editing) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    el.hidden = false;
    el.innerHTML = editModalHTML();
    updateEditWarn();
  }
  /** 编辑弹窗内即时提醒：固定时段晚于截止 / 非工作时段 / 占午休 / 与固定日程或其他固定任务重叠 / 截止已过期 */
  function editWarnMessages(e) {
    var msgs = [];
    if (!e) return msgs;
    var dlIso = localInputToIso(e.deadlineLocal);
    var dlMs = dlIso ? Date.parse(dlIso) : null;
    if (dlMs != null && dlMs < Date.now()) {
      msgs.push({ level: 'warn', text: '截止时间早于当前时间，保存后会标记为已超期' });
    }
    if (e.lockEnabled) {
      var isRepeat = e.repeatFreq === 'daily' || e.repeatFreq === 'weekly';
      var dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(e.lockDate || ''));
      var sm = hmToMin(e.lockStart), em = hmToMin(e.lockEnd);
      // 重复任务：只做时段合理性检查（每天/每周生效，不针对某个特定日期）
      if (isRepeat && sm >= 0 && em > sm) {
        var ws = hmToMin(state.settings.workStart), we = hmToMin(state.settings.workEnd);
        var ls = hmToMin(state.settings.lunchStart), le = hmToMin(state.settings.lunchEnd);
        if (sm < ws || em > we) {
          msgs.push({ level: 'warn', text: '固定时段落在工作时段（' + state.settings.workStart + '–' + state.settings.workEnd + '）之外' });
        } else if (ls < le && sm < le && em > ls) {
          msgs.push({ level: 'warn', text: '固定时段占用了午休（' + state.settings.lunchStart + '–' + state.settings.lunchEnd + '）' });
        }
      } else if (dm && sm >= 0 && em > sm) {
        var dayMs = new Date(+dm[1], +dm[2] - 1, +dm[3]).getTime();
        var endMs = dayMs + em * 60000;
        if (dlMs != null && endMs > dlMs + 60000) {
          msgs.push({ level: 'danger', text: '固定时段结束（' + e.lockEnd + '）晚于截止时间（' + fmtDeadline(dlIso) + '）' });
        }
        var ws = hmToMin(state.settings.workStart), we = hmToMin(state.settings.workEnd);
        var ls = hmToMin(state.settings.lunchStart), le = hmToMin(state.settings.lunchEnd);
        if (sm < ws || em > we) {
          msgs.push({ level: 'warn', text: '固定时段落在工作时段（' + state.settings.workStart + '–' + state.settings.workEnd + '）之外' });
        } else if (ls < le && sm < le && em > ls) {
          msgs.push({ level: 'warn', text: '固定时段占用了午休（' + state.settings.lunchStart + '–' + state.settings.lunchEnd + '）' });
        }
        (state.events || []).concat(state.blocks || []).forEach(function (u) {
          if (!u || !Scheduler.unitOccursOn(u, e.lockDate)) return;
          if (sm < u.endMin && em > u.startMin) {
            var nm = u.kind === 'focus' ? '专注时段' : (u.title || (u.label ? '空出时段' : '固定日程'));
            msgs.push({ level: 'warn', text: '与「' + nm + ' ' + fmtMin(u.startMin) + '–' + fmtMin(u.endMin) + '」时间重叠' });
          }
        });
        (state.tasks || []).forEach(function (o) {
          if (!o || o.id === e.taskId || o.done || !o.lock || o.lock.date !== e.lockDate) return;
          if (sm < o.lock.endMin && em > o.lock.startMin) {
            msgs.push({ level: 'warn', text: '与「' + o.title + '」的固定时段重叠' });
          }
        });
      }
    }
    return msgs;
  }
  function updateEditWarn() {
    var el = document.getElementById('editWarn');
    if (!el) return;
    var msgs = editWarnMessages(state.ui.editing);
    if (!msgs.length) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = msgs.map(function (m) {
      return '<div class="edit-warn-item ' + m.level + '">⚠ ' + esc(m.text) + '</div>';
    }).join('');
  }
  function syncEditingFromDOM() {
    var e = state.ui.editing;
    if (!e) return;
    var pairs = [
      ['editTitle', 'title'], ['editEst', 'estMin'], ['editDeadline', 'deadlineLocal'],
      ['editLockDate', 'lockDate'], ['editLockStart', 'lockStart'], ['editLockEnd', 'lockEnd']
    ];
    pairs.forEach(function (p) {
      var el = document.getElementById(p[0]);
      if (el) e[p[1]] = el.value;
    });
  }
  function openEditTask(taskId) {
    var t = findTask(taskId);
    if (!t) return;
    if (state.ui.delaying) { state.ui.delaying = null; renderDelayModal(); }
    var p = state.schedule && state.schedule.placements ? state.schedule.placements[taskId] : null;
    var lock = t.lock && t.lock.date ? t.lock : null;
    var todayKey = Scheduler.dateKey(new Date());
    var defDate = lock ? lock.date : (p && p.dayKey ? p.dayKey : todayKey);
    var est = Math.max(5, Math.round(Number(t.estMin) || 30));
    var startStr = lock ? Scheduler.fmtMin(lock.startMin) : (p ? Scheduler.fmtMin(p.startMin) : '09:00');
    var endStr = lock ? Scheduler.fmtMin(lock.endMin) : (p ? Scheduler.fmtMin(p.endMin) : Scheduler.fmtMin(Math.min(24 * 60 - 1, 9 * 60 + est)));
    state.ui.editing = {
      taskId: taskId,
      title: t.title,
      importance: t.importance || 'medium',
      estMin: est,
      deadlineLocal: isoToLocalInput(t.deadline),
      lockEnabled: !!(lock || (t.repeat && t.repeat.freq)),
      lockDate: defDate,
      lockStart: startStr,
      lockEnd: endStr,
      repeatFreq: (t.repeat && t.repeat.freq) ? t.repeat.freq : 'once',
      repeatWeekdays: (t.repeat && t.repeat.weekdays) ? t.repeat.weekdays.slice() : []
    };
    renderEditModal();
    var titleEl = document.getElementById('editTitle');
    if (titleEl) { try { titleEl.focus(); titleEl.setSelectionRange(titleEl.value.length, titleEl.value.length); } catch (e2) {} }
  }
  function closeEditModal() {
    if (!state.ui.editing) return;
    state.ui.editing = null;
    renderEditModal();
  }
  function saveEditTask() {
    var e = state.ui.editing;
    if (!e) return;
    syncEditingFromDOM();
    var t = findTask(e.taskId);
    if (!t) { closeEditModal(); return; }
    var title = String(e.title || '').trim();
    if (!title) { toast('任务标题不能为空'); return; }
    var estMin = Math.round(Number(e.estMin));
    if (!isFinite(estMin) || estMin < 5) { toast('预计时长至少 5 分钟'); return; }
    var deadlineIso = localInputToIso(e.deadlineLocal);
    if (String(e.deadlineLocal || '').trim() && !deadlineIso) { toast('截止时间格式无效'); return; }
    var lock = null;
    var repeat = null;
    if (e.lockEnabled) {
      var sm = hmToMin(e.lockStart), em = hmToMin(e.lockEnd);
      if (!(sm >= 0 && em >= 0 && em > sm)) { toast('固定时段的结束时间需晚于开始时间'); return; }
      var freq = e.repeatFreq === 'daily' ? 'daily' : (e.repeatFreq === 'weekly' ? 'weekly' : 'once');
      if (freq === 'once') {
        var dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(e.lockDate || ''));
        if (!dm) { toast('请选择固定时段的日期'); return; }
        var dayObj = new Date(+dm[1], +dm[2] - 1, +dm[3]);
        if (isNaN(dayObj.getTime())) { toast('固定时段日期无效'); return; }
        if (dayObj.getTime() + em * 60000 <= Date.now()) { toast('固定时段需晚于当前时间'); return; }
        lock = { date: e.lockDate, startMin: sm, endMin: em };
      } else {
        var wds = (e.repeatWeekdays || []).filter(function (w) { return w >= 0 && w <= 6; });
        if (freq === 'weekly' && !wds.length) { toast('请至少选择一个星期'); return; }
        repeat = { freq: freq, weekdays: freq === 'weekly' ? wds.slice().sort(function (a, b) { return a - b; }) : [], startMin: sm, endMin: em };
      }
    }
    var cancelled = invalidatePending();
    var prev = state.schedule;
    var before = prev && prev.placements ? prev.placements[t.id] : null;
    t.title = title;
    t.importance = e.importance || t.importance || 'medium';
    t.estMin = estMin;
    // 已有完成进度时按新的总时长限制已完成分钟数（至少给剩余留 5 分钟）
    if (Number(t.doneMin) > 0) {
      t.doneMin = Math.min(Math.round(Number(t.doneMin)), Math.max(0, estMin - 5));
      if (t.doneMin <= 0) delete t.doneMin;
    }
    t.deadline = deadlineIso;
    if (lock) { t.lock = lock; delete t.repeat; }
    else if (repeat) { t.repeat = repeat; delete t.lock; }
    else { delete t.lock; delete t.repeat; }
    recomputeSchedule(prev);
    state.ui.editing = null;
    renderEditModal();
    save();
    render();
    var after = state.schedule && state.schedule.placements ? state.schedule.placements[t.id] : null;
    var moveText = '';
    if (repeat && after) moveText = '，已设为' + (repeat.freq === 'daily' ? '每天' : '每周' + repeat.weekdays.map(function (w) { return WEEK[w].replace(/^周/, ''); }).join('、')) + ' ' + after.timeRange + ' 固定';
    else if (lock && after) moveText = '，已固定在 ' + after.dayLabel + ' ' + after.timeRange;
    else if (after && (!before || before.start !== after.start)) moveText = '，排程 ' + after.dayLabel + ' ' + after.timeRange;
    else if (!after) moveText = '，当前排不进可用时段';
    var h = scheduleHealthFor(state.schedule);
    var own = h.issues.filter(function (i) { return i.taskId === t.id || (i.taskIds && i.taskIds.indexOf(t.id) >= 0); });
    toast((cancelled ? '原待确认调整已作废；' : '') + '已保存「' + t.title + '」' + moveText + (own.length ? '；⚠ ' + own[0].message : ''));
  }
  function deleteEditTask() {
    var e = state.ui.editing;
    if (!e) return;
    var t = findTask(e.taskId);
    if (!t) { closeEditModal(); return; }
    if (!window.confirm('确定删除任务「' + t.title + '」吗？此操作不可恢复。')) return;
    var cancelled = invalidatePending();
    var prev = state.schedule;
    state.tasks = state.tasks.filter(function (x) { return x.id !== e.taskId; });
    state.ui.editing = null;
    renderEditModal();
    recomputeSchedule(prev);
    save();
    render();
    toast((cancelled ? '原待确认调整已作废；' : '') + '已删除任务「' + t.title + '」并重排');
  }

  /* ---------------- 手动延后弹窗（超截止 / 排程不合理时提醒） ---------------- */
  function msToLocalInput(ms) {
    var d = new Date(ms);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function parseLocalStart(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(v || ''));
    if (!m) return null;
    var d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, 0);
    if (isNaN(d.getTime())) return null;
    return { date: m[1] + '-' + m[2] + '-' + m[3], startMin: (+m[4]) * 60 + (+m[5]), dayMs: d.getTime() };
  }
  function delayDayLabel(key) {
    var p = String(key || '').split('-');
    if (p.length !== 3) return String(key || '');
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    var diff = Math.round((Scheduler.startOfDay(d) - Scheduler.startOfDay(new Date())) / 86400000);
    return diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : ((d.getMonth() + 1) + '/' + d.getDate() + ' ' + WEEK[d.getDay()]);
  }
  function delayDurationOf(t) {
    if (t && t.lock && isFinite(t.lock.startMin) && isFinite(t.lock.endMin) && t.lock.endMin > t.lock.startMin) {
      return Math.round(t.lock.endMin - t.lock.startMin);
    }
    return Scheduler.remainingOf(t);
  }
  /** 若候选开始时间落在午休或下班后，自动顺到下一个合理时段（默认建议不触发无意义的提醒） */
  function nextReasonableStart(baseMs, dur) {
    var ws = Scheduler.parseHM(state.settings.workStart, 540);
    var we = Scheduler.parseHM(state.settings.workEnd, 1080);
    var ls = Scheduler.parseHM(state.settings.lunchStart, 720);
    var le = Scheduler.parseHM(state.settings.lunchEnd, 780);
    var t = new Date(baseMs);
    for (var iter = 0; iter < 40; iter++) {
      var dayStart = Scheduler.startOfDay(t).getTime();
      var startMin = t.getHours() * 60 + t.getMinutes();
      if (startMin < ws) startMin = ws;
      if (startMin + dur > we) {
        var nd = Scheduler.addDays(Scheduler.startOfDay(t), 1);
        t = new Date(nd.getTime() + ws * 60000);
        continue;
      }
      if (ls < le && startMin < le && startMin + dur > ls) {
        startMin = le;
        if (startMin + dur > we) continue;
      }
      return dayStart + startMin * 60000;
    }
    return baseMs;
  }
  function defaultDelayStart(t) {
    var nowMs = Date.now();
    var p = state.schedule && state.schedule.placements ? state.schedule.placements[t.id] : null;
    var base = p ? Date.parse(p.end) : nowMs;
    if (!isFinite(base) || base < nowMs) base = nowMs;
    base = Math.ceil(base / (5 * 60000)) * 5 * 60000;
    base = nextReasonableStart(base, delayDurationOf(t));
    return msToLocalInput(base);
  }
  /** 预览延后结果：返回新时段、是否可确认、以及该任务自身 / 连带产生的风险提醒 */
  function delayPreview(task, startLocal) {
    var st = parseLocalStart(startLocal);
    var dur = delayDurationOf(task);
    if (!st) return { ok: false, error: '请选择有效的延后开始时间', dur: dur, warnings: [] };
    var endMin = st.startMin + dur;
    if (endMin > 24 * 60) {
      return { ok: false, error: '延后后结束时间超过当天 24:00，请提前开始时间或缩短任务时长', dur: dur, warnings: [] };
    }
    if (st.dayMs + st.startMin * 60000 < Date.now() - 60000) {
      return { ok: false, error: '延后时间不能早于当前时间', dur: dur, warnings: [] };
    }
    var nextTasks = state.tasks.map(function (t) {
      if (t.id !== task.id) return t;
      var c = Object.assign({}, t);
      c.lock = { date: st.date, startMin: st.startMin, endMin: endMin };
      return c;
    });
    var settings = schedulerSettings();
    var now = new Date();
    var nowMs = now.getTime();
    var sim = Scheduler.scheduleWithProtection({
      tasks: nextTasks, events: state.events, blocks: state.blocks, settings: settings, now: now
    }, state.schedule);
    var simHealth = Health.analyze(sim, nextTasks, settings, state.events, state.blocks, nowMs);
    var baseHealth = Health.analyze(state.schedule || { placements: {}, unplaced: [] }, state.tasks, settings, state.events, state.blocks, nowMs);
    var baseKeys = {};
    baseHealth.issues.forEach(function (i) { baseKeys[i.key] = true; });
    var warnings = simHealth.issues.filter(function (i) {
      if (i.taskId === task.id || (i.taskIds && i.taskIds.indexOf(task.id) >= 0)) return true;
      return !baseKeys[i.key];
    });
    var levelRank = { danger: 0, warn: 1, info: 2 };
    warnings.sort(function (a, b) {
      var ao = (a.taskId === task.id || (a.taskIds && a.taskIds.indexOf(task.id) >= 0)) ? 0 : 1;
      var bo = (b.taskId === task.id || (b.taskIds && b.taskIds.indexOf(task.id) >= 0)) ? 0 : 1;
      return (ao - bo) || (levelRank[a.level] - levelRank[b.level]) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    });
    return {
      ok: true, error: '', dur: dur, date: st.date, startMin: st.startMin, endMin: endMin,
      dayLabel: delayDayLabel(st.date), range: fmtMin(st.startMin) + '–' + fmtMin(endMin),
      warnings: warnings
    };
  }
  function delayModalHTML() {
    var d = state.ui.delaying;
    if (!d) return '';
    var t = findTask(d.taskId);
    if (!t) return '';
    var pv = delayPreview(t, d.startLocal);
    var p = state.schedule && state.schedule.placements ? state.schedule.placements[d.taskId] : null;
    var curText = p ? (p.dayLabel + ' ' + p.timeRange) : '当前未排入';
    var ddlText = t.deadline ? fmtDeadline(t.deadline) : '无截止';
    var dur = delayDurationOf(t);
    var quick = [30, 60, 120].map(function (m) {
      return '<button class="delay-quick" data-action="delay-shift" data-min="' + m + '" title="在当前选择的时间上再往后推 ' + m + ' 分钟">+' +
        (m < 60 ? (m + ' 分钟') : ((m / 60) + ' 小时')) + '</button>';
    }).join('');
    var previewHtml;
    if (!pv.ok) {
      previewHtml = '<div class="delay-preview err">⚠ ' + esc(pv.error) + '</div>';
    } else {
      previewHtml = '<div class="delay-preview">新时段：<b>' + esc(pv.dayLabel + ' ' + pv.range) + '</b>（时长 ' + esc(fmtDur(pv.dur)) + '）</div>';
      if (pv.warnings.length) {
        previewHtml += '<div class="delay-warn">' +
          '<div class="delay-warn-title">⚠ 提醒：这次延后存在 ' + pv.warnings.length + ' 项问题</div>' +
          pv.warnings.slice(0, 5).map(function (w) {
            return '<div class="delay-warn-item ' + esc(w.level) + '">· ' + esc(w.message) + '</div>';
          }).join('') +
          (pv.warnings.length > 5 ? '<div class="delay-warn-item">…另有 ' + (pv.warnings.length - 5) + ' 项</div>' : '') +
        '</div>';
      } else {
        previewHtml += '<div class="delay-ok">✓ 未发现超截止或排程冲突，确认后可延后</div>';
      }
    }
    var confirmLabel = (pv.ok && pv.warnings.length) ? '仍要延后' : '确认延后';
    return '<div class="edit-panel glass delay-panel" role="dialog" aria-label="手动延后任务">' +
      '<div class="edit-head"><span class="edit-title">手动延后任务</span>' +
        '<button class="slot-del" data-action="delay-cancel" title="关闭（Esc）">&times;</button></div>' +
      '<div class="delay-task"><b>' + esc(t.title) + '</b><span>当前：' + esc(curText) + ' · 截止：' + esc(ddlText) + '</span></div>' +
      '<label class="edit-field"><span>延后到（开始时间，时长保持 ' + esc(fmtDur(dur)) + '）</span>' +
        '<input id="delayStart" type="datetime-local" value="' + esc(d.startLocal) + '"></label>' +
      '<div class="delay-quicks">' + quick +
        '<button class="delay-quick" data-action="delay-tomorrow" title="延后到明天工作开始时间">明天 ' + esc(state.settings.workStart) + '</button>' +
      '</div>' +
      '<div id="delayPreview">' + previewHtml + '</div>' +
      (t.lock
        ? '<div class="edit-hint">该任务当前为手动固定时段，延后会更新为新的固定时段。</div>'
        : '<div class="edit-hint">延后会固定到你选择的新时段，其他任务自动避让并重排；之后可在任务编辑里取消固定，恢复自动排程。</div>') +
      '<div class="edit-actions">' +
        (t.lock ? '<button class="btn-ghost" data-action="delay-unlock" title="取消固定时段，恢复按重要程度自动排程">恢复自动排程</button>' : '') +
        '<span class="edit-spacer"></span>' +
        '<button class="btn-ghost" data-action="delay-cancel">取消</button>' +
        '<button class="btn-primary' + (pv.ok && pv.warnings.length ? ' warn' : '') + '" data-action="delay-confirm"' + (pv.ok ? '' : ' disabled') + '>' + confirmLabel + '</button>' +
      '</div>' +
    '</div>';
  }
  function renderDelayModal() {
    var el = document.getElementById('delayModal');
    if (!el) return;
    if (!state.ui.delaying) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = delayModalHTML();
  }
  function openDelayModal(taskId, startLocal) {
    var t = findTask(taskId);
    if (!t) return;
    if (t.done) { toast('已完成的任务无需延后'); return; }
    if (state.ui.editing) { state.ui.editing = null; renderEditModal(); }
    state.ui.delaying = { taskId: taskId, startLocal: startLocal || defaultDelayStart(t) };
    renderDelayModal();
    var inp = document.getElementById('delayStart');
    if (inp) { try { inp.focus(); } catch (e) { /* ignore */ } }
  }
  function closeDelayModal() {
    if (!state.ui.delaying) return;
    state.ui.delaying = null;
    renderDelayModal();
  }
  function shiftDelayStart(minutes) {
    var d = state.ui.delaying;
    if (!d) return;
    var st = parseLocalStart(d.startLocal);
    if (!st) return;
    var ms = st.dayMs + st.startMin * 60000 + minutes * 60000;
    d.startLocal = msToLocalInput(ms);
    renderDelayModal();
  }
  function setDelayTomorrow() {
    var d = state.ui.delaying;
    if (!d) return;
    var tm = Scheduler.addDays(Scheduler.startOfDay(new Date()), 1);
    var ws = Scheduler.parseHM(state.settings.workStart, 540);
    d.startLocal = msToLocalInput(tm.getTime() + ws * 60000);
    renderDelayModal();
  }
  function confirmDelay() {
    var d = state.ui.delaying;
    if (!d) return;
    var t = findTask(d.taskId);
    if (!t) { closeDelayModal(); return; }
    var pv = delayPreview(t, d.startLocal);
    if (!pv.ok) { toast(pv.error || '延后时间无效'); return; }
    var cancelled = invalidatePending();
    var prev = state.schedule;
    t.lock = { date: pv.date, startMin: pv.startMin, endMin: pv.endMin };
    recomputeSchedule(prev);
    state.ui.delaying = null;
    renderDelayModal();
    save();
    render();
    var dangerN = 0;
    pv.warnings.forEach(function (w) { if (w.level === 'danger') dangerN++; });
    var tail = pv.warnings.length
      ? ('；⚠ ' + (dangerN ? ('有 ' + dangerN + ' 项较严重问题：') : ('有 ' + pv.warnings.length + ' 项提醒：')) + pv.warnings[0].message + (pv.warnings.length > 1 ? ' 等' : ''))
      : '';
    window.__lastDelayWarnings = pv.warnings;
    toast((cancelled ? '原待确认调整已作废；' : '') + '已延后「' + t.title + '」到 ' + pv.dayLabel + ' ' + pv.range + tail);
  }
  function unlockDelayTask() {
    var d = state.ui.delaying;
    if (!d) return;
    var t = findTask(d.taskId);
    if (!t) { closeDelayModal(); return; }
    var cancelled = invalidatePending();
    var prev = state.schedule;
    delete t.lock;
    recomputeSchedule(prev);
    state.ui.delaying = null;
    renderDelayModal();
    save();
    render();
    toast((cancelled ? '原待确认调整已作废；' : '') + '已恢复自动排程：' + t.title);
  }

  /* ---------------- 未完成续排弹窗 / 到时未完成提示卡 ---------------- */
  function unfinishedPresetList(R0) {
    function r5(n) { return Math.max(5, Math.round(n / 5) * 5); }
    var half = Math.min(R0, r5(R0 / 2));
    var almost = Math.min(R0, Math.max(5, Math.min(15, r5(R0 / 4))));
    var list = [
      { key: 'none', label: '几乎没做', val: R0, desc: '还剩 ' + fmtDur(R0) },
      { key: 'half', label: '做了一半', val: half, desc: '还剩 ' + fmtDur(half) },
      { key: 'almost', label: '快做完了', val: almost, desc: '还剩 ' + fmtDur(almost) }
    ];
    return list;
  }
  function unfinishedModalHTML() {
    var u = state.ui.unfinished;
    if (!u) return '';
    var t = findTask(u.taskId);
    if (!t) return '';
    var est = Math.max(5, Math.round(Number(t.estMin) || 30));
    var R0 = Scheduler.remainingOf(t);
    var doneBefore = Math.max(0, est - R0);
    var p0 = state.schedule && state.schedule.placements ? state.schedule.placements[t.id] : null;
    var planText = p0 ? ((p0.dayLabel ? p0.dayLabel + ' ' : '') + p0.timeRange) : '尚未排入';
    var dlIso = u.pendingRelax || t.deadline || null;
    var dlText = dlIso ? fmtDeadline(dlIso) : '无截止';
    var pv = unfinishedPreview(u) || { ok: false, error: '预览失败', warnings: [], suggestions: [] };

    // 1) 进度选择
    var presets = unfinishedPresetList(R0);
    var chips = presets.map(function (p) {
      var on = Math.abs(p.val - u.remainingMin) < 1;
      return '<button class="pchip unf-chip' + (on ? ' on' : '') + '" data-action="unf-preset" data-min="' + p.val + '">' +
        '<b>' + esc(p.label) + '</b><small>' + esc(p.desc) + '</small></button>';
    }).join('');
    var progressHtml = '<div class="unf-sec">' +
      '<div class="unf-sec-title"><span>这次完成了多少？</span><small>剩余 ' + esc(fmtDur(u.remainingMin)) + ' / 共 ' + est + ' 分钟</small></div>' +
      '<div class="unf-chips">' + chips + '</div>' +
      '<div class="unf-custom"><span>自定义剩余</span>' +
        '<input id="unfinishedRemain" type="number" min="5" max="' + est + '" step="5" value="' + esc(String(u.remainingMin)) + '"><span>分钟</span>' +
        '<small>' + (doneBefore > 0 ? '此前已完成 ' + doneBefore + ' 分钟，' : '') + '至少保留 5 分钟</small></div>' +
    '</div>';

    // 2) 下次继续方式
    var modesHtml = '<div class="unf-modes">' +
      '<button class="unf-mode' + (u.mode === 'smart' ? ' on' : '') + '" data-action="unf-mode" data-mode="smart"><b>智能安排</b><small>自动排进下一个合适空档</small></button>' +
      '<button class="unf-mode' + (u.mode === 'manual' ? ' on' : '') + '" data-action="unf-mode" data-mode="manual"><b>自己选时间</b><small>指定日期与开始时间</small></button>' +
    '</div>';

    var pendingBits = [];
    if (u.pendingRelax) {
      pendingBits.push('<span class="unf-pending">将把截止放宽到 <b>' + esc(fmtDeadline(u.pendingRelax)) + '</b><button class="unf-link" data-action="unf-relax-clear">撤销</button></span>');
    }
    if (u.pendingExtras && u.pendingExtras.length) {
      var exTxt = u.pendingExtras.map(function (ex) { return Unfinished.dayLabelOf(ex.date, new Date()) + ' ' + fmtMin(ex.startMin) + '–' + fmtMin(ex.endMin); }).join('、');
      pendingBits.push('<span class="unf-pending">将为 <b>' + esc(exTxt) + '</b> 增加可排时间<button class="unf-link" data-action="unf-extra-clear">撤销</button></span>');
    }
    var pendingHtml = pendingBits.length ? '<div class="unf-pending-row">' + pendingBits.join('') + '</div>' : '';

    var body = '';
    if (u.mode === 'smart') {
      if (pv.ok) {
        body += '<div class="unf-prev ok"><div class="unf-prev-head">✓ ' + esc(pv.headline || ('预计 ' + pv.placementLabel + ' 完成')) + '</div>' +
          '<div class="unf-prev-sub">' +
          (pv.deadlineMs != null ? ('截止 ' + esc(pv.deadlineLabel) + ' · ') : '未设截止时间 · ') +
          '剩余 ' + esc(fmtDur(pv.remainingMin)) + ' 分钟会排进这个时段，其他任务按重要程度自动重排避开' +
          '</div></div>';
      } else {
        body += '<div class="unf-prev bad"><div class="unf-prev-head">⚠ ' + esc(pv.message || pv.error || '按当前空档无法在截止前完成') + '</div>' +
          (pv.gap ? '<div class="unf-prev-sub">截止前可用空档共 ' + esc(fmtDur(pv.gap.freeMin)) + '，最长连续 ' + esc(fmtDur(pv.gap.maxGapMin)) + '</div>' : '') +
          '</div>';
        if (pv.suggestions && pv.suggestions.length) {
          body += '<div class="unf-askq"><b>要不要让那一天多出时间来完成？</b>' +
            '<span>只在你确认后增加这一天的可排时段（不会超过截止时间），点一下查看效果：</span></div>' +
            '<div class="unf-sugs">' + pv.suggestions.map(function (s) {
              return '<button class="unf-sug" data-action="unf-suggest" data-key="' + esc(s.key) + '" title="' + esc(s.sub) + '">' +
                '<b>' + esc(s.label) + '</b><small>' + esc(s.sub) + '</small></button>';
            }).join('') + '</div>';
        } else if (pv.relax || pv.status === 'overdue' || pv.status === 'late') {
          var why = pv.status === 'overdue'
            ? '截止时间已经过去，无法再在截止前完成；可以放宽截止时间后继续，或缩短剩余时长。'
            : (pv.status === 'late'
              ? '按当前空档最早也只能排到截止之后；可以放宽截止时间，或切到「自己选时间」挑一个更早的时间。'
              : '即使延长某一天的时间也排不进截止前；可以缩短剩余时长，或放宽截止时间。');
          body += '<div class="unf-note">' + esc(why) + '</div>';
        }
        if (pv.relax) {
          body += '<div class="unf-relaxrow"><button class="btn-ghost" data-action="unf-relax">' + esc(pv.relax.label) + '（按预计完成时间）</button>' +
            '<span class="unf-relaxhint">放宽截止时间属于修改任务截止，需要你点这一下确认；确认后可继续安排。</span></div>';
        }
        if (!pv.suggestions.length && !pv.relax && pv.status !== 'overdue' && pv.status !== 'late') {
          body += '<div class="unf-note">没有可用的延长方案：可以缩短剩余时长、放宽截止时间，或切到「自己选时间」。</div>';
        }
      }
    } else {
      if (pv.ok) {
        body += '<div class="unf-prev ok"><div class="unf-prev-head">✓ ' + esc(pv.headline || ('固定为 ' + pv.dayLabel + ' ' + pv.range)) + '</div>' +
          '<div class="unf-prev-sub">该时段固定安排，其他任务自动避让重排</div></div>';
        if (pv.warnings && pv.warnings.length) {
          body += '<div class="delay-warn"><div class="delay-warn-title">⚠ 这个时间有 ' + pv.warnings.length + ' 项提醒</div>' +
            pv.warnings.slice(0, 4).map(function (w) { return '<div class="delay-warn-item ' + esc(w.level) + '">· ' + esc(w.message) + '</div>'; }).join('') +
            (pv.warnings.length > 4 ? '<div class="delay-warn-item">…另有 ' + (pv.warnings.length - 4) + ' 项</div>' : '') +
            '</div>';
        }
      } else {
        body += '<div class="unf-prev bad"><div class="unf-prev-head">⚠ ' + esc(pv.error || pv.message || '无法安排') + '</div></div>';
        if (pv.canRelax) {
          body += '<div class="unf-relaxrow"><button class="btn-ghost" data-action="unf-relax">' + esc(pv.relaxLabel || '放宽截止时间') + '</button>' +
            '<span class="unf-relaxhint">当前时间会晚于截止；请选一个更早的时间，或先放宽截止时间（需要你确认）。</span></div>';
        }
      }
      var sp = null;
      try { sp = Unfinished.previewSmart(unfinishedOpts(u)); } catch (e2) { sp = null; }
      var tomorrowStart = '';
      try {
        var tmKey = Scheduler.dateKey(Scheduler.addDays(Scheduler.startOfDay(new Date()), 1));
        tomorrowStart = tmKey + 'T' + state.settings.workStart;
      } catch (e3) { tomorrowStart = ''; }
      body += '<label class="edit-field"><span>下次继续的开始时间（剩余 ' + esc(fmtDur(u.remainingMin)) + ' 分钟）</span>' +
        '<input id="unfinishedManual" type="datetime-local" value="' + esc(u.manualStart) + '"></label>' +
        '<div class="delay-quicks">' +
          (sp && sp.ok && sp.placement ? '<button class="delay-quick" data-action="unf-quick" data-start="' + esc(sp.placement.dayKey + 'T' + fmtMin(sp.placement.startMin)) + '">下一个空档 ' + esc(sp.placement.dayLabel + ' ' + sp.placement.timeRange) + '</button>' : '') +
          (tomorrowStart ? '<button class="delay-quick" data-action="unf-quick" data-start="' + esc(tomorrowStart) + '" title="明天工作开始时">明天 ' + esc(state.settings.workStart) + '</button>' : '') +
        '</div>';
    }

    var confirmLabel = u.mode === 'manual' ? '按这个时间继续' : '按智能安排继续';
    var cashTxt = u.mode === 'manual' ? '结束时间不能晚于截止时间；固定后其他任务自动避让。' : '确认后按剩余时长重新排程；不会超过截止时间。';
    return '<div class="edit-panel glass unf-panel" role="dialog" aria-label="未完成任务继续安排">' +
      '<div class="edit-head"><span class="edit-title">未完成 · 继续安排</span>' +
        '<button class="slot-del" data-action="unf-cancel" title="关闭（Esc）">&times;</button></div>' +
      '<div class="delay-task"><b>' + esc(t.title) + '</b><span>原计划：' + esc(planText) + ' · 截止：' + esc(dlText) +
        (doneBefore > 0 ? ' · 此前已完成 ' + esc(fmtDur(doneBefore)) : '') + '</span></div>' +
      progressHtml + modesHtml + pendingHtml + body +
      '<div class="edit-hint">' + esc(cashTxt) + '</div>' +
      '<div class="edit-actions">' +
        '<button class="btn-ghost" data-action="unf-done" title="直接标记为已完成">标记已完成</button>' +
        '<span class="edit-spacer"></span>' +
        '<button class="btn-ghost" data-action="unf-cancel">取消</button>' +
        '<button class="btn-primary" data-action="unf-confirm"' + (pv.ok ? '' : ' disabled') + '>' + esc(confirmLabel) + '</button>' +
      '</div>' +
    '</div>';
  }
  function renderUnfinishedModal() {
    var el = document.getElementById('unfinishedModal');
    if (!el) return;
    if (!state.ui.unfinished) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = unfinishedModalHTML();
  }
  function unfinishedAskBannerHTML() {
    var ask = state.ui.unfinishedAsk || [];
    if (!ask.length) return '';
    var item = ask[0];
    var t = findTask(item.taskId);
    if (!t || t.done) return '';
    return '<section class="card unf-ask">' +
      '<div class="unf-ask-head"><span class="unf-ask-dot">&#9200;</span><b>计划时段已结束 · 完成了吗？</b>' +
        (ask.length > 1 ? '<span class="unf-ask-more">另有 ' + (ask.length - 1) + ' 项待确认</span>' : '') +
        '<button class="slot-del" data-action="unfinished-ignore" data-task="' + esc(t.id) + '" title="先忽略（下次该任务时段结束时仍会提醒）">&times;</button></div>' +
      '<div class="unf-ask-body"><span class="unf-ask-task">' + esc(t.title) + '</span>' +
        '<span class="unf-ask-meta">原计划 ' + esc((item.dayLabel ? item.dayLabel + ' ' : '') + item.timeRange) +
          (t.deadline ? ' · 截止 ' + esc(fmtDeadline(t.deadline)) : ' · 无截止') +
          (t.doneMin > 0 ? ' · 已完成 ' + esc(fmtDur(t.doneMin)) : '') + '</span></div>' +
      '<div class="unf-ask-desc">如果还没做完，记录完成了多少后选择下次继续的时间（不会超过截止时间）；也可以直接标记完成。</div>' +
      '<div class="unf-ask-actions">' +
        '<button class="btn-ghost" data-action="unfinished-done" data-task="' + esc(t.id) + '">已完成</button>' +
        '<button class="btn-primary" data-action="unfinished-open" data-task="' + esc(t.id) + '">没做完，继续安排</button>' +
        '<button class="btn-ghost" data-action="unfinished-ignore" data-task="' + esc(t.id) + '">先忽略</button>' +
      '</div>' +
    '</section>';
  }

  /* ---------------- 时间轴拖拽改期 ---------------- */
  /** 缓存当天分组与时间行的几何信息：拖拽期间预览条绝对定位、不挤压行，避免坐标反馈抖动 */
  function captureDragGeometry() {
    var groups = Array.prototype.slice.call(document.querySelectorAll('.day-group[data-date]'));
    return groups.map(function (g) {
      var gr = g.getBoundingClientRect();
      var head = g.querySelector('.day-head');
      var rows = [];
      Array.prototype.slice.call(g.querySelectorAll('.trow')).forEach(function (el) {
        var st = Number(el.dataset.startMin), en = Number(el.dataset.endMin);
        if (!isFinite(st) || !isFinite(en)) return;
        var r = el.getBoundingClientRect();
        rows.push({ startMin: st, endMin: en, top: r.top, bottom: r.bottom });
      });
      return {
        el: g, date: g.dataset.date,
        top: gr.top, bottom: gr.bottom,
        dayTop: head ? head.getBoundingClientRect().bottom : gr.top,
        rows: rows
      };
    });
  }
  function findDayGeometry(geometry, clientY) {
    var hit = null, nearest = null, best = Infinity;
    (geometry || []).forEach(function (g) {
      if (clientY >= g.top && clientY <= g.bottom) { hit = g; }
      else {
        var dist = Math.min(Math.abs(clientY - g.top), Math.abs(clientY - g.bottom));
        if (dist < best) { best = dist; nearest = g; }
      }
    });
    return hit || (best <= 48 ? nearest : null);
  }
  function updateDragPreview(clientX, clientY) {
    var d = state.ui.dragging;
    if (!d || !d.active) return;
    var t = findTask(d.taskId);
    if (!t) return;
    var geom = findDayGeometry(d.geometry, clientY);
    var slot = document.getElementById('dragSlot');
    var ghost = document.getElementById('dragGhost');
    if (!geom) {
      d.target = null; d.preview = null; d.lastKey = null;
      if (slot && slot.parentNode) slot.parentNode.removeChild(slot);
      if (ghost) ghost.hidden = true;
      return;
    }
    if (!slot) { slot = document.createElement('div'); slot.id = 'dragSlot'; }
    var res = Drag.resolveTarget({
      pointerY: clientY, dayTop: geom.dayTop, rows: geom.rows,
      workStart: Scheduler.parseHM(state.settings.workStart, 540),
      duration: delayDurationOf(t), step: Drag.STEP, pxPerHour: Drag.PX_PER_HOUR
    });
    var dayMs = Date.parse(geom.date + 'T00:00:00');
    var startLocal = isFinite(dayMs) ? msToLocalInput(dayMs + res.startMin * 60000) : '';
    var key = geom.date + ':' + res.startMin;
    if (key !== d.lastKey) {
      d.lastKey = key;
      d.target = { date: geom.date, startMin: res.startMin, endMin: res.endMin, startLocal: startLocal };
      d.preview = startLocal ? delayPreview(t, startLocal) : { ok: false, error: '日期无效', warnings: [] };
    }
    var pv = d.preview;
    var range = fmtMin(res.startMin) + '–' + fmtMin(res.endMin);
    var dayLabel = delayDayLabel(geom.date);
    var summary = !pv.ok ? ('⚠ ' + pv.error)
      : (pv.warnings.length
        ? ('⚠ ' + pv.warnings.length + ' 项提醒' + (pv.warnings.some(function (w) { return w.level === 'danger'; }) ? '（含较严重问题）' : '') + ' · 松手后确认')
        : '✓ 无冲突 · 松手即改期');
    var levelCls = !pv.ok ? 'invalid'
      : (pv.warnings.some(function (w) { return w.level === 'danger'; }) ? 'danger' : (pv.warnings.length ? 'warn' : ''));
    if (slot.parentNode !== geom.el) geom.el.appendChild(slot);
    slot.className = 'drag-slot' + (levelCls ? ' ' + levelCls : '');
    slot.style.top = Math.max(0, Math.min(geom.bottom - geom.top - 30, clientY - geom.top - 16)) + 'px';
    slot.innerHTML = '↔ 改期到 <b>' + esc(dayLabel + ' ' + range) + '</b> · ' + esc(summary);
    slot.hidden = false;
    if (ghost) {
      ghost.hidden = false;
      ghost.className = 'drag-ghost' + (levelCls ? ' ' + levelCls : '');
      ghost.style.left = Math.max(8, Math.min(clientX + 14, window.innerWidth - 230)) + 'px';
      ghost.style.top = Math.max(8, Math.min(clientY - 20, window.innerHeight - 54)) + 'px';
      ghost.innerHTML = esc(t.title) + '<small>' + esc(dayLabel + ' ' + range + ' · ' + summary) + '</small>';
    }
  }
  function dragCleanup() {
    window.removeEventListener('pointermove', onDragPointerMove);
    window.removeEventListener('pointerup', onDragPointerUp);
    window.removeEventListener('pointercancel', onDragPointerCancel);
    var d = state.ui.dragging;
    if (d && d.row) d.row.classList.remove('dragging');
    document.body.classList.remove('is-dragging-task');
    var slot = document.getElementById('dragSlot');
    if (slot && slot.parentNode) slot.parentNode.removeChild(slot);
    var ghost = document.getElementById('dragGhost');
    if (ghost) ghost.hidden = true;
    state.ui.dragging = null;
  }
  function cancelDrag() { if (state.ui.dragging) dragCleanup(); }
  /** 直接落位（无风险时松手即生效）：写 task.lock，其他任务自动避让并重排 */
  function applyDragLock(t, pv) {
    var cancelled = invalidatePending();
    var prev = state.schedule;
    t.lock = { date: pv.date, startMin: pv.startMin, endMin: pv.endMin };
    recomputeSchedule(prev);
    save();
    render();
    var dangerN = pv.warnings.filter(function (w) { return w.level === 'danger'; }).length;
    var tail = pv.warnings.length
      ? ('；⚠ ' + (dangerN ? ('有 ' + dangerN + ' 项较严重问题：') : ('有 ' + pv.warnings.length + ' 项提醒：')) + pv.warnings[0].message + (pv.warnings.length > 1 ? ' 等' : ''))
      : '';
    window.__lastDragWarnings = pv.warnings;
    toast((cancelled ? '原待确认调整已作废；' : '') + '已将「' + t.title + '」改期到 ' + pv.dayLabel + ' ' + pv.range + tail + '（可在编辑任务里恢复自动排程）');
  }
  function finishDrag() {
    var d = state.ui.dragging;
    if (!d) return;
    var t = findTask(d.taskId);
    var target = d.target, pv = d.preview, wasActive = d.active;
    dragCleanup();
    if (!wasActive || !t) return;
    if (!target || !pv || !pv.ok) {
      if (pv && !pv.ok) toast(pv.error || '无法改期到该时段');
      return;
    }
    var p = state.schedule && state.schedule.placements ? state.schedule.placements[t.id] : null;
    if (p && p.dayKey === target.date && p.startMin === target.startMin) return;
    // 有风险时进入延后确认弹窗，展示逐条提醒与「仍要改期 / 取消」，与手动延后保持一致
    if (pv.warnings.length) {
      openDelayModal(t.id, target.startLocal);
      return;
    }
    applyDragLock(t, pv);
  }
  function onDragPointerMove(e) {
    var d = state.ui.dragging;
    if (!d) return;
    if (!d.active) {
      if (Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) < 6) return;
      d.active = true;
      d.geometry = captureDragGeometry();
      var vr0 = document.getElementById('viewRoot');
      d.scrollTop = vr0 ? vr0.scrollTop : 0;
      if (d.row) d.row.classList.add('dragging');
      document.body.classList.add('is-dragging-task');
    }
    var vr = document.getElementById('viewRoot');
    if (vr) {
      var r = vr.getBoundingClientRect();
      if (e.clientY < r.top + 32) vr.scrollTop -= 12;
      else if (e.clientY > r.bottom - 32) vr.scrollTop += 12;
      var delta = vr.scrollTop - d.scrollTop;
      if (delta) {
        d.scrollTop = vr.scrollTop;
        d.geometry.forEach(function (g) {
          g.top -= delta; g.bottom -= delta; g.dayTop -= delta;
          g.rows.forEach(function (rr) { rr.top -= delta; rr.bottom -= delta; });
        });
      }
    }
    updateDragPreview(e.clientX, e.clientY);
  }
  function onDragPointerUp() { finishDrag(); }
  function onDragPointerCancel() { cancelDrag(); }
  function onDragPointerDown(e) {
    if (e.button !== 0 || state.ui.dragging) return;
    if (state.pendingPlan || state.ui.delaying || state.ui.editing || state.ui.voice.phase !== 'idle') return;
    var handle = e.target && e.target.closest ? e.target.closest('.task-drag, .trow.draggable-task .trow-time') : null;
    if (!handle) return;
    var row = handle.closest('.trow.draggable-task');
    if (!row || !row.dataset.taskId) return;
    var t = findTask(row.dataset.taskId);
    if (!t || t.done) return;
    e.preventDefault();
    state.ui.dragging = {
      taskId: t.id, row: row, handle: handle, pointerId: e.pointerId,
      startX: e.clientX, startY: e.clientY, active: false,
      geometry: null, scrollTop: 0, target: null, preview: null, lastKey: null
    };
    try { handle.setPointerCapture(e.pointerId); } catch (_) { /* 合成事件无活动指针，靠 window 监听 */ }
    window.addEventListener('pointermove', onDragPointerMove);
    window.addEventListener('pointerup', onDragPointerUp);
    window.addEventListener('pointercancel', onDragPointerCancel);
  }
  function bindDragReschedule() {
    var root = document.getElementById('viewRoot');
    if (root) root.addEventListener('pointerdown', onDragPointerDown);
  }

  /* ---------------- AI 对话 ---------------- */

  function ruleChatState() {
    return {
      tasks: state.tasks,
      events: state.events,
      blocks: state.blocks,
      settings: schedulerSettings(),
      schedule: state.schedule,
      pendingAsk: state.pendingAsk
    };
  }
  /** 把对话引擎结果落到消息列表与待确认方案（仅渲染，不改排程） */
  function commitChatResult(res, source) {
    var src = source || res.source || 'rules';
    // 记下待补充的追问（下一条消息只补充时间时自动拼接）
    state.pendingAsk = res.plan ? null : (res.ask || null);
    if (res.plan) {
      var plan = res.plan;
      var msgId = uid('msg');
      var storedPlan = deepCopy({
        id: plan.id, intent: plan.intent, summary: plan.summary, risk: plan.risk, risks: plan.risks || [],
        changes: plan.changes, addedEvents: plan.addedEvents || null, state: plan.state, schedule: plan.schedule
      });
      state.messages.push({
        id: msgId, role: 'ai', text: res.reply, plan: storedPlan, planStatus: 'pending',
        source: src, llmCommands: res.llmCommands || null
      });
      state.pendingPlan = {
        id: plan.id, messageId: msgId, intent: plan.intent, summary: plan.summary, risk: plan.risk, risks: storedPlan.risks,
        changes: storedPlan.changes, addedEvents: storedPlan.addedEvents || null, state: storedPlan.state, schedule: storedPlan.schedule
      };
    } else {
      state.messages.push({ id: uid('msg'), role: 'ai', text: res.reply, source: src });
    }
    save();
    render();
    scrollChatBottom();
  }
  async function sendChat(rawText) {
    var text = String(rawText || '').trim();
    var attaches = (state.ui.chatAttaches || []).slice();
    if (!text && !attaches.length) { toast('先说一下你的情况，或添加截图'); return; }
    if (state.ui.chatBusy) { toast('上一条还在思考中，请稍候'); return; }

    // 已有待确认方案：旧方案作废，新方案基于当前已生效的排程计算
    if (state.pendingPlan) {
      var oldMsg = state.messages.find(function (m) { return m.id === state.pendingPlan.messageId; });
      if (oldMsg) oldMsg.planStatus = 'superseded';
      state.pendingPlan = null;
    }

    state.ui.chatDraft = '';
    if (attaches.length) {
      state.ui.chatAttaches = [];
      await sendChatWithImages(attaches, text);
      return;
    }

    state.messages.push({ id: uid('msg'), role: 'user', text: text });

    var res = null;
    var viaAI = false;
    var fallbackNote = '';

    if (state.settings.useLLM) {
      state.ui.chatBusy = true;
      var pendingId = uid('msg');
      state.messages.push({ id: pendingId, role: 'ai', text: '正在思考…', pending: true });
      save();
      render();
      scrollChatBottom();
      var req = AI.chatRequest(text, chatAiCtx());
      var r = await callLLM(req);
      var norm = (r && r.ok) ? AI.normalizeChatResult(r.content) : null;
      state.messages = state.messages.filter(function (m) { return m.id !== pendingId; });
      state.ui.chatBusy = false;
      if (norm && norm.ok) {
        if (norm.kind === 'commands') {
          try {
            // 大模型已把追问上下文合并成完整指令，这里不再让规则引擎重复拼接 pendingAsk
            res = Chat.composeCommands(norm.commands, Object.assign({}, ruleChatState(), { pendingAsk: null }), new Date());
          } catch (e) {
            console.error(e);
            res = null;
          }
          if (res) {
            viaAI = true;
            res.llmCommands = norm.commands;
            if (norm.note) res.reply = (res.reply || '') + '\n' + norm.note;
          }
        } else if (norm.kind === 'reply') {
          res = { intent: 'reply', reply: norm.reply, plan: null };
          viaAI = true;
        }
      }
      if (!res) {
        if (r && r.ok) fallbackNote = '大模型返回格式异常，已用本地规则理解';
        else if (r && !isQuietAiError(r.code)) fallbackNote = '大模型暂不可用，已用本地规则理解';
      }
    }

    if (!res) {
      try {
        res = Chat.buildPlan(text, ruleChatState(), new Date());
      } catch (err) {
        console.error(err);
        state.messages.push({ id: uid('msg'), role: 'ai', text: '抱歉，刚才处理时出了点问题，请换个说法再试一次。' });
        save(); render(); scrollChatBottom(); return;
      }
    }

    commitChatResult(res, viaAI ? 'llm' : 'rules');
    if (fallbackNote) toast(fallbackNote);
  }
  function applyPlan() {
    var plan = state.pendingPlan;
    if (!plan) return;
    var msg = state.messages.find(function (m) { return m.id === plan.messageId; });
    if (!msg) { state.pendingPlan = null; render(); return; }
    var snapshot = deepCopy({ tasks: state.tasks, events: state.events, blocks: state.blocks });
    state.tasks = deepCopy(plan.state.tasks || []);
    state.events = deepCopy(plan.state.events || []);
    state.blocks = deepCopy(plan.state.blocks || []);
    recomputeSchedule(null);
    state.undoStack.push({ snapshot: snapshot, msgId: msg.id });
    msg.planStatus = 'applied';
    state.pendingPlan = null;
    save();
    render();
    var h = scheduleHealthFor(state.schedule);
    var riskText = '';
    if (h.counts.danger > 0) riskText = '；⚠ 有 ' + h.counts.danger + ' 项排程风险（见时间轴提醒）';
    else if (h.counts.warn > 0) riskText = '；有 ' + h.counts.warn + ' 项排程提醒（见时间轴）';
    toast('已应用到时间轴' + (state.ui.view === 'chat' ? '，可切换到「排程」查看' : '，可随时撤销') + riskText);
  }
  function cancelPlan() {
    var plan = state.pendingPlan;
    if (!plan) return;
    var msg = state.messages.find(function (m) { return m.id === plan.messageId; });
    if (msg) msg.planStatus = 'cancelled';
    state.pendingPlan = null;
    save();
    render();
    toast('已撤销本次调整，排程未改动');
  }
  function undoLast() {
    var entry = state.undoStack.pop();
    if (!entry) { toast('没有可撤销的调整'); return; }
    state.tasks = deepCopy(entry.snapshot.tasks);
    state.events = deepCopy(entry.snapshot.events);
    state.blocks = deepCopy(entry.snapshot.blocks);
    recomputeSchedule(null);
    var msg = state.messages.find(function (m) { return m.id === entry.msgId; });
    if (msg) msg.planStatus = 'undone';
    save();
    render();
    toast('已撤销，排程已恢复');
  }

  /* ---------------- 设置 / 数据 ---------------- */
  async function saveLlmSettings() {
    if (!api || !api.llmSaveConfig) { toast('当前环境不支持保存 AI 配置'); return; }
    var keyEl = document.getElementById('llmKeyInput');
    var modelEl = document.getElementById('llmModelInput');
    var baseEl = document.getElementById('llmBaseInput');
    var patch = {
      model: modelEl ? modelEl.value.trim() : '',
      baseUrl: baseEl ? baseEl.value.trim() : ''
    };
    if (!patch.model) { toast('模型名不能为空'); return; }
    var key = keyEl ? keyEl.value.trim() : '';
    if (key) patch.apiKey = key;
    var r;
    try { r = await api.llmSaveConfig(patch); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
    if (!r || !r.ok) { toast((r && r.error) || '保存 AI 设置失败'); return; }
    if (r.config) state.ui.llmConfig = r.config;
    else await refreshLlmConfig();
    state.ui.aiStatus = null;
    render();
    toast(key ? 'AI 设置已保存，密钥仅保存在本机' : 'AI 设置已保存');
  }
  async function testLlmConnection() {
    if (state.ui.aiTesting) return;
    var keyEl = document.getElementById('llmKeyInput');
    var modelEl = document.getElementById('llmModelInput');
    var baseEl = document.getElementById('llmBaseInput');
    var payload = {
      model: modelEl ? modelEl.value.trim() : '',
      baseUrl: baseEl ? baseEl.value.trim() : ''
    };
    if (keyEl && keyEl.value.trim()) payload.apiKey = keyEl.value.trim();
    state.ui.aiTesting = true;
    render();
    var r;
    if (typeof window.__llmMock === 'function') {
      try { r = await window.__llmMock('test', payload); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
    } else if (!api || !api.llmTest) {
      r = { ok: false, error: '当前环境不支持大模型调用' };
    } else {
      try { r = await api.llmTest(payload); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
    }
    state.ui.aiTesting = false;
    if (r && r.ok) {
      state.ui.aiStatus = { ok: true, msg: '✓ 连接正常：' + (r.model || '模型已响应') + (r.ms ? '（' + r.ms + ' ms）' : ''), at: Date.now() };
      toast('DeepSeek 连接正常');
    } else {
      state.ui.aiStatus = { ok: false, msg: '✗ ' + ((r && r.error) || '连接失败'), at: Date.now() };
      toast('连接失败：' + ((r && r.error) || '未知错误'));
    }
    await refreshLlmConfig();
    render();
    if (state.ui.view === 'settings') {
      var card = document.getElementById('llmKeyInput');
      if (card) { try { card.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ } }
    }
  }
  function handleSettingChange(key, value) {
    if (key === 'useLLM') {
      state.settings.useLLM = !!value;
      state.ui.parseSource = 'rules';
      save();
      render();
      toast(value ? '已开启大模型：录入解析、AI 对话与语音整理优先使用 DeepSeek（失败自动回退本地规则）' : '已关闭大模型：全部使用本地规则解析，不联网');
      return;
    }
    if (key === 'autoCollapse') {
      state.settings.autoCollapse = !!value;
      api.setAutoCollapse(!!value);
      save();
      toast(value ? '已开启：失焦自动收起为悬浮卡片' : '已关闭失焦自动收起');
      return;
    }
    if (key === 'skipWeekends') {
      var cancelledW = invalidatePending();
      state.settings.skipWeekends = !!value;
      recomputeSchedule(null);
      save();
      render();
      toast((cancelledW ? '原待确认调整已作废；' : '') + (value ? '已开启周末不排程，周六、周日不安排任务' : '已关闭周末不排程，周末恢复排程'));
      return;
    }
    if (key === 'remindStart' || key === 'voiceAutoStop' || key === 'remindUnfinished') {
      state.settings[key] = !!value;
      save();
      render();
      if (key === 'remindStart') toast(value ? '已开启到点提醒（任务 / 固定日程开始时提醒）' : '已关闭到点提醒');
      else if (key === 'remindUnfinished') toast(value ? '已开启：计划时段结束仍未完成时会提醒并可继续安排' : '已关闭：计划时段结束后不再提醒（仍可在任务编辑里点「没做完？续排」）');
      else toast(value ? '已开启：说完停顿约 3 秒自动结束录音' : '已关闭停顿自动结束，需点「完成」结束录音');
      return;
    }
    if (key === 'remindDeadlineMin') {
      var rdm = Number(value);
      if (!isFinite(rdm) || rdm < 0) rdm = 0;
      state.settings.remindDeadlineMin = Math.min(240, Math.round(rdm));
      save();
      render();
      toast(state.settings.remindDeadlineMin > 0
        ? '已开启：截止前 ' + state.settings.remindDeadlineMin + ' 分钟提醒'
        : '已关闭截止提醒');
      return;
    }
    if (key === 'remindStartLeadMin') {
      var rslm = Number(value);
      if (!isFinite(rslm) || rslm < 0) rslm = 0;
      state.settings.remindStartLeadMin = Math.min(120, Math.round(rslm));
      save();
      render();
      toast(state.settings.remindStartLeadMin > 0
        ? '已开启：开始前 ' + state.settings.remindStartLeadMin + ' 分钟提前提醒（会顺带提示下一项）'
        : '已关闭开始前提前提醒');
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(String(value))) return;
    var next = Object.assign({}, state.settings);
    next[key] = value;
    var ws = hmToMin(next.workStart), we = hmToMin(next.workEnd);
    var ls = hmToMin(next.lunchStart), le = hmToMin(next.lunchEnd);
    var ps = hmToMin(next.peakStart), pe = hmToMin(next.peakEnd);
    if (!(we - ws >= 30)) { toast('工作结束需晚于开始至少 30 分钟'); render(); return; }
    if (!(ls < le && ls >= ws && le <= we)) { toast('午休需落在工作时段内，且结束晚于开始'); render(); return; }
    if (!(ps < pe && ps >= ws && pe <= we)) { toast('专注高峰需落在工作时段内，且结束晚于开始'); render(); return; }
    var cancelled = invalidatePending();
    state.settings = next;
    recomputeSchedule(null);
    save();
    render();
    toast((cancelled ? '原待确认调整已作废；' : '') + '已保存设置并按新作息重排');
  }
  function loadDemo(keepMessages) {
    var now = new Date();
    var tomorrow = Scheduler.addDays(Scheduler.startOfDay(now), 1);
    function deadlineOf(date, h, m) {
      var d = new Date(date.getTime());
      d.setHours(h, m, 0, 0);
      return d.toISOString();
    }
    state.tasks = [
      { id: uid('t'), title: '回复客户邮件', estMin: 30, importance: 'high', deadline: deadlineOf(tomorrow, 12, 0), done: false, createdAt: now.toISOString() },
      { id: uid('t'), title: '完成项目方案初稿', estMin: 120, importance: 'high', deadline: deadlineOf(tomorrow, 18, 0), done: false, createdAt: now.toISOString() },
      { id: uid('t'), title: '整理本周会议纪要', estMin: 45, importance: 'medium', deadline: null, done: false, createdAt: now.toISOString() },
      { id: uid('t'), title: '阅读行业报告并做笔记', estMin: 60, importance: 'low', deadline: deadlineOf(Scheduler.addDays(tomorrow, 1), 18, 0), done: false, createdAt: now.toISOString() }
    ];
    state.events = [];
    state.blocks = [];
    state.dayExtras = [];
    state.undoStack = [];
    state.pendingPlan = null;
    state.pendingAsk = null;
    state.focus = null;
    state.reminderLog = {};
    state.ui.parsed = null;
    state.ui.parseBudget = 0;
    state.ui.showParse = false;
    state.ui.editing = null;
    state.ui.delaying = null;
    state.ui.unfinished = null;
    state.ui.unfinishedAsk = [];
    state.ui.ovOpen = {};
    state.ui.ovOpenAll = null;
    cancelDrag();
    if (!keepMessages || !state.messages.length) {
      state.messages = [{ id: uid('msg'), role: 'ai', text: WELCOME }];
    }
    recomputeSchedule(null);
  }
  function clearData() {
    if (!window.confirm('确定清空所有任务、日程与对话记录吗？此操作不可恢复。')) return;
    var cancelled = invalidatePending();
    state.tasks = [];
    state.events = [];
    state.blocks = [];
    state.dayExtras = [];
    state.undoStack = [];
    state.pendingAsk = null;
    state.focus = null;
    state.reminderLog = {};
    state.ui.parsed = null;
    state.ui.parseBudget = 0;
    state.ui.showParse = false;
    state.ui.editing = null;
    state.ui.delaying = null;
    state.ui.unfinished = null;
    state.ui.unfinishedAsk = [];
    state.ui.ovOpen = {};
    state.ui.ovOpenAll = null;
    state.messages = [{ id: uid('msg'), role: 'ai', text: WELCOME }];
    recomputeSchedule(null);
    save();
    render();
    toast((cancelled ? '原待确认调整已作废；' : '') + '已清空任务与对话');
  }

  /* ---------------- 窗口动作 ---------------- */
  async function togglePin() {
    try {
      var r = await api.togglePin();
      state.ui.pinned = !!r.pinned;
      state.settings.pinned = state.ui.pinned;
      save();
      render();
      toast(state.ui.pinned ? '已锁定停靠：拖到屏幕边缘不再自动吸附' : '已解除锁定停靠');
    } catch (e) { /* ignore */ }
  }

  /* ---------------- 事件绑定 ---------------- */
  function onClick(e) {
    if (e.target && e.target.id === 'editModal') { closeEditModal(); return; }
    if (e.target && e.target.id === 'delayModal') { closeDelayModal(); return; }
    if (e.target && e.target.id === 'unfinishedModal') { closeUnfinishedDialog(); return; }
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var action = el.dataset.action;
    switch (action) {
      case 'edit-unfinished': openUnfinishedDialog(el.dataset.task, { source: 'manual' }); break;
      case 'unfinished-open': openUnfinishedDialog(el.dataset.task, { source: 'ask' }); break;
      case 'unfinished-done': markTaskDone(el.dataset.task); break;
      case 'unfinished-ignore': ignoreUnfinishedAsk(el.dataset.task); break;
      case 'unf-preset': setUnfinishedRemaining(parseInt(el.dataset.min, 10)); break;
      case 'unf-mode': setUnfinishedMode(el.dataset.mode); break;
      case 'unf-suggest': toggleUnfinishedSuggestion(el.dataset.key); break;
      case 'unf-relax': applyUnfinishedRelax(); break;
      case 'unf-relax-clear': clearUnfinishedPending('relax'); break;
      case 'unf-extra-clear': clearUnfinishedPending('extras'); break;
      case 'unf-quick': {
        var uq = state.ui.unfinished;
        if (uq && el.dataset.start) setUnfinishedManualStart(el.dataset.start);
        break;
      }
      case 'unf-done': {
        var uDone = state.ui.unfinished;
        if (uDone) markTaskDone(uDone.taskId);
        break;
      }
      case 'unf-cancel': closeUnfinishedDialog(); break;
      case 'unf-confirm': confirmUnfinished(); break;
      case 'tab': state.ui.view = el.dataset.tab; render(); break;
      case 'overview-toggle': {
        var ovKey = el.dataset.date;
        if (ovKey) {
          var wasOpen = overviewDayOpen(ovKey);
          if (state.ui.ovOpenAll !== null && state.ui.ovOpenAll !== undefined) {
            // 先把「全部展开/收起」落到每天，再单独切换 clicked 这天，避免其它天状态跳变
            var ovDays = overviewModel().days;
            state.ui.ovOpen = {};
            for (var oi = 0; oi < ovDays.length; oi++) state.ui.ovOpen[ovDays[oi].key] = !!state.ui.ovOpenAll;
            state.ui.ovOpenAll = null;
          }
          state.ui.ovOpen = state.ui.ovOpen || {};
          state.ui.ovOpen[ovKey] = !wasOpen;
          render();
        }
        break;
      }
      case 'overview-all': {
        var ovM = overviewModel();
        var ovAllOpen = ovM.days.length > 0 && ovM.days.every(function (d) { return overviewDayOpen(d.key); });
        state.ui.ovOpen = {};
        state.ui.ovOpenAll = !ovAllOpen;
        render();
        break;
      }
      case 'goto-day': gotoOverviewDay(el.dataset.date); break;
      case 'pin': togglePin(); break;
      case 'collapse': api.setMode('card'); break;
      case 'hide':
        if (!hotkeyInfo.registered) {
          toast('全局快捷键未生效，已阻止隐藏以免无法召回；可重启应用后重试');
        } else {
          api.hide();
        }
        break;
      case 'set-imp': {
        var impVal = el.dataset.imp;
        if (['high', 'medium', 'low'].indexOf(impVal) < 0) break;
        state.ui.inputImportance = impVal;
        state.settings.defaultImportance = impVal;
        save();
        render();
        break;
      }
      case 'set-today-budget': {
        var tbMin = parseInt(el.dataset.min, 10) || 0;
        var cancelledTb = invalidatePending();
        state.settings.todayBudget = { date: todayKey(), maxMin: tbMin > 0 ? Math.min(1440, tbMin) : 0 };
        recomputeSchedule(null);
        save();
        render();
        toast((cancelledTb ? '原待确认调整已作废；' : '') + (tbMin > 0 ? ('今日最多做 ' + fmtDur(tbMin) + '，超出部分按重要度顺延到明天') : '已取消今日投入上限'));
        break;
      }
      case 'paste': pasteClipboard(); break;
      case 'voice-start': openVoiceOverlayAndStart('main'); break;
      case 'voice-chat-start': openVoiceOverlayAndStart('chat'); break;
      case 'voice-stop': stopVoiceRecording(); break;
      case 'voice-confirm': confirmVoiceReview(); break;
      case 'voice-rerecord': rerecordVoice(); break;
      case 'voice-restore': restoreVoiceBaseline(); break;
      case 'voice-polish': polishVoiceText(); break;
      case 'voice-import': voicePickFile(); break;
      case 'voice-cancel': cancelVoice(); break;
      case 'voice-check': checkVoice(); break;
      case 'image-pick': imagePick(); break;
      case 'image-cancel': cancelImage(); break;
      case 'image-confirm': confirmImage(); break;
      case 'image-reparse': imageReparse(); break;
      case 'img-toggle-kind': toggleImageKind(parseInt(el.dataset.idx, 10)); break;
      case 'img-remove': removeImageItem(parseInt(el.dataset.idx, 10)); break;
      case 'chat-image-pick': pickImageFor('chat'); break;
      case 'chat-image-clear': clearChatAttaches(); break;
      case 'chat-image-remove': removeChatAttach(el.dataset.idx); break;
      case 'generate': handleGenerate(); break;
      case 'llm-save': saveLlmSettings(); break;
      case 'llm-test': testLlmConnection(); break;
      case 'start-focus': startFocus(el.dataset.task); break;
      case 'focus-start-current': {
        var fcm = getCardModel();
        if (fcm.current) startFocus(fcm.current.task.id);
        break;
      }
      case 'focus-toggle': toggleFocusPause(); break;
      case 'focus-complete': completeFocusTask(); break;
      case 'focus-exit': exitFocus(); break;
      case 'edit-task': openEditTask(el.dataset.task); break;
      case 'task-delay': openDelayModal(el.dataset.task); break;
      case 'delay-shift': shiftDelayStart(parseInt(el.dataset.min, 10) || 30); break;
      case 'delay-tomorrow': setDelayTomorrow(); break;
      case 'delay-confirm': confirmDelay(); break;
      case 'delay-cancel': closeDelayModal(); break;
      case 'delay-unlock': unlockDelayTask(); break;
      case 'edit-imp':
        if (state.ui.editing) {
          syncEditingFromDOM();
          state.ui.editing.importance = el.dataset.imp;
          renderEditModal();
        }
        break;
      case 'edit-repeat-wd':
        if (state.ui.editing && state.ui.editing.repeatFreq === 'weekly') {
          var wd = parseInt(el.dataset.wd, 10);
          if (isFinite(wd) && wd >= 0 && wd <= 6) {
            var arr = state.ui.editing.repeatWeekdays || [];
            var pos = arr.indexOf(wd);
            if (pos >= 0) arr.splice(pos, 1); else arr.push(wd);
            arr.sort(function (a, b) { return a - b; });
            state.ui.editing.repeatWeekdays = arr;
            renderEditModal();
          }
        }
        break;
      case 'edit-cancel': closeEditModal(); break;
      case 'edit-save': saveEditTask(); break;
      case 'edit-delete': deleteEditTask(); break;
      case 'parse-remove': {
        var idx = parseInt(el.dataset.idx, 10);
        if (state.ui.parsed) {
          state.ui.parsed.splice(idx, 1);
          if (!state.ui.parsed.length) { state.ui.parsed = null; state.ui.parseBudget = 0; state.ui.showParse = false; }
          render();
        }
        break;
      }
      case 'parse-cycle-imp': {
        var ci = parseInt(el.dataset.idx, 10);
        var item = state.ui.parsed && state.ui.parsed[ci];
        if (item) { item.importance = IMP_CYCLE[item.importance] || 'medium'; render(); }
        break;
      }
      case 'parse-budget': {
        var bmin = parseInt(el.dataset.min, 10);
        state.ui.parseBudget = isFinite(bmin) && bmin > 0 ? Math.min(1440, bmin) : 0;
        render();
        break;
      }
      case 'parse-dur': {
        var di = parseInt(el.dataset.idx, 10);
        var dmin = parseInt(el.dataset.min, 10);
        var ditem = state.ui.parsed && state.ui.parsed[di];
        if (ditem && isFinite(dmin) && dmin >= 5) {
          ditem.estMin = Math.min(480, Math.max(5, Math.round(dmin)));
          render();
        }
        break;
      }
      case 'parse-ddl':
      case 'parse-ddl-adopt': {
        var li = parseInt(el.dataset.idx, 10);
        var litem = state.ui.parsed && state.ui.parsed[li];
        if (litem && el.dataset.at) { litem.deadline = el.dataset.at; render(); }
        break;
      }
      case 'parse-ddl-clear': {
        var cli = parseInt(el.dataset.idx, 10);
        var clitem = state.ui.parsed && state.ui.parsed[cli];
        if (clitem) { clitem.deadline = null; render(); }
        break;
      }
      case 'parse-repeat': {
        var ri = parseInt(el.dataset.idx, 10);
        var ritem = state.ui.parsed && state.ui.parsed[ri];
        var rfreq = el.dataset.freq; // 'once' | 'daily' | 'weekly'
        if (ritem) {
          if (rfreq === 'once') ritem.repeat = null;
          else if (rfreq === 'daily') ritem.repeat = { freq: 'daily', weekdays: [], startMin: ritem.startMin, endMin: null };
          else if (rfreq === 'weekly') {
            var wd = ritem.deadline ? new Date(ritem.deadline).getDay() : new Date().getDay();
            ritem.repeat = { freq: 'weekly', weekdays: [wd], startMin: ritem.startMin, endMin: null };
          }
          render();
        }
        break;
      }
      case 'parse-repeat-wd': {
        var wi = parseInt(el.dataset.idx, 10);
        var witem = state.ui.parsed && state.ui.parsed[wi];
        var wd = parseInt(el.dataset.wd, 10);
        if (witem && witem.repeat && witem.repeat.freq === 'weekly' && isFinite(wd) && wd >= 0 && wd <= 6) {
          var arr = witem.repeat.weekdays || [];
          var pos = arr.indexOf(wd);
          if (pos >= 0) arr.splice(pos, 1); else arr.push(wd);
          arr.sort(function (a, b) { return a - b; });
          witem.repeat.weekdays = arr;
          if (!arr.length) witem.repeat = null;
          render();
        }
        break;
      }
      case 'parse-cancel':
        state.ui.parsed = null; state.ui.parseBudget = 0; state.ui.showParse = false; render(); break;
      case 'parse-confirm': confirmParse(); break;
      case 'fill-example': {
        state.ui.inputText = EXAMPLE_INPUT;
        render();
        var box = document.getElementById('inputBox');
        if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
        break;
      }
      case 'goto-chat': state.ui.view = 'chat'; render(); break;
      case 'apply-plan': applyPlan(); break;
      case 'cancel-plan': cancelPlan(); break;
      case 'undo': undoLast(); break;
      case 'cycle-imp': cycleImportance(el.dataset.task); break;
      case 'toggle-done': toggleDone(el.dataset.task); break;
      case 'remove-slot': removeSlot(el.dataset.kind, el.dataset.id); break;
      case 'chip': sendChat(el.dataset.text); break;
      case 'chat-send': {
        var ci2 = document.getElementById('chatInput');
        if (ci2) sendChat(ci2.value);
        break;
      }
      case 'card-expand': api.setMode('expanded'); break;
      case 'card-open-next': {
        var cmOpen = getCardModel();
        var openId = cmOpen.next ? cmOpen.next.task.id : (cmOpen.current ? cmOpen.current.task.id : '');
        if (!openId) { toast('当前没有可定位的待办'); break; }
        if (state.ui.view !== 'main') { state.ui.view = 'main'; render(); }
        api.setMode('expanded').then(function () {
          setTimeout(function () { locateTaskRow(openId); }, 60);
        }).catch(function () { setTimeout(function () { locateTaskRow(openId); }, 90); });
        break;
      }
      case 'card-complete': completeCurrent(); break;
      case 'rail-recall': api.setMode('card'); break;
      case 'snap-rail': api.setMode('rail', { side: 'right' }); break;
      case 'create-shortcut': {
        if (!api.createDesktopShortcut) { toast('当前环境不支持创建桌面快捷方式'); break; }
        Promise.resolve(api.createDesktopShortcut()).then(function (r) {
          if (r && r.ok) toast((r.existed ? '桌面快捷方式已更新：' : '已创建桌面快捷方式：') + r.path);
          else toast('创建桌面快捷方式失败：' + ((r && r.error) || '未知原因'));
        }).catch(function (err) {
          toast('创建桌面快捷方式失败：' + ((err && err.message) || err));
        });
        break;
      }
      case 'to-card': api.setMode('card'); break;
      case 'test-expand': api.setMode('expanded'); break;
      case 'quit-app': {
        // 先把待保存的修改写完，再请求主进程退出；退出时主进程还会注销快捷键、释放语音模型
        var finishQuit = function () {
          try { if (api && api.quit) Promise.resolve(api.quit()).catch(function () {}); } catch (e2) { /* ignore */ }
        };
        try {
          clearTimeout(saveTimer); saveTimer = null;
          Promise.resolve(api.saveData(serialize())).then(finishQuit, finishQuit);
        } catch (e3) { finishQuit(); }
        break;
      }
      case 'seed-demo': {
        var wasCancelled = invalidatePending();
        loadDemo(true);
        save(); render();
        toast((wasCancelled ? '原待确认调整已作废；' : '') + '已恢复示例任务并重新排程');
        break;
      }
      case 'clear-data': clearData(); break;
      case 'updater-check': {
        if (api && api.updaterCheck) {
          state.ui.updater = { state: 'checking', msg: '', percent: 0, version: '' };
          render();
          api.updaterCheck().catch(function (e) { state.ui.updater.state = 'error'; state.ui.updater.msg = (e && e.message) || '检查更新失败'; render(); });
        }
        break;
      }
      case 'updater-download': {
        if (api && api.updaterDownload) api.updaterDownload().catch(function () {});
        break;
      }
      case 'updater-install': {
        if (api && api.updaterInstall) api.updaterInstall().catch(function () {});
        break;
      }
    }
  }

  function onInput(e) {
    var t = e.target;
    if (!t) return;
    if (state.ui.editing && ['editTitle', 'editEst', 'editDeadline', 'editLockDate', 'editLockStart', 'editLockEnd'].indexOf(t.id) >= 0) {
      syncEditingFromDOM();
      updateEditWarn();
      return;
    }
    if (t.id === 'inputBox') {
      state.ui.inputText = t.value;
    } else if (t.id === 'imageOcrEdit') {
      if (state.ui.image) state.ui.image.ocrText = t.value;
    } else if (t.id === 'imageHint') {
      if (state.ui.image) state.ui.image.hint = t.value;
    } else if (t.id === 'chatInput') {
      state.ui.chatDraft = t.value;
    } else if (t.classList && t.classList.contains('chat-attach-cap')) {
      var cidx = parseInt(t.dataset.idx, 10);
      if (state.ui.chatAttaches && state.ui.chatAttaches[cidx]) state.ui.chatAttaches[cidx].caption = t.value;
    } else if (t.classList && t.classList.contains('img-title')) {
      var iidx = parseInt(t.dataset.idx, 10);
      var iit = state.ui.image && state.ui.image.items && state.ui.image.items[iidx];
      if (iit) iit.title = t.value;
    } else if (t.classList && t.classList.contains('parse-title')) {
      var idx = parseInt(t.dataset.idx, 10);
      if (state.ui.parsed && state.ui.parsed[idx]) state.ui.parsed[idx].title = t.value;
    }
  }

  function onChange(e) {
    var t = e.target;
    if (t && t.classList && t.classList.contains('img-check')) {
      var cidx = parseInt(t.dataset.idx, 10);
      var cit = state.ui.image && state.ui.image.items && state.ui.image.items[cidx];
      if (cit) { cit.checked = !!t.checked; render(); }
      return;
    }
    if (t && t.classList && t.classList.contains('parse-dur-custom')) {
      var pdcIdx = parseInt(t.dataset.idx, 10);
      var pdcItem = state.ui.parsed && state.ui.parsed[pdcIdx];
      var pdcVal = Math.round(Number(t.value));
      if (pdcItem && isFinite(pdcVal)) {
        pdcItem.estMin = Math.max(5, Math.min(480, pdcVal));
        render();
        var pdcRef = document.querySelector('.parse-dur-custom[data-idx="' + pdcIdx + '"]');
        if (pdcRef) { try { pdcRef.focus(); pdcRef.select(); } catch (e2) { /* ignore */ } }
      }
      return;
    }
    if (t && t.classList && t.classList.contains('parse-ddl-time')) {
      var pdtIdx = parseInt(t.dataset.idx, 10);
      var pdtItem = state.ui.parsed && state.ui.parsed[pdtIdx];
      var pdtMins = hmToMin(t.value);
      if (pdtItem && pdtItem.deadline && isFinite(pdtMins)) {
        var pdtD = new Date(pdtItem.deadline);
        pdtD.setHours(Math.floor(pdtMins / 60), pdtMins % 60, 0, 0);
        pdtItem.deadline = pdtD.toISOString();
        render();
        var pdtRef = document.querySelector('.parse-ddl-time[data-idx="' + pdtIdx + '"]');
        if (pdtRef) { try { pdtRef.focus(); } catch (e3) { /* ignore */ } }
      }
      return;
    }
    if (t && t.classList && t.classList.contains('img-time')) {
      var tidx = parseInt(t.dataset.idx, 10);
      var tit = state.ui.image && state.ui.image.items && state.ui.image.items[tidx];
      var mins = hmToMin(t.value);
      if (tit && isFinite(mins)) {
        var field = t.dataset.f === 'end' ? 'endMin' : 'startMin';
        tit[field] = Math.max(0, Math.min(1439, mins));
        render();
        // 重渲染后把焦点放回同一个时间输入框，方便连续修改
        var ref = document.querySelector('.img-time[data-idx="' + tidx + '"][data-f="' + (t.dataset.f === 'end' ? 'end' : 'start') + '"]');
        if (ref) { try { ref.focus(); } catch (e1) { /* ignore */ } }
      }
      return;
    }
    if (state.ui.delaying && t && t.id === 'delayStart') {
      state.ui.delaying.startLocal = t.value;
      renderDelayModal();
      return;
    }
    if (state.ui.unfinished && t && t.id === 'unfinishedRemain') {
      setUnfinishedRemaining(t.value);
      return;
    }
    if (state.ui.unfinished && t && t.id === 'unfinishedManual') {
      setUnfinishedManualStart(t.value);
      return;
    }
    if (state.ui.editing && t) {
      if (t.id === 'editLockEnabled') {
        syncEditingFromDOM();
        state.ui.editing.lockEnabled = !!t.checked;
        renderEditModal();
        return;
      }
      if (t.id === 'editRepeatFreq') {
        state.ui.editing.repeatFreq = t.value;
        if (t.value === 'weekly' && !(state.ui.editing.repeatWeekdays || []).length) {
          state.ui.editing.repeatWeekdays = [new Date().getDay()];
        }
        renderEditModal();
        return;
      }
      if (['editTitle', 'editEst', 'editDeadline', 'editLockDate', 'editLockStart', 'editLockEnd'].indexOf(t.id) >= 0) {
        syncEditingFromDOM();
        updateEditWarn();
        return;
      }
    }
    if (t && t.dataset && t.dataset.setting) {
      handleSettingChange(t.dataset.setting, t.type === 'checkbox' ? t.checked : t.value);
    }
  }

  function onKeydown(e) {
    if (e.isComposing) return;
    if (e.key === 'Escape' && state.ui.dragging) { e.preventDefault(); cancelDrag(); return; }
    var vVoice = state.ui.voice;
    var tKey = e.target;
    // 浮层里的按钮各自处理 Enter（取消 / 还原 / 重选等），其余位置的 Enter 都用来结束录音或确认核对
    var inOverlayBtn = !!(tKey && tKey.tagName === 'BUTTON' && tKey.closest && tKey.closest('#voiceOverlay'));
    if (vVoice.phase === 'live') {
      if (e.key === 'Escape') { e.preventDefault(); cancelVoice(); return; }
      if (vVoice.source === 'mic' && e.key === 'Enter' && !inOverlayBtn) {
        e.preventDefault(); stopVoiceRecording(); return;
      }
    } else if (vVoice.phase === 'review') {
      if (e.key === 'Escape') { e.preventDefault(); cancelVoice(); return; }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); confirmVoiceReview(); return; }
      // 文本框内 Enter 用于换行；焦点不在文本框（也不在浮层按钮）时 Enter 直接确认使用
      var inEdit = !!(tKey && tKey.id === 'voiceEdit');
      if (e.key === 'Enter' && !inEdit && !inOverlayBtn) { e.preventDefault(); confirmVoiceReview(); return; }
    }
    if (state.ui.delaying && e.key === 'Escape') { e.preventDefault(); closeDelayModal(); return; }
    if (state.ui.delaying && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); confirmDelay(); return; }
    if (state.ui.unfinished && e.key === 'Escape') { e.preventDefault(); closeUnfinishedDialog(); return; }
    if (state.ui.unfinished && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); confirmUnfinished(); return; }
    if (state.ui.unfinished && e.key === 'Enter' && e.target && e.target.id === 'unfinishedRemain') {
      e.preventDefault(); setUnfinishedRemaining(e.target.value); return;
    }
    if (state.ui.editing && e.key === 'Escape') { e.preventDefault(); closeEditModal(); return; }
    if (state.ui.editing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveEditTask(); return; }
    if (state.ui.image && state.ui.image.phase !== 'idle' && e.key === 'Escape') { e.preventDefault(); cancelImage(); return; }
    if (e.key !== 'Enter') return;
    var t = e.target;
    if (t && t.id === 'chatInput') {
      e.preventDefault();
      sendChat(t.value);
    } else if (t && t.classList && t.classList.contains('chat-attach-cap')) {
      // 在图注里按回车：跳到输入框继续补充文字说明
      e.preventDefault();
      var capInput = document.getElementById('chatInput');
      if (capInput) capInput.focus();
    } else if (t && t.id === 'inputBox' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      handleGenerate();
    }
  }

  /* 自绘窗口拖动：按住标题栏/卡片空白处拖动，松手时交给主进程判断是否吸附到屏幕边缘 */
  function bindDrag(el) {
    if (!el) return;
    el.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      if (e.target.closest('button, input, textarea, [data-action], .no-drag')) return;
      var startScreenX = e.screenX, startScreenY = e.screenY;
      var grabX = e.clientX, grabY = e.clientY;
      var moved = false, active = true;
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }

      function onMove(ev) {
        if (!active) return;
        if (Math.abs(ev.screenX - startScreenX) + Math.abs(ev.screenY - startScreenY) > 2) moved = true;
        if (!moved) return;
        api.move(ev.screenX - grabX, ev.screenY - grabY);
      }
      function onUp() {
        if (!active) return;
        active = false;
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onUp);
        try { el.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        if (moved) api.dragEnd();
      }
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);
    });
  }

  /* ---------------- 初始化 ---------------- */
  async function init() {
    document.addEventListener('click', onClick);
    var viewRoot = document.getElementById('viewRoot');
    viewRoot.addEventListener('input', onInput);
    viewRoot.addEventListener('change', onChange);
    var editModalEl = document.getElementById('editModal');
    if (editModalEl) {
      editModalEl.addEventListener('input', onInput);
      editModalEl.addEventListener('change', onChange);
    }
    var delayModalEl = document.getElementById('delayModal');
    if (delayModalEl) {
      delayModalEl.addEventListener('input', onInput);
      delayModalEl.addEventListener('change', onChange);
    }
    var unfinishedModalEl = document.getElementById('unfinishedModal');
    if (unfinishedModalEl) {
      unfinishedModalEl.addEventListener('input', onInput);
      unfinishedModalEl.addEventListener('change', onChange);
    }
    document.addEventListener('keydown', onKeydown);
    bindDrag(document.getElementById('titlebar'));
    bindDrag(document.getElementById('card'));
    bindDragReschedule();

    // 音频文件选择与核对文本框（修改时刷新「还原识别结果」与提示）
    var voiceFileInput = document.getElementById('voiceFileInput');
    if (voiceFileInput) {
      voiceFileInput.addEventListener('change', function () {
        var f = voiceFileInput.files && voiceFileInput.files[0];
        if (f) startVoiceFromFile(f);
      });
    }
    var voiceEditEl = document.getElementById('voiceEdit');
    if (voiceEditEl) {
      voiceEditEl.addEventListener('input', function () {
        if (state.ui.voice.phase === 'review') refreshVoiceReviewState();
      });
    }
    var imageFileInput = document.getElementById('imageFileInput');
    if (imageFileInput) {
      imageFileInput.addEventListener('change', function () {
        var picked = imageFileInput.files ? Array.prototype.slice.call(imageFileInput.files) : [];
        if (!picked.length) return;
        if (imagePickTarget === 'chat') attachChatImages(picked);
        else startImageFromFile(picked[0]);
      });
    }
    // 调试/冒烟测试钩子：直接以 File 触发音频识别；手动触发一次提醒检查（传入 nowMs 便于测试）
    window.__voiceStartFromFile = startVoiceFromFile;
    window.__checkReminders = runReminderCheck;
    window.__llmState = function () {
      return {
        useLLM: !!state.settings.useLLM,
        config: state.ui.llmConfig,
        chatBusy: !!state.ui.chatBusy,
        parseBusy: !!state.ui.parseBusy,
        aiStatus: state.ui.aiStatus,
        aiTesting: !!state.ui.aiTesting,
        voicePolishBusy: !!state.ui.voicePolishBusy,
        parseSource: state.ui.parseSource,
        pendingAsk: state.pendingAsk
      };
    };
    // 真实调用一次 DeepSeek 连通性（供 live 测试用，绕过冒烟默认的“走本地规则”限制）
    window.__llmLiveTest = async function () {
      try { return await api.llmTest({}); } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    };
    window.__getReminderContext = function () {
      return { schedule: state.schedule, tasks: state.tasks, events: state.events, settings: state.settings, focus: state.focus };
    };
    window.__getScheduleHealth = function () { return scheduleHealthFor(state.schedule); };
    window.__dragState = function () {
      var d = state.ui.dragging;
      return d ? {
        active: !!d.active, taskId: d.taskId, target: d.target,
        ok: d.preview ? d.preview.ok : null,
        warnings: d.preview ? d.preview.warnings : null
      } : null;
    };
    window.__dragPreview = function (taskId, date, startMin) {
      var t = findTask(taskId);
      if (!t) return null;
      return delayPreview(t, date + 'T' + pad2(Math.floor(startMin / 60)) + ':' + pad2(startMin % 60));
    };
    window.__parseState = function () {
      var pv = parsePreview();
      if (!pv) return null;
      return {
        budget: pv.budget,
        parsed: (state.ui.parsed || []).map(function (p) {
          return { title: p.title, estMin: p.estMin, importance: p.importance, deadline: p.deadline || null, startMin: p.startMin };
        }),
        items: pv.items.map(function (it, i) {
          return {
            idx: i,
            dayKey: it.placement ? it.placement.dayKey : null,
            range: it.placement ? it.placement.timeRange : null,
            unplaced: it.unplaced ? it.unplaced.reason : null,
            suggestDeadline: it.suggestDeadline || null,
            issues: (it.issues || []).map(function (x) { return x.code; })
          };
        }),
        days: pv.days.map(function (d) { return { dayKey: d.key, count: d.count, min: d.min }; }),
        bad: pv.bad
      };
    };
    // 截图识别调试 / 冒烟钩子
    window.__imageStartFromFile = startImageFromFile;
    window.__imageAttachChat = attachChatImage;
    window.__imageAttachChatMany = attachChatImages;
    window.__imageConfirm = confirmImage;
    window.__imageCancel = cancelImage;
    window.__imageReparse = imageReparse;
    window.__imageFromBase64 = function (b64, name, target) {
      try {
        var s = String(b64 || '');
        var mime = 'image/png';
        var dm = /^data:([^;,]+)[;,]/.exec(s);
        if (dm) mime = dm[1];
        else if (/\.jpe?g$/i.test(name || '')) mime = 'image/jpeg';
        var body = s.indexOf(',') >= 0 && /^data:/i.test(s) ? s.slice(s.indexOf(',') + 1) : s;
        var bin = atob(body);
        var arr = new Uint8Array(bin.length);
        for (var bi = 0; bi < bin.length; bi++) arr[bi] = bin.charCodeAt(bi);
        var file = new File([arr], name || 'shot.png', { type: mime });
        if (target === 'chat') return attachChatImage(file);
        return startImageFromFile(file);
      } catch (e) {
        return Promise.reject(e);
      }
    };
    window.__imageState = function () {
      var img = state.ui.image || freshImageState();
      var items = selectedImageItems();
      var pv = null;
      try { pv = (img.busy || img.error || img.phase === 'idle') ? null : imagePreview(items); } catch (e) { pv = null; }
      return {
        phase: img.phase, busy: !!img.busy, context: img.context, fileName: img.fileName || '',
        kind: img.kind, source: img.source, error: img.error || '',
        ocrChars: (img.ocrText || '').length, ocrSample: (img.ocrText || '').slice(0, 200),
        itemCount: (img.items || []).length,
        items: (img.items || []).map(function (it) {
          return {
            title: it.title, repeat: !!it.repeat, weekdays: (it.weekdays || []).slice(), date: it.date || '',
            startMin: it.startMin, endMin: it.endMin, checked: !!it.checked, periodEstimated: !!it.periodEstimated
          };
        }),
        notes: (img.notes || []).slice(), warnings: (img.warnings || []).slice(),
        selected: items.length,
        skipped: pv ? pv.skipped : 0,
        fresh: pv ? pv.fresh.length : 0,
        changes: pv ? pv.changes.length : 0,
        newRisks: pv ? pv.newRisks.length : 0,
        preview: pv ? pv.summary : '',
        chatAttaches: (state.ui.chatAttaches || []).map(function (a) { return { fileName: a.fileName || '截图', caption: a.caption || '' }; }),
        chatAttach: (state.ui.chatAttaches && state.ui.chatAttaches[0]) ? { fileName: state.ui.chatAttaches[0].fileName || '截图' } : null
      };
    };

    // 未完成续排调试 / 冒烟钩子（8.17）
    window.__unfinishedOpen = function (taskId) { openUnfinishedDialog(taskId, { source: 'manual' }); };
    window.__unfinishedState = function () {
      var u = state.ui.unfinished;
      var out = {
        open: !!u,
        ask: (state.ui.unfinishedAsk || []).map(function (a) { return { taskId: a.taskId, title: a.title, timeRange: a.timeRange }; }),
        dayExtras: (state.dayExtras || []).map(function (x) { return { date: x.date, startMin: x.startMin, endMin: x.endMin }; })
      };
      if (!u) return out;
      var pv = unfinishedPreview(u) || {};
      out.taskId = u.taskId; out.remainingMin = u.remainingMin; out.mode = u.mode; out.manualStart = u.manualStart || '';
      out.pendingExtras = (u.pendingExtras || []).map(function (x) { return { date: x.date, startMin: x.startMin, endMin: x.endMin }; });
      out.pendingRelax = u.pendingRelax || '';
      out.preview = {
        ok: !!pv.ok, status: pv.status || (pv.ok ? 'ok' : 'error'),
        headline: pv.headline || '', message: pv.message || pv.error || '',
        placement: pv.placement ? { dayKey: pv.placement.dayKey, startMin: pv.placement.startMin, endMin: pv.placement.endMin, timeRange: pv.placement.timeRange } : null,
        deadlineLabel: pv.deadlineLabel || '', gap: pv.gap || null
      };
      out.suggestions = (pv.suggestions || []).map(function (s) {
        return { key: s.key, label: s.label, sub: s.sub, range: s.extraRange, date: s.extra.date, placement: s.placementLabel };
      });
      out.relax = pv.relax ? { iso: pv.relax.iso, label: pv.relax.label } : null;
      if (u.mode === 'manual') {
        out.manual = {
          ok: !!pv.ok, error: pv.error || '', range: pv.range || '', startMin: pv.startMin, endMin: pv.endMin,
          warnings: (pv.warnings || []).map(function (w) { return w.code; }),
          canRelax: !!pv.canRelax, relaxIso: pv.relaxIso || '', relaxLabel: pv.relaxLabel || ''
        };
      }
      return out;
    };
    window.__unfinishedSetRemaining = function (min) { setUnfinishedRemaining(min); return window.__unfinishedState(); };
    window.__unfinishedMode = function (mode) { setUnfinishedMode(mode); return window.__unfinishedState(); };
    window.__unfinishedManual = function (start) { setUnfinishedManualStart(start); return window.__unfinishedState(); };
    window.__unfinishedSuggestion = function (keyOrIdx) {
      var st = window.__unfinishedState();
      var s = typeof keyOrIdx === 'number' ? st.suggestions[keyOrIdx] : st.suggestions.filter(function (x) { return x.key === keyOrIdx; })[0];
      if (s) toggleUnfinishedSuggestion(s.key);
      return window.__unfinishedState();
    };
    window.__unfinishedRelax = function () { applyUnfinishedRelax(); return window.__unfinishedState(); };
    window.__unfinishedClear = function (kind) { clearUnfinishedPending(kind || 'all'); return window.__unfinishedState(); };
    window.__unfinishedConfirm = function () { confirmUnfinished(); return window.__unfinishedState(); };
    window.__unfinishedCancel = function () { closeUnfinishedDialog(); return window.__unfinishedState(); };
    window.__unfinishedDone = function (taskId) { markTaskDone(taskId); return window.__unfinishedState(); };
    window.__unfinishedIgnore = function (taskId) { ignoreUnfinishedAsk(taskId); return window.__unfinishedState(); };
    window.__checkUnfinished = checkUnfinishedSlots;
    // 调试 / 冒烟用：替换当前数据并重排（不读写真实用户数据以外的东西；保存仍写当前用户数据目录）
    window.__seedForTest = function (data) {
      data = data || {};
      state.tasks = deepCopy(data.tasks || []);
      state.events = deepCopy(data.events || []);
      state.blocks = deepCopy(data.blocks || []);
      state.dayExtras = Scheduler.normalizeDayExtras(data.dayExtras || []);
      if (data.settings) state.settings = normalizeSettings(Object.assign({}, normalizeSettings(state.settings), data.settings));
      state.reminderLog = {};
      state.focus = null;
      state.pendingPlan = null;
      state.pendingAsk = null;
      state.undoStack = [];
      state.ui.parsed = null; state.ui.showParse = false; state.ui.parseBudget = 0;
      state.ui.editing = null; state.ui.delaying = null;
      state.ui.unfinished = null; state.ui.unfinishedAsk = [];
      state.ui.ovOpen = {}; state.ui.ovOpenAll = null;
      state.ui.image = freshImageState();
      recomputeSchedule(null);
      save();
      render();
      return { tasks: state.tasks.length, placements: Object.keys((state.schedule && state.schedule.placements) || {}).length };
    };
    // 整体行程总览调试 / 冒烟钩子（8.21）
    window.__overviewState = function () {
      var m = overviewModel();
      return {
        view: state.ui.view,
        openAll: state.ui.ovOpenAll,
        bar: m.bar,
        hours: m.hours,
        stats: m.stats,
        beyond: m.beyond,
        unplaced: m.unplaced.map(function (u) { return { taskId: u.taskId, title: u.title, reason: u.reason, level: u.level }; }),
        days: m.days.map(function (d) {
          return {
            key: d.key, rel: d.rel, dowLabel: d.dowLabel, isToday: d.isToday, isEmpty: d.isEmpty, skipped: d.skipped,
            taskCount: d.taskCount, sumMin: d.sumMin, riskLevel: d.riskLevel, open: overviewDayOpen(d.key),
            rows: d.rows.map(function (r) {
              return { type: r.type, taskId: r.taskId || '', title: r.title, startMin: r.startMin, endMin: r.endMin, importance: r.importance || '' };
            })
          };
        })
      };
    };

    // 把截图 / 音频文件拖进窗口即可识别（带提示层，松手后走与「选择截图 / 导入音频」相同的流程）
    var dropHintEl = document.getElementById('dropHint');
    var dragDepth = 0;
    function dragHasFiles(e) {
      try { return !!(e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0); } catch (_) { return false; }
    }
    function showDropHint(on) { if (dropHintEl) dropHintEl.hidden = !on; }
    window.addEventListener('dragenter', function (e) {
      if (!dragHasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      showDropHint(true);
    });
    window.addEventListener('dragover', function (e) {
      if (!dragHasFiles(e)) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'copy'; } catch (_) { /* ignore */ }
      showDropHint(true);
    });
    window.addEventListener('dragleave', function (e) {
      if (!dragHasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) showDropHint(false);
    });
    window.addEventListener('drop', function (e) {
      if (!dragHasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      showDropHint(false);
      var files = [];
      try { files = Array.prototype.slice.call(e.dataTransfer.files || []); } catch (_) { files = []; }
      if (!files.length) return;
      var shots = files.filter(isImageFile);
      if (shots.length) {
        // 对话页拖入截图（可多张）→ 作为对话附件（配一句说明再发送）；其他页面 → 主界面复核确认卡（取第一张）
        if (state.ui.view === 'chat') attachChatImages(shots);
        else startImageFromFile(shots[0]);
        return;
      }
      var audio = files.filter(isAudioFile)[0];
      if (!audio) { toast('未找到截图或音频文件（截图支持 png / jpg / webp / bmp；音频支持 wav / mp3 / m4a / ogg / flac / webm）'); return; }
      startVoiceFromFile(audio);
    });

    function handleMode(payload) {
      if (!payload) return;
      state.ui.mode = payload.mode || state.ui.mode;
      state.ui.pinned = !!payload.pinned;
      state.ui.railSide = payload.railSide || state.ui.railSide;
      if (!!state.settings.pinned !== state.ui.pinned) {
        state.settings.pinned = state.ui.pinned;
        save();
      }
      render();
    }
    try {
      if (api.onVoiceResult) {
        api.onVoiceResult(function (r) {
          if (voiceCtl) voiceCtl.handleResult(r);
        });
      }
    } catch (e) { console.warn(e); }
    try {
      if (api.voiceStatus) {
        api.voiceStatus().then(function (st) {
          state.ui.voice.status = st;
          if (state.ui.view === 'settings') render();
        }).catch(function () {});
      }
    } catch (e) { /* ignore */ }
    try {
      api.onMode(handleMode);
      api.onHotkey(function () {
        state.ui.view = 'main';
        render();
        toast('已召回排程助手');
      });
    } catch (e) { console.warn(e); }

    // 自动更新事件（仅打包版主进程会推送；源码版静默无事件）
    try {
      if (api.onUpdater) {
        api.onUpdater(function (evt, payload) { handleUpdaterEvent(evt, payload); });
        api.updaterInfo().then(function (info) {
          if (info) state.ui.appVersion = info.version;
        }).catch(function () {});
      }
    } catch (e) { console.warn(e); }

    try { await refreshLlmConfig(); } catch (e) { /* ignore */ }

    var saved = null;
    try { saved = await api.loadData(); } catch (e) { console.warn('load data failed', e); }

    if (saved && Array.isArray(saved.tasks)) {
      state.settings = normalizeSettings(saved.settings);
      state.ui.inputImportance = state.settings.defaultImportance;
      state.tasks = saved.tasks || [];
      state.events = saved.events || [];
      state.blocks = saved.blocks || [];
      state.dayExtras = Scheduler.normalizeDayExtras(saved.dayExtras || []);
      state.messages = Array.isArray(saved.messages) ? saved.messages : [];
      state.pendingAsk = (saved.pendingAsk && saved.pendingAsk.kind) ? saved.pendingAsk : null;
      state.reminderLog = (saved.reminderLog && typeof saved.reminderLog === 'object' && !Array.isArray(saved.reminderLog)) ? saved.reminderLog : {};
      state.focus = null;
      // 上次退出时未确认的方案一律作废，避免与当前数据不一致
      state.messages.forEach(function (m) {
        if (m.planStatus === 'pending') m.planStatus = 'cancelled';
      });
      if (!state.messages.length) state.messages.push({ id: uid('msg'), role: 'ai', text: WELCOME });
      trimMessages();
      recomputeSchedule(null);
      // 恢复专注计时（任务已删除/已完成/已超时的自动丢弃）
      state.focus = Reminders.normalizeFocus(saved.focus, state.tasks, Date.now());
      state.reminderLog = Reminders.pruneFired(state.reminderLog, Date.now());
    } else {
      loadDemo(false);
      state.ui.inputImportance = state.settings.defaultImportance;
      save();
    }

    try {
      var ws = await api.getState();
      state.ui.mode = ws.mode || 'expanded';
      state.ui.pinned = !!ws.pinned;
      state.ui.railSide = ws.railSide || 'right';
      hotkeyInfo.hotkey = ws.hotkey || 'Ctrl+Alt+T';
      hotkeyInfo.registered = ws.hotkeyRegistered !== false;
      if (state.settings.pinned && !ws.pinned) {
        var r = await api.togglePin();
        state.ui.pinned = !!r.pinned;
      }
      api.setAutoCollapse(!!state.settings.autoCollapse);
    } catch (e) { console.warn(e); }

    render();

    // 悬浮卡片模式下定时刷新倒计时
    setInterval(function () {
      if (state.ui.mode === 'card') renderCard();
    }, 20000);
    // 到点提醒 / 截止提醒 / 计划时段结束未完成：每 10 秒检查一次（已提醒过的不再重复）
    setInterval(function () { runReminderCheck(); checkUnfinishedSlots(); }, 10000);
    setTimeout(function () { try { checkUnfinishedSlots(); } catch (e) { /* ignore */ } }, 1500);
    // 专注计时倒计时：仅在有专注任务时每秒刷新（由 syncFocusTicker 按需启停）
    syncFocusTicker();
  }

  // 稳定性调试钩子（冒烟脚本用）：确认 1 秒定时器按需启停 / 是否有待落盘修改 / 数据量
  window.__stability = function () {
    return {
      focusTicker: !!focusTickTimer,
      savePending: !!saveTimer,
      hasFocus: !!state.focus,
      messages: state.messages.length
    };
  };

  init();
})();
