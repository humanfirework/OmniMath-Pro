/**
 * OmniMath Pro — Symbolic computation via Algebrite
 *
 * Wraps Algebrite (a pure-JS Computer Algebra System) to provide:
 *   • Symbolic indefinite integration  ( ∫ x^2 dx → x^3/3 + C )
 *   • Symbolic limits                  ( lim_{x→0} sin(x)/x → 1 )
 *   • Taylor series expansion          ( taylor(e^x, x, 5, 0) → ... )
 *
 * Algebrite is loaded via dynamic import() so its ~1MB bundle stays out
 * of the initial page load. Callers must await these functions.
 *
 * All functions return { latex, steps, expression } where:
 *   - latex:      LaTeX string ready for KaTeX rendering
 *   - steps:      human-readable derivation steps (LaTeX strings)
 *   - expression: the raw Algebrite output (plain math notation)
 */

// 用 symbolicMath（mathjs 原生语义，log = 自然对数）：CAS(Algebrite) 的 `log`
// 就是自然对数，若用共享实例（log 被覆盖为 10 底）来采样，符号路径与数值路径
// 会对同一表达式给出不同函数 —— 独立性校验会因此误判。见 mathInstance.ts:163-172。
import { symbolicMath as math } from './mathInstance';
import type { MathNode } from 'mathjs';
import { formatNumber } from './latex';
import {
  extrapolatedLimit,
  adaptiveGaussLegendre,
  roundToSignificantDigits,
  type LimitApproach,
} from './numericAnalysis';
import {
  verifyAntiderivative,
  verifyDefiniteIntegral,
  verifyLimit,
  evaluateClosedForm,
  compileUnary,
  type VerificationReport,
} from './oracle';

/**
 * 结果的**可信度三态**（专业软件的核心约定）：
 *  - EXACT       通过符号计算得出（应尽量附独立验证）
 *  - NUMERIC     只有数值依据，**必须**同时给出 errorBound 与 significantDigits
 *  - UNEVALUATED 引擎未能求解，返回未求值形式与原因 —— 不伪装成答案
 *
 * `success` 保留为向后兼容的粗粒度标志（UI 现有分支依赖它）；新代码应读 `status`。
 */
/**
 * 三态定义的唯一来源在 `./types`（引擎的叶子类型文件），这里只做转发，
 * 保证 `symbolic` / `evaluator` / `provenance` / store / UI 引用的是同一份。
 */
export type { ComputationStatus } from './types';
import type { ComputationStatus } from './types';

export interface SymbolicResult {
  /** LaTeX-formatted result, suitable for KaTeX rendering. */
  latex: string;
  /** Human-readable derivation steps (each a LaTeX string). */
  steps: string[];
  /** Raw Algebrite output (plain math notation, no LaTeX). */
  expression: string;
  /** Whether the computation succeeded. */
  success: boolean;
  /** Error message if success === false. */
  error?: string;
  /** 可信度三态；缺省时由 success 推断（旧调用路径兼容）。 */
  status?: ComputationStatus;
  /** status === NUMERIC 时的误差上界估计。 */
  errorBound?: number;
  /**
   * 数值结果本体（`errorBound` / `significantDigits` 说的就是它）。
   * 提升为正式字段是为了让可信度在**一个地方**判定完整：
   * `provenanceFromSymbolic` 需要「值 vs 界」才能识别「与 0 不可分辨」，
   * 否则每个产出点都得各自记得带这个标志。
   */
  numerical?: number;
  /** 可信有效位数（0–12），由 errorBound 推出。 */
  significantDigits?: number;
  /** 实际使用的方法说明，用于步骤展示与审计。 */
  method?: string;
  /**
   * 稳定的机器可读消息标识（MATLAB msgID 风格），供调用方分支处理；
   * 人类文案仍走中文 `error`/`steps`，两者互不替代。
   */
  messageCode?: string;
  /**
   * 独立性校验报告（学术风格的核心）：结论由**与被测引擎不同源**的途径复核。
   * `status === 'EXACT'` 蕴含 `verification?.passed === true`。
   */
  verification?: VerificationReport;
  /**
   * 结论成立所需的条件 / 已知局限（对齐 Wolfram 函数页的 Details 与
   * Possible Issues 分节）。无条件时省略。
   */
  conditions?: string[];
}

/* ------------------------------------------------------------------ */
/*  Algebrite loader (singleton, dynamic import)                       */
/* ------------------------------------------------------------------ */

