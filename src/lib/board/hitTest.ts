import type { BoardObject, BoardPoint } from './types';
import { objectBounds } from './types';

/**
 * 命中测试。
 *
 * 策略：包围盒粗筛 → 按 kind 精判 → 取最上层（数组末尾优先）。
 * 容差用「屏幕像素 / 缩放」，所以缩到 25% 或放到 800% 时手感一致，
 * 不会出现「缩小后点不中、放大后一点就中一片」。
 */

function pointToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function inBounds(p: BoardPoint, b: { x1: number; y1: number; x2: number; y2: number }, tol: number): boolean {
  return p.x >= b.x1 - tol && p.x <= b.x2 + tol && p.y >= b.y1 - tol && p.y <= b.y2 + tol;
}

/** 单个对象是否被点中。 */
export function hitObject(obj: BoardObject, p: BoardPoint, tol: number): boolean {
  const b = objectBounds(obj);
  if (!inBounds(p, b, tol)) return false;

  switch (obj.kind) {
    case 'stroke': {
      // 采样点密，逐段判距离即可；像素画按格子（半格容差）。
      if (obj.pixel) return true;
      const pts = obj.points;
      const grab = tol + obj.style.width / 2;
      for (let i = 1; i < pts.length; i++) {
        if (pointToSegment(p.x, p.y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= grab) return true;
      }
      return pts.length === 1 && Math.hypot(p.x - pts[0].x, p.y - pts[0].y) <= grab;
    }
    case 'shape':
    case 'axes':
    case 'solid3d':
    case 'embedded': {
      // 先给「填充/内部」一个机会：矩形与圆点内部也算命中，拖动更顺手。
      return true;
    }
    case 'text':
    case 'formula':
      return true;
    case 'plot':
      // 曲线对象用包围盒粗判即可（精确命中留给 P3 的采样点判定）。
      return true;
  }
}

/** 取最上层的命中对象（数组末尾 = 后画的）。 */
export function hitTest(objects: BoardObject[], p: BoardPoint, screenTol: number, k: number): BoardObject | null {
  const tol = screenTol / Math.max(0.05, k);
  for (let i = objects.length - 1; i >= 0; i--) {
    const obj = objects[i];
    if (obj.hidden || obj.locked) continue;
    if (hitObject(obj, p, tol)) return obj;
  }
  return null;
}

/** 平移一个对象（拖动用）。保持一致的对象种类，返回新对象。 */
export function translateObject(obj: BoardObject, dx: number, dy: number): BoardObject {
  switch (obj.kind) {
    case 'stroke':
      return { ...obj, points: obj.points.map((pt) => ({ ...pt, x: pt.x + dx, y: pt.y + dy })) };
    case 'shape':
    case 'axes':
    case 'solid3d':
    case 'embedded':
      return {
        ...obj,
        a: { ...obj.a, x: obj.a.x + dx, y: obj.a.y + dy },
        b: { ...obj.b, x: obj.b.x + dx, y: obj.b.y + dy },
      };
    case 'text':
    case 'formula':
      return { ...obj, at: { ...obj.at, x: obj.at.x + dx, y: obj.at.y + dy } };
    case 'plot':
      // 函数曲线跟着坐标系走，不单独拖动。
      return obj;
  }
}
