/*
 * 「未完成续排」纯逻辑（无 DOM 依赖，可在 Node 中直接测试）
 *
 * 场景：任务在规定时段内没做完 → 记录已完成进度（doneMin）→ 选择下次继续时间：
 *   1) 智能安排：按剩余时长交给排程引擎，自动排到下一个合适空档；
 *      前提：不能超过截止时间。若按当前空档截止前排不下 / 没有连续空档，
 *      返回明确原因 + 「让某一天多出时间」的可行方案（延长下班 / 提前开始 / 午休也排），
 *      以及（截止已过或排不下时）可选的「放宽截止到预计完成时间」。
 *   2) 自己选时间：固定到用户指定的时间（task.lock），若结束时间晚于截止时间直接拦截并说明。
 *
 * 输入 opts 约定：
 *   { task, tasks, events, blocks, settings, now, remainingMin,
 *     pendingExtras: [{date,startMin,endMin}], relaxDeadlineIso?: string, oldSchedule?: object }
 * settings.dayExtras 为已确认生效的额外可用时段（待确认的 pendingExtras 由本模块临时叠加）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./scheduler.js'), require('./health.js'));
  else root.Unfinished = factory(root.Scheduler, root.ScheduleHealth);
})(typeof self !== 'undefined' ? self : this, function (Scheduler, Health) {
  'use strict';

  var DAY_MS = 24 * 3600 * 1000;
  var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtMin(min) {
    min = Math.max(0, Math.round(Number(min) || 0));
    return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60);
  }
  function fmtDur(min) {
    min = Math.max(0, Math.round(Number(min) || 0));
    if (min < 60) return min + ' 分钟';
    var h = Math.floor(min / 60), m = min % 60;
    return m ? (h + ' 小时 ' + m + ' 分钟') : (h + ' 小时');
  }
  function startOfDay(d) { var x = new Date(d.getTime()); x.setHours(0, 0, 0, 0); return x; }
  function keyToDate(key) { var p = String(key || '').split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function dayStartMs(key) { return startOfDay(keyToDate(key)).getTime(); }
  function dayLabelOf(key, now) {
    var d = keyToDate(key);
    if (isNaN(d.getTime())) return String(key || '');
    var diff = Math.round((startOfDay(d) - startOfDay(now)) / DAY_MS);
    var head = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : (WEEK[d.getDay()] + ' ' + (d.getMonth() + 1) + '/' + d.getDate());
    return head + ' ' + (d.getMonth() + 1) + '/' + d.getDate();
  }
  function deadlineLabel(ms, now) {
    if (ms == null || !isFinite(ms)) return '';
    var d = new Date(ms);
    var diff = Math.round((startOfDay(d) - startOfDay(now)) / DAY_MS);
    var day = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : ((d.getMonth() + 1) + '/' + d.getDate() + ' ' + WEEK[d.getDay()]);
    return day + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function fmtPlacement(p) {
    if (!p) return '';
    return (p.dayLabel ? p.dayLabel + ' ' : '') + (p.timeRange || '');
  }
  function clamp(n, lo, hi) { n = Number(n); if (!isFinite(n)) n = lo; return Math.max(lo, Math.min(hi, Math.round(n))); }

  /** 去掉某个任务在旧排程中的落位，避免「智能继续」时被进行中保护当作固定时段 */
  function stripTaskSchedule(sch, taskId) {
    if (!sch || !sch.placements || !sch.placements[taskId]) return sch;
    var pl = {};
    Object.keys(sch.placements).forEach(function (id) { if (id !== taskId) pl[id] = sch.placements[id]; });
    return {
      placements: pl,
      orderedIds: (sch.orderedIds || []).filter(function (id) { return id !== taskId; }),
      unplaced: (sch.unplaced || []).filter(function (u) { return u && u.taskId !== taskId; })
    };
  }

  /** 剩余时长 → 任务进度字段（doneMin 为累计已完成分钟数） */
  function progressPatch(task, remainingMin) {
    var est = Math.max(5, Math.round(Number(task && task.estMin) || 30));
    var rem = clamp(remainingMin == null ? Scheduler.remainingOf(task) : remainingMin, 5, est);
    return { estMin: est, remainingMin: rem, doneMin: Math.max(0, est - rem) };
  }

  function buildCtx(opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var task = opts.task;
    if (!task || !task.id) return null;
    var prog = progressPatch(task, opts.remainingMin);
    var settings = Object.assign({}, opts.settings || {});
    var committed = Scheduler.normalizeDayExtras(settings.dayExtras || []);
    var pending = Scheduler.normalizeDayExtras(opts.pendingExtras || []);
    var seenExtra = {};
    var extras = committed.concat(pending).filter(function (x) {
      var k = x.date + ':' + x.startMin + ':' + x.endMin;
      if (seenExtra[k]) return false;
      seenExtra[k] = true;
      return true;
    });
    settings.dayExtras = extras;
    var target = Object.assign({}, task, { estMin: prog.estMin, doneMin: prog.doneMin });
    if (prog.doneMin <= 0) delete target.doneMin;
    if (opts.relaxDeadlineIso) target.deadline = opts.relaxDeadlineIso;
    delete target.lock; // 智能续排不沿用旧的固定时段
    var tasks = (Array.isArray(opts.tasks) && opts.tasks.length ? opts.tasks : [task]).map(function (t) {
      return t && t.id === task.id ? target : t;
    });
    if (!tasks.some(function (t) { return t && t.id === task.id; })) tasks.push(target);
    return {
      now: now, nowMs: now.getTime(), task: task, target: target, tasks: tasks,
      events: opts.events || [], blocks: opts.blocks || [], settings: settings,
      oldSchedule: stripTaskSchedule(opts.oldSchedule, task.id),
      remainingMin: prog.remainingMin, estMin: prog.estMin, doneMin: prog.doneMin
    };
  }

  function simulate(ctx, tasks, settings) {
    return Scheduler.scheduleWithProtection({
      tasks: tasks, events: ctx.events, blocks: ctx.blocks,
      settings: settings, now: ctx.now
    }, ctx.oldSchedule);
  }

  /* 从可用空档中扣除其他任务已落位的时段（用于估算「截止前还剩多少空档」） */
  function subtractInterval(list, s, e) {
    var out = [];
    list.forEach(function (iv) {
      if (e <= iv.startMin || s >= iv.endMin) { out.push(iv); return; }
      if (s > iv.startMin) out.push({ startMin: iv.startMin, endMin: s });
      if (e < iv.endMin) out.push({ startMin: e, endMin: iv.endMin });
    });
    return out;
  }
  function freeGaps(ctx, tasks, settings, cutoffMs) {
    var built = Scheduler.buildDays(ctx.now, settings, ctx.events, ctx.blocks);
    var others = tasks.filter(function (t) { return t && t.id !== ctx.target.id; });
    var sim = simulate(ctx, others, settings);
    var byDay = {};
    Object.keys(sim.placements || {}).forEach(function (id) {
      var p = sim.placements[id];
      if (!p || !p.dayKey || typeof p.startMin !== 'number' || typeof p.endMin !== 'number') return;
      (byDay[p.dayKey] = byDay[p.dayKey] || []).push({ startMin: p.startMin, endMin: p.endMin });
    });
    var freeMin = 0, maxGapMin = 0;
    var fromMs = ctx.nowMs;
    (built.days || []).forEach(function (day) {
      var free = day.free || [];
      (byDay[day.key] || []).forEach(function (b) { free = subtractInterval(free, b.startMin, b.endMin); });
      var ds = startOfDay(day.date).getTime();
      free.forEach(function (iv) {
        var s = ds + iv.startMin * 60000, e = ds + iv.endMin * 60000;
        s = Math.max(s, fromMs);
        if (cutoffMs != null) e = Math.min(e, cutoffMs);
        if (e - s < 5 * 60000) return;
        var mins = Math.round((e - s) / 60000);
        freeMin += mins;
        if (mins > maxGapMin) maxGapMin = mins;
      });
    });
    return { freeMin: freeMin, maxGapMin: maxGapMin };
  }

  /* 生成「让某一天多出时间」的可选方案：延长下班 / 提前开始 / 午休也排 */
  function buildSuggestions(ctx) {
    var s = ctx.settings;
    var ws = Scheduler.parseHM(s.workStart, 540);
    var we = Scheduler.parseHM(s.workEnd, 1080);
    var ls = Scheduler.parseHM(s.lunchStart, 720);
    var le = Scheduler.parseHM(s.lunchEnd, 780);
    var hasLunch = ls > ws && le < we && ls < le;
    var built = Scheduler.buildDays(ctx.now, s, ctx.events, ctx.blocks);
    var todayKey = Scheduler.dateKey(ctx.now);
    var dlMs = ctx.target.deadline ? Date.parse(ctx.target.deadline) : null;
    if (dlMs != null && isNaN(dlMs)) dlMs = null;
    var deadlineKey = dlMs != null ? Scheduler.dateKey(new Date(dlMs)) : null;
    var rem = ctx.remainingMin;
    var out = [];
    var seenKey = {};
    (built.days || []).forEach(function (day) {
      if (day.skipped) return;
      if (dlMs != null && day.key > deadlineKey) return;
      var dayLabel = dayLabelOf(day.key, ctx.now);
      var ds = startOfDay(day.date).getTime();
      var isToday = day.key === todayKey;
      var presets = [];
      if (hasLunch) {
        if (!(isToday && ctx.nowMs >= ds + le * 60000)) {
          presets.push({ startMin: ls, endMin: le, name: '午休也排' });
        }
      }
      var earlyStart = Math.max(0, ws - 60);
      if (earlyStart < ws && !(isToday && ctx.nowMs >= ds + ws * 60000)) {
        presets.push({ startMin: earlyStart, endMin: ws, name: '提前到 ' + fmtMin(earlyStart) + ' 开始' });
      }
      if (we < 1440) {
        var lateEnd = Math.min(1440, Math.ceil((we + rem) / 30) * 30);
        if (lateEnd > we && !(isToday && ctx.nowMs >= ds + lateEnd * 60000)) {
          presets.push({ startMin: we, endMin: lateEnd, name: '延后下班到 ' + fmtMin(lateEnd) });
        }
      }
      presets.forEach(function (pr) {
        var extra = { date: day.key, startMin: pr.startMin, endMin: pr.endMin };
        var key = 'x:' + day.key + ':' + pr.startMin + '-' + pr.endMin;
        if (seenKey[key]) return;
        seenKey[key] = true;
        var extSettings = Object.assign({}, s, { dayExtras: s.dayExtras.concat([extra]) });
        var sim = simulate(ctx, ctx.tasks, extSettings);
        var p = sim.placements[ctx.target.id];
        if (!p) return;
        var endMs = Date.parse(p.end);
        if (dlMs != null && endMs > dlMs) return;
        // 额外时段必须真的被用上（落位超过原有可用范围才值得建议）
        out.push({
          key: key, type: 'extra', date: day.key, extra: extra,
          preset: pr.name,
          extraRange: fmtMin(pr.startMin) + '–' + fmtMin(pr.endMin),
          label: '让' + dayLabel + ' 多出时间：' + pr.name + '（' + fmtMin(pr.startMin) + '–' + fmtMin(pr.endMin) + '）',
          sub: '预计 ' + fmtPlacement(p) + ' 完成' + (dlMs != null ? '（截止前 ✓）' : ''),
          placement: p, placementLabel: fmtPlacement(p),
          dayLabel: dayLabel
        });
      });
    });
    out.sort(function (a, b) {
      var ae = Date.parse(a.placement.end), be = Date.parse(b.placement.end);
      if (ae !== be) return ae - be;
      return a.key < b.key ? -1 : 1;
    });
    return out.slice(0, 4);
  }

  /**
   * 智能安排预览
   * @returns {{ok:boolean, status:'ok'|'deadline'|'capacity'|'late'|'overdue', ...}}
   */
  function previewSmart(opts) {
    var ctx = buildCtx(opts);
    if (!ctx) return { ok: false, status: 'capacity', message: '任务不存在', suggestions: [], relax: null };
    var sim = simulate(ctx, ctx.tasks, ctx.settings);
    var p = sim.placements[ctx.target.id] || null;
    var un = (sim.unplaced || []).filter(function (u) { return u && u.taskId === ctx.target.id; })[0] || null;
    var dlMs = ctx.target.deadline ? Date.parse(ctx.target.deadline) : null;
    if (dlMs != null && isNaN(dlMs)) dlMs = null;
    var dlLabel = dlMs != null ? deadlineLabel(dlMs, ctx.now) : '';
    var overdue = dlMs != null && dlMs < ctx.nowMs;
    var endMs = p ? Date.parse(p.end) : null;
    var placedAfter = !!(p && dlMs != null && endMs > dlMs);
    var ok = !!p && !placedAfter;
    var status = ok ? 'ok' : (!p ? ((un && un.reason === 'deadline') ? 'deadline' : 'capacity') : (overdue ? 'overdue' : 'late'));
    var headline = '', message = '', gap = null;
    if (ok) {
      headline = '预计 ' + fmtPlacement(p) + ' 完成' + (dlMs != null ? ' · 截止前 ✓' : ' · 未设截止');
    } else if (status === 'deadline') {
      gap = freeGaps(ctx, ctx.tasks, ctx.settings, dlMs);
      message = '按当前空档，截止（' + dlLabel + '）前排不下剩余 ' + fmtDur(ctx.remainingMin) + '：' +
        (gap.freeMin < ctx.remainingMin
          ? ('截止前剩余可用空档只有 ' + fmtDur(gap.freeMin) + '，还差 ' + fmtDur(ctx.remainingMin - gap.freeMin))
          : ('截止前可用空档共 ' + fmtDur(gap.freeMin) + '，但最长连续只有 ' + fmtDur(gap.maxGapMin) + '（任务不能拆开）'));
    } else if (status === 'capacity') {
      message = '未来 7 天按当前作息没有连续 ' + fmtDur(ctx.remainingMin) + ' 的空档，剩余部分暂时排不下';
    } else {
      message = '最早可排到 ' + fmtPlacement(p) + '，但' + (overdue ? '截止时间已过（' + dlLabel + '）' : '晚于截止（' + dlLabel + '）') + '，无法在截止前完成';
    }
    var suggestions = (status === 'deadline' || status === 'capacity') ? buildSuggestions(ctx) : [];
    var relax = null;
    if (dlMs != null && !ok) {
      var noDl = Object.assign({}, ctx.target);
      delete noDl.deadline;
      var tasksR = ctx.tasks.map(function (t) { return t && t.id === ctx.target.id ? noDl : t; });
      var simR = simulate(ctx, tasksR, ctx.settings);
      var pr = simR.placements[ctx.target.id];
      if (pr) relax = { iso: pr.end, placementLabel: fmtPlacement(pr), label: '放宽截止到 ' + deadlineLabel(Date.parse(pr.end), ctx.now) };
    }
    return {
      ok: ok, status: status,
      remainingMin: ctx.remainingMin, estMin: ctx.estMin, doneMin: ctx.doneMin,
      placement: p, placementLabel: p ? fmtPlacement(p) : '',
      unplaced: un, deadlineMs: dlMs, deadlineLabel: dlLabel, overdue: overdue,
      placedAfterDeadline: placedAfter,
      headline: headline, message: message, gap: gap,
      suggestions: suggestions, relax: relax
    };
  }

  /** 解析 'YYYY-MM-DDTHH:MM' 本地时间字符串 */
  function parseStart(v) {
    if (v && typeof v === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(v.date || ''))) return { date: String(v.date), startMin: Math.round(Number(v.startMin)) };
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(v || ''));
    if (!m) return null;
    var d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, 0);
    if (isNaN(d.getTime())) return null;
    return { date: m[1] + '-' + m[2] + '-' + m[3], startMin: (+m[4]) * 60 + (+m[5]) };
  }

  /**
   * 自己选时间预览（固定到指定时间）
   * 结束时间晚于截止时间 → 硬性拦截（ok:false），除非同时把截止放宽到不早于结束时间
   */
  function previewManual(opts) {
    opts = opts || {};
    var task = opts.task;
    if (!task || !task.id) return { ok: false, error: '任务不存在', warnings: [] };
    var now = opts.now ? new Date(opts.now) : new Date();
    var nowMs = now.getTime();
    var prog = progressPatch(task, opts.remainingMin);
    var st = parseStart(opts.manualStart);
    if (!st) return { ok: false, error: '请选择有效的开始时间', warnings: [], remainingMin: prog.remainingMin };
    var endMin = st.startMin + prog.remainingMin;
    var range = fmtMin(st.startMin) + '–' + fmtMin(endMin);
    var base = { date: st.date, startMin: st.startMin, endMin: endMin, remainingMin: prog.remainingMin, range: range, dayLabel: dayLabelOf(st.date, now) };
    if (endMin > 1440) {
      return Object.assign(base, { ok: false, error: '结束时间超过当天 24:00，请提前开始时间或缩短剩余时长', warnings: [] });
    }
    var ds = dayStartMs(st.date);
    var startMs = ds + st.startMin * 60000;
    var endMs = ds + endMin * 60000;
    if (!isFinite(ds)) return Object.assign(base, { ok: false, error: '日期无效', warnings: [] });
    if (startMs < nowMs - 60000) {
      return Object.assign(base, { ok: false, error: '开始时间不能早于当前时间', warnings: [] });
    }
    var dlIso = opts.relaxDeadlineIso || task.deadline || null;
    var dlMs = dlIso ? Date.parse(dlIso) : null;
    if (dlMs != null && isNaN(dlMs)) dlMs = null;
    if (dlMs != null && endMs > dlMs) {
      return Object.assign(base, {
        ok: false,
        error: '结束时间 ' + range + ' 晚于截止时间（' + deadlineLabel(dlMs, now) + '），不能在截止后完成',
        canRelax: !opts.relaxDeadlineIso,
        relaxIso: new Date(endMs).toISOString(),
        relaxLabel: '把截止放宽到 ' + dayLabelOf(st.date, now) + ' ' + fmtMin(endMin),
        warnings: [], deadlineMs: dlMs, deadlineLabel: deadlineLabel(dlMs, now)
      });
    }
    // 模拟固定到该时段后的排程并检查风险（与「手动延后」一致的提醒口径）
    var settings = Object.assign({}, opts.settings || {});
    var committed = Scheduler.normalizeDayExtras(settings.dayExtras || []);
    var extras = committed.concat(Scheduler.normalizeDayExtras(opts.pendingExtras || []));
    var seen = {};
    settings.dayExtras = extras.filter(function (x) { var k = x.date + ':' + x.startMin + ':' + x.endMin; if (seen[k]) return false; seen[k] = true; return true; });
    var target = Object.assign({}, task, { estMin: prog.estMin, doneMin: prog.doneMin, deadline: dlIso, lock: { date: st.date, startMin: st.startMin, endMin: endMin } });
    if (prog.doneMin <= 0) delete target.doneMin;
    var tasks = (Array.isArray(opts.tasks) && opts.tasks.length ? opts.tasks : [task]).map(function (t) {
      return t && t.id === task.id ? target : t;
    });
    if (!tasks.some(function (t) { return t && t.id === task.id; })) tasks.push(target);
    var oldSch = stripTaskSchedule(opts.oldSchedule, task.id);
    var sim = Scheduler.scheduleWithProtection({ tasks: tasks, events: opts.events || [], blocks: opts.blocks || [], settings: settings, now: now }, oldSch);
    var simHealth = Health.analyze(sim, tasks, settings, opts.events || [], opts.blocks || [], nowMs);
    var baseHealth = Health.analyze(opts.oldSchedule || { placements: {}, unplaced: [] }, opts.tasks || [task], settings, opts.events || [], opts.blocks || [], nowMs);
    var baseKeys = {};
    (baseHealth.issues || []).forEach(function (i) { baseKeys[i.key] = true; });
    var warnings = (simHealth.issues || []).filter(function (i) {
      if (i.taskId === task.id || (i.taskIds && i.taskIds.indexOf(task.id) >= 0)) return true;
      return !baseKeys[i.key];
    });
    var rank = { danger: 0, warn: 1, info: 2 };
    warnings.sort(function (a, b) { return (rank[a.level] - rank[b.level]) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0); });
    var p = sim.placements[task.id] || { dayKey: st.date, startMin: st.startMin, endMin: endMin, timeRange: range, dayLabel: base.dayLabel };
    return Object.assign(base, {
      ok: true, error: '',
      deadlineLabel: dlMs != null ? deadlineLabel(dlMs, now) : '',
      headline: '固定为 ' + base.dayLabel + ' ' + range + (dlMs != null ? ' · 截止前 ✓' : ''),
      placement: p, warnings: warnings
    });
  }

  return {
    progressPatch: progressPatch,
    previewSmart: previewSmart,
    previewManual: previewManual,
    parseStart: parseStart,
    dayLabelOf: dayLabelOf,
    deadlineLabel: deadlineLabel,
    fmtPlacement: fmtPlacement,
    stripTaskSchedule: stripTaskSchedule
  };
});