let algebritePromise: Promise<typeof import('algebrite')['default']> | null = null;

async function loadAlgebrite(): Promise<typeof import('algebrite')['default']> {
  if (!algebritePromise) {
    algebritePromise = import('algebrite').then((m) => m.default);
  }
  return algebritePromise;
}

/* ------------------------------------------------------------------ */
/*  Public API                                                         */
/* ------------------------------------------------------------------ */

/**
 * Compute the indefinite integral (antiderivative) of `expr` w.r.t. `varName`.
 * Example: symbolicIntegrate('x^2', 'x') → { latex: '\\frac{x^{3}}{3}', ... }
 */
export async function symbolicIntegrate(
  expr: string,
  varName: string,
  opts: { derivationHints?: boolean } = {},
): Promise<SymbolicResult> {
  try {
    const Algebrite = await loadAlgebrite();
    const normalized = normalizeExpression(expr);
    const expression = Algebrite.run(`integral(${normalized}, ${varName})`);
    const latex = Algebrite.run(`printlatex(integral(${normalized}, ${varName}))`);

    if (algebriteFailed(expression)) {
      return fail(
        '未求得初等闭式原函数（引擎未返回可求值结果）。可改用定积分获取数值结果，或以未求值形式 \\int ' +
          toMathLatex(normalized) + ` \\, d${varName}` + ' 记录。',
        'OMNI-INTEG-NOCLOSEFORM',
      );
    }

    // ── 独立性校验：微积分基本定理（数值，途径与 CAS 不同源）──────────────
    const verification = verifyAntiderivative(expression, normalized, varName);
    if (!verification.passed) {
      // 闭式解与导数不自洽 —— 学术软件必须拒绝把它当结论呈现。
      return {
        ...fail(
          `候选原函数未通过独立性校验：${verification.reason ?? '残差超差'}。` +
            `引擎给出的 ${expression} 不作为结论。`,
          'OMNI-INTEG-VERIFY-FAILED',
        ),
        verification,
      };
    }

    const steps = [
      `\\int ${toMathLatex(normalized)} \\, d${varName}`,
      `= ${latex || latexExpr(expression)} + C`,
      `\\text{方法：Algebrite 符号积分}$\\text{；常数项并入 } C$`,
      `\\text{独立性校验（微积分基本定理）：通过 —— 最大相对残差 } ${verification.maxResidual.toExponential(2)}$` +
        `\\text{，样本 } ${verification.checkedPoints} \\text{ 个区间}$`,
    ];
    if (opts.derivationHints) steps.push(...integrationHints(expr, varName));

    return {
      latex: latex || expression,
      expression,
      status: 'EXACT',
      verification,
      conditions: [
        '结果在实数域上、被积函数的连续区间内成立；跨奇点的原函数可能需分段表示。',
        '不定积分含任意常数 C。',
      ],
      method: 'Algebrite integral() + FTC 数值复核',
      steps,
      success: true,
    };
  } catch (err) {
    return fail(`符号积分失败：${(err as Error).message}`, 'OMNI-INTEG-ERROR');
  }
}

/**
 * Compute the definite integral of `expr` w.r.t. `varName` from `a` to `b`.
 * Returns both the symbolic form and its numerical evaluation.
 */
