/*
 * 到点提醒与专注计时的纯逻辑（无 DOM 依赖，可在 Node 中直接测试）
 *
 *  - collect(nowMs, ctx)：根据当前排程、任务、固定日程与设置，返回「此刻应该提醒」的条目；
 *    是否已经提醒过由调用方传入的 fired 记录（key → 触发时间戳）判断，本模块不改动传入对象。
 *  - pruneFired(fired, nowMs)：清理超过保留期的已提醒记录。
 *  - focusElapsedMs / focusRemainingMs / normalizeFocus：专注计时（倒计时）计算与持久化校验。
 *
 * 提醒规则：
 *  1. 到点提醒（settings.remindStart !== false）：任务开始时刻、固定日程开始时刻
 *     在「到点后 START_WINDOW_MS（3 分钟）内」触发一次；循环执行时到点即触发。
 *  2. 开始前提前提醒（settings.remindStartLeadMin > 0，默认 5 分钟）：任务 / 固定日程
 *     进入「开始前 N 分钟」区间时触发一次，标题为「即将开始」，并附带「下一项 X 点开始，还有约 N」。
 *  3. 截止提醒（settings.remindDeadlineMin > 0，默认 30 分钟）：
 *     - 进入「截止前 N 分钟」区间时提醒一次（还剩多少分钟）；
 *     - 到达截止时刻后再提醒一次（已到截止时间，任务未完成）。
 *    已完成的任务不提醒。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Reminders = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var START_WINDOW_MS = 3 * 60 * 1000;        // 到点后 3 分钟内提醒一次
  var DEADLINE_NOW_WINDOW_MS = 3 * 60 * 1000; // 截止时刻后 3 分钟内提醒一次
  var DEFAULT_DEADLINE_MIN = 30;
  var DEFAULT_START_LEAD_MIN = 5;             // 开始前提前提醒（默认 5 分钟，0 = 关闭）
  var DEFAULT_FIRED_KEEP_MS = 7 * 24 * 3600 * 1000;
  var IMP_LABEL = { high: '高', medium: '中', low: '低' };

  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtMin(min) {
    min = Math.max(0, Math.round(Number(min) || 0));
    return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60);
  }
  function fmtRemain(mins) {
    if (mins >= 60) {
      var h = Math.floor(mins / 60), m = mins % 60;
      return h + ' 小时' + (m ? ' ' + m + ' 分钟' : '');
    }
    return mins + ' 分钟';
  }
  function keyToStartMs(dateKey) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ''));
    if (!m) return NaN;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return isNaN(d.getTime()) ? NaN : d.getTime();
  }

  /**
   * 收集「此刻」需要触发的提醒
   * @param {number} nowMs
   * @param {{schedule?:object, tasks?:Array, events?:Array, settings?:object, fired?:object}} ctx
   * @returns {Array<{key:string, kind:string, title:string, body:string, taskId?:string, eventId?:string}>}
   */
  function collect(nowMs, ctx) {
    ctx = ctx || {};
    var settings = ctx.settings || {};
    var fired = ctx.fired || {};
    var remindStart = settings.remindStart !== false;
    var leadMin = Number(settings.remindDeadlineMin);
    if (!isFinite(leadMin) || leadMin < 0) leadMin = DEFAULT_DEADLINE_MIN;
    var startLeadMin = Number(settings.remindStartLeadMin);
    if (!isFinite(startLeadMin) || startLeadMin < 0) startLeadMin = DEFAULT_START_LEAD_MIN;
    if (!remindStart && !(leadMin > 0) && !(startLeadMin > 0)) return [];

    var tasks = ctx.tasks || [];
    var byId = {};
    tasks.forEach(function (t) { if (t && t.id) byId[t.id] = t; });

    var out = [];

    // 预计算「每个任务开始后，紧随其后的下一项」：用于提前/到点提醒里附带「下一项 X 点开始，还有约 N」
    // 按开始时间排序所有未完成、已排入的任务；nextByTask[id] = { title, startMs, startMin }
    var nextByTask = {};
    (function buildNext() {
      var placements = (ctx.schedule && ctx.schedule.placements) || {};
      var list = [];
      Object.keys(placements).forEach(function (id) {
        var t = byId[id];
        if (!t || t.done) return;
        var p = placements[id];
        if (!p || !p.start) return;
        var sMs = Date.parse(p.start);
        if (!isFinite(sMs)) return;
        list.push({ id: id, title: t.title, startMs: sMs, startMin: p.startMin });
      });
      list.sort(function (a, b) { return a.startMs - b.startMs; });
      for (var i = 0; i + 1 < list.length; i++) {
        nextByTask[list[i].id] = {
          title: list[i + 1].title,
          startMs: list[i + 1].startMs,
          startMin: list[i + 1].startMin
        };
      }
    })();

    // 生成「下一项」提示片段：下一项 X 点开始，还有约 N 分钟 / N 小时
    function nextTail(taskId) {
      var nx = nextByTask[taskId];
      if (!nx) return '';
      var gapMin = Math.max(1, Math.round((nx.startMs - nowMs) / 60000));
      return '下一项 ' + fmtMin(nx.startMin) + ' 开始，还有约 ' + fmtRemain(gapMin);
    }

    if (remindStart || startLeadMin > 0) {
      // 1) 任务提醒：开始前 N 分钟提前提醒（显著）+ 到点提醒
      var placements = (ctx.schedule && ctx.schedule.placements) || {};
      Object.keys(placements).forEach(function (id) {
        var t = byId[id];
        if (!t || t.done) return;
        var p = placements[id];
        if (!p || !p.start) return;
        var startMs = Date.parse(p.start);
        if (!isFinite(startMs)) return;
        var diff = nowMs - startMs;

        // 1a) 开始前 N 分钟提前提醒（进入「开始前 N 分钟」区间后触发一次，显著提醒）
        if (startLeadMin > 0) {
          var keyLead = 'task-start-lead:' + id + ':' + p.start;
          if (!fired[keyLead] && nowMs >= startMs - startLeadMin * 60000 && nowMs < startMs) {
            out.push({
              key: keyLead,
              kind: 'task-start-lead',
              taskId: id,
              title: '即将开始：' + t.title,
              body: '还有 ' + fmtRemain(Math.max(1, Math.ceil((startMs - nowMs) / 60000))) + ' 开始（' + (p.timeRange || '') + '）' + (nextTail(id) ? ' · ' + nextTail(id) : '')
            });
          }
        }

        // 1b) 到点提醒
        if (remindStart) {
          if (diff < 0 || diff >= START_WINDOW_MS) return;
          var key = 'task-start:' + id + ':' + p.start;
          if (fired[key]) return;
          out.push({
            key: key,
            kind: 'task-start',
            taskId: id,
            title: '开始任务：' + t.title,
            body: '计划时段 ' + (p.timeRange || '') + ' · 重要度 ' + (IMP_LABEL[t.importance] || '中') + (nextTail(id) ? ' · ' + nextTail(id) : '')
          });
        }
      });

      // 2) 固定日程到点提醒（专注时段/空出时段属于保留时间，不提醒）
      //    每周重复日程：只在命中的星期当天提醒（key 带当天的日期，同一天只提醒一次）
      var today = new Date(nowMs);
      var todayKey = today.getFullYear() + '-' + pad2(today.getMonth() + 1) + '-' + pad2(today.getDate());
      var todayStartMs = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
      (ctx.events || []).forEach(function (ev) {
        if (!ev || ev.kind !== 'event') return;
        var isWeekly = ev.repeat === 'weekly' && Array.isArray(ev.weekdays) && ev.weekdays.length > 0;
        var occKey = '', dayMs = NaN;
        if (isWeekly) {
          if (ev.date && todayKey < ev.date) return;
          if (ev.until && todayKey > ev.until) return;
          if (ev.weekdays.indexOf(today.getDay()) < 0) return;
          occKey = todayKey;
          dayMs = todayStartMs;
        } else {
          if (!ev.date) return;
          occKey = ev.date;
          dayMs = keyToStartMs(ev.date);
        }
        if (!isFinite(dayMs)) return;
        var startMin = Number(ev.startMin);
        if (!isFinite(startMin)) return;
        var startMs = dayMs + startMin * 60000;
        var diff = nowMs - startMs;

        // 固定日程开始前 N 分钟提前提醒（显著）
        if (startLeadMin > 0) {
          var leadKey = 'event-start-lead:' + ev.id + ':' + occKey + ':' + startMin;
          if (!fired[leadKey] && nowMs >= startMs - startLeadMin * 60000 && nowMs < startMs) {
            out.push({
              key: leadKey,
              kind: 'event-start-lead',
              eventId: ev.id,
              title: '即将开始：' + (ev.title || '固定日程'),
              body: '还有 ' + fmtRemain(Math.max(1, Math.ceil((startMs - nowMs) / 60000))) + ' 开始（' + fmtMin(ev.startMin) + '–' + fmtMin(ev.endMin) + '）'
            });
          }
        }

        if (!remindStart) return;
        if (diff < 0 || diff >= START_WINDOW_MS) return;
        var key = 'event-start:' + ev.id + ':' + occKey + ':' + startMin;
        if (fired[key]) return;
        out.push({
          key: key,
          kind: 'event-start',
          eventId: ev.id,
          title: '日程提醒：' + (ev.title || '固定日程'),
          body: (isWeekly ? '每周固定 · ' : '') + '开始时间 ' + fmtMin(ev.startMin) + '–' + fmtMin(ev.endMin)
        });
      });
    }

    // 3) 截止提醒
    if (leadMin > 0) {
      tasks.forEach(function (t) {
        if (!t || !t.id || t.done || !t.deadline) return;
        var dMs = Date.parse(t.deadline);
        if (!isFinite(dMs)) return;

        var keySoon = 'deadline-soon:' + t.id + ':' + t.deadline;
        if (nowMs >= dMs - leadMin * 60000 && nowMs < dMs && !fired[keySoon]) {
          var remainMin = Math.max(1, Math.ceil((dMs - nowMs) / 60000));
          out.push({
            key: keySoon,
            kind: 'deadline-soon',
            taskId: t.id,
            title: '截止临近：' + t.title,
            body: '还有 ' + fmtRemain(remainMin) + '到截止时间'
          });
        }

        var keyNow = 'deadline-now:' + t.id + ':' + t.deadline;
        if (nowMs >= dMs && nowMs < dMs + DEADLINE_NOW_WINDOW_MS && !fired[keyNow]) {
          out.push({
            key: keyNow,
            kind: 'deadline-now',
            taskId: t.id,
            title: '已到截止时间：' + t.title,
            body: '该任务还未标记完成，请尽快处理或调整截止时间'
          });
        }
      });
    }

    return out;
  }

  /** 清理已提醒记录中超过保留期（默认 7 天）的条目，返回新对象 */
  function pruneFired(fired, nowMs, keepMs) {
    if (!fired || typeof fired !== 'object') return {};
    if (typeof nowMs !== 'number' || !isFinite(nowMs)) nowMs = Date.now();
    keepMs = typeof keepMs === 'number' && keepMs > 0 ? keepMs : DEFAULT_FIRED_KEEP_MS;
    var out = {};
    Object.keys(fired).forEach(function (k) {
      var v = Number(fired[k]);
      if (isFinite(v) && nowMs - v < keepMs) out[k] = v;
    });
    return out;
  }

  /* ---------------- 专注计时 ---------------- */

  /** 已专注时长（毫秒），已暂停时按暂停时刻截止；范围 0..durationSec*1000 */
  function focusElapsedMs(focus, nowMs) {
    if (!focus) return 0;
    if (typeof nowMs !== 'number' || !isFinite(nowMs)) nowMs = Date.now();
    var end = focus.pausedAt ? Number(focus.pausedAt) : nowMs;
    var elapsed = end - Number(focus.startedAt) - (Number(focus.pausedTotalMs) || 0);
    var total = Math.max(0, Number(focus.durationSec) || 0) * 1000;
    return Math.max(0, Math.min(total, elapsed));
  }

  /** 剩余专注时长（毫秒） */
  function focusRemainingMs(focus, nowMs) {
    if (!focus) return 0;
    var total = Math.max(0, Number(focus.durationSec) || 0) * 1000;
    return Math.max(0, total - focusElapsedMs(focus, nowMs));
  }

  /**
   * 校验并归一化持久化的专注状态；任务不存在 / 已完成 / 已超时 / 字段非法时返回 null
   */
  function normalizeFocus(raw, tasks, nowMs) {
    if (!raw || typeof raw !== 'object' || !raw.taskId) return null;
    if (typeof nowMs !== 'number' || !isFinite(nowMs)) nowMs = Date.now();
    var exists = false, done = false;
    (tasks || []).forEach(function (t) {
      if (t && t.id === raw.taskId) { exists = true; done = !!t.done; }
    });
    if (!exists || done) return null;

    var startedAt = Number(raw.startedAt);
    var dur = Number(raw.durationSec);
    if (!isFinite(startedAt) || startedAt <= 0) return null;
    if (!isFinite(dur) || dur < 60) return null;
    if (nowMs - startedAt > 24 * 3600 * 1000) return null;

    var pausedAt = (raw.pausedAt == null || raw.pausedAt === 0) ? null : Number(raw.pausedAt);
    if (pausedAt != null && !isFinite(pausedAt)) pausedAt = null;
    var pausedTotalMs = Math.max(0, Number(raw.pausedTotalMs) || 0);

    var focus = {
      taskId: raw.taskId,
      startedAt: startedAt,
      durationSec: Math.min(Math.round(dur), 12 * 3600),
      pausedAt: pausedAt,
      pausedTotalMs: pausedTotalMs
    };
    if (focusRemainingMs(focus, nowMs) <= 0) return null;
    return focus;
  }

  return {
    collect: collect,
    pruneFired: pruneFired,
    focusElapsedMs: focusElapsedMs,
    focusRemainingMs: focusRemainingMs,
    normalizeFocus: normalizeFocus,
    START_WINDOW_MS: START_WINDOW_MS,
    DEFAULT_DEADLINE_MIN: DEFAULT_DEADLINE_MIN,
    DEFAULT_START_LEAD_MIN: DEFAULT_START_LEAD_MIN,
    DEFAULT_FIRED_KEEP_MS: DEFAULT_FIRED_KEEP_MS
  };
});
