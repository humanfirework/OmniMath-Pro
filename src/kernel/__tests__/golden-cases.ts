/**
 * OmniMath Pro — 计算基线与 golden corpus 的用例定义
 *
 * 这些用例同时服务两个目的：
 *   1. golden corpus：锁定「当前输出」，任何行为变化都必须显式更新基准；
 *   2. 差分测试：与旧引擎（evaluateExpression / sampleFunction / math.det）
 *      逐项对比，确保内核没有悄悄改变语义。
 *
 * 选择原则：覆盖产品语义的关键点（log 是 10 底、ln 是自然对数、
 * 渐近线断点、复数、奇异矩阵），而不是堆数量。
 */

export type GoldenCapability =
  | 'core.evaluate'
  | 'core.simplify'
  | 'plot.sample2d'
  | 'linalg.det';

export interface GoldenCase {
  id: string;
  capability: GoldenCapability;
  input: unknown;
  note?: string;
}

export const GOLDEN_CASES: GoldenCase[] = [
  // ── core.evaluate：标量 / 函数 / 产品语义 ─────────────────────
  { id: 'eval-scalar-basic', capability: 'core.evaluate', input: { input: '2 + 3 * 4' }, note: '运算符优先级' },
  { id: 'eval-scalar-trig', capability: 'core.evaluate', input: { input: 'sin(pi/2) + cos(0)' }, note: '内置函数' },
  { id: 'eval-log-base10', capability: 'core.evaluate', input: { input: 'log(100)' }, note: '产品语义 log=log10' },
  { id: 'eval-ln-natural', capability: 'core.evaluate', input: { input: 'ln(e)' }, note: 'ln 为自然对数' },
  { id: 'eval-fraction', capability: 'core.evaluate', input: { input: '1/8' }, note: '分数' },
  { id: 'eval-complex', capability: 'core.evaluate', input: { input: 'sqrt(-4)' }, note: '复数结果' },
  { id: 'eval-matrix-det', capability: 'core.evaluate', input: { input: 'det([1, 2; 3, 4])' }, note: '矩阵函数' },
  { id: 'eval-big-number', capability: 'core.evaluate', input: { input: '2^16' }, note: '整数幂' },

  // ── core.simplify：符号化简 ──────────────────────────────────
  { id: 'simplify-like-terms', capability: 'core.simplify', input: { input: '2x + 3x' }, note: '合并同类项' },
  { id: 'simplify-cancel', capability: 'core.simplify', input: { input: '(x^2 - 1)/(x - 1)' }, note: '约分' },
  { id: 'simplify-identity', capability: 'core.simplify', input: { input: 'sin(x)^2 + cos(x)^2' }, note: '三角恒等式' },

  // ── plot.sample2d：采样与断点 ────────────────────────────────
  {
    id: 'sample-sin-2000',
    capability: 'plot.sample2d',
    input: { expression: 'sin(x)', range: [-10, 10], count: 2000 },
    note: '2000 点基线',
  },
  {
    id: 'sample-tan-asymptote',
    capability: 'plot.sample2d',
    input: { expression: 'tan(x)', range: [-3, 3], count: 401 },
    note: '渐近线断点必须为 NaN',
  },
  {
    id: 'sample-polynomial',
    capability: 'plot.sample2d',
    input: { expression: 'x^2 - 2x + 1', range: [-5, 5], count: 201 },
    note: '隐式乘法与多项式',
  },
  {
    id: 'sample-sinc-param',
    capability: 'plot.sample2d',
    input: { expression: '[cos(t), sin(t)]', mode: 'parametric', range: [0, 6.283185307179586], count: 360 },
    note: '参数方程',
  },

  // ── linalg.det：线代 ─────────────────────────────────────────
  { id: 'det-2x2', capability: 'linalg.det', input: { matrix: [[1, 2], [3, 4]] }, note: '2×2' },
  { id: 'det-3x3', capability: 'linalg.det', input: { matrix: [[2, 0, 1], [1, 3, 2], [1, 1, 1]] }, note: '3×3' },
  { id: 'det-singular', capability: 'linalg.det', input: { matrix: [[1, 2], [2, 4]] }, note: '奇异矩阵 → 0' },
  { id: 'det-identity-4', capability: 'linalg.det', input: { matrix: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]] }, note: '单位阵' },
];
