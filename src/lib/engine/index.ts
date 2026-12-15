/**
 * OmniMath Pro — Calculation engine public surface（facade）
 *
 * 这是 UI 层唯一允许的引擎入口，P1 之后它由两部分组成：
 *
 *   1. `./legacy`  — 旧实现原样导出（默认路径，行为不变）；
 *   2. `./kernel-bridge` — 新内核的可切换异步入口（默认关闭）。
 *
 * 默认行为与 P0 完全一致：`evaluateExpression` 等同步 API 仍走旧实现，
 * 现有 UI 与 1253 个测试不需要改动。要用新内核，调用 `*ViaKernel`
 * 系列函数并打开开关（`?kernel=1` / `localStorage['omnimath:kernel']=1`
 * / `NEXT_PUBLIC_OMNIMATH_KERNEL=1`）。
 *
 * P2 会把具体模块逐个替换为内核能力，最终 `./legacy` 只剩适配器。
 */

export * from './legacy';

export {
  isKernelEnabled,
  setKernelEnabled,
  kernelFlagSource,
  evaluateExpressionViaKernel,
  simplifyViaKernel,
  sample2dViaKernel,
  detViaKernel,
  kernelResultToEvalResult,
  type KernelFlagSource,
} from './kernel-bridge';
