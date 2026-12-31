/* 整体行程总览 · 纯逻辑（可 Node 直测）
 * 输入与排程引擎一致：schedule / tasks / events / blocks / dayExtras / settings / nowMs
 * 输出按天分组的行程模型：days（每天的任务 / 日程 / 空出 / 延长可用 + 迷你时间条 + 风险）、unplaced、stats
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./scheduler.js'), require('./health.js'));
  } else {
    root.Overview = factory(root.Scheduler, root.ScheduleHealth);
  }
})(typeof self !== 'undefined' ? self : this, function (Scheduler, Health) {
  'use strict';

  var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  var HARD_DAYS = 21; // 总览最多展示 21 天（超出的安排只给“更晚另有 N 天”提示）
  var TYPE_ORDER = { event: 0, focus: 0, extra: 1, block: 2, task: 3 };

  /** 某天所在周的周一（YYYY-MM-DD） */
  function weekStartKeyOf(key) {
    var d = Scheduler.keyToDate(key);
    var back = (d.getDay() + 6) % 7;
    return Scheduler.dateKey(Scheduler.addDays(d, -back));
  }
  function relOf(diff) {
    return diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : '';
  }
  function remainingOf(t) {
    if (!t) return 30;
    if (typeof Scheduler.remainingOf === 'function') return Scheduler.remainingOf(t);
    var est = Math.max(5, Math.round(Number(t.estMin) || 30));
    var done = Math.max(0, Math.round(Number(t.doneMin) || 0));
    return Math.max(5, est - Math.min(done, est));
  }

  /**
   * @param {Object} opts {schedule, tasks, events, blocks, dayExtras, settings, nowMs}
   * @returns {Object} {days, unplaced, stats, bar, hours, beyond, todayKey, weekStartKey}
   */
  function build(opts) {
    opts = opts || {};
    var schedule = opts.schedule || {};
    var placements = schedule.placements || {};
    var unplacedRaw = schedule.unplaced || [];
    var tasks = (opts.tasks || []).filter(function (t) { return t && t.id; });
    var events = opts.events || [];
    var blocks = opts.blocks || [];
    var extras = Scheduler.normalizeDayExtras
      ? Scheduler.normalizeDayExtras(opts.dayExtras || (opts.settings && opts.settings.dayExtras) || [])
      : (opts.dayExtras || []);
    var settings = Scheduler.normalizeSettings(Object.assign({}, opts.settings || {}, { dayExtras: extras }));
    var nowMs = (typeof opts.nowMs === 'number' && isFinite(opts.nowMs)) ? opts.nowMs : Date.now();
    var today = Scheduler.startOfDay(new Date(nowMs));
    var todayKey = Scheduler.dateKey(today);
    var horizon = Math.min(14, Math.max(1, parseInt(settings.horizonDays, 10) || 7));
    var capKey = Scheduler.dateKey(Scheduler.addDays(today, HARD_DAYS - 1));

    var tasksById = {};
    tasks.forEach(function (t) { tasksById[t.id] = t; });

    var dayMap = {};
    function add(key, row) {
      if (!key) return;
      (dayMap[key] = dayMap[key] || []).push(row);
    }

    // 1) 已排入的任务
    Object.keys(placements).forEach(function (id) {
      var p = placements[id] || {};
      var t = tasksById[id];
      if (!p.dayKey) return;
      add(p.dayKey, {
        type: 'task', taskId: id,
        title: (t && t.title) || p.title || '任务',
        importance: (t && t.importance) || 'medium',
        doneMin: Math.round(Number(t && t.doneMin) || 0),
        estMin: Math.round(Number(t && t.estMin) || 0),
        deadline: (t && t.deadline) || null,
        locked: !!(t && t.lock),
        overdue: !!p.overdue,
        startMin: Number(p.startMin) || 0, endMin: Number(p.endMin) || 0
      });
    });

    // 2) 固定日程 / 空出时段 / 某天额外可用时段（每周重复日程在范围确定后展开）
    var weeklyEvents = [];
    events.forEach(function (ev) {
      if (!ev) return;
      var isWeekly = ev.repeat === 'weekly' && Array.isArray(ev.weekdays) && ev.weekdays.length > 0;
      if (isWeekly) { weeklyEvents.push(ev); return; }
      if (!ev.date) return;
      add(ev.date, {
        type: ev.kind === 'focus' ? 'focus' : 'event',
        refId: ev.id,
        title: ev.title || (ev.kind === 'focus' ? '专注时段' : '固定日程'),
        startMin: Number(ev.startMin) || 0, endMin: Number(ev.endMin) || 0
      });
    });
    blocks.forEach(function (b) {
      if (!b || !b.date) return;
      add(b.date, {
        type: 'block', refId: b.id, title: b.label || '空出时段',
        startMin: Number(b.startMin) || 0, endMin: Number(b.endMin) || 0
      });
    });
    extras.forEach(function (x) {
      if (!x || !x.date) return;
      add(x.date, {
        type: 'extra', refId: x.id, title: x.title || '延长可用时段',
        startMin: x.startMin, endMin: x.endMin
      });
    });

    // 3) 展示范围：今天起至少覆盖排程窗口（默认 7 天）；有更远的安排就延伸到最远那天，最多 21 天
    var contentKeys = Object.keys(dayMap).filter(function (k) { return k >= todayKey; }).sort();
    var farthest = contentKeys.length ? contentKeys[contentKeys.length - 1] : '';
    var baseEndKey = Scheduler.dateKey(Scheduler.addDays(today, horizon - 1));
    var lastKey = baseEndKey;
    if (farthest && farthest > lastKey) lastKey = farthest;
    if (lastKey > capKey) lastKey = capKey;
    var beyond = null;
    if (farthest && farthest > capKey) {
      var lateKeys = contentKeys.filter(function (k) { return k > capKey; });
      beyond = { count: lateKeys.length, lastKey: farthest };
    }

    if (weeklyEvents.length) {
      for (var off = 0; ; off++) {
        var wkDay = Scheduler.addDays(today, off);
        var wkKey = Scheduler.dateKey(wkDay);
        if (wkKey > lastKey) break;
        for (var wi = 0; wi < weeklyEvents.length; wi++) {
          var wev = weeklyEvents[wi];
          if (!Scheduler.unitOccursOn(wev, wkKey)) continue;
          add(wkKey, {
            type: wev.kind === 'focus' ? 'focus' : 'event',
            refId: wev.id,
            title: wev.title || (wev.kind === 'focus' ? '专注时段' : '固定日程'),
            startMin: Number(wev.startMin) || 0, endMin: Number(wev.endMin) || 0,
            repeat: 'weekly', weekdays: wev.weekdays
          });
        }
      }
    }

    // 4) 健康检查 → 按天 / 按任务归集风险
    var health = (Health && typeof Health.analyze === 'function')
      ? Health.analyze(schedule, tasks, settings, events, blocks, nowMs)
      : { issues: [], counts: { danger: 0, warn: 0, total: 0 } };
    var taskDay = {};
    Object.keys(placements).forEach(function (id) {
      if (placements[id] && placements[id].dayKey) taskDay[id] = placements[id].dayKey;
    });
    var issuesByDay = {};
    var riskByTask = {};
    var seenDayIssue = {};
    function attachDay(dk, it) {
      if (!dk || dk < todayKey) return;
      var id = dk + '|' + (it.key || it.code);
      if (seenDayIssue[id]) return;
      seenDayIssue[id] = true;
      (issuesByDay[dk] = issuesByDay[dk] || []).push(it);
    }
    function attachTask(tid, it) {
      if (!tid) return;
      var arr = riskByTask[tid] = riskByTask[tid] || [];
      for (var i = 0; i < arr.length; i++) if (arr[i].key === it.key) return;
      arr.push(it);
    }
    (health.issues || []).forEach(function (it) {
      if (!it) return;
      if (/^unplaced-/.test(it.code || '')) return;
      var dk = it.dayKey || (it.taskId && taskDay[it.taskId]) || '';
      if (!dk && it.taskIds && it.taskIds.length) {
        for (var i = 0; i < it.taskIds.length && !dk; i++) dk = taskDay[it.taskIds[i]] || '';
      }
      attachDay(dk, it);
      if (it.taskId) attachTask(it.taskId, it);
      if (Array.isArray(it.taskIds)) it.taskIds.forEach(function (tid) { attachTask(tid, it); });
    });

    // 5) 逐天汇总
    var activeTasks = tasks.filter(function (t) { return !t.done; });
    var hasDayContent = contentKeys.length > 0;
    var days = [];
    var barStart = settings._workStart;
    var barEnd = settings._workEnd;

    if (hasDayContent || activeTasks.length || weeklyEvents.length) {
      for (var dOff = 0; ; dOff++) {
        var dd = Scheduler.addDays(today, dOff);
        var key = Scheduler.dateKey(dd);
        if (key > lastKey) break;
        var rows = (dayMap[key] || []).slice().sort(function (a, b) {
          return (a.startMin - b.startMin) || ((TYPE_ORDER[a.type] == null ? 3 : TYPE_ORDER[a.type]) - (TYPE_ORDER[b.type] == null ? 3 : TYPE_ORDER[b.type]));
        });
        rows.forEach(function (r) {
          if (typeof r.startMin === 'number' && r.startMin < barStart) barStart = r.startMin;
          if (typeof r.endMin === 'number' && r.endMin > barEnd) barEnd = r.endMin;
          if (r.type === 'task') r.risks = (riskByTask[r.taskId] || []).slice();
        });
        var taskRows = rows.filter(function (r) { return r.type === 'task'; });
        var sumMin = taskRows.reduce(function (s, r) { return s + Math.max(0, r.endMin - r.startMin); }, 0);
        var dow = dd.getDay();
        var isWeekend = dow === 0 || dow === 6;
        var skipped = !!settings.skipWeekends && isWeekend && taskRows.length === 0;
        var dayIssues = issuesByDay[key] || [];
        var riskLevel = '';
        dayIssues.forEach(function (it) {
          if (it.level === 'danger') riskLevel = 'danger';
          else if (!riskLevel) riskLevel = 'warn';
        });
        var wStart = weekStartKeyOf(key);
        days.push({
          key: key,
          dow: dow, dowLabel: WEEK[dow],
          month: dd.getMonth() + 1, date: dd.getDate(),
          short: (dd.getMonth() + 1) + '/' + dd.getDate(),
          rel: relOf(dOff),
          heading: (relOf(dOff) || WEEK[dow]) + ' · ' + (dd.getMonth() + 1) + '月' + dd.getDate() + '日 ' + WEEK[dow],
          isToday: dOff === 0, isWeekend: isWeekend, skipped: skipped,
          weekStartKey: wStart,
          weekEndKey: Scheduler.dateKey(Scheduler.addDays(Scheduler.keyToDate(wStart), 6)),
          rows: rows, taskCount: taskRows.length, sumMin: sumMin,
          isEmpty: rows.length === 0,
          risks: dayIssues, riskLevel: riskLevel
        });
      }
    }

    var bar = {
      start: Math.max(0, Math.floor(barStart / 30) * 30),
      end: Math.min(1440, Math.ceil(barEnd / 30) * 30)
    };
    if (bar.end - bar.start < 60) bar.end = Math.min(1440, bar.start + 60);

    // 6) 未排入的待办
    var unplacedIssue = {};
    (health.issues || []).forEach(function (it) {
      if (it && /^unplaced-/.test(it.code || '') && it.taskId) unplacedIssue[it.taskId] = it;
    });
    var unplaced = unplacedRaw.filter(function (u) { return u && u.taskId; }).map(function (u) {
      var t = tasksById[u.taskId];
      var base = t || { estMin: u.estMin || 30, doneMin: 0 };
      var it = unplacedIssue[u.taskId];
      return {
        taskId: u.taskId,
        title: u.title || (t && t.title) || '任务',
        reason: u.reason || 'capacity',
        estMin: remainingOf(base),
        level: it ? it.level : (u.reason === 'deadline' ? 'danger' : 'warn'),
        message: it ? it.message : '暂时排不下，可调整时长 / 截止 / 可用时间后再排'
      };
    });

    var remainMin = activeTasks.reduce(function (s, t) { return s + remainingOf(t); }, 0);
    var plannedCount = activeTasks.filter(function (t) { return !!placements[t.id]; }).length;
    var counts = health.counts || { danger: 0, warn: 0, total: (health.issues || []).length };
    var stats = {
      totalTasks: tasks.length,
      activeTasks: activeTasks.length,
      doneTasks: tasks.length - activeTasks.length,
      remainMin: remainMin,
      plannedCount: plannedCount,
      unplacedCount: unplaced.length,
      riskTotal: counts.total || (health.issues || []).length,
      riskDanger: counts.danger || 0,
      riskWarn: counts.warn || 0,
      dayCount: days.length,
      rangeStart: days.length ? days[0].key : todayKey,
      rangeEnd: days.length ? days[days.length - 1].key : todayKey
    };

    return {
      days: days,
      unplaced: unplaced,
      stats: stats,
      bar: bar,
      hours: {
        workStart: settings._workStart, workEnd: settings._workEnd,
        lunchStart: settings._lunchStart, lunchEnd: settings._lunchEnd,
        peakStart: settings._peakStart, peakEnd: settings._peakEnd
      },
      beyond: beyond,
      todayKey: todayKey,
      weekStartKey: weekStartKeyOf(todayKey)
    };
  }

  return {
    build: build,
    weekStartKeyOf: weekStartKeyOf,
    HARD_DAYS: HARD_DAYS,
    WEEK: WEEK
  };
});
