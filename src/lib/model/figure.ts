/**
 * OmniMath Pro — 图形对象（Figure）
 *
 * 图形是 `run(document)` 的**派生物**，不是用户手写的数据。这个类型存在的
 * 意义是给「一条曲线」一个带类型、带定义域、带来源位置的实体，从而：
 *   - 绘图面板只消费 `Figure`，不再直接读 `plots[]` 数组；
 *   - 每条曲线都能定位回源码行（`sourceSpan`）；
 *   - 采样失败有地方挂载（`stats` + `diagnostics`）。
 */

import type { DocId, FigureId, SourceSpan } from './ids';

/** 图元种类。已实现的是前 4 种，其余为扩展位（见重构方案 P2）。 */
export type FigureKind =
  | 'cartesian'
  | 'polar'
  | 'parametric'
  | 'surface3d'
  | 'implicit'
  | 'inequality'
  | 'points'
  | 'parametricSurface'
  | 'vectorField2d';

/** 定义域端点：字面量，或可对实时 scope 求值的表达式（如 θ 上限 = t）。 */
export type NumericInput = number | { expr: string };

export interface AxisDomain<V extends string> {
  variable: V;
  min: NumericInput;
  max: NumericInput;
}

export interface Domain2D {
  x: AxisDomain<'x'>;
  y: AxisDomain<'y'>;
}

export interface DomainUV {
  u: AxisDomain<'u'>;
  v: AxisDomain<'v'>;
}

export type FigureSpec =
  | { kind: 'cartesian'; expr: string; domain: AxisDomain<'x'> }
  | { kind: 'polar'; expr: string; domain: AxisDomain<'theta'> }
  | { kind: 'parametric'; x: string; y: string; domain: AxisDomain<'t'> }
  | { kind: 'implicit'; expr: string; domain: Domain2D }
  | {
      kind: 'inequality';
      expr: string;
      relation: '>' | '>=' | '<' | '<=';
      domain: Domain2D;
    }
  | { kind: 'points'; points: Array<[number, number]>; connect: boolean }
  | { kind: 'surface3d'; expr: string; domain: Domain2D }
  | { kind: 'parametricSurface'; x: string; y: string; z: string; domain: DomainUV }
  | { kind: 'vectorField2d'; fx: string; fy: string; domain: Domain2D; density: number };

export interface FigureStyle {
  color: string;
  width: number;
  opacity: number;
  dash?: 'solid' | 'dashed' | 'dotted';
  fill?: string | null;
  colormap?: 'height' | 'solid' | 'viridis';
  wireframe?: boolean;
  label?: string;
}

/**
 * 结构化「能不能看见」。
 *
 * 这是整套重构里最关键的可观测契约：「画不出来」的五种情况
 * （编译失败 / 全 NaN / 有限点不足 / 退化 / 定义域非法）都能从
 * `stats` + `failure` 判定，不需要再靠猜。
 */
export interface FigureStats {
  requested: number;
  finite: number;
  gaps: number;
  finiteRatio: number;
  degenerate: boolean;
  failureCode?: string;
  bounds?: { x: [number, number]; y: [number, number]; z?: [number, number] };
}

export interface Figure {
  id: FigureId;
  docId: DocId;
  kind: FigureKind;
  title: string;
  sourceSpan: SourceSpan;
  spec: FigureSpec;
  style: FigureStyle;
  visibility: 'visible' | 'hidden';
  /** 产生它的文档 revision —— 文档改动后未重跑的图形会被标记 stale。 */
  revision: number;
  stats: FigureStats;
  /** 由裸表达式推断而成（如 `sin(x)`），UI 必须显示「推断」徽章。 */
  inferred: boolean;
}