export async function symbolicDefiniteIntegral(
  expr: string,
  varName: string,
  a: number,
  b: number,
): Promise<SymbolicResult & { numerical?: number }> {
  try {
    const Algebrite = await loadAlgebrite();
    const normalized = normalizeExpression(expr);
    const expression = Algebrite.run(`defint(${normalized}, ${varName}, ${a}, ${b})`);
    const latex = Algebrite.run(`printlatex(defint(${normalized}, ${varName}, ${a}, ${b}))`);

    // Algebrite 未给出闭式结果 → Simpson 数值回退（Task 4.3）
    if (algebriteFailed(expression)) {
      return numericIntegralFallback(expr, varName, a, b, toMathLatex(normalized));
    }

    // 优先由闭式结果自行求值（double 全精度）。不用 Algebrite 的 float()：
    // 它只给 6 位有效数字，会让正确闭式在 1e-7 容差下被独立校验误判。
    const exactValue = evaluateClosedForm(expression);
    let numerical: number | undefined = exactValue ?? undefined;
    /**
     * 数值是从哪来的，决定独立性校验能用多严的容差。
     * CAS 的 `float()` 实测只给 6 位有效数字（`float(defint(exp(-x^2),x,0,1))`
     * → `0.746824...`，相对误差 1.78e-7），拿 1e-7 去比它，等于**必然**判一个
     * 正确闭式不一致。所以：来源精度不够时不降低标准，而是不做这条断言。
     */
    let numericFromFloat = false;
    if (numerical === undefined) {
      try {
        const numStr = Algebrite.run(`float(defint(${normalized}, ${varName}, ${a}, ${b}))`);
        const parsed = parseFloat(numStr);
        if (!Number.isNaN(parsed)) {
          numerical = parsed;
          numericFromFloat = true;
        }
      } catch {
        // 两条求值途径都失败：交由下面的校验分支处理
      }
    }

    // ── 独立性校验：闭式数值 vs 自适应求积（不同源）────────────────────
    const verification =
      numerical !== undefined
        ? verifyDefiniteIntegral(numerical, normalized, varName, a, b, {
            tol: numericFromFloat ? 1e-5 : 1e-7,
          })
        : undefined;

    if (verification && !verification.passed) {
      // CAS 的定积分数值与独立求积不符：不采信，退回数值途径并说明。
      const numericResult = numericIntegralFallback(expr, varName, a, b, toMathLatex(normalized));
      return {
        ...numericResult,
        verification,
        messageCode: 'OMNI-DEFINT-VERIFY-FAILED',
        // 闭式是**存在**的，只是没通过复核 —— 不能让步骤文本说成「无初等闭式解」。
        steps: [
          `\\text{CAS 闭式 } ${toMathLatex(expression)} \\text{ 未通过独立复核，改以数值结果为准}`,
          ...numericResult.steps,
        ],
        conditions: [
          `引擎闭式结果（${numerical}）与独立求积不一致（相对偏差 ${verification.maxResidual.toExponential(2)}），已以数值结果为准。`,
        ],
      };
    }

    const steps = [
      `\\int_{${a}}^{${b}} ${toMathLatex(normalized)} \\, d${varName}`,
      `= ${latex || toMathLatex(expression)}`,
      ...(numerical !== undefined ? [`\\approx ${numerical}`] : []),
    ];
    if (verification) {
      steps.push(
        `\\text{独立性校验：闭式数值 vs 自适应高斯-勒让德求积，相对偏差 } ${verification.maxResidual.toExponential(2)}$` +
          `\\text{（容差 } ${verification.tolerance.toExponential(0)}\\text{，通过）}$`,
      );
    }

    return {
      latex: latex || expression,
      expression,
      numerical,
      status: verification ? 'EXACT' : 'NUMERIC',
      verification,
      method: 'Algebrite defint()' + (verification ? ' + 独立求积复核' : ''),
      steps,
      // 数值只有 6 位时必须说清楚：徽章会显示 EXACT（闭式确实是闭式），
      // 但屏幕上那个小数不是全精度的。
      conditions: numericFromFloat
        ? [
            '闭式含本引擎无法求值的函数，数值取自 CAS 的 6 位 float()，仅供参考；独立性校验容差相应放宽至 1e-5',
          ]
        : undefined,
      success: true,
    };
  } catch {
    // 符号路径抛错 → Simpson 数值回退
    return numericIntegralFallback(expr, varName, a, b, undefined);
  }
}

/**
 * Compute the limit of `expr` as `varName` approaches `point`.
 *
 * IMPORTANT: Algebrite's `limit()` is effectively a no-op in this version —
 * it echoes back the unevaluated call string (e.g. `limit(sin(x)/x,x,0)`)
 * for EVERY input. We therefore detect that echo and fall back to a robust
 * numeric limit. A small numeric approximation is returned when possible.
 */
