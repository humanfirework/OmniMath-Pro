/**
 * OmniMath Pro — 执行层
 *
 * `runCompiled` 是脚本 → 结果 的唯一入口。它做四件事：
 *   1. 按编译出的块顺序求值（`---` 重置作用域）；
 *   2. 把引擎的 `EvalResult` 原样保留（含 provenance）；
 *   3. 把失败翻译成带行号的 `Diagnostic`，而不是让调用方自己猜；
 *   4. 对**显式**绘图命令检查「说好要画，却什么都没产生」。
 *
 * 它不碰任何 React / store —— 调用方拿到 `RunOutput` 后自行更新 UI，
 * 这样运行时可以整体挪进 Worker 而不改这里。
 */

import { evaluateExpressionAsync, resetScope, type EvalResult, type InputMode } from '@/lib/engine';
import type { CompiledDocument, CompiledLine } from './compile';
import { DIAGNOSTIC_CODE, diagnosticIdOf, type Diagnostic } from './diagnostic';

export interface LineOutcome {
  line: CompiledLine;
  result: EvalResult;
  diagnostic: Diagnostic | null;
}

export interface RunOutput {
  outcomes: LineOutcome[];
  diagnostics: Diagnostic[];
  /** 遇到 `---` 的行号（1-based）；调用方据此清理变量面板。 */
  sectionStarts: number[];
}

export interface RunOptions {
  mode: InputMode;
  /** 每一行求值完成后的回调（用于流式渲染进度）。 */
  onLine?: (outcome: LineOutcome) => void;
}

/** 引擎的错误信息里含这些片段时，归因为「变量未定义」。 */
function isUndefinedVariable(message: string | undefined): boolean {
  if (!message) return false;
  return /undefined symbol|is not defined|not defined|unknown symbol/i.test(message);
}

/**
 * 执行编译后的文档。
 *
 * 顺序执行、遇错继续（与 MATLAB 脚本一致）：一行失败不应该让后面的行
 * 全部不执行 —— 但要留下诊断，而不是静默跳过。
 */
export async function runCompiled(
  compiled: CompiledDocument,
  opts: RunOptions,
): Promise<RunOutput> {
  const outcomes: LineOutcome[] = [];
  const diagnostics: Diagnostic[] = [];
  const sectionStarts: number[] = [];

  for (const line of compiled.lines) {
    const intent = line.classification.intent;

    if (intent === 'section') {
      resetScope();
      sectionStarts.push(line.span.startLine);
      continue;
    }
    // 注释、空行、参数指令都不执行（参数由 paramStore 注入 scope）。
    if (intent === 'comment' || intent === 'param') continue;

    const text = line.raw.trim();
    if (!text) continue;

    const result = await evaluateExpressionAsync(text, opts.mode);

    let diagnostic: Diagnostic | null = null;
    if (!result.success) {
      const undefinedVar = isUndefinedVariable(result.error);
      diagnostic = {
        id: diagnosticIdOf(
          undefinedVar ? DIAGNOSTIC_CODE.undefinedVariable : DIAGNOSTIC_CODE.evalError,
          line.span,
        ),
        code: undefinedVar ? DIAGNOSTIC_CODE.undefinedVariable : DIAGNOSTIC_CODE.evalError,
        severity: 'error',
        stage: 'evaluate',
        messageKey: undefinedVar ? 'diagUndefinedVariable' : 'diagEvalError',
        params: { detail: result.error ?? '' },
        span: line.span,
      };
    } else if (intent === 'figure' && line.classification.inferred === false && !result.plotExpression) {
      // 只对**显式**命令报警：声明式推断（`y = …`）的语义由引擎决定，
      // 在这里报警会误伤合法的赋值语句。
      diagnostic = {
        id: diagnosticIdOf(DIAGNOSTIC_CODE.figureNotProduced, line.span),
        code: DIAGNOSTIC_CODE.figureNotProduced,
        severity: 'warning',
        stage: 'figure',
        messageKey: 'diagFigureNotProduced',
        params: {},
        span: line.span,
        hintKey: 'diagFigureNotProducedHint',
      };
    }

    if (diagnostic) diagnostics.push(diagnostic);
    const outcome: LineOutcome = { line, result, diagnostic };
    outcomes.push(outcome);
    opts.onLine?.(outcome);
  }

  return { outcomes, diagnostics, sectionStarts };
}
