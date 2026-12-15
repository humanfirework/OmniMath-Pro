/**
 * OmniMath Kernel — 统一值类型（MathValue）
 *
 * 设计约束：
 *   1. 全部可结构化克隆（Worker ↔ 主线程零成本传输）：大数组一律用
 *      TypedArray，不用对象数组。
 *   2. 值类型是判别联合（`kind`），UI 按 `kind` 选渲染器，内核按
 *      `kind` 做能力匹配 —— 不再出现「同一个数字有时是 string 有时
 *      是 number」的历史问题。
 *   3. 精度/语义信息随值走（复数、单位、区间、分布各自成型），
 *      避免在 UI 层重新猜测含义。
 */

export type MatrixDType = 'float64' | 'complex128';

export interface NumberValue {
  kind: 'number';
  value: number;
}

export interface ComplexValue {
  kind: 'complex';
  re: number;
  im: number;
}

export interface BoolValue {
  kind: 'bool';
  value: boolean;
}

export interface StringValue {
  kind: 'string';
  value: string;
}

/**
 * 矩阵 / 向量。
 * `float64`：data 长度 = rows*cols；
 * `complex128`：data 长度 = rows*cols*2，按 [re, im] 交错。
 */
export interface MatrixValue {
  kind: 'matrix';
  rows: number;
  cols: number;
  data: Float64Array;
  dtype: MatrixDType;
}

export interface UnitValue {
  kind: 'unit';
  value: number;
  unit: string;
}

export interface IntervalValue {
  kind: 'interval';
  lo: number;
  hi: number;
  loOpen?: boolean;
  hiOpen?: boolean;
}

export interface SetValue {
  kind: 'set';
  items: MathValue[];
}

export interface FunctionValue {
  kind: 'function';
  name: string;
  params: string[];
  source?: string;
}

/** 未能数值化但合法的符号结果（积分原函数、化简式、方程解集）。 */
export interface SymbolicValue {
  kind: 'symbolic';
  source: string;
  latex?: string;
  ast?: import('../ast').ExprNode;
}

export interface DistributionValue {
  kind: 'distribution';
  name: string;
  params: Record<string, number>;
}

export interface DatasetValue {
  kind: 'dataset';
  values: Float64Array;
  name?: string;
}

export interface TableValue {
  kind: 'table';
  columns: string[];
  rows: MathValue[][];
}

/** 2D 采样结果：points 为 [x0,y0,x1,y1,…] 交错存储，NaN 表示断点。 */
export interface Curve2DValue {
  kind: 'curve2d';
  mode: 'cartesian' | 'polar' | 'parametric';
  points: Float64Array;
  count: number;
  range: [number, number];
  expression?: string;
}

/** 3D 采样结果：vertices 为 [x,y,z] 交错存储。 */
export interface Surface3DValue {
  kind: 'surface3d';
  vertices: Float32Array;
  resolution: number;
  xRange: [number, number];
  yRange: [number, number];
  zRange: [number, number];
  expression?: string;
}

export interface ErrorValue {
  kind: 'error';
  code: string;
  message: string;
}

export type MathValue =
  | NumberValue
  | ComplexValue
  | BoolValue
  | StringValue
  | MatrixValue
  | UnitValue
  | IntervalValue
  | SetValue
  | FunctionValue
  | SymbolicValue
  | DistributionValue
  | DatasetValue
  | TableValue
  | Curve2DValue
  | Surface3DValue
  | ErrorValue;

export type MathValueKind = MathValue['kind'];

/* ── 便捷构造器（内核内部与测试共用） ───────────────────────── */

export function num(value: number): NumberValue {
  return { kind: 'number', value };
}

export function cplx(re: number, im: number): ComplexValue {
  return { kind: 'complex', re, im };
}

export function matrix(rows: number, cols: number, data: Float64Array): MatrixValue {
  return { kind: 'matrix', rows, cols, data, dtype: 'float64' };
}

export function symbolic(source: string, latex?: string): SymbolicValue {
  return { kind: 'symbolic', source, latex };
}

export function err(code: string, message: string): ErrorValue {
  return { kind: 'error', code, message };
}

/* ── 类型守卫 ──────────────────────────────────────────────── */

export function isNumberValue(v: MathValue): v is NumberValue {
  return v.kind === 'number';
}

export function isMatrixValue(v: MathValue): v is MatrixValue {
  return v.kind === 'matrix';
}

export function isSymbolicValue(v: MathValue): v is SymbolicValue {
  return v.kind === 'symbolic';
}

export function isCurve2DValue(v: MathValue): v is Curve2DValue {
  return v.kind === 'curve2d';
}

export function isErrorValue(v: MathValue): v is ErrorValue {
  return v.kind === 'error';
}
