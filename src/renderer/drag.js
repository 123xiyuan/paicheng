/* 悬浮 AI 排程助手 · 拖拽改期的纯函数时间映射（无 DOM 依赖，可 Node 直测） */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DragReschedule = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var STEP = 15;          // 默认吸附步长（分钟）
  var PX_PER_HOUR = 48;   // 空白区域 / 无排程日期的像素换算比例

  /** 把分钟数吸附到步长网格，并限制在 0..1440 */
  function snapMin(min, step) {
    step = step > 0 ? step : STEP;
    var n = Math.round((Number(min) || 0) / step) * step;
    return Math.max(0, Math.min(1440, n));
  }

  /**
   * 根据指针 Y 坐标与当前日期可见的时间行估算目标时段：
   * 1) 命中某一行：指针在上半部分 → 该行起点；下半部分 → 该行终点（便于「排在某项之前 / 之后」）
   * 2) 落在两行之间：按上下相邻行的起止分钟线性插值，再吸附到步长网格
   * 3) 只有上方 / 下方行或无行：按 PX_PER_HOUR 从相邻行端点或工作开始时间推算
   * 4) 保证 startMin + duration <= 1440（不越过当天 24:00）
   *
   * @param {Object} opts { pointerY, dayTop, rows:[{startMin,endMin,top,bottom}], workStart, duration, step, pxPerHour }
   * @returns {{startMin:number, endMin:number, anchor:Object|null, snapped:boolean}}
   */
  function resolveTarget(opts) {
    var o = opts || {};
    var step = o.step > 0 ? o.step : STEP;
    var pxPerHour = o.pxPerHour > 0 ? o.pxPerHour : PX_PER_HOUR;
    var dur = Math.max(5, Math.round(Number(o.duration) || 30));
    var pointerY = Number(o.pointerY) || 0;
    var dayTop = Number(o.dayTop) || 0;
    var workStart = Number(o.workStart);
    if (!isFinite(workStart)) workStart = 540;
    var rows = (o.rows || []).filter(function (r) {
      return r && isFinite(r.startMin) && isFinite(r.endMin) && isFinite(r.top) && isFinite(r.bottom);
    }).slice().sort(function (a, b) { return a.top - b.top; });

    var candidate = null;
    var anchor = null;
    var i;
    for (i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (pointerY >= r.top && pointerY <= r.bottom) {
        var mid = (r.top + r.bottom) / 2;
        candidate = pointerY < mid ? r.startMin : r.endMin;
        anchor = r;
        break;
      }
    }
    if (candidate === null) {
      var prev = null, next = null;
      for (i = 0; i < rows.length; i++) {
        if (rows[i].bottom <= pointerY) prev = rows[i];
        else if (rows[i].top >= pointerY) { next = rows[i]; break; }
      }
      if (prev && next) {
        var span = Math.max(1, next.top - prev.bottom);
        var frac = Math.max(0, Math.min(1, (pointerY - prev.bottom) / span));
        candidate = prev.endMin + (next.startMin - prev.endMin) * frac;
      } else if (prev) {
        candidate = prev.endMin + ((pointerY - prev.bottom) / pxPerHour) * 60;
      } else if (next) {
        candidate = next.startMin - ((next.top - pointerY) / pxPerHour) * 60;
      } else {
        candidate = workStart + ((pointerY - dayTop) / pxPerHour) * 60;
      }
    }
    var startMin = snapMin(candidate, step);
    var maxStart = Math.floor((1440 - dur) / step) * step;
    if (startMin > maxStart) startMin = Math.max(0, maxStart);
    return {
      startMin: startMin,
      endMin: startMin + dur,
      anchor: anchor,
      snapped: Math.abs(candidate - startMin) > 0.01
    };
  }

  return { STEP: STEP, PX_PER_HOUR: PX_PER_HOUR, snapMin: snapMin, resolveTarget: resolveTarget };
});
