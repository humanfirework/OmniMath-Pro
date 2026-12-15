/**
 * OmniMath Kernel — 结果信封
 *
 * 所有能力都返回同一个 `KernelResult`：值 + 展示 + 诊断 + 步骤。
 * 好处是 UI / Agent / 测试只针对一种结构编程，不会出现
 * 「有的能力 throw、有的返回 string、有的返回对象」的分裂。
 */

import type { MathValue } from './values/types';
import type { Diagnostic, DiagnosticSeverity } from './diagnostics';

export type { Diagnostic, DiagnosticSeverity } from './diagnostics';

/** 教学步骤：一步一个 LaTeX 片段，可选补充说明。 */
export interface Step {
  id: string;
  title: string;
  latex: string;
  detail?: string;
}

/** 运行元信息（性能面板 / Agent 自省用）。 */
export interface KernelMeta {
  capability: string;
  capabilityVersion: string;
  durationMs: number;
  /** 实际执行位置：Worker 还是主线程回退。 */
  engine: 'worker' | 'thread' | 'unknown';
  /** 取消 / 超时后仍返回信封，用这个标记区分。 */
  aborted?: boolean;
  timedOut?: boolean;
  truncated?: boolean;
}

/** 统一结果信封。 */
export interface KernelResult<V extends MathValue = MathValue> {
  ok: boolean;
  value: V | null;
  display: { text: string; latex?: string };
  diagnostics: Diagnostic[];
  steps?: Step[];
  meta: KernelMeta;
}

export interface KernelSuccessInit {
  capability: string;
  capabilityVersion?: string;
  durationMs?: number;
  engine?: KernelMeta['engine'];
  display?: { text?: string; latex?: string };
  diagnostics?: Diagnostic[];
  steps?: Step[];
}

/** 构造成功结果。 */
export function kernelOk<V extends MathValue>(
  value: V,
  init: KernelSuccessInit,
): KernelResult<V> {
  return {
    ok: true,
    value,
    display: { text: init.display?.text ?? '', latex: init.display?.latex },
    diagnostics: init.diagnostics ?? [],
    steps: init.steps,
    meta: {
      capability: init.capability,
      capabilityVersion: init.capabilityVersion ?? '1',
      durationMs: init.durationMs ?? 0,
      engine: init.engine ?? 'unknown',
    },
  };
}

export interface KernelFailureInit {
  capability: string;
  capabilityVersion?: string;
  diagnostics: Diagnostic[];
  durationMs?: number;
  engine?: KernelMeta['engine'];
  aborted?: boolean;
  timedOut?: boolean;
  steps?: Step[];
}

/** 构造失败结果（永不 throw，错误一律走诊断）。 */
export function kernelFail(init: KernelFailureInit): KernelResult {
  const first = init.diagnostics[0];
  return {
    ok: false,
    value: first
      ? { kind: 'error', code: first.code, message: first.message }
      : null,
    display: { text: first?.message ?? '计算失败' },
    diagnostics: init.diagnostics,
    steps: init.steps,
    meta: {
      capability: init.capability,
      capabilityVersion: init.capabilityVersion ?? '1',
      durationMs: init.durationMs ?? 0,
      engine: init.engine ?? 'unknown',
      aborted: init.aborted,
      timedOut: init.timedOut,
    },
  };
}

/** 把任意异常归一化成 KernelResult。 */
export function kernelFromError(
  error: unknown,
  init: { capability: string; capabilityVersion?: string; durationMs?: number; engine?: KernelMeta['engine'] },
): KernelResult {
  const message = error instanceof Error ? error.message : String(error);
  return kernelFail({
    ...init,
    diagnostics: [
      {
        code: 'E_INTERNAL',
        severity: 'error',
        message,
        hint: '这是一个内部错误；如果可复现请附上输入表达式。',
      },
    ],
  });
}