export async function symbolicLimit(
  expr: string,
  varName: string,
  point: number | string,
): Promise<SymbolicResult & { numerical?: number }> {
  try {
    const Algebrite = await loadAlgebrite();
    const normalized = normalizeExpression(expr);
    const pt = typeof point === 'number' ? point.toString() : point;
    const expression = Algebrite.run(`limit(${normalized}, ${varName}, ${pt})`);

    // Algebrite's limit echoes the call back un-evaluated → use numeric.
    if (algebriteFailed(expression) || isUnevaluatedLimit(expression, normalized, varName)) {
      return numericLimitFallback(expr, varName, point);
    }

    const latex = Algebrite.run(`printlatex(limit(${normalized}, ${varName}, ${pt}))`);

    let numerical: number | undefined;
    try {
      const numStr = Algebrite.run(`float(limit(${normalized}, ${varName}, ${pt}))`);
      const parsed = parseFloat(numStr);
      if (!Number.isNaN(parsed)) numerical = parsed;
    } catch {
      // ignore
    }

    return {
      latex: latex || expression,
      expression,
      numerical,
      steps: [
        `\\lim_{${varName} \\to ${pt}} ${toMathLatex(normalized)}`,
        `= ${latex || toMathLatex(expression)}`,
      ],
      success: true,
    };
  } catch (err) {
    // 符号路径抛错 → 数值极限回退
    return numericLimitFallback(expr, varName, point);
  }
}

/**
 * Compute the Taylor series expansion of `expr` w.r.t. `varName` around `point`
 * up to order `order`.
 */
