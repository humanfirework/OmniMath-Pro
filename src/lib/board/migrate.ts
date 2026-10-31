import {
  EMPTY_DOC,
  newObjectId,
  type AxesObject,
  type BoardDoc,
  type BoardObject,
  type BoardPoint,
  type ShapeKind,
  type ShapeObject,
  type StrokeObject,
} from './types';

/**
 * 旧数据（`omnimath-whiteboard-v1`）→ 新模型（`BoardDoc` v2）。
 *
 * 迁移原则：
 *  1. **无损**。橡皮笔迹当年是「用背景色画的白线」，删掉它会让已经擦掉的
 *     内容重新出现 —— 那是可见的功能倒退，所以保留为 `mode:'eraser'`。
 *  2. **诚实**。旧坐标轴没有标定信息，刻度值是硬编码的假值，迁移后标
 *     `uncalibrated: true`，由界面提示重新标定，而不是假装升级成功。
 *  3. **坏数据不拖垮整张板**。逐个对象校验，坏掉的丢弃并计数，由调用方
 *     在界面上如实提示「跳过 N 个无法识别的对象」。
 */

const LEGACY_KEY = 'omnimath-whiteboard-v1';

interface LegacyPoint {
  x: number;
  y: number;
  t?: number;
  w?: number;
}

interface LegacyStroke {
  id?: string;
  points?: LegacyPoint[];
  color?: string;
  width?: number;
  style?: 'pen' | 'eraser';
  recognized?: 'circle' | 'rectangle' | 'triangle' | 'line' | null;
  pixel?: boolean;
  shape?: 'line' | 'rect' | 'triangle' | 'circle' | 'axes';
}

export interface MigrationResult {
  doc: BoardDoc;
  /** 成功迁移的对象数。 */
  migrated: number;
  /** 因数据损坏被跳过的对象数。 */
  skipped: number;
  /** 命中了旧数据（false 表示没有旧数据可迁）。 */
  fromLegacy: boolean;
}

function isPoint(p: unknown): p is LegacyPoint {
  return (
    !!p &&
    typeof p === 'object' &&
    Number.isFinite((p as LegacyPoint).x) &&
    Number.isFinite((p as LegacyPoint).y)
  );
}

function toPoint(p: LegacyPoint): BoardPoint {
  const out: BoardPoint = { x: p.x, y: p.y };
  if (Number.isFinite(p.t)) out.t = p.t;
  if (Number.isFinite(p.w)) out.w = p.w;
  return out;
}

/** 单个旧笔迹 → 新对象。返回 null 表示这条数据不可救。 */
function migrateStroke(raw: LegacyStroke): BoardObject | null {
  // 老数据里可能混进 null / 字符串（手工改过、或者别的版本写坏）。
  // 一条坏数据不能让整张板打不开 —— 直接放弃这一条，由上层计数告知。
  if (!raw || typeof raw !== 'object') return null;
  const points = Array.isArray(raw.points) ? raw.points.filter(isPoint) : [];
  if (points.length === 0) return null;

  const color = typeof raw.color === 'string' ? raw.color : '#0f172a';
  const width = Number.isFinite(raw.width) && (raw.width as number) > 0 ? (raw.width as number) : 4;
  const style = { color, width };

  // 图形工具画的（直线/矩形/三角/圆/坐标轴）：取首尾两点作为 a/b。
  if (raw.shape) {
    const a = toPoint(points[0]);
    const b = toPoint(points[points.length - 1]);
    if (raw.shape === 'axes') {
      const axes: AxesObject = {
        id: raw.id || newObjectId('ax'),
        kind: 'axes',
        style,
        a,
        b,
        // 旧刻度是 (i-2)*0.25 的固定值，与实际像素范围无关 —— 不可信。
        uncalibrated: true,
      };
      return axes;
    }
    const shape: ShapeObject = {
      id: raw.id || newObjectId('sh'),
      kind: 'shape',
      style,
      shape: raw.shape as ShapeKind,
      a,
      b,
      source: 'tool',
    };
    return shape;
  }

  const stroke: StrokeObject = {
    id: raw.id || newObjectId('st'),
    kind: 'stroke',
    style,
    points: points.map(toPoint),
    mode: raw.style === 'eraser' ? 'eraser' : 'pen',
  };
  if (raw.pixel) stroke.pixel = true;
  if (raw.recognized) stroke.legacyHint = raw.recognized;
  return stroke;
}

export function migrateV1ToV2(raw: unknown): MigrationResult {
  const empty: MigrationResult = { doc: { ...EMPTY_DOC }, migrated: 0, skipped: 0, fromLegacy: false };
  if (!raw || typeof raw !== 'object') return empty;

  const parsed = raw as { strokes?: unknown; background?: unknown };
  if (!Array.isArray(parsed.strokes)) return empty;

  const objects: BoardObject[] = [];
  let skipped = 0;
  for (const item of parsed.strokes) {
    const migrated = migrateStroke(item as LegacyStroke);
    if (migrated) objects.push(migrated);
    else skipped++;
  }

  const bg = parsed.background;
  const background =
    bg === 'dot' || bg === 'grid' || bg === 'ruled' || bg === 'blank' ? bg : 'dot';

  return {
    doc: { version: 2, objects, view: { k: 1, x: 0, y: 0 }, background },
    migrated: objects.length,
    skipped,
    fromLegacy: true,
  };
}

/** 从 localStorage 读旧数据并迁移（SSR 安全）。 */
export function readLegacyBoard(storage?: Storage): MigrationResult {
  if (typeof window === 'undefined') {
    return { doc: { ...EMPTY_DOC }, migrated: 0, skipped: 0, fromLegacy: false };
  }
  const store = storage ?? window.localStorage;
  try {
    const raw = store.getItem(LEGACY_KEY);
    if (!raw) return { doc: { ...EMPTY_DOC }, migrated: 0, skipped: 0, fromLegacy: false };
    return migrateV1ToV2(JSON.parse(raw));
  } catch {
    return { doc: { ...EMPTY_DOC }, migrated: 0, skipped: 0, fromLegacy: false };
  }
}

export { LEGACY_KEY };
