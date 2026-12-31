/*
 * 排程风险检查（纯逻辑，无 DOM 依赖，可在 Node 中直接测试）
 *
 * 输入当前排程与任务 / 日程 / 设置，输出用户需要知道的“风险与提醒”：
 *  - 超期（已过截止时间仍未完成）
 *  - 无法在截止前排入（deadline 硬上限排不下）
 *  - 近期空档不足暂时排不下（capacity）
 *  - 排入时段晚于截止时间（手动固定时段 / 进行中保护等）
 *  - 与固定日程 / 空出时段时间重叠
 *  - 安排在非工作时段 / 占用午休
 *  - 任务之间时间重叠
 *  - 当天排入任务过多、占满可用时间（安排过满，可能来不及）
 *
 * 同时被 AI 对话方案（临时有事 / 空出时段 / 改重要度）与时间轴界面复用，
 * 用于“智能往后排时超过截止 / 任务太多来不及 / 手动延后时”的提醒。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./scheduler.js'));
  else root.ScheduleHealth = factory(root.Scheduler);
})(typeof self !== 'undefined' ? self : this, function (Scheduler) {
  'use strict';

  var TOL_MS = 60 * 1000;        // 截止判断容差 1 分钟
  var OVERLOAD_RATIO = 0.85;     // 当天任务时长达到标准工作时长的 85% 视为过满
  var OVERLOAD_MIN = 240;        // 至少排入 4 小时才提示“过满”，避免短工时误报

  function pad2(n) { return String(n).padStart(2, '0'); }

  function fmtDl(ms) {
    var d = new Date(ms);
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function fmtDay(key) {
    var p = String(key || '').split('-');
    return p.length === 3 ? ((+p[1]) + '/' + (+p[2])) : String(key || '');
  }
  function fmtClock(min) { return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60); }
  function fmtDur(min) {
    min = Math.max(0, Math.round(Number(min) || 0));
    if (min < 60) return min + ' 分钟';
    var h = Math.floor(min / 60), m = min % 60;
    return m ? (h + ' 小时 ' + m + ' 分钟') : (h + ' 小时');
  }
  function overlaps(a1, a2, b1, b2) { return a1 < b2 && a2 > b1; }

  /* [s, e] 是否被某天的额外可用时段（settings.dayExtras）完整覆盖 */
  function coveredByExtras(extras, dayKey, s, e) {
    if (!(e > s)) return true;
    var list = (extras || []).filter(function (x) { return x && x.date === dayKey; })
      .map(function (x) { return { startMin: x.startMin, endMin: x.endMin }; })
      .sort(function (a, b) { return a.startMin - b.startMin; });
    var cur = s;
    for (var i = 0; i < list.length && cur < e; i++) {
      var iv = list[i];
      if (iv.startMin > cur) return false;
      if (iv.endMin > cur) cur = iv.endMin;
    }
    return cur >= e;
  }

  /**
   * @param {Object} schedule 排程结果 { placements, unplaced }
   * @param {Array} tasks 全部任务（已完成的不参与检查）
   * @param {Object} settings 作息设置（workStart/workEnd/lunchStart/lunchEnd...）
   * @param {Array} events 固定日程 / 专注时段
   * @param {Array} blocks 空出时段
   * @param {number} nowMs 当前时间戳
   * @returns {{level:'ok'|'warn'|'danger', issues:Array, counts:{danger:number,warn:number,total:number}}}
   */
  function analyze(schedule, tasks, settings, events, blocks, nowMs) {
    if (typeof nowMs !== 'number' || !isFinite(nowMs)) nowMs = Date.now();
    schedule = schedule || {};
    var placements = schedule.placements || {};
    var unplaced = schedule.unplaced || [];
    var s = Scheduler.normalizeSettings(settings || {});
    var workStart = s._workStart, workEnd = s._workEnd;
    var lunchStart = s._lunchStart, lunchEnd = s._lunchEnd;
    var hasLunch = lunchStart > workStart && lunchEnd < workEnd && lunchStart < lunchEnd;
    var evList = events || [];
    var blkList = blocks || [];
    var dayExtras = (s && Array.isArray(s.dayExtras)) ? s.dayExtras : [];

    var list = (tasks || []).filter(function (t) { return t && t.id && !t.done; });
    var unplacedBy = {};
    unplaced.forEach(function (u) { if (u && u.taskId) unplacedBy[u.taskId] = u; });

    var issues = [];
    var placed = [];

    // 1) 逐个任务：截止 / 未排入 / 冲突 / 时段
    list.forEach(function (t) {
      var dlMs = t.deadline ? Date.parse(t.deadline) : null;
      if (dlMs != null && isNaN(dlMs)) dlMs = null;
      var expired = dlMs != null && dlMs < nowMs;
      var p = placements[t.id];

      if (!p) {
        var u = unplacedBy[t.id];
        if (u && u.reason === 'deadline') {
          issues.push({
            key: 'unplaced-deadline:' + t.id, code: 'unplaced-deadline', level: 'danger',
            taskId: t.id, title: t.title,
            message: '「' + t.title + '」无法在截止前排入（截止 ' + fmtDl(dlMs) + '，预计需 ' + fmtDur(Scheduler.remainingOf ? Scheduler.remainingOf(t) : t.estMin) + '）'
          });
        } else {
          issues.push({
            key: 'unplaced-capacity:' + t.id, code: 'unplaced-capacity', level: 'warn',
            taskId: t.id, title: t.title,
            message: '「' + t.title + '」近期可用空档不足，暂时排不下（预计需 ' + fmtDur(Scheduler.remainingOf ? Scheduler.remainingOf(t) : t.estMin) + '）'
          });
        }
        return;
      }

      placed.push({ task: t, p: p, dlMs: dlMs, expired: expired });

      var endMs = Date.parse(p.end);
      if (expired) {
        issues.push({
          key: 'overdue:' + t.id, code: 'overdue', level: 'danger',
          taskId: t.id, title: t.title,
          message: '「' + t.title + '」已超过截止时间（截止 ' + fmtDl(dlMs) + '），请尽快完成或调整截止时间'
        });
      } else if (dlMs != null && isFinite(endMs) && endMs > dlMs + TOL_MS) {
        issues.push({
          key: 'deadline-missed:' + t.id, code: 'deadline-missed', level: 'danger',
          taskId: t.id, title: t.title,
          message: '「' + t.title + '」' + (p.locked ? '手动固定的时段' : '排入的时段') +
            '晚于截止时间（截止 ' + fmtDl(dlMs) + '）'
        });
      }

      if (p.dayKey) {
        // 当天生效的固定日程 / 空出时段（含每周重复日程的当天场次）
        var dayEvents = Scheduler.unitsOnDay(evList, p.dayKey);
        var dayBlocks = Scheduler.unitsOnDay(blkList, p.dayKey);
        var busyList = dayEvents.concat(dayBlocks);
        var hit = null;
        for (var i = 0; i < busyList.length; i++) {
          var u2 = busyList[i];
          if (overlaps(p.startMin, p.endMin, u2.startMin, u2.endMin)) { hit = u2; break; }
        }
        if (hit) {
          var isBlock = dayBlocks.indexOf(hit) >= 0;
          var label = isBlock
            ? ('空出时段 ' + fmtClock(hit.startMin) + '–' + fmtClock(hit.endMin))
            : ('固定日程「' + (hit.title || (hit.kind === 'focus' ? '专注时段' : '固定日程')) + '」' + fmtClock(hit.startMin) + '–' + fmtClock(hit.endMin));
          issues.push({
            key: 'conflict:' + t.id + ':' + (hit.id || label), code: 'conflict', level: 'warn',
            taskId: t.id, title: t.title,
            message: '「' + t.title + '」与' + label + ' 时间重叠'
          });
        }
      }

      if (typeof p.startMin === 'number' && typeof p.endMin === 'number') {
        // 落在用户确认增加的那天额外可用时段里不算非工作时段 / 午休（但要被额外时段完整覆盖的部分才豁免）
        var extraCover = function (s, e) { return coveredByExtras(dayExtras, p.dayKey || '', s, e); };
        var outsideOk = true;
        if (p.startMin < workStart) outsideOk = extraCover(p.startMin, Math.min(p.endMin, workStart));
        if (outsideOk && p.endMin > workEnd) outsideOk = extraCover(Math.max(p.startMin, workEnd), p.endMin);
        var lunchCovered = true;
        if (hasLunch && overlaps(p.startMin, p.endMin, lunchStart, lunchEnd)) {
          lunchCovered = extraCover(Math.max(p.startMin, lunchStart), Math.min(p.endMin, lunchEnd));
        }
        if (!outsideOk) {
          issues.push({
            key: 'outside-hours:' + t.id, code: 'outside-hours', level: 'warn',
            taskId: t.id, title: t.title,
            message: '「' + t.title + '」安排在非工作时段（工作时段 ' + fmtClock(workStart) + '–' + fmtClock(workEnd) + '）'
          });
        } else if (hasLunch && overlaps(p.startMin, p.endMin, lunchStart, lunchEnd) && !lunchCovered) {
          issues.push({
            key: 'lunch:' + t.id, code: 'lunch', level: 'warn',
            taskId: t.id, title: t.title,
            message: '「' + t.title + '」占用了午休时间（' + fmtClock(lunchStart) + '–' + fmtClock(lunchEnd) + '）'
          });
        }
      }
    });

    // 2) 任务之间时间重叠（通常是手动固定时段彼此冲突）
    var sorted = placed.slice().sort(function (a, b) {
      return (Date.parse(a.p.start) - Date.parse(b.p.start)) || (a.task.id < b.task.id ? -1 : 1);
    });
    var seenPair = {};
    for (var x = 0; x < sorted.length; x++) {
      for (var y = x + 1; y < sorted.length; y++) {
        var A = sorted[x], B = sorted[y];
        if (!(Date.parse(A.p.start) < Date.parse(B.p.end) && Date.parse(A.p.end) > Date.parse(B.p.start))) continue;
        var pk = A.task.id < B.task.id ? A.task.id + '|' + B.task.id : B.task.id + '|' + A.task.id;
        if (seenPair[pk]) continue;
        seenPair[pk] = true;
        issues.push({
          key: 'overlap:' + pk, code: 'overlap', level: 'danger',
          taskId: A.task.id, taskIds: [A.task.id, B.task.id], title: A.task.title,
          message: '「' + A.task.title + '」与「' + B.task.title + '」时间重叠，请调整其中一个时段'
        });
      }
    }

    // 3) 单日排程过满（任务太多导致来不及）
    var stdMin = workEnd - workStart - (hasLunch ? (lunchEnd - lunchStart) : 0);
    var byDay = {};
    placed.forEach(function (it) {
      if (!it.p.dayKey) return;
      if (typeof it.p.startMin !== 'number' || typeof it.p.endMin !== 'number') return;
      var mins = Math.max(0, it.p.endMin - it.p.startMin);
      if (!byDay[it.p.dayKey]) byDay[it.p.dayKey] = { min: 0, ids: [] };
      byDay[it.p.dayKey].min += mins;
      byDay[it.p.dayKey].ids.push(it.task.id);
    });
    Object.keys(byDay).sort().forEach(function (key) {
      var d = byDay[key];
      if (stdMin <= 0) return;
      var ratio = d.min / stdMin;
      var need = Math.min(OVERLOAD_MIN, stdMin * OVERLOAD_RATIO);
      if (ratio >= OVERLOAD_RATIO && d.min >= need) {
        issues.push({
          key: 'day-overload:' + key, code: 'day-overload', level: 'warn',
          dayKey: key, taskIds: d.ids,
          message: fmtDay(key) + ' 排入约 ' + fmtDur(d.min) + ' 任务，占满当天 ' + Math.round(ratio * 100) + '% 可用时间，安排过满、可能来不及'
        });
      }
    });

    // 4) 今日可投入上限：自动排入的任务已被预算限制，但手动固定 / 进行中的任务可能让它超额
    var todayBudget = s.todayBudget;
    var todayKey = Scheduler.dateKey(new Date(nowMs));
    var budgetMax = (todayBudget && todayBudget.date === todayKey && Number(todayBudget.maxMin) > 0)
      ? Math.round(Number(todayBudget.maxMin)) : 0;
    if (budgetMax > 0 && byDay[todayKey] && byDay[todayKey].min > budgetMax) {
      issues.push({
        key: 'today-budget:' + todayKey, code: 'today-budget', level: 'warn',
        dayKey: todayKey, taskIds: byDay[todayKey].ids,
        message: '今日已排入约 ' + fmtDur(byDay[todayKey].min) + '，超过今日可投入上限 ' + fmtDur(budgetMax) +
          '（手动固定 / 进行中的任务不会被挪动，可调整固定时段或放宽上限）'
      });
    }

    var rank = { danger: 0, warn: 1, info: 2 };
    issues.sort(function (a, b) {
      return (rank[a.level] - rank[b.level]) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    });
    var danger = 0, warn = 0;
    issues.forEach(function (i) { if (i.level === 'danger') danger++; else if (i.level === 'warn') warn++; });
    return {
      level: danger ? 'danger' : (warn ? 'warn' : 'ok'),
      issues: issues,
      counts: { danger: danger, warn: warn, total: issues.length }
    };
  }

  /** 比较两次检查结果：返回新出现的风险（按 key 去重） */
  function newIssues(before, after) {
    var keys = {};
    ((before && before.issues) || []).forEach(function (i) { keys[i.key] = true; });
    return ((after && after.issues) || []).filter(function (i) { return !keys[i.key]; });
  }

  return {
    analyze: analyze,
    newIssues: newIssues,
    fmtDl: fmtDl,
    OVERLOAD_RATIO: OVERLOAD_RATIO
  };
});
