/**
 * OmniMath Pro — 编译层
 *
 * 把一段脚本文本变成「带源码位置的代码块列表 + 静态诊断」。
 *
 * 关键约束：编译**不执行用户代码**。所以输入时的检查（未来的实时 lint）
 * 不会污染运行作用域，而运行时的失败也不会被误当成语法错误。
 */

import { math } from '@/lib/engine';
import { normalizeSymbols } from '@/lib/engine/symbols';
import { preprocessForMode } from '@/lib/engine/parser';
import type { InputMode } from '@/lib/engine';
import { classifyLine, type Classification, type ParamDecl } from './classify';
import { DIAGNOSTIC_CODE, diagnosticIdOf, type Diagnostic } from './diagnostic';
import { makeBlockId, type DocId, type SourceSpan } from './ids';

export interface CompiledLine {
  /** 0-based 行序号。 */
  index: number;
  span: SourceSpan;
  /** 原始行（不含换行，保留缩进）。 */
  raw: string;
  classification: Classification;
}

export interface CompiledDocument {
  docId: DocId;
  /** 参与执行的块（注释与空行也在内，便于定位；执行时会跳过）。 */
  lines: CompiledLine[];
  /** `#@param` 声明的参数。 */
  params: ParamDecl[];
  /** 静态诊断：目前只有语法错误。 */
  diagnostics: Diagnostic[];
}

export interface CompileOptions {
  docId?: DocId;
  mode: InputMode;
  /** 裸表达式是否自动成图（默认 true，与引擎的 simple 模式一致）。 */
  autoPlot?: boolean;
}

/**
 * 引擎的「动词」允许把**等式**当作参数（`solve(x^2 = 4, x)`、
 * `plot(x^2 = 4)`）。mathjs 的 parser 不接受括号内的 `=`，所以这类行
 * 必须交给求值器判定 —— 静态检查直接跳过，否则会产出假报错。
 */
function hasEquationArgument(text: string): boolean {
  return /^\s*[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*=[^=]/.test(text);
}

/** 判断一行是否能被 mathjs 解析（与引擎用完全相同的预处理链）。 */
function parseFailure(text: string, mode: InputMode): string | null {
  try {
    const normalized = preprocessForMode(normalizeSymbols(text), mode);
    if (!normalized.trim()) return null;
    math.parse(normalized);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * 编译一段脚本。
 *
 * 行号 / 列号 / 绝对偏移都在这里算一次，之后所有图形和诊断都复用它 ——
 * 这是「点击诊断跳到第 N 行」能成立的前提。
 */
export function compileDocument(source: string, opts: CompileOptions): CompiledDocument {
  const docId = opts.docId ?? 'scratch';
  const autoPlot = opts.autoPlot !== false;

  const lines: CompiledLine[] = [];
  const params: ParamDecl[] = [];
  const diagnostics: Diagnostic[] = [];

  const rawLines = source.split('\n');
  let offset = 0;

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const span: SourceSpan = {
      docId,
      blockId: makeBlockId(docId, i),
      startLine: i + 1,
      endLine: i + 1,
      startCol: 1,
      endCol: raw.length + 1,
      from: offset,
      to: offset + raw.length,
    };

    const classification = classifyLine(raw, span, { autoPlot });
    lines.push({ index: i, span, raw, classification });

    if (classification.intent === 'param') {
      params.push(...classification.params);
    }

    // 只对真正会被求值的行做语法检查；`---` / 注释 / 参数指令不经过 mathjs。
    if (
      (classification.intent === 'statement' || classification.intent === 'figure') &&
      !hasEquationArgument(raw.trim())
    ) {
      const detail = parseFailure(raw.trim(), opts.mode);
      if (detail) {
        diagnostics.push({
          id: diagnosticIdOf(DIAGNOSTIC_CODE.parseError, span),
          code: DIAGNOSTIC_CODE.parseError,
          severity: 'error',
          stage: 'compile',
          messageKey: 'diagParseError',
          params: { detail },
          span,
        });
      }
    }

    offset += raw.length + 1;
  }

  return { docId, lines, params, diagnostics };
}
