/*
 * 排程引擎（纯逻辑，无 DOM 依赖，可在 Node 中直接测试）
 *
 * 规则（与设计稿画板 C / E 对齐）：
 *  1. 硬约束：工作时段、午休不可排、固定日程/空出时段不可排、截止时间是硬上限
 *  2. 重要程度驱动：高优优先占精力高峰（黄金时段），低优顺延让位
 *  3. 临近截止（36h 内）或已超期的任务插队优先
 *  4. 排不下时：超出截止 → 标记 unplaced(deadline)，其余顺延到后续日期；再不行 → unplaced(capacity)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Scheduler = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY_MS = 24 * 3600 * 1000;
  var URGENT_WINDOW_MS = 36 * 3600 * 1000;
  var WEIGHT = { high: 3, medium: 2, low: 1 };
  var WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  var DEFAULT_SETTINGS = {
    workStart: '09:00',
    workEnd: '18:00',
    lunchStart: '12:00',
    lunchEnd: '13:00',
    peakStart: '09:00',
    peakEnd: '11:00',
    horizonDays: 7,
    skipWeekends: false
  };

  function pad2(n) { return String(n).padStart(2, '0'); }
  function dateKey(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
  function startOfDay(d) { var x = new Date(d.getTime()); x.setHours(0, 0, 0, 0); return x; }
  function keyToDate(key) { var p = String(key).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }

  function parseHM(str, fallback) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(str == null ? '' : str).trim());
    if (!m) return fallback;
    var h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return fallback;
    return h * 60 + mi;
  }
  function fmtMin(mins) {
    var m = Math.max(0, Math.round(mins));
    return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
  }
  function ceil5(mins) { return Math.ceil(mins / 5) * 5; }
  function fmtDurText(min) {
    min = Math.max(0, Math.round(Number(min) || 0));
    if (min < 60) return min + ' 分钟';
    var h = Math.floor(min / 60), m = min % 60;
    return m ? (h + ' 小时 ' + m + ' 分钟') : (h + ' 小时');
  }

  function msAt(day, minOfDay) {
    var d = new Date(day.date.getTime());
    d.setHours(0, 0, 0, 0);
    return d.getTime() + minOfDay * 60000;
  }

  /* 从可用区间中扣除 [s, e]，返回剩余区间 */
  function subtractRange(intervals, s, e) {
    var out = [];
    for (var i = 0; i < intervals.length; i++) {
      var iv = intervals[i];
      if (e <= iv.startMin || s >= iv.endMin) { out.push(iv); continue; }
      if (s > iv.startMin) out.push({ startMin: iv.startMin, endMin: s });
      if (e < iv.endMin) out.push({ startMin: e, endMin: iv.endMin });
    }
    return out;
  }

  function normalizeDayExtras(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    list.forEach(function (x) {
      if (!x || !/^\d{4}-\d{2}-\d{2}$/.test(String(x.date || ''))) return;
      var sm = Math.round(Number(x.startMin)), em = Math.round(Number(x.endMin));
      if (!isFinite(sm) || !isFinite(em)) return;
      sm = Math.max(0, Math.min(24 * 60, sm));
      em = Math.max(0, Math.min(24 * 60, em));
      if (em <= sm) return;
      out.push({
        id: String(x.id || ('de_' + out.length + '_' + sm)),
        date: String(x.date), startMin: sm, endMin: em,
        title: x.title ? String(x.title) : '',
        reason: x.reason ? String(x.reason) : '',
        source: x.source ? String(x.source) : ''
      });
    });
    return out;
  }

  /** 剩余需要投入的分钟数：estMin 为原预计总时长，doneMin 为已记录完成分钟数（至少保留 5 分钟） */
  function remainingOf(task) {
    if (!task) return 30;
    var est = Math.max(5, Math.round(Number(task.estMin) || 30));
    var done = Math.max(0, Math.round(Number(task.doneMin) || 0));
    return Math.max(5, est - Math.min(done, est));
  }

  function normalizeSettings(settings) {
    var s = Object.assign({}, DEFAULT_SETTINGS, settings || {});
    s._workStart = parseHM(s.workStart, 540);
    s._workEnd = parseHM(s.workEnd, 1080);
    s._lunchStart = parseHM(s.lunchStart, 720);
    s._lunchEnd = parseHM(s.lunchEnd, 780);
    s._peakStart = parseHM(s.peakStart, 540);
    s._peakEnd = parseHM(s.peakEnd, 660);
    if (s._workEnd <= s._workStart) { s._workStart = 540; s._workEnd = 1080; }
    if (!(s._peakEnd > s._peakStart)) { s._peakStart = s._workStart; s._peakEnd = Math.min(s._peakStart + 120, s._workEnd); }
    s.horizonDays = Math.min(14, Math.max(1, parseInt(s.horizonDays, 10) || 7));
    s.skipWeekends = !!s.skipWeekends;
    s.dayExtras = normalizeDayExtras(s.dayExtras);
    return s;
  }

  function dayInfo(date, now, dayIndex) {
    var diff = Math.round((startOfDay(date) - startOfDay(now)) / DAY_MS);
    var label = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : WEEK_CN[date.getDay()];
    var md = (date.getMonth() + 1) + '/' + date.getDate();
    return {
      dayIndex: dayIndex,
      key: dateKey(date),
      date: date,
      dateISO: dateKey(date),
      weekday: WEEK_CN[date.getDay()],
      label: label,
      md: md,
      shortLabel: label + ' ' + md,
      heading: label + ' · ' + (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + WEEK_CN[date.getDay()]
    };
  }

  function weekdayOfKey(key) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    if (!m) return -1;
    return new Date(+m[1], +m[2] - 1, +m[3]).getDay();
  }
  /**
   * 某个固定日程 / 空出时段是否作用于某一天：
   *  - 普通日程：date === key
   *  - 每周重复日程（repeat:'weekly' + weekdays:[0..6]）：自 date（起始锚点）起，每周这些星期生效；until 为可选截止日
   */
  function unitOccursOn(u, key) {
    if (!u || !key) return false;
    if (u.repeat === 'weekly' && Array.isArray(u.weekdays) && u.weekdays.length) {
      if (u.date && key < u.date) return false;
      if (u.until && key > u.until) return false;
      return u.weekdays.indexOf(weekdayOfKey(key)) >= 0;
    }
    return u.date === key;
  }
  function unitsOnDay(units, key) {
    return (units || []).filter(function (u) { return unitOccursOn(u, key); });
  }

  /* 合并重叠 / 相邻的空闲区间 */
  function mergeIntervals(list) {
    var arr = (list || []).filter(function (iv) { return iv && iv.endMin > iv.startMin; })
      .slice().sort(function (a, b) { return (a.startMin - b.startMin) || (a.endMin - b.endMin); });
    var out = [];
    arr.forEach(function (iv) {
      var last = out[out.length - 1];
      if (last && iv.startMin <= last.endMin) { if (iv.endMin > last.endMin) last.endMin = iv.endMin; }
      else out.push({ startMin: iv.startMin, endMin: iv.endMin });
    });
    return out;
  }

  /* 构建未来 N 天的可排空档（已扣除工作时段外的部分、午休、固定日程、空出时段；settings.dayExtras 为某天额外增加的可用时段） */
  function buildDays(now, settings, events, blocks) {
    var s = normalizeSettings(settings);
    var days = [];
    var allUnits = (events || []).concat(blocks || []);

    for (var i = 0; i < s.horizonDays; i++) {
      var date = addDays(startOfDay(now), i);
      var info = dayInfo(date, now, i);
      var isWeekendDay = date.getDay() === 0 || date.getDay() === 6;
      var skipDay = !!s.skipWeekends && isWeekendDay;
      info.isWeekend = isWeekendDay;
      info.skipped = skipDay; 
      var base = [];
      if (!skipDay) {
        var ls = s._lunchStart, le = s._lunchEnd;
        if (ls > s._workStart && le < s._workEnd && ls < le) {
          base.push({ startMin: s._workStart, endMin: ls });
          base.push({ startMin: le, endMin: s._workEnd });
        } else {
          base.push({ startMin: s._workStart, endMin: s._workEnd });
        }

        // 今天：只保留当前时刻之后的时段（按 5 分钟对齐）
        if (i === 0) {
          var nowMin = now.getHours() * 60 + now.getMinutes() + (now.getSeconds() > 0 ? 1 : 0);
          var earliest = ceil5(nowMin);
          base = base.map(function (iv) {
            return { startMin: Math.max(iv.startMin, earliest), endMin: iv.endMin };
          }).filter(function (iv) { return iv.endMin - iv.startMin >= 5; });
        }
        // 某天额外增加的可用时段（延长下班 / 提前开始 / 午休也排等），与基础工作时段合并后一起扣除固定安排
        var dayExtraList = (s.dayExtras || []).filter(function (x) { return x.date === info.key; });
        if (dayExtraList.length) {
          var nowMin2 = now.getHours() * 60 + now.getMinutes() + (now.getSeconds() > 0 ? 1 : 0);
          var earliest2 = ceil5(nowMin2);
          var extraIvs = dayExtraList.map(function (x) {
            return { startMin: i === 0 ? Math.max(x.startMin, earliest2) : x.startMin, endMin: x.endMin };
          }).filter(function (iv) { return iv.endMin - iv.startMin >= 5; });
          if (extraIvs.length) base = mergeIntervals(base.concat(extraIvs));
        }
      }

      // 扣除固定日程 / 空出时段（含每周重复日程的当天场次）
      var busy = allUnits.filter(function (u) { return unitOccursOn(u, info.key); })
        .sort(function (a, b) { return a.startMin - b.startMin; });
      var free = base;
      busy.forEach(function (u) { free = subtractRange(free, u.startMin, u.endMin); });
      free = free.filter(function (iv) { return iv.endMin > iv.startMin; });

      info.free = free;
      info.peakStart = s._peakStart;
      info.peakEnd = s._peakEnd;
      info.busy = busy;
      days.push(info);
    }
    return { days: days, settings: s };
  }
  /* 尝试在 days 的空档中找到能容纳 dur 分钟的时段 */
  function tryPlace(days, dur, opts) {
    opts = opts || {};
    var deadlineMs = opts.deadlineMs == null ? null : opts.deadlineMs;
    var notBeforeDay = opts.notBeforeDay == null ? -1 : opts.notBeforeDay; // 最早可排的 dayIndex（只锁日期：onDate 之前不排）
    var i, j, day, iv, start, end;
    var skippedSeen = 0;
    var budgetSkipped = false;

    // 按日期从早到晚：每天先看黄金时段（高优优先），放不下再看当天最早空档
    for (i = 0; i < days.length; i++) {
      day = days[i];
      // 只锁日期：onDate 之前的日期不排（「明天看电影」不应排到今天）
      if (notBeforeDay >= 0 && day.dayIndex < notBeforeDay) { skippedSeen++; continue; }
      // 被周末不排程跳过的日子不提供空档，只记录跳过了几天，供理由文案使用
      if (day.skipped) { skippedSeen++; continue; }
      // 今日可投入时长已满：今天不再自动排入，顺延到后面的日子
      if (opts.skipToday && day.dayIndex === 0) { budgetSkipped = true; continue; }
      if (opts.preferPeak) {
        for (j = 0; j < day.free.length; j++) {
          iv = day.free[j];
          var ps = Math.max(iv.startMin, day.peakStart);
          var pe = Math.min(iv.endMin, day.peakEnd);
          if (pe - ps >= dur) {
            start = ps; end = ps + dur;
            if (deadlineMs != null && msAt(day, end) > deadlineMs) continue;
            return { day: day, startMin: start, endMin: end, inPeak: true, skippedSeen: skippedSeen, budgetSkipped: budgetSkipped };
          }
        }
      }
      for (j = 0; j < day.free.length; j++) {
        iv = day.free[j];
        if (iv.endMin - iv.startMin >= dur) {
          start = iv.startMin; end = start + dur;
          if (deadlineMs != null && msAt(day, end) > deadlineMs) continue;
          var inPeak = start >= day.peakStart && start < day.peakEnd;
          return { day: day, startMin: start, endMin: end, inPeak: inPeak, skippedSeen: skippedSeen, budgetSkipped: budgetSkipped };
        }
      }
    }
    return null;
  }

  function reasonFor(item, place, nowMs, info) {
    var parts = [];
    var imp = item.task.importance || 'medium';
    var overdue = item.deadlineMs != null && item.deadlineMs < nowMs;
    if (overdue) parts.push('已超期，优先尽快处理');
    else if (item.urgent) parts.push('临近截止，插队优先');
    else if (imp === 'high' && place.inPeak) parts.push('高优任务，占用精力高峰');
    else if (imp === 'high') parts.push('高优任务，优先排入');
    else if (imp === 'medium' && place.inPeak) parts.push('黄金时段有余量，按序排入');
    else if (imp === 'medium') parts.push('重要度中等，按顺序排入');
    else parts.push('低优任务，顺延让位，填入空档');

    // 只锁日期（task.onDate）：按用户指定的日期安排，不在那之前排
    if (info && info.onDateDay >= 0) {
      if (place.day.dayIndex === info.onDateDay) {
        parts.push('按你指定的日期安排到' + (info.onDateLabel || place.day.shortLabel));
      } else if (place.day.dayIndex > info.onDateDay) {
        parts.push('指定日期当天排不下，顺延至' + place.day.shortLabel);
      }
      return parts.join('；');
    }

    // 周末不排程开启且此前有被跳过的周末（周六/周日不排任务）→ 说明是周末顺延
    if (info && info.skippedWeekendBefore > 0) {
      var wk = info.skippedWeekendBefore === 1 ? '周末' : '周末两天';
      parts.push('周末不排程（' + wk + '跳过），顺延至' + place.day.shortLabel);
    } else if (info && info.budgetSkipped) {
      // 今日可投入上限已满：说明是被预算顺延，而不是前序时段放不下
      parts.push('今日可投入 ' + fmtDurText(info.budgetMin) + ' 已排满，顺延至' + place.day.shortLabel);
    } else if (info && info.earlierFreeMin > 0) {
      // 只有当更早的日期确实还有可用余量、任务却被顺延到后面时，才提示顺延
      parts.push('前序时段已满，顺延至' + place.day.shortLabel);
    }
    return parts.join('；');
  }

  /* 手动固定时段：task.lock = { date:'YYYY-MM-DD', startMin, endMin }；无效或已结束的锁返回 null（按普通任务排） */
  function normalizeLock(lock, nowMs) {
    if (!lock || typeof lock !== 'object') return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(lock.date || ''));
    if (!m) return null;
    var sm = Number(lock.startMin), em = Number(lock.endMin);
    if (!isFinite(sm) || !isFinite(em)) return null;
    sm = Math.round(sm); em = Math.round(em);
    if (sm < 0 || em > 24 * 60 || em <= sm) return null;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    if (isNaN(d.getTime())) return null;
    var startMs = d.getTime() + sm * 60000;
    var endMs = d.getTime() + em * 60000;
    if (endMs <= nowMs) return null; // 固定时段已经过去 → 失效，回到自动排程
    return { date: String(lock.date), startMin: sm, endMin: em, startMs: startMs, endMs: endMs };
  }

  /**
   * 任务级重复固定：task.repeat = { freq:'daily'|'weekly', weekdays:[0..6](仅 weekly), startMin, endMin }
   * 无效返回 null。daily 每天生效；weekly 在指定星期生效（自排程窗口今天起逐日判断）。
   */
  function normalizeRepeat(repeat, nowMs) {
    if (!repeat || typeof repeat !== 'object') return null;
    var freq = repeat.freq === 'daily' ? 'daily' : (repeat.freq === 'weekly' ? 'weekly' : null);
    if (!freq) return null;
    var sm = Number(repeat.startMin), em = Number(repeat.endMin);
    if (!isFinite(sm) || !isFinite(em)) return null;
    sm = Math.round(sm); em = Math.round(em);
    if (sm < 0 || em > 24 * 60 || em <= sm) return null;
    var weekdays = null;
    if (freq === 'weekly') {
      if (!Array.isArray(repeat.weekdays) || !repeat.weekdays.length) return null;
      weekdays = repeat.weekdays.map(function (w) { return Math.round(Number(w)); })
        .filter(function (w) { return w >= 0 && w <= 6; });
      if (!weekdays.length) return null;
    }
    return { freq: freq, weekdays: weekdays, startMin: sm, endMin: em };
  }

  /**
   * 主函数
   * @param {Object} input { tasks, events, blocks, settings, now }
   */
  function schedule(input) {
    var now = input.now ? new Date(input.now) : new Date();
    var nowMs = now.getTime();
    var tasks = (input.tasks || []).filter(function (t) { return t && !t.done; });
    var built = buildDays(now, input.settings, input.events, input.blocks);
    var days = built.days;
    var s = built.settings;
    // 今日可投入上限（仅当 settings.todayBudget.date 是今天且 maxMin > 0 时生效；隔天自动失效）
    var todayKey = dateKey(now);
    var tb = s.todayBudget;
    var budgetMin = (tb && typeof tb === 'object' && tb.date === todayKey && Number(tb.maxMin) > 0)
      ? Math.min(1440, Math.round(Number(tb.maxMin))) : 0;
    // 已经占用的今日额度：进行中任务（由 scheduleWithProtection 传入）在本函数之后再加上今日固定时段
    var todayUsedMin = Math.max(0, Math.round(Number(input.todayBudgetOffsetMin) || 0));
    // 记录每天初始可用分钟数，用于判断“顺延”提示是否成立
    var initialFreeMin = days.map(function (d) {
      return d.free.reduce(function (sum, iv) { return sum + (iv.endMin - iv.startMin); }, 0);
    });
    function earlierFree(dayIndex) {
      var sum = 0;
      for (var k = 0; k < dayIndex; k++) sum += initialFreeMin[k];
      return sum;
    }

    // 预处理任务：带有效 lock 的任务先固定落位，不参与后续自动排程；带 repeat 的重复任务单独展开
    var items = [];
    var lockedItems = [];
    var repeatItems = [];
    tasks.forEach(function (t, idx) {
      var estMin = remainingOf(t);
      var deadlineMs = t.deadline ? Date.parse(t.deadline) : null;
      if (isNaN(deadlineMs)) deadlineMs = null;
      var lock = normalizeLock(t.lock, nowMs);
      var rep = normalizeRepeat(t.repeat, nowMs);
      // 只锁日期（task.onDate）：任务应安排在那天或之后，不早于那天
      var onDateDay = -1;
      if (t.onDate && !lock && !rep) {
        var od = Date.parse(t.onDate);
        if (isFinite(od)) {
          var odKey = dateKey(new Date(od));
          for (var dk = 0; dk < days.length; dk++) {
            if (days[dk].key === odKey) { onDateDay = days[dk].dayIndex; break; }
          }
          // onDate 若已在排程窗口之外（过去或超过 horizon），按最接近的边界处理
          if (onDateDay < 0) {
            var odStart = startOfDay(new Date(od)).getTime();
            var diff = Math.round((odStart - startOfDay(now).getTime()) / DAY_MS);
            onDateDay = Math.max(0, diff);
          }
        }
      }
      var item = {
        task: t,
        idx: idx,
        estMin: estMin,
        deadlineMs: deadlineMs,
        weight: WEIGHT[t.importance] || 2,
        urgent: deadlineMs != null && deadlineMs <= nowMs + URGENT_WINDOW_MS,
        createdAt: t.createdAt ? Date.parse(t.createdAt) || 0 : 0,
        lock: lock,
        repeat: rep,
        onDateDay: onDateDay
      };
      if (lock) lockedItems.push(item);
      else if (rep) repeatItems.push(item);
      else items.push(item);
    });

    var placements = {};
    var expansions = {};   // { [taskId]: [placement...] } 重复任务的多天展开落位（主落位仍写回 placements）
    var orderedIds = [];
    var unplaced = [];

    // 1) 手动固定时段优先于 AI 排程：直接落在用户指定时段，并从当天可用空档中扣除
    lockedItems.forEach(function (it) {
      var lk = it.lock;
      if (lk.date === todayKey) todayUsedMin += Math.max(0, lk.endMin - lk.startMin);
      days.forEach(function (d) {
        if (d.key === lk.date) d.free = subtractRange(d.free, lk.startMin, lk.endMin);
      });
      var matched = null;
      days.forEach(function (d) { if (d.key === lk.date) matched = d; });
      var dayIndex = -1, dayLabel = '', dayHeading = '';
      if (matched) {
        dayIndex = matched.dayIndex;
        dayLabel = matched.shortLabel;
        dayHeading = matched.heading;
      } else {
        var dd = keyToDate(lk.date);
        var diff = Math.round((startOfDay(dd) - startOfDay(now)) / DAY_MS);
        var lbl = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : WEEK_CN[dd.getDay()];
        dayIndex = diff;
        dayLabel = lbl + ' ' + (dd.getMonth() + 1) + '/' + dd.getDate();
        dayHeading = lbl + ' · ' + (dd.getMonth() + 1) + '月' + dd.getDate() + '日 ' + WEEK_CN[dd.getDay()];
      }
      var overdue = it.deadlineMs != null && it.deadlineMs < nowMs;
      placements[it.task.id] = {
        taskId: it.task.id,
        start: new Date(lk.startMs).toISOString(),
        end: new Date(lk.endMs).toISOString(),
        startMin: lk.startMin,
        endMin: lk.endMin,
        dayKey: lk.date,
        dayIndex: dayIndex,
        dayLabel: dayLabel,
        dayHeading: dayHeading,
        timeRange: fmtMin(lk.startMin) + '–' + fmtMin(lk.endMin),
        inPeak: lk.startMin >= s._peakStart && lk.startMin < s._peakEnd,
        overdue: overdue,
        urgent: it.urgent,
        skippedWeekend: false,
        locked: true,
        reason: '手动固定时段，优先于 AI 排程（重排时保持不动）'
      };
      orderedIds.push(it.task.id);
    });

    // 2) 任务级重复固定（每天 / 每周某天）：在排程窗口内逐日展开，占用这些天的同一时段，其他任务避让
    repeatItems.forEach(function (it) {
      var rep = it.repeat;
      var dur = rep.endMin - rep.startMin;
      var expandList = [];
      days.forEach(function (d) {
        if (d.dayIndex < 0) return; // 只会出现今天及以后
        if (d.skipped) return;      // 周末不排程跳过的日子不展开
        // weekly：只在命中星期展开；daily：每天都展开
        if (rep.freq === 'weekly' && rep.weekdays.indexOf(d.date.getDay()) < 0) return;
        // 今天：开始时刻已过则跳过该场（当天不再重现）
        var startMs = msAt(d, rep.startMin);
        if (d.dayIndex === 0 && startMs <= nowMs) return;
        // 该时段是否被固定日程等占用（无法容纳）→ 跳过该天，不强行占
        var canFit = d.free.some(function (iv) {
          return iv.startMin <= rep.startMin && iv.endMin >= rep.endMin;
        });
        if (!canFit) return;
        var endDate = new Date(msAt(d, rep.endMin));
        var overdue = it.deadlineMs != null && it.deadlineMs < nowMs;
        expandList.push({
          taskId: it.task.id,
          start: new Date(startMs).toISOString(),
          end: endDate.toISOString(),
          startMin: rep.startMin,
          endMin: rep.endMin,
          dayKey: d.key,
          dayIndex: d.dayIndex,
          dayLabel: d.shortLabel,
          dayHeading: d.heading,
          timeRange: fmtMin(rep.startMin) + '–' + fmtMin(rep.endMin),
          inPeak: rep.startMin >= s._peakStart && rep.startMin < s._peakEnd,
          overdue: overdue,
          urgent: it.urgent,
          skippedWeekend: false,
          locked: true,
          repeat: { freq: rep.freq, weekdays: rep.weekdays },
          reason: (rep.freq === 'daily' ? '每天固定 ' : '每周固定 ') + fmtMin(rep.startMin) + '–' + fmtMin(rep.endMin) + '（重复任务逐日展开）'
        });
        // 占用该时段，后续任务避让
        d.free = subtractRange(d.free, rep.startMin, rep.endMin);
        if (d.dayIndex === 0 && budgetMin > 0) todayUsedMin += dur;
      });
      if (expandList.length) {
        expansions[it.task.id] = expandList;
        // 主落位取最近一次展开（供提醒 / 健康检查 / 续排 / 拖拽等现有逻辑使用）
        placements[it.task.id] = expandList[0];
        orderedIds.push(it.task.id);
      } else {
        unplaced.push({ taskId: it.task.id, title: it.task.title, reason: 'capacity', estMin: dur });
      }
    });

    function finite(v) { return v == null ? Number.MAX_SAFE_INTEGER : v; }

    var urgent = items.filter(function (it) { return it.urgent; });
    var rest = items.filter(function (it) { return !it.urgent; });

    // 临近截止的：先按截止时间紧迫度，再按重要度
    urgent.sort(function (a, b) {
      return (finite(a.deadlineMs) - finite(b.deadlineMs)) ||
        (b.weight - a.weight) ||
        (a.createdAt - b.createdAt) ||
        (a.idx - b.idx);
    });
    // 其余：重要程度高→中→低，其次截止时间近的优先，再按创建顺序
    rest.sort(function (a, b) {
      return (b.weight - a.weight) ||
        (finite(a.deadlineMs) - finite(b.deadlineMs)) ||
        (a.createdAt - b.createdAt) ||
        (a.idx - b.idx);
    });

    var order = urgent.concat(rest);

    order.forEach(function (it) {
      var overdue = it.deadlineMs != null && it.deadlineMs < nowMs;
      // 已超期的任务不把截止当硬上限（否则永远排不进），但仍保留“超期”提示
      var hardDeadline = (it.deadlineMs != null && !overdue) ? it.deadlineMs : null;
      var preferPeak = (it.task.importance === 'high') && !overdue;

      // 今日额度不够容纳本任务 → 今天跳过（按重要度 / 截止顺序先到先得），顺延到后面日子
      var skipToday = budgetMin > 0 && (todayUsedMin + it.estMin > budgetMin);
      var place = tryPlace(days, it.estMin, { preferPeak: preferPeak, deadlineMs: hardDeadline, skipToday: skipToday, notBeforeDay: it.onDateDay });
      if (!place && hardDeadline != null) {
        unplaced.push({ taskId: it.task.id, title: it.task.title, reason: 'deadline', estMin: it.estMin });
        return;
      }
      if (!place) {
        unplaced.push({ taskId: it.task.id, title: it.task.title, reason: 'capacity', estMin: it.estMin });
        return;
      }

      // 占用该时段
      place.day.free = subtractRange(place.day.free, place.startMin, place.endMin);
      if (place.day.dayIndex === 0 && budgetMin > 0) todayUsedMin += it.estMin;

      var startDate = new Date(msAt(place.day, place.startMin));
      var endDate = new Date(msAt(place.day, place.endMin));
      placements[it.task.id] = {
        taskId: it.task.id,
        start: startDate.toISOString(),
        end: endDate.toISOString(),
        startMin: place.startMin,
        endMin: place.endMin,
        dayKey: place.day.key,
        dayIndex: place.day.dayIndex,
        dayLabel: place.day.shortLabel,
        dayHeading: place.day.heading,
        timeRange: fmtMin(place.startMin) + '–' + fmtMin(place.endMin),
        inPeak: place.inPeak,
        overdue: overdue,
        urgent: it.urgent,
        skippedWeekend: (place.skippedSeen || 0) > 0,
        reason: reasonFor(it, place, nowMs, {
          earlierFreeMin: earlierFree(place.day.dayIndex),
          skippedWeekendBefore: place.skippedSeen || 0,
          budgetSkipped: !!place.budgetSkipped,
          budgetMin: budgetMin,
          onDateDay: it.onDateDay,
          onDateLabel: it.onDateDay >= 0 && days[Math.min(days.length - 1, it.onDateDay)] ? days[Math.min(days.length - 1, it.onDateDay)].shortLabel : ''
        })
      };
      orderedIds.push(it.task.id);
    });

    return {
      generatedAt: now.toISOString(),
      placements: placements,
      expansions: expansions,
      orderedIds: orderedIds,
      unplaced: unplaced,
      settings: {
        workStart: s.workStart, workEnd: s.workEnd,
        lunchStart: s.lunchStart, lunchEnd: s.lunchEnd,
        peakStart: s.peakStart, peakEnd: s.peakEnd,
        skipWeekends: !!s.skipWeekends
      }
    };
  }

  /*
   * 带「进行中保护」的重排：
   * 重排时，已经在执行中的任务（原排程里 start <= now < end）保持原位不被挪动，
   * 其余任务把它们占用的时段当作固定日程避开。
   */
  function scheduleWithProtection(input, oldSchedule) {
    var now = input.now ? new Date(input.now) : new Date();
    var nowMs = now.getTime();
    var oldP = (oldSchedule && oldSchedule.placements) || {};
    var active = [];
    var extraEvents = [];
    var activeIds = {};

    (input.tasks || []).forEach(function (t) {
      if (!t || t.done) return;
      // 手动固定时段优先于「进行中保护」：用户重新指定固定时段后，按新锁落位
      if (t.lock && normalizeLock(t.lock, nowMs)) return;
      // 重复任务每次重排都重新逐日展开，不纳入「进行中保护」
      if (normalizeRepeat(t.repeat, nowMs)) return;
      var p = oldP[t.id];
      if (p && Date.parse(p.start) <= nowMs && nowMs < Date.parse(p.end)) {
        activeIds[t.id] = true;
        active.push({ taskId: t.id, placement: p });
        extraEvents.push({
          id: '__active_' + t.id, title: '进行中', date: p.dayKey,
          startMin: p.startMin, endMin: p.endMin, kind: 'event'
        });
      }
    });

    var remainTasks = (input.tasks || []).filter(function (t) { return t && !activeIds[t.id]; });
    // 进行中的任务已经占用了今天的可投入额度（仍计入，但不被预算挪动）
    var activeMinToday = 0;
    var nowKey = dateKey(now);
    active.forEach(function (a) {
      if (a.placement && a.placement.dayKey === nowKey) {
        activeMinToday += Math.max(0, (Number(a.placement.endMin) || 0) - (Number(a.placement.startMin) || 0));
      }
    });
    var nextInput = {
      tasks: remainTasks,
      events: (input.events || []).concat(extraEvents),
      blocks: input.blocks || [],
      settings: input.settings,
      now: now,
      todayBudgetOffsetMin: activeMinToday
    };
    var sch = schedule(nextInput);
    active.forEach(function (a) {
      sch.placements[a.taskId] = a.placement;
      sch.orderedIds.unshift(a.taskId);
    });
    return sch;
  }

  /* 比较两次排程，生成「先预览再确认」的差异列表 */  function diffSchedules(oldSch, newSch, tasks) {
    var titleMap = {};
    (tasks || []).forEach(function (t) { titleMap[t.id] = t.title; });
    var oldP = (oldSch && oldSch.placements) || {};
    var newP = (newSch && newSch.placements) || {};
    var changed = [];

    Object.keys(newP).forEach(function (id) {
      var o = oldP[id], n = newP[id];
      if (!o) {
        changed.push({ taskId: id, title: titleMap[id] || n.title || '任务', kind: 'added', to: n });
      } else if (o.start !== n.start || o.end !== n.end) {
        changed.push({ taskId: id, title: titleMap[id] || n.title || '任务', kind: 'moved', from: o, to: n });
      }
    });
    Object.keys(oldP).forEach(function (id) {
      if (!newP[id]) {
        changed.push({ taskId: id, title: titleMap[id] || oldP[id].title || '任务', kind: 'removed', from: oldP[id] });
      }
    });

    // 排序：移除 → 移动 → 新增
    var rank = { removed: 0, moved: 1, added: 2 };
    changed.sort(function (a, b) { return rank[a.kind] - rank[b.kind]; });
    return changed;
  }

  return {
    schedule: schedule,
    scheduleWithProtection: scheduleWithProtection,
    diffSchedules: diffSchedules,
    buildDays: buildDays,
    normalizeSettings: normalizeSettings,
    parseHM: parseHM,
    fmtMin: fmtMin,
    dateKey: dateKey,
    addDays: addDays,
    startOfDay: startOfDay,
    keyToDate: keyToDate,
    weekdayOfKey: weekdayOfKey,
    unitOccursOn: unitOccursOn,
    unitsOnDay: unitsOnDay,
    remainingOf: remainingOf,
    normalizeLock: normalizeLock,
    normalizeRepeat: normalizeRepeat,
    normalizeDayExtras: normalizeDayExtras,
    mergeIntervals: mergeIntervals,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS
  };
});
