/**
 * OmniMath Kernel — 旧引擎适配层（仅 Worker / 回退线程使用）
 *
 * 这一层是 P1 的临时桥梁：内核能力先复用 `src/lib/engine` 与
 * `src/lib/plots` 的既有实现，保证行为与旧路径逐位一致；后续 P2
 * 再把实现逐步下沉到 `src/kernel/engines/*`，本文件随之删除。
 *
 * 约束：
 *   - 只允许被 `src/kernel/**` 引用；主线程不得静态 import 本文件
 *     （否则 mathjs 会被打进首屏包体）。arch-check 会拦截。
 *   - 必须直接 import 具体模块，不能 import `@/lib/engine` 索引，
 *     否则会与 facade 形成循环依赖。
 */

import { evaluateExpressionAsync } from '@/lib/engine/evaluator';
import type { EvalResult, InputMode, Scope } from '@/lib/engine/types';
import {
  getScope,
  math,
  resetScope,
  setScopeVar,
  symbolicMath,
} from '@/lib/engine/mathInstance';
import { inputToLatex } from '@/lib/engine/latex';
import { sampleFunction, type Plot2DType, type PlotSample } from '@/lib/plots/plot2d';

/** 把可克隆的 scope 快照写入旧引擎的模块级 scope。 */
export function applyScopeSnapshot(snapshot?: Record<string, unknown>): void {
  if (!snapshot) return;
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) continue;
    setScopeVar(key, value);
  }
}

/** 清空旧引擎 scope（Worker 每次冷启动 / 测试隔离用）。 */
export function resetLegacyScope(): void {
  resetScope();
}

/** 读取旧引擎当前 scope（只读快照）。 */
export function snapshotLegacyScope(): Scope {
  return { ...getScope() };
}

/** 求值：包 `evaluateExpressionAsync`，保留赋值、绘图、微积分分发语义。 */
export function legacyEvaluate(input: string, mode: InputMode = 'simple'): Promise<EvalResult> {
  return evaluateExpressionAsync(input, mode);
}

/** 输入预览 LaTeX（不触发求值）。 */
export function legacyInputToLatex(input: string, mode: InputMode = 'simple'): string {
  return inputToLatex(input, mode);
}

/** 符号化简：使用保持原生语义（log = ln）的独立实例。 */
export function legacySimplify(input: string): { text: string; latex: string } {
  const node = symbolicMath.simplify(input);
  return {
    text: node.toString(),
    latex: node.toTex({ parenthesis: 'auto', implicit: 'hide' }),
  };
}

/** 行列式：走共享 mathjs 实例。 */
export function legacyDet(matrix: number[][]): number {
  const value = math.det(matrix);
  return typeof value === 'number' ? value : Number(value);
}

export interface LegacySampleOptions {
  extraScope?: Record<string, unknown>;
  signal?: { aborted: boolean };
  onProgress?: (done: number, total: number) => void;
}

/** 2D 采样：直接复用 `sampleFunction`（含断点/渐近线处理）。 */
export function legacySample2d(
  expression: string,
  range: [number, number],
  mode: Plot2DType,
  count: number,
  options: LegacySampleOptions = {},
): PlotSample[] {
  return sampleFunction(expression, range, mode, count, {
    extraScope: options.extraScope,
    signal: options.signal,
    onProgress: options.onProgress,
  });
}
