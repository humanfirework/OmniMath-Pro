/**
 * OmniMath Pro — 计算引擎旧公共面（P1 facade 的「原实现」快照）
 *
 * 这个文件的内容在 P1 之前就是 `index.ts`。拆分出来是为了：
 *   1. 保持 `@/lib/engine` 对外 API 完全不变（旧测试与 UI 不改仍全绿）；
 *   2. 新内核桥接（kernel-bridge）与旧实现互不干扰，可随时回滚。
 *
 * 注意：这里所有导出仍然直接使用 mathjs；它是**允许** import mathjs 的
 * 历史白名单目录（见 scripts/arch-baseline.json），P2 会逐个替换。
 */

// ── Public API ────────────────────────────────────────────────────
export {
  evaluateExpression,
  evaluateExpressionAsync,
  getScope,
  resetScope,
  setScopeVar,
  deleteScopeVar,
  syncScope,
  getScopeVersion,
  subscribeScope,
  getEvalScope,
} from './evaluator';
export { math } from './mathInstance';
export { differentiateWithSteps, type DerivativeStepsResult } from './derivativeSteps';
export { solveEquation } from './equationSolver';
export type {
  ComplexRoot,
  EquationSolveResult,
  EquationSolveOptions,
  EquationSolveOutput,
} from './equationSolver';
export {
  fmtNum as fmtEquationNum,
  fmtComplex,
  fmtComplexLatex,
  coeffsToLatex,
} from './equationSolver';
export {
  parseLinearSystem,
  solveLinearSystemWithSteps,
  nonlinearSystemSteps,
} from './linearSystem';
export type {
  Matrix as LinearMatrix,
  LinearSystemParse,
  LinearSystemSolution,
} from './linearSystem';
export { inputToLatex, resultToLatex, formatNumber, stepsToLatex } from './latex';
export { normalizeSymbols, symbolAliases } from './symbols';
export { lenientPreprocess, preprocessForMode } from './parser';
export {
  functionAliases,
  constantAliases,
  calculusSymbols,
  greekLetters,
  type SymbolAliasEntry,
} from './symbols';

// ── Types ─────────────────────────────────────────────────────────
export type {
  InputMode,
  EvalResult,
  CalcType,
  Scope,
  ScopeEntry,
  PlotType,
} from './types';
export {
  DEFAULT_CARTESIAN_RANGE,
  DEFAULT_POLAR_RANGE,
  DEFAULT_PARAMETRIC_RANGE,
} from './types';
