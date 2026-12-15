/**
 * OmniMath Kernel — 公共入口（主线程安全）
 *
 * ⚠️ 这个文件、以及它 re-export 的模块，**都不允许** import mathjs。
 * 能力实现（含 mathjs / Algebrite）在 `src/kernel/capabilities/index.ts`，
 * 只能由 Worker 或 `kernel-client` 的动态 import 触达。
 * `scripts/arch-check.mjs` 会检查这条边界。
 */

export * from './ast';
export * from './values';
export { kernelOk, kernelFail, kernelFromError } from './result';
export type { KernelResult, KernelMeta, Step } from './result';
export { diag, DIAGNOSTIC_CODES, isErrorDiagnostic } from './diagnostics';
export type { Diagnostic, DiagnosticSeverity } from './diagnostics';
export { KernelRegistry } from './capabilities/registry';
export type { InvokeOptions } from './capabilities/registry';
export { CAPABILITY_IDS, DEFAULT_PROFILE, step } from './capabilities/types';
export type {
  CapabilityInfo,
  CapabilityId,
  KernelCapability,
  KernelContext,
  KernelProgress,
  SemanticProfile,
} from './capabilities/types';
export type { WorkerRequest, WorkerResponse } from './worker/protocol';
export { nextRequestId, isWorkerResponse } from './worker/protocol';
