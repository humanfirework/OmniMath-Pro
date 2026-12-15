/**
 * OmniMath Kernel — 诊断
 *
 * 错误码是稳定契约：UI 文案、AI 提示、测试断言都只依赖 code。
 * `E_*` = 错误，`W_*` = 警告，`I_*` = 信息。
 */

export type DiagnosticSeverity = 'info' | 'warning' | 'error';

export interface Diagnostic {
  /** 稳定错误码，例如 `E_PARSE` / `W_NON_FINITE_SAMPLES`。 */
  code: string;
  severity: DiagnosticSeverity;
  /** 面向用户的单句说明。 */
  message: string;
  /** 可选的修复建议。 */
  hint?: string;
  /** 源码区间（字符偏移），便于编辑器高亮。 */
  span?: { start: number; end: number };
}

export const DIAGNOSTIC_CODES = {
  parse: 'E_PARSE',
  emptyInput: 'E_EMPTY_INPUT',
  invalidInput: 'E_INVALID_INPUT',
  unsupported: 'E_UNSUPPORTED',
  nonFinite: 'E_NON_FINITE',
  timeout: 'E_TIMEOUT',
  cancelled: 'E_CANCELLED',
  tooLarge: 'E_TOO_LARGE',
  internal: 'E_INTERNAL',
  nonFiniteSamples: 'W_NON_FINITE_SAMPLES',
  emptySamples: 'W_EMPTY_SAMPLES',
  legacyFallback: 'I_LEGACY_FALLBACK',
} as const;

export function diag(
  code: string,
  severity: DiagnosticSeverity,
  message: string,
  extra?: Pick<Diagnostic, 'hint' | 'span'>,
): Diagnostic {
  return { code, severity, message, ...extra };
}

export function isErrorDiagnostic(d: Diagnostic): boolean {
  return d.severity === 'error';
}
