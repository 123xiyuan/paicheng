/*
 * 窗口位置可见性计算（纯函数，可独立单测）
 * 场景：外接显示器被拔掉 / 分辨率或任务栏变化 / 远程桌面切换后，
 *      窗口可能落在已不存在的屏幕坐标上（看不见也点不到），需要拉回某个真实工作区。
 */
'use strict';

function overlapSize(b, a) {
  const ow = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x);
  const oh = Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y);
  return { w: Math.max(0, ow), h: Math.max(0, oh) };
}

/**
 * 判断窗口是否仍足够可见；不可见时给出拉回后的 x/y，可见时返回 null。
 * “足够可见”：与任一屏幕工作区的重叠宽度 ≥ min(窗口宽, 100)，高度 ≥ min(窗口高, 60)。
 * @param {{x:number,y:number,width:number,height:number}} bounds
 * @param {Array<{x:number,y:number,width:number,height:number}>} workAreas
 * @returns {{x:number,y:number}|null}
 */
function ensureVisible(bounds, workAreas) {
  if (!bounds || !Array.isArray(workAreas) || !workAreas.length) return null;
  const w = Number(bounds.width), h = Number(bounds.height);
  if (!(w > 0) || !(h > 0)) return null;
  const x0 = Number(bounds.x) || 0, y0 = Number(bounds.y) || 0;
  const b = { x: x0, y: y0, width: w, height: h };
  const needW = Math.min(w, 100), needH = Math.min(h, 60);

  for (let i = 0; i < workAreas.length; i++) {
    const ov = overlapSize(b, workAreas[i]);
    if (ov.w >= needW && ov.h >= needH) return null;
  }

  // 优先拉回到重叠面积最大的屏幕，完全不重叠时回退到主屏（第一个）
  let best = workAreas[0];
  let bestArea = -1;
  for (let i = 0; i < workAreas.length; i++) {
    const a = workAreas[i];
    if (!a || !(a.width > 0) || !(a.height > 0)) continue;
    const ov = overlapSize(b, a);
    const area = ov.w * ov.h;
    if (area > bestArea) { bestArea = area; best = a; }
  }
  const maxX = best.x + best.width - w;
  const maxY = best.y + best.height - h;
  const x = Math.max(best.x, Math.min(Math.max(best.x, maxX), Math.round(x0)));
  const y = Math.max(best.y, Math.min(Math.max(best.y, maxY), Math.round(y0)));
  if (x === Math.round(x0) && y === Math.round(y0)) return null;
  return { x: x, y: y };
}

module.exports = { ensureVisible: ensureVisible };
