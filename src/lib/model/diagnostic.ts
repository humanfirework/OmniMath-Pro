/**
 * OmniMath Pro — 诊断（Diagnostic）
 *
 * 一次运行里「哪一行、因为什么、没做成什么」的结构化描述。
 *
 * 与 `error: string` 的区别：
 *   - 带 `span` → 可以点击跳转到源码行；
 *   - 带 `code` → 可以按类别处理、统计、做测试（见 diagnostic.test.ts）；
 *   - 带 `messageKey` + `params` → 走 i18n，不把中文焊死在引擎层。
 */

import type { DiagnosticId, SourceSpan } from './ids';

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

/** 诊断发生的阶段。用于在 UI 上分组，也用于定位是编译器还是执行器的问题。 */
export type DiagnosticStage = 'compile' | 'evaluate' | 'figure';

/**
 * 错误码表。
 *
 * 1xxx = 编译期（还没执行用户代码）
 * 2xxx = 执行期（引擎返回失败）
 * 3xxx = 图元（执行成功但没有可绘制结果）
 * 5xxx = 兜底（任何「静默降级」都必须报这一条）
 */
export const DIAGNOSTIC_CODE = {
  parseError: 'OM1001',
  ambiguousLine: 'OM1002',
  badParamDirective: 'OM1003',

  evalError: 'OM2001',
  undefinedVariable: 'OM2002',

  figureNotProduced: 'OM3001',
  engineFallback: 'OM5001',
} as const;

export type DiagnosticCode = (typeof DIAGNOSTIC_CODE)[keyof typeof DIAGNOSTIC_CODE];

export interface Diagnostic {
  id: DiagnosticId;
  code: DiagnosticCode;
  severity: DiagnosticSeverity;
  stage: DiagnosticStage;
  /** i18n key（不拼接中文，见 `src/lib/i18n`）。 */
  messageKey: string;
  /** `tf()` 插值参数。 */
  params: Record<string, string | number>;
  span: SourceSpan;
  /** 可选的下一步建议（同样是 i18n key）。 */
  hintKey?: string;
}

/** 构造诊断 id。同一位置同一 code 视为同一条，避免列表里重复。 */
export function diagnosticIdOf(code: DiagnosticCode, span: Pick<SourceSpan, 'docId' | 'startLine'>): DiagnosticId {
  return `${span.docId}:${span.startLine}:${code}`;
}
