/**
 * 白板的数据模型。
 *
 * 为什么要有这个文件：原来的白板只有一个「笔迹数组」——
 * `Stroke{points,color,width}`，没有对象身份、没有种类、没有来源。
 * 于是「画出来的矩形」和「随手涂的一笔」在数据上完全一样，
 * 既不能选中移动，也没法在它上面做求交点/求切线这类运算。
 *
 * 这里给每个东西一个 `kind` 和一个稳定的 `id`：
 *   - `kind` 决定它怎么被渲染、能参与什么运算
 *   - `derivedFrom` 记录「这个对象是算出来的」，改了源对象要一起重算
 *
 * P2 阶段只真正产出 `stroke` / `shape` / `axes` 三种（与旧数据一一对应），
 * 其余 kind 先把类型定下来，P3 再逐个实现——**类型先行是为了让后面加功能
 * 不用再动数据结构**。
 */

export type BoardObjectKind =
  | 'stroke'
  | 'shape'
  | 'text'
  | 'formula'
  | 'axes'
  | 'plot'
  | 'solid3d'
  | 'embedded';

export interface BoardPoint {
  x: number;
  y: number;
  t?: number;
  /** 逐点笔宽（由书写速度推导的压感）。 */
  w?: number;
}

export interface BoardStyle {
  color: string;
  width: number;
  opacity?: number;
  dash?: 'solid' | 'dashed';
}

/** 派生对象的来源：谁算出来的、用什么算的。用于「重算」与「如实标注」。 */
export interface BoardDerivation {
  ids: string[];
  op: 'intersect' | 'tangent' | 'measure' | 'project';
  /** 精确来源：符号求导还是数值微分。UI 必须据此如实标注，不能混成一种。 */
  method?: 'symbolic' | 'numeric' | 'analytic';
  inputs?: Record<string, unknown>;
}

interface BoardObjectBase {
  id: string;
  style: BoardStyle;
  locked?: boolean;
  hidden?: boolean;
  derivedFrom?: BoardDerivation;
}

/** 自由笔迹 / 像素画。与旧的 Stroke 一一对应，保证迁移无损。 */
export interface StrokeObject extends BoardObjectBase {
  kind: 'stroke';
  points: BoardPoint[];
  /** 旧的 `style: 'pen' | 'eraser'`。橡皮在当时是「用背景色画的白线」，
   *  语义上已经作废，但为了渲染一致先原样保留。 */
  mode: 'pen' | 'eraser';
  pixel?: boolean;
  /** 手绘识别结果（旧数据里的提示，不自动转成 shape）。 */
  legacyHint?: 'circle' | 'rectangle' | 'triangle' | 'line';
}

export type ShapeKind =
  | 'point'
  | 'segment'
  | 'line'
  | 'rect'
  | 'triangle'
  | 'circle'
  | 'axes';

/** 图元：由两个端点定义（旧数据只有这一种表达）。 */
export interface ShapeObject extends BoardObjectBase {
  kind: 'shape';
  shape: ShapeKind;
  a: BoardPoint;
  b: BoardPoint;
  /** 生成方式：手画 / 手绘识别 / 工具。 */
  source?: 'draw' | 'recognize' | 'tool';
}

/** 坐标轴。`uncalibrated` 表示「这是旧数据，刻度值不可信，需要重新标定」。 */
export interface AxesObject extends BoardObjectBase {
  kind: 'axes';
  a: BoardPoint;
  b: BoardPoint;
  uncalibrated?: boolean;
}

export interface TextObject extends BoardObjectBase {
  kind: 'text';
  at: BoardPoint;
  text: string;
  fontSize: number;
}

export interface FormulaObject extends BoardObjectBase {
  kind: 'formula';
  at: BoardPoint;
  /** 可回编辑的原文。 */
  source: string;
  /** 渲染用 LaTeX。 */
  latex: string;
  scale: number;
}

export interface PlotObject extends BoardObjectBase {
  kind: 'plot';
  expression: string;
  mode: 'cartesian' | 'polar' | 'parametric';
  expressionY?: string;
  xRange: [number, number];
}

export interface Solid3DObject extends BoardObjectBase {
  kind: 'solid3d';
  shape: 'cube';
  a: BoardPoint;
  b: BoardPoint;
  rot: { yaw: number; pitch: number; roll: number };
  projection: 'cabinet' | 'isometric';
}

/** 引用而非复制：白板里的 3D 视图窗指向别处已经存在的对象。 */
export interface EmbeddedObject extends BoardObjectBase {
  kind: 'embedded';
  ref: { type: 'plot2d' | 'plot3d' | 'pipeline' | 'asset'; id?: string; expression?: string };
  a: BoardPoint;
  b: BoardPoint;
}

export type BoardObject =
  | StrokeObject
  | ShapeObject
  | AxesObject
  | TextObject
  | FormulaObject
  | PlotObject
  | Solid3DObject
  | EmbeddedObject;

export interface BoardView {
  k: number;
  x: number;
  y: number;
}

export type BoardBackground = 'dot' | 'grid' | 'ruled' | 'blank';

export interface BoardDoc {
  version: 2;
  /** 数组序 = z 序（后画的在上）。不引入 z 字段，避免两份真相。 */
  objects: BoardObject[];
  view: BoardView;
  background: BoardBackground;
}

export const EMPTY_DOC: BoardDoc = {
  version: 2,
  objects: [],
  view: { k: 1, x: 0, y: 0 },
  background: 'dot',
};

let seq = 0;

/** 稳定的对象 id。用时间戳 + 计数器，避免同一毫秒内批量创建时撞号。 */
export function newObjectId(prefix = 'o'): string {
  seq = (seq + 1) % 100000;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}`;
}

/** 取对象的包围盒端点（用于命中测试与 Inspector）。 */
export function objectBounds(obj: BoardObject): { x1: number; y1: number; x2: number; y2: number } {
  switch (obj.kind) {
    case 'stroke': {
      let x1 = Infinity;
      let y1 = Infinity;
      let x2 = -Infinity;
      let y2 = -Infinity;
      for (const p of obj.points) {
        if (p.x < x1) x1 = p.x;
        if (p.y < y1) y1 = p.y;
        if (p.x > x2) x2 = p.x;
        if (p.y > y2) y2 = p.y;
      }
      if (!Number.isFinite(x1)) return { x1: 0, y1: 0, x2: 0, y2: 0 };
      const pad = obj.style.width / 2;
      return { x1: x1 - pad, y1: y1 - pad, x2: x2 + pad, y2: y2 + pad };
    }
    case 'shape':
    case 'axes':
    case 'solid3d':
    case 'embedded':
      return {
        x1: Math.min(obj.a.x, obj.b.x),
        y1: Math.min(obj.a.y, obj.b.y),
        x2: Math.max(obj.a.x, obj.b.x),
        y2: Math.max(obj.a.y, obj.b.y),
      };
    case 'text':
    case 'formula':
      return { x1: obj.at.x - 8, y1: obj.at.y - 16, x2: obj.at.x + 160, y2: obj.at.y + 8 };
    case 'plot':
      return { x1: -1e6, y1: -1e6, x2: 1e6, y2: 1e6 };
  }
}
