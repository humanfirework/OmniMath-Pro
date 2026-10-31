import type { BoardObject, BoardPoint } from './types';

/**
 * 新模型 → 旧渲染视图（`Stroke`）的适配层。
 *
 * P2 的取法是「先换掉真相，再换渲染」：渲染代码仍然吃旧的 `Stroke`，
 * 但它已经是**投影**而不是数据本身。这样迁移期的行为与迁移前逐像素一致，
 * 出问题可以立刻定位是「模型」还是「渲染」。
 *
 * P3 起新的 kind（text/formula/plot/solid3d）会各自拿到自己的渲染层，
 * 这个适配层只保留 stroke/shape/axes 三条分支。
 */

export type LegacyTool = 'pen' | 'eraser';
export type LegacyShape = 'line' | 'rect' | 'triangle' | 'circle' | 'axes';

export interface LegacyStroke {
  id: string;
  points: BoardPoint[];
  color: string;
  width: number;
  style: LegacyTool;
  recognized?: 'circle' | 'rectangle' | 'triangle' | 'line' | null;
  pixel?: boolean;
  shape?: LegacyShape;
}

/** 单对象 → 旧视图；不参与旧渲染的 kind 返回 null。 */
export function objectToLegacy(obj: BoardObject): LegacyStroke | null {
  switch (obj.kind) {
    case 'stroke':
      return {
        id: obj.id,
        points: obj.points,
        color: obj.style.color,
        width: obj.style.width,
        style: obj.mode,
        recognized: obj.legacyHint ?? null,
        pixel: obj.pixel,
      };
    case 'shape':
      return {
        id: obj.id,
        points: [obj.a, obj.b],
        color: obj.style.color,
        width: obj.style.width,
        style: 'pen',
        shape: obj.shape as LegacyShape,
      };
    case 'axes':
      return {
        id: obj.id,
        points: [obj.a, obj.b],
        color: obj.style.color,
        width: obj.style.width,
        style: 'pen',
        shape: 'axes',
      };
    default:
      // text / formula / plot / solid3d / embedded：P3 起由各自的层渲染。
      return null;
  }
}

export function objectsToLegacy(objects: BoardObject[]): LegacyStroke[] {
  const out: LegacyStroke[] = [];
  for (const obj of objects) {
    if (obj.hidden) continue;
    const view = objectToLegacy(obj);
    if (view) out.push(view);
  }
  return out;
}

/**
 * 旧视图 → 新模型。用于「渲染层仍然产出 Stroke」的过渡期：
 * 工具函数算完一笔，写回 store 时在这里转成对象。
 */
export function legacyToObject(s: LegacyStroke): BoardObject {
  const style = { color: s.color, width: s.width };
  if (s.shape === 'axes') {
    return { id: s.id, kind: 'axes', style, a: s.points[0], b: s.points[s.points.length - 1] };
  }
  if (s.shape) {
    return {
      id: s.id,
      kind: 'shape',
      style,
      shape: s.shape,
      a: s.points[0],
      b: s.points[s.points.length - 1],
      source: 'tool',
    };
  }
  return {
    id: s.id,
    kind: 'stroke',
    style,
    points: s.points,
    mode: s.style,
    pixel: s.pixel,
    legacyHint: s.recognized ?? undefined,
  };
}

export function legacyToObjects(list: LegacyStroke[]): BoardObject[] {
  return list.map(legacyToObject);
}