export async function symbolicSeries(
  expr: string,
  varName: string,
  order: number,
  point: number = 0,
): Promise<SymbolicResult> {
  try {
    const Algebrite = await loadAlgebrite();
    const normalized = normalizeExpression(expr);
    const expression = Algebrite.run(`taylor(${normalized}, ${varName}, ${order}, ${point})`);
    const latex = Algebrite.run(`printlatex(taylor(${normalized}, ${varName}, ${order}, ${point}))`);

    if (algebriteFailed(expression)) {
      return fail('Algebrite could not compute the Taylor series.');
    }

    return {
      latex: latex || expression,
      expression,
      steps: [
        `\\text{Taylor 级数展开 } ${latexExpr(normalized)} \\text{ 在 } ${varName} = ${point} \\text{ 处，阶数 } ${order}`,
        `= ${latex || latexExpr(expression)}`,
      ],
      success: true,
    };
  } catch (err) {
    return fail(`Taylor 展开失败：${(err as Error).message}`);
  }
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

/**
 * 积分启发式提示（Task 4.3）：识别常见被积结构，输出对应的积分方法
 * 说明步骤（换元 / 分部 / 幂函数 / 基本公式）。仅作教学提示，不参与
 * 实际计算（计算由 Algebrite 完成）。
 */
function integrationHints(expr: string, varName: string): string[] {
  const hints: string[] = [];
  const e = expr.toLowerCase().replace(/\s+/g, '');
  const v = varName.toLowerCase();

  // 幂函数：x^n
  if (new RegExp(`^${v}\\^-?\\d+$`).test(e) || e === v) {
    hints.push(
      `\\text{幂函数积分：} \\int ${v}^{n} \\, d${v} = \\frac{${v}^{n+1}}{n+1} + C \\; (n \\neq -1)`,
    );
    return hints;
  }
  // 1/x
  if (e === `1/${v}` || e === `(${v})^(-1)` || e === `${v}^(-1)`) {
    hints.push(`\\text{对数积分：} \\int \\frac{1}{${v}} \\, d${v} = \\ln |${v}| + C`);
    return hints;
  }
  // 多项式
  if (/^[0-9a-z+\-*/^()]*$/.test(e) && e.includes(v) && !e.includes('(')) {
    hints.push(`\\text{逐项积分（和差法则）：} \\int (u \\pm v) \\, d${v} = \\int u \\, d${v} \\pm \\int v \\, d${v}`);
    return hints;
  }
  // 分部积分候选：x·(e^x|sin|cos|ln)
  const byPartsPatterns = [
    new RegExp(`${v}\\s*\\*\\s*(?:exp|e\\^|sin|cos|log|ln)\\s*\\(`),
    new RegExp(`(?:exp|e\\^|sin|cos|log|ln)\\s*\\([^)]*\\)\\s*\\*\\s*${v}\\b`),
  ];
  if (byPartsPatterns.some((re) => re.test(e))) {
    hints.push(
      `\\text{分部积分提示：} \\int u \\, dv = u v - \\int v \\, du \\text{（选 } u \\text{ 为易求导因子）}`,
    );
    return hints;
  }
  // 线性内层复合 → 换元：f(ax+b)
  const innerLinear = new RegExp(
    `(?:sin|cos|tan|exp|e\\^|log|ln|sqrt)\\s*\\(\\s*-?\\d*\\.?\\d*\\s*\\*?\\s*${v}\\s*[+\\-)]`,
  ).test(e) || new RegExp(`\\(\\s*-?\\d*\\.?\\d*\\s*\\*?\\s*${v}\\s*[+\\-][^)]*\\)\\s*\\^`).test(e);
  if (innerLinear) {
    hints.push(
      `\\text{换元提示：} u = a${v} + b，\\; \\int f(a${v}+b) \\, d${v} = \\frac{1}{a} F(a${v}+b) + C`,
    );
    return hints;
  }
  // f·f' 结构（如 sin(x)·cos(x)）
  if (/(sin|cos|tan|exp|log|ln)\s*\([^)]*\)\s*\*\s*(sin|cos|tan|exp|log|ln)\s*\(/.test(e)) {
    hints.push(`\\text{换元提示：} \\int f(${v}) \\cdot f'(${v}) \\, d${v} = \\frac{1}{2} f(${v})^2 + C`);
    return hints;
  }
  // 基本初等函数
  const basicMap: [RegExp, string][] = [
    [new RegExp(`^sin\\(${v}\\)$`), `\\text{基本公式：} \\int \\sin ${v} \\, d${v} = -\\cos ${v} + C`],
    [new RegExp(`^cos\\(${v}\\)$`), `\\text{基本公式：} \\int \\cos ${v} \\, d${v} = \\sin ${v} + C`],
    [new RegExp(`^(?:exp\\(${v}\\)|e\\^${v}|e\\^\\(${v}\\))$`), `\\text{基本公式：} \\int e^{${v}} \\, d${v} = e^{${v}} + C`],
    [new RegExp(`^(?:log|ln)\\(${v}\\)$`), `\\text{分部积分：} \\int \\ln ${v} \\, d${v} = ${v} \\ln ${v} - ${v} + C`],
  ];
  for (const [re, hint] of basicMap) {
    if (re.test(e)) {
      hints.push(hint);
      return hints;
    }
  }
  return hints;
}

/**
 * 数值定积分回退：符号积分失败 / 无闭式解时使用。
 *
 * 旧实现是固定 n=1000 的复合 Simpson，有两个专业性问题：
 *   1. **端点不校验** —— ∫₀¹ sin(x)/x dx 中 f(0)=0/0=NaN 直接进入求和，
 *      整个结果静默变 NaN（仓库里 `symbolic.test.ts` 曾把该行为作为"疑似 bug"锁定）。
 *   2. **精度写死、无误差界** —— n=1000 对某些区间够、对某些远不够，且用户无从知道。
 *
 * 现在改用逐次加密的 8 点复合高斯-勒让德：节点全在子区间内部，可去奇点不污染结果；
 * 精度由数据自适应决定，并且**必须带误差界与可信位数**。
 */
function numericIntegralFallback(
  expr: string,
  varName: string,
  a: number,
  b: number,
  normalizedLatex?: string,
): SymbolicResult & { numerical?: number } {
  const display = normalizedLatex ?? latexExpr(expr);
  // 统一走 oracle.compileUnary：它先做函数名规范化（ln/arctan/π 等别名），
  // 再用自然对数实例求值，避免与 CAS 语义错配。
  // 数值采样必须与 CAS 使用同一份规范化：`ln(`→`log(`、`e^x`→`exp(x)` 只发生在
  // normalizeExpression 里（functionAliases 表不含 ln）。直接用用户原始串会让
  // 干净实例因未知函数 `ln` 整体求值失败，表现为"可求值点不足"这类假失败。
  const f = compileUnary(normalizeExpression(expr), varName);

  const r = adaptiveGaussLegendre(f, a, b);

  if (r.value === null || !Number.isFinite(r.value)) {
    return fail(
      `数值积分失败：${r.reason ?? '被积函数在区间内不可求值'}`,
      'OMNI-INTEG-NAN',
    );
  }

  const shown = formatNumber(roundToSignificantDigits(r.value, r.significantDigits));
  const steps = [
    `\\int_{${a}}^{${b}} ${display} \\, d${varName}`,
    `\\text{无初等闭式解，改用}${r.method}\\text{，面板 } ${r.panels}`,
    `\\approx ${shown}`,
  ];
  if (Number.isFinite(r.errorBound)) {
    steps.push(
      `\\text{误差界 } \\pm ${r.errorBound.toExponential(2)}\\text{，可信位数 } ${r.significantDigits}`,
    );
  }
  if (!r.converged) {
    steps.push(`\\text{注意：${r.reason ?? '未在预算内收敛'}}`);
  }

  return {
    latex: `\\approx ${shown}`,
    expression: String(roundToSignificantDigits(r.value, r.significantDigits)),
    numerical: r.value,
    status: 'NUMERIC',
    errorBound: Number.isFinite(r.errorBound) ? r.errorBound : undefined,
    significantDigits: r.significantDigits,
    method: r.method,
    messageCode: r.converged ? undefined : 'OMNI-INTEG-NOTCONVERGED',
    steps,
    success: true,
  };
}

/**
 * Normalize a mathjs-style expression for Algebrite consumption.
 * Algebrite syntax is mostly compatible but has some differences:
 *   - `e^x` should be `exp(x)` (Algebrite's exp function)
 *   - `ln(x)` should be `log(x)` (Algebrite's natural log is `log`)
 *   - `pi` is recognized natively
 */
function normalizeExpression(expr: string): string {
  let out = expr.trim();
  // Convert e^x → exp(x) when e is used as base
  out = out.replace(/\be\^(\([^)]+\)|[a-zA-Z0-9_]+)/g, 'exp($1)');
  // Convert ln( → log(
  out = out.replace(/\bln\(/g, 'log(');
  return out;
}

/**
 * Escape an expression string for safe inclusion in a LaTeX context.
 * This is a minimal escape — Algebrite's printlatex already produces
 * valid LaTeX, so this is only used when we fall back to displaying
 * the raw expression.
 */
function latexExpr(expr: string): string {
  // If it already looks like LaTeX (contains backslash), leave it alone.
  if (expr.includes('\\')) return expr;
  // Otherwise, wrap math characters in a math environment.
  return `\\text{${expr.replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}')}}`;
}

/**
 * Convert a plain mathjs-style expression string into display LaTeX.
 * This fixes the "乱码" (garbled) first-step in integral / limit output:
 * previously the code referenced an undefined `toMathLatex`, which threw
 * `toMathLatex is not defined` at runtime. We parse through the shared
 * mathjs instance so custom rendering (e.g. `exp(x)` → `e^{x}`) is applied
 * consistently with the rest of the app.
 */
function toMathLatex(expr: string): string {
  try {
    const node = math.parse(expr);
    return node.toTex({ implicit: 'hide' });
  } catch {
    return latexExpr(expr);
  }
}

/**
 * Detect whether an Algebrite limit result is an *unevaluated echo*.
 * When Algebrite cannot (or won't) evaluate a limit it returns the raw
 * call string, e.g. `limit(sin(x)/x,x,0)`. Such a string must never be
 * shown to the user as if it were the answer. A real numeric answer will
 * not contain a `limit(` token.
 */
function isUnevaluatedLimit(expression: string, normalized: string, varName: string): boolean {
  if (!expression) return false;
  // 结果仍含有 "limit(" 调用 → 未求值
  if (/\blimit\s*\(/.test(expression)) return true;
  // 结果与输入几乎相同（只是被原样返回）
  const normalizedCompact = normalized.replace(/\s+/g, '');
  const expressionCompact = expression.replace(/\s+/g, '');
  if (expressionCompact.includes(normalizedCompact) && expressionCompact.includes(varName)) {
    return true;
  }
  return false;
}

/**
 * Robust numeric limit fallback (Algebrite can't compute limits here).
 * Samples the expression near `point` (or at large magnitudes for ±∞)
 * and reports the value when left/right converge. Returns a failed result
 * when the (two-sided) limit does not exist.
 */
function numericLimitFallback(
  expr: string,
  varName: string,
  point: number | string,
): SymbolicResult & { numerical?: number } {
  // 数值采样必须与 CAS 使用同一份规范化：`ln(`→`log(`、`e^x`→`exp(x)` 只发生在
  // normalizeExpression 里（functionAliases 表不含 ln）。直接用用户原始串会让
  // 干净实例因未知函数 `ln` 整体求值失败，表现为"可求值点不足"这类假失败。
  const f = compileUnary(normalizeExpression(expr), varName);

  // 解析逼近点：支持 数字 / 'inf' | '-inf' | '∞' / '0+' | '0-'（单侧极限）
  const raw = String(point).trim();
  let target: number;
  let approach: LimitApproach;
  const infMatch = /^([-+]?)\s*(?:inf|infinity|∞)$/i.exec(raw);
  const sideMatch = /^([-+]?\d*\.?\d+)\s*([+-])$/.exec(raw);
  const pointLabelLatex: string = (() => {
    if (infMatch) return infMatch[1] === '-' ? '-\\infty' : '\\infty';
    if (sideMatch) return `${sideMatch[1]}${sideMatch[2]}`;
    return raw;
  })();

  if (infMatch) {
    target = infMatch[1] === '-' ? -Infinity : Infinity;
    approach = infMatch[1] === '-' ? '-infinity' : 'infinity';
  } else if (sideMatch) {
    target = Number(sideMatch[1]);
    approach = sideMatch[2] === '+' ? 'right' : 'left';
  } else {
    target = Number(raw);
    if (!Number.isFinite(target)) {
      return fail(`数值极限失败：无法理解的逼近点 "${raw}"`, 'OMNI-LIMIT-BAD-POINT');
    }
    approach = 'two-sided';
  }

  const r = extrapolatedLimit(f, target, approach);
  const display = toMathLatex(expr);

  /**
   * 「极限不存在」是一个**答案**，不是失败。必须与"算不出来"分开呈现，
   * 否则用户看到红色报错会以为是自己语法写错了。
   *
   * 这里也是 §19 那条纪律的落点：过去 `lim_{x→0} 1/x` 会输出「0」（左右两侧
   * 取中点的产物），把一个不存在的极限伪装成存在。现在由
   * `extrapolatedLimit` 保证 `exists === 'no'` 时不再给出数值。
   */
  if (r.exists === 'no') {
    const diverging = r.trend === 'growing';
    const sides = r.sides;
    /**
     * 发散型的 DNE **不能报左右数值**：Aitken 对几何发散序列给出的是 0，
     * 写出来会变成「左 0，右 0 ⇒ 不存在」这种自相矛盾的说明。
     * 这里要说的是幅值本身随逼近增长。
     */
    const why = diverging
      ? '\\text{采样幅值沿逼近方向增长：该点趋于无穷}'
      : sides && sides.left !== null && sides.right !== null
      ? `\\text{左 } ${sides.left.toPrecision(4)}\\text{，右 } ${sides.right.toPrecision(4)}`
      : '\\text{两侧采样不收敛到同一值}';
    return {
      latex: `\\lim_{${varName} \\to ${pointLabelLatex}} ${display} = \\text{DNE}`,
      expression: 'does not exist',
      status: 'NUMERIC',
      significantDigits: 0,
      errorBound: undefined,
      method: r.method,
      messageCode: diverging
        ? 'OMNI-LIMIT-DNE-DIVERGENCE'
        : r.oscillatory
          ? 'OMNI-LIMIT-DNE-OSCILLATION'
          : 'OMNI-LIMIT-DNE-SIDES',
      conditions: [r.reason ?? '双侧极限不存在。'],
      steps: [
        `\\lim_{${varName} \\to ${pointLabelLatex}} ${display}`,
        `\\text{不存在（DNE）：}${why}`,
        `\\text{方法：}${r.method}`,
      ],
      success: true,
    };
  }

  if (r.value === null) {
    return fail(
      `极限无法判定：${r.reason ?? '函数在逼近路径上不可求值'}`,
      'OMNI-LIMIT-UNDECIDABLE',
    );
  }

  // ── 独立性校验：换一组采样参数（base/ratio/steps 均不同）复算 ──────────
  // 判据分两档，这是学术软件应有的区分：
  //  · 复算自身不收敛（如 sin(1/x) 的振荡）或与之矛盾到超出量级 → **否决**；
  //  · 仅差异落在已披露的不确定度尺度内 → 通过，但作为**精度注记**如实呈现。
  const verification = verifyLimit(r.value, normalizeExpression(expr), varName, target, approach, {
    claimedBound: r.errorBound,
  });
  /**
   * 否决门槛：**至少在一个有效数字上一致**（1e-2 相对尺度）。
   *
   * 为什么不是更严的数：对数慢收敛的问题（如 lim_{x→0⁺} x·ln x = 0）
   * 任何有限阶外推都无法可靠定位，两种采样配置差到 1e-2 量级是**真实的不确定度**，
   * 不是矛盾。把它当矛盾否决会误杀正确答案；把它当无此事则虚报精度。
   * 正确处置是：放行但在结果里如实给出误差界与位数（`significantDigits` 会很小），
   * 而"复算自身不收敛"（振荡型，如 sin(1/x)）与"量级都对不上"仍一律否决。
   */
  const residualTolerable =
    verification.maxResidual <= 1e-2 * Math.max(1, Math.abs(r.value));
  if (!verification.passed && !residualTolerable) {
    return {
      ...fail(
        `极限未通过独立复算：${verification.reason ?? '两次外推不一致'}`,
        'OMNI-LIMIT-VERIFY-FAILED',
      ),
      verification,
    };
  }

  const shown = formatNumber(roundToSignificantDigits(r.value, r.significantDigits));
  const steps = [
    `\\lim_{${varName} \\to ${pointLabelLatex}} ${display}`,
    `\\approx ${shown}`,
    `\\text{方法：}${r.method}`,
  ];
  if (Number.isFinite(r.errorBound)) {
    steps.push(
      `\\text{误差界 } \\pm ${r.errorBound.toExponential(2)}\\text{；可信位数 } ${r.significantDigits}`,
    );
  }
  steps.push(
    verification.passed
      ? `\\text{独立性校验：换参数复算一致，相对偏差 } ${verification.maxResidual.toExponential(2)}\\text{（通过）}`
      : `\\text{独立性校验：复算偏差 } ${verification.maxResidual.toExponential(2)}$` +
        `\\text{，落在披露的不确定度内而放行 —— 有效位数按 } ${r.significantDigits} \\text{ 位理解}`,
  );
  if (!r.converged) {
    steps.push(`\\text{注：${r.reason ?? '未达到请求精度'}}`);
  }

  return {
    latex: `\\lim_{${varName} \\to ${pointLabelLatex}} ${display} \\approx ${shown}`,
    expression: String(roundToSignificantDigits(r.value, r.significantDigits)),
    numerical: r.value,
    status: 'NUMERIC',
    errorBound: Number.isFinite(r.errorBound) ? r.errorBound : undefined,
    significantDigits: r.significantDigits,
    method: r.method,
    verification,
    conditions: [
      '数值极限：结论由有限步长外推得出，非解析证明；',
      '在指定逼近方向与实数域内成立。',
      ...(r.exists === 'one-sided'
        ? [r.reason ?? '仅单侧可求值：双侧极限按定义不成立，本结果只代表单侧。']
        : []),
    ],
    messageCode:
      r.exists === 'one-sided'
        ? 'OMNI-LIMIT-ONE-SIDED'
        : r.converged
          ? undefined
          : 'OMNI-LIMIT-NOTCONVERGED',
    steps,
    success: true,
  };
}

function fail(message: string, messageCode?: string): SymbolicResult {
  return {
    latex: '',
    expression: '',
    steps: [],
    success: false,
    error: message,
    status: 'UNEVALUATED',
    messageCode,
  };
}

/**
 * 检测 Algebrite 输出是否表示计算失败。
 *
 * Algebrite 的失败形态至少有五种，全部都要挡住 —— 否则错误文案会被当作答案展示：
 *   1. 空串 / 'nil'
 *   2. 以 "Stop:" 开头的错误文本。**它可能出现在多行输出的第二行**，
 *      如 "integral(x +, ?  x)\nStop: syntax error"；旧实现只测首行因此漏检。
 *   3. "could not find a solution" 之类的求解失败措辞
 *   4. "Unsupported function xxx" / "Unknown function"。旧实现完全不认，
 *      于是 ∫atan(x)dx 会把 "Unsupported function atan" 以 success:true 返回给用户。
 *   5. 未求值回显：结果里仍含本次调用的函数头（见 isUnevaluatedCall）。
 */
function algebriteFailed(s: string | null | undefined, callHead?: string): boolean {
  if (!s) return true;
  const t = s.trim();
  if (t === '' || t === 'nil') return true;
  // 逐行扫描：Algebrite 常把错误放在后续行
  for (const line of t.split('\n')) {
    const l = line.trim();
    if (/^stop:/i.test(l)) return true;
    if (/^\?\s/.test(l)) return true; // 形如 "?  x" 的未解析残迹
  }
  if (/could not find a solution/i.test(t)) return true;
  if (/unsupported function/i.test(t)) return true;
  if (/unknown (function|symbol)/i.test(t)) return true;
  if (/syntax error/i.test(t)) return true;
  if (callHead && isUnevaluatedCall(t, callHead)) return true;
  return false;
}

/** 结果是否仍是"未求值回显"（输出里还包着原调用的函数头）。 */
function isUnevaluatedCall(expression: string, callHead: string): boolean {
  return new RegExp(`\\b${callHead}\\s*\\(`, 'i').test(expression);
}
