/**
 * OmniMath Pro — Main calculation engine
 *
 * Public surface (see index.ts):
 *   - evaluateExpression(input, mode)   — the entry point used by the UI
 *   - getScope(), resetScope(), setScopeVar(name, value)
 *   - (re-exports the LaTeX / parser / symbol helpers)
 *
 * Responsibilities:
 *   1. Configure a single mathjs instance (override log → base-10 default,
 *      add ln / lg / arctan / arcsin / arccos / taylor / limit / integrate /
 *      solve aliases).
 *   2. Evaluate against the shared app-wide scope (variables, matrices,
 *      user functions) from `./mathInstance`.
 *   3. Detect input type and dispatch: assignment / plot / polar /
 *      solve / calculus / matrix / plain scalar / auto-plot.
 *   4. Wrap results in an `EvalResult` envelope with LaTeX for KaTeX.
 *
 * Critical correctness notes:
 *   - Matrix / Array detection runs BEFORE BigNumber / scalar formatting.
 *   - Errors return `{ success: false, type: 'error' }` with a friendly
 *     message + optional hint, never throw to the caller.
 */

import type {
  EvalResult,
  InputMode,
  Scope,
  PlotType,
  CalcType,
} from './types';
import {
  DEFAULT_CARTESIAN_RANGE,
  DEFAULT_POLAR_RANGE,
  DEFAULT_SURFACE_RANGE,
} from './types';
import { normalizeSymbols } from './symbols';
import { preprocessForMode } from './parser';
import { differentiateWithSteps } from './derivativeSteps';
import {
  inputToLatex,
  resultToLatex,
  formatNumber,
} from './latex';
/**
 * 极限只允许有一套算法。同步入口（状态栏快速计算、全局计算条）原先自带一份
 * `[1e-3,1e-5,1e-7,1e-9]` 四点平均的实现，与异步入口（编辑器）用的外推法**结论不同**：
 * `limit(x*ln(x), x, 0)` 在编辑器里得到 ≈0（单侧、带误差界），在快速计算条里却
 * 得到「不存在」。同一输入在两个面板给不同答案，是专业软件最伤信任的一类 bug。
 */
import {
  adaptiveGaussLegendre,
  extrapolatedLimit,
  roundToSignificantDigits,
} from './numericAnalysis';
import { numericDerivative } from './oracle';
import { provenanceFromSymbolic } from './provenance';
import type { SymbolicResult } from './symbolic';

/**
 * 求导结果必须与**用户实际求值语义**下的数值导数复核。
 *
 * 动机是实测抓到的一条静默错误答案：共享实例把 `log` 覆盖成 10 底
 * （`log(100) = 2`），而 mathjs 的符号求导按自然对数计算。于是
 *   `diff(log(x)/x, x)` → `(1 − ln(x)) / x²`
 * 与该表达式在**本软件自身求值语义**下的导数相差整整 `ln(10) = 2.302585093`
 * （在 x=2 与 x=1.7 两个点上实测比值都精确等于 ln10）。以前它毫无提示地返回。
 *
 * 这里不判定「log 该是几底」—— 那是产品语义决策，会改动用户已有脚本的含义。
 * 这里只保证一件事：**不会把未经复核的符号结果当成既定事实输出**。
 * 复核口径用共享实例（即用户在控制台/绘图里看到的语义），而不是 CAS 实例，
 * 因为要防的正是两者之间的漂移。
 */
function checkDerivativeAgainstNumeric(
  expr: string,
  derivativeExpr: string,
  varName: string,
): { ok: boolean; mismatch?: string; checked: number } {
  const scope0 = getScope();
  const evalOne = (src: string, x0: number): number | null => {
    try {
      const v = math.evaluate(src, { ...scope0, [varName]: x0 });
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    } catch {
      return null;
    }
  };
  let checked = 0;
  for (const x0 of [0.7, 1.3, 2.1]) {
    const f = (x: number) => evalOne(expr, x) ?? NaN;
    const d = numericDerivative(f, x0);
    if (d.value === null) continue;
    const sym = evalOne(derivativeExpr, x0);
    if (sym === null) continue;
    checked++;
    const tolAtPoint = 1e-4 * Math.max(1e-6, Math.abs(d.value)) + d.errorBound;
    if (Math.abs(sym - d.value) > tolAtPoint) {
      return {
        ok: false,
        checked,
        mismatch:
          `x = ${x0}：符号结果 ${sym.toPrecision(6)}，数值导数 ${d.value.toPrecision(6)}`,
      };
    }
  }
  return { ok: true, checked };
}

/* ================================================================== *
 * mathjs instance + user scope — shared across the whole app
 * ================================================================== *
 * The configured instance (log → base-10, ln/lg/inverse-trig aliases)
 * and the user scope live in `./mathInstance` so plots, 3D surfaces,
 * analysis overlays and the blueprint pipeline all see the SAME
 * functions and the SAME variables. `bumpScopeVersion()` notifies
 * subscribers (plot components) after assignments so curves re-sample
 * live when a variable changes.
 */
import {
  math,
  getScope,
  bumpScopeVersion,
} from './mathInstance';

export {
  getScope,
  setScopeVar,
  deleteScopeVar,
  resetScope,
  syncScope,
  getScopeVersion,
  subscribeScope,
  getEvalScope,
  bumpScopeVersion,
} from './mathInstance';

/* ================================================================== *
 * Main entry — evaluateExpression
 * ================================================================== */
export function evaluateExpression(
  rawInput: string,
  mode: InputMode = 'simple'
): EvalResult {
  /* 0. Empty / whitespace guard. */
  if (!rawInput || !rawInput.trim()) {
    return fail('Expression is empty.', 'Type something to evaluate, e.g. `2 + 2`.');
  }

  /* 1. Strip line comments (`#…` or `//…`) so multi-line scripts work. */
  const input = stripComments(rawInput).trim();
  if (!input) {
    return fail('Expression is empty.', 'Type something to evaluate, e.g. `2 + 2`.');
  }

  /* 2. Normalize symbols + run mode-specific lenient preprocessing.
   *    We keep both the normalized text (for evaluation) and the
   *    LaTeX preview (uses the normalized form too). */
  let normalized: string;
  try {
    normalized = preprocessForMode(normalizeSymbols(input), mode);
  } catch (err) {
    return fail(`Failed to parse input: ${(err as Error).message}`);
  }

  /* 3. Dispatch on detected intent. */
  try {
    // ── Polar implicit assignment: `r = f(θ)` → auto polar plot ──
    // `r = sin(6θ)` is a polar curve, NOT an assignment (despite the `=`).
    // Detect the Desmos-style implicit form and route it to the polar
    // plot handler. Only when the RHS references θ (the polar independent
    // variable) — `r = 5` stays a plain variable assignment.
    const polarEq = /^\s*r\s*=\s*(.+)$/i.exec(normalized);
    if (polarEq && polarEq[1] && /[θϑΘ]|\btheta\b/i.test(polarEq[1])) {
      return handlePlot(polarEq[1], mode, 'polar', /* auto */ true);
    }

    // ── Implicit 3D equation: `x + y + z = 1`, `x^2 + y^2 + z^2 = 9` ──
    // 左侧不是单个变量或 f(...) 调用、且等号两侧含 x/y/z 的关系式，
    // 是三维隐式曲面而不是赋值语句。交给 3D 隐式采样器（marching
    // tetrahedra）绘制。必须在 isAssignment 之前判断：否则会被当成
    // 赋值语句抛 "Invalid left hand side of assignment operator"。
    const isCallCommand =
      /^\s*(?:solve|plot3d|plot2d|plot|polarplot|polar|surface|surf|diff|integrate|limit|taylor|simplify|factor|expand|det|inv|transpose)\s*\(/i.test(
        normalized,
      );
    const relation = isCallCommand ? null : splitImplicitRelation(normalized);
    if (relation) {
      const scope = getScope();
      const hasX = hasFreeSymbol(relation.lhs, 'x', scope) || hasFreeSymbol(relation.rhs, 'x', scope);
      const hasY = hasFreeSymbol(relation.lhs, 'y', scope) || hasFreeSymbol(relation.rhs, 'y', scope);
      const hasZ = hasFreeSymbol(relation.lhs, 'z', scope) || hasFreeSymbol(relation.rhs, 'z', scope);
      if (hasZ && (hasX || hasY)) {
        return implicitSurfaceResult(normalized);
      }
      if (!hasZ && hasX && hasY) {
        return fail(
          `二维隐式方程「${normalized}」暂不能直接绘制`,
          '可改写成 y = …（如 y = sqrt(4 - x^2) 与 y = -sqrt(4 - x^2)），或极坐标方程 r = 2；含 z 的等式会作为 3D 曲面绘制。',
        );
      }
      // 单变量方程（如 x^2 - 4 = 0、2x = 6）：不是绘图表达式，直接走求解器。
      if (!hasZ) {
        const vars = (['x', 'y', 't'] as const).filter(
          (v) => hasFreeSymbol(relation.lhs, v, scope) || hasFreeSymbol(relation.rhs, v, scope),
        );
        if (vars.length === 1 && (hasX || hasY)) {
          return handleSolve(`solve(${normalized}, ${vars[0]})`, mode);
        }
      }
    }

    // ── Assignment: `a = …`, `M = […]`, `f(x) = …` ───────────────
    if (isAssignment(input)) {
      return handleAssignment(normalized, input, mode);
    }

    // ── Polar plot ──────────────────────────────────────────────
    if (/^\s*polar(?:plot)?\s*\(/.test(normalized)) {
      return handlePlot(normalized, mode, 'polar');
    }

    // ── Cartesian plot ──────────────────────────────────────────
    if (/^\s*plot\s*\(/.test(normalized)) {
      return handlePlot(normalized, mode, 'cartesian');
    }

    // ── 3D surface plot: plot3d(...) / surface(...) / surf(...) ──
    if (/^\s*(?:plot3d|surface|surf)\s*\(/.test(normalized)) {
      return handlePlot(normalized, mode, 'surface3d');
    }

    // ── Equation solve ──────────────────────────────────────────
    if (/^\s*solve\s*\(/.test(normalized)) {
      return handleSolve(normalized, mode);
    }

    // ── Calculus verbs ──────────────────────────────────────────
    if (/^\s*(?:derivative|diff)\s*\(/.test(normalized)) {
      return handleDerivative(normalized, mode);
    }
    if (/^\s*integrate\s*\(/.test(normalized)) {
      return handleIntegrate(normalized, mode);
    }
    if (/^\s*limit\s*\(/.test(normalized)) {
      return handleLimit(normalized, mode);
    }
    if (/^\s*taylor\s*\(/.test(normalized)) {
      return handleTaylor(normalized, mode);
    }

    // ── Linear-algebra helpers (verbs that aren't mathjs built-ins) ──
    if (/^\s*eigenvectors?\s*\(/.test(normalized)) {
      return handleEigenvectors(normalized);
    }

    // ── Auto-plot in simple mode (free `x` variable, no assignment) ──
    if (mode === 'simple' && hasFreeVariableX(normalized, getScope())) {
      return handlePlot(normalized, mode, 'cartesian', /* auto */ true);
    }

    // ── Default: plain scalar / matrix / symbolic evaluation ─────
    return handlePlain(normalized, input, mode);
  } catch (err) {
    return failWithHint(err as Error, input);
  }
}

/* ================================================================== *
 * Helpers — input classification
 * ================================================================== */

function stripComments(input: string): string {
  // Remove `#…` and `//…` line comments. Skip inside strings — too edge-case
  // for a math REPL, accept the small risk.
  return input
    .split('\n')
    .map((line) => {
      const hashIdx = line.indexOf('#');
      const slashIdx = line.indexOf('//');
      const idxs = [hashIdx, slashIdx].filter((i) => i >= 0);
      if (idxs.length === 0) return line;
      const cut = Math.min(...idxs);
      return line.slice(0, cut);
    })
    .join('\n');
}

/** `a = 5`, `M = [...]`, `f(x) = x^2` — but NOT `a == b` (comparison). */
function isAssignment(input: string): boolean {
  // Reject `==`, `===`, `<=`, `>=`, `!=`.
  if (/===|==|<=|>=|!=/.test(input)) return false;
  // Match `IDENT =` or `IDENT(...) =` (function def).
  return /^\s*[a-zA-Z_][a-zA-Z0-9_]*(?:\s*\([^)]*\))?\s*=/.test(input);
}

/** Does the expression contain `name` as a free (undefined) variable? */
function hasFreeVariableX(expr: string, scope: Scope): boolean {
  return hasFreeSymbol(expr, 'x', scope);
}

/** Does `expr` reference `name` as a free symbol (not already bound in scope)? */
function hasFreeSymbol(expr: string, name: string, scope: Scope): boolean {
  if (name in scope) return false;
  try {
    const node = math.parse(expr);
    let found = false;
    node.traverse((n: any) => {
      if (n.isSymbolNode && n.name === name) found = true;
    });
    return found;
  } catch {
    return new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`).test(expr);
  }
}

/**
 * 拆出「隐式关系式」（如 `x + y + z = 1`、`x^2 + y^2 = 4`）。
 * 返回 null 的情况：没有单个 `=`、比较运算符（==/<=/>=/!=）、
 * 或左侧本来就是单个变量 / 函数调用（那是赋值语句）。
 */
function splitImplicitRelation(text: string): { lhs: string; rhs: string } | null {
  if (/===|==|<=|>=|!=/.test(text)) return null;
  const eqIdx = findAssignmentEq(text);
  if (eqIdx <= 0) return null;
  const lhs = text.slice(0, eqIdx).trim();
  const rhs = text.slice(eqIdx + 1).trim();
  if (!lhs || !rhs) return null;
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(lhs)) return null;
  if (/^[a-zA-Z_][a-zA-Z0-9_]*\s*\([^)]*\)$/.test(lhs)) return null;
  return { lhs, rhs };
}

/** 三维隐式曲面方程 → 绘图结果。 */
function implicitSurfaceResult(eq: string): EvalResult {
  return ok({
    result: eq,
    latex: inputToLatex(eq, 'simple'),
    type: 'surface3d' as CalcType,
    plotExpression: eq,
    plotRange: [...DEFAULT_SURFACE_RANGE],
    plotType: 'surface3d',
  });
}

/** Extract balanced parenthesised arguments from `name(arg1, arg2, …)`. */
function extractArgs(input: string, fnName: string): string[] | null {
  const re = new RegExp(`^\\s*${fnName}\\s*\\(`);
  const m = re.exec(input);
  if (!m) return null;
  const start = m[0].length - 1; // index of `(`
  // Walk to matching close paren.
  let depth = 0;
  let end = -1;
  let inStr: string | null = null;
  for (let i = start; i < input.length; i++) {
    const c = input[i];
    if (inStr) {
      if (c === inStr && input[i - 1] !== '\\') inStr = null;
      continue;
    }
    if (c === '"' || c === "'") {
      inStr = c;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end === -1) return null;
  const inner = input.slice(start + 1, end);
  // Split on top-level commas.
  return splitTopLevelCommas(inner);
}

function splitTopLevelCommas(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inStr: string | null = null;
  let buf = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      buf += c;
      if (c === inStr && s[i - 1] !== '\\') inStr = null;
      continue;
    }
    if (c === '"' || c === "'") {
      inStr = c;
      buf += c;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    if (c === ',' && depth === 0) {
      parts.push(buf.trim());
      buf = '';
    } else {
      buf += c;
    }
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

/* ================================================================== *
 * Handler — assignment
 * ================================================================== */
function handleAssignment(
  normalized: string,
  original: string,
  mode: InputMode
): EvalResult {
  // Match `name = rhs` or `name(args) = rhs` (function def).
  // We split on the FIRST `=` that is not `==`/`<=`/`>=`/`!=`.
  const eqIdx = findAssignmentEq(normalized);
  if (eqIdx === -1) {
    return fail('Could not parse assignment.');
  }
  const lhs = normalized.slice(0, eqIdx).trim();
  const rhs = normalized.slice(eqIdx + 1).trim();

  // Function definition: `f(x) = x^2`
  const fnMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)$/.exec(lhs);
  if (fnMatch) {
    const fname = fnMatch[1];
    const params = fnMatch[2]
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    try {
      // Build a JS function that evaluates the body with the params in scope.
      const bodyNode = math.parse(rhs);
      const fn = (...args: any[]) => {
        const localScope: Scope = { ...getScope() };
        params.forEach((p, i) => (localScope[p] = args[i]));
        return bodyNode.evaluate(localScope);
      };
      getScope()[fname] = fn;
      bumpScopeVersion();
      const latex = `${fname}(${params.join(', ')}) = ${inputToLatex(rhs, mode)}`;
      return ok({
        result: `${fname}(${params.join(', ')}) = ${rhs}`,
        latex,
        type: 'assignment',
        variables: snapshotScope(),
      });
    } catch (err) {
      return fail(`Failed to define function: ${(err as Error).message}`);
    }
  }

  // Plain variable assignment.
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(lhs)) {
    return fail(`Invalid variable name: "${lhs}".`, 'Use letters, digits and underscores only.');
  }

  // 显式函数式 `y = f(x)` / `z = f(x, y)` 是绘图，不是赋值。
  // 此前它们落进普通赋值后在 math.evaluate 里报「Undefined symbol x」，
  // 与 classify 层「y = … 推断为笛卡尔图」的承诺不一致。
  // 只在右侧含自由自变量时才绘图：`y = 3`、`z = 5` 仍是普通赋值。
  const currentScope = getScope();
  if (lhs === 'y' && hasFreeSymbol(rhs, 'x', currentScope)) {
    return handlePlot(`plot(${rhs})`, mode, 'cartesian');
  }
  if (
    lhs === 'z' &&
    hasFreeSymbol(rhs, 'x', currentScope) &&
    hasFreeSymbol(rhs, 'y', currentScope)
  ) {
    return handlePlot(`plot3d(${rhs})`, mode, 'surface3d');
  }

  try {
    const value = math.evaluate(rhs, getScope());
    getScope()[lhs] = value;
    bumpScopeVersion();

    // Compose a friendly result string + LaTeX.
    let resultStr: string;
    let latexStr: string;
    if (math.isMatrix(value) || Array.isArray(value)) {
      resultStr = `${lhs} = ${math.format(value, { precision: 6 })}`;
      latexStr = `${lhs} = ${resultToLatex(value)}`;
    } else if (math.typeOf && math.typeOf(value) === 'Complex') {
      resultStr = `${lhs} = ${math.format(value, { precision: 6 })}`;
      latexStr = `${lhs} = ${resultToLatex(value)}`;
    } else {
      resultStr = `${lhs} = ${math.format(value, { precision: 6 })}`;
      latexStr = `${lhs} = ${resultToLatex(value)}`;
    }

    return ok({
      result: resultStr,
      latex: latexStr,
      type: 'assignment',
      variables: snapshotScope(),
    });
  } catch (err) {
    return fail(`Failed to evaluate "${rhs}": ${(err as Error).message}`);
  }
}

/** Find the index of the first `=` that is a real assignment (not `==`,
 *  `<=`, `>=`, `!=`, `===`). Returns -1 if none. */
function findAssignmentEq(s: string): number {
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '=') continue;
    const prev = s[i - 1];
    const next = s[i + 1];
    if (next === '=') continue; // ==
    if (prev === '=' || prev === '<' || prev === '>' || prev === '!' || prev === '=') continue;
    return i;
  }
  return -1;
}

/* ================================================================== *
 * Handler — plots (cartesian + polar, with optional range)
 * ================================================================== */
function handlePlot(
  normalized: string,
  mode: InputMode,
  plotType: PlotType,
  auto = false
): EvalResult {
  let expr: string;
  let range: [number, number] =
    plotType === 'polar'
      ? [...DEFAULT_POLAR_RANGE]
      : plotType === 'surface3d'
        ? [...DEFAULT_SURFACE_RANGE]
        : [...DEFAULT_CARTESIAN_RANGE];

  if (auto) {
    // Auto-plot: the whole `normalized` string IS the expression
    // (e.g. `sin(x)`), there's no `plot(...)` wrapper.
    expr = normalized;
  } else {
    // 函数名提取：plot / polar / plot3d / surface / surf
    const fnName =
      plotType === 'polar'
        ? 'polar(?:plot)?'
        : plotType === 'surface3d'
          ? '(?:plot3d|surface|surf)'
          : 'plot';
    const args = extractArgs(normalized, fnName);
    if (!args || args.length === 0) {
      return fail(
        `Invalid plot syntax. Try: ${
          plotType === 'surface3d' ? 'plot3d(sin(x)*cos(y))' : 'plot(sin(x))'
        }`,
      );
    }
    expr = args[0];
    if (args.length >= 3) {
      try {
        const lo = math.evaluate(args[1], getScope());
        const hi = math.evaluate(args[2], getScope());
        if (typeof lo === 'number' && typeof hi === 'number') {
          range = [lo, hi];
        }
      } catch {
        // Ignore bad range args; fall back to defaults.
      }
    }
  }

  const latexExpr = inputToLatex(expr, mode);
  // Explicit `plot(...)` keeps the equation label; auto-plot in simple mode
  // is intentionally minimal so the output doesn't feel like it has a prefix.
  const label = auto
    ? latexExpr
    : plotType === 'polar'
      ? `r = ${latexExpr}`
      : plotType === 'surface3d'
        ? `z = ${latexExpr}`
        : `y = ${latexExpr}`;
  const resultStr = auto
    ? expr
    : plotType === 'polar'
      ? `r = ${expr}`
      : plotType === 'surface3d'
        ? `z = ${expr}`
        : `y = ${expr}`;

  return ok({
    result: resultStr,
    latex: label,
    // CalcType 联合类型未包含 'surface3d'，但运行时一直返回该值；断言仅为对齐类型。
    type: (plotType === 'polar' ? 'polar' : plotType === 'surface3d' ? 'surface3d' : 'plot') as CalcType,
    plotExpression: expr,
    plotRange: range,
    plotType,
  });
}

/* ================================================================== *
 * Handler — equation solving
 * ================================================================== *
 * Two forms supported:
 *   solve(equation, var)                  → 1D root finding (numerical scan)
 *   solve(A, b)                           → linear system Ax = b
 *
 * `equation` may contain `=` (e.g. `x^2 - 5*x + 6 = 0`); we move
 * everything to one side automatically.
 */
function handleSolve(normalized: string, _mode: InputMode): EvalResult {
  const args = extractArgs(normalized, 'solve');
  if (!args || args.length < 1) {
    return fail('solve() needs at least one argument.');
  }

  // ── Linear system form: solve(A, b) ─────────────────────────
  if (args.length === 2) {
    const first = args[0].trim();
    const second = args[1].trim();
    if (first.startsWith('[') || first.startsWith('matrix(')) {
      try {
        const A = math.evaluate(first, getScope());
        const b = math.evaluate(second, getScope());
        const x = math.lusolve(A, b);
        return ok({
          result: `x = ${math.format(x, { precision: 6 })}`,
          latex: `x = ${resultToLatex(x)}`,
          type: 'equation',
          isMatrix: true,
          matrix: toMatrixArray(x),
        });
      } catch (err) {
        return fail(`Linear solve failed: ${(err as Error).message}`);
      }
    }
  }

  // ── 1D root finding: solve(equation, var) ───────────────────
  const eqRaw = args[0];
  const varName = args.length > 1 ? args[1].trim() : 'x';

  // Move `lhs = rhs` → `lhs - rhs`.
  let exprStr = eqRaw;
  if (eqRaw.includes('=')) {
    const eqIdx = findAssignmentEq(eqRaw);
    if (eqIdx !== -1) {
      const lhs = eqRaw.slice(0, eqIdx).trim();
      const rhs = eqRaw.slice(eqIdx + 1).trim();
      exprStr = `(${lhs}) - (${rhs})`;
    }
  }

  try {
    const node = math.parse(exprStr);
    const roots = findRootsNumerically(node, varName);
    if (roots.length === 0) {
      return ok({
        result: `No real roots found for ${varName} in [-100, 100].`,
        latex: `\\text{No real roots found for } ${varName}`,
        type: 'equation',
      });
    }
    const cleaned = roots.map(cleanRoot);
    const steps = [
      `\\text{Equation: } ${inputToLatex(eqRaw, 'simple')}`,
      `\\text{Variable: } ${varName}`,
      `\\text{Found } ${cleaned.length} \\text{ real root(s):}`,
      ...cleaned.map((r, i) => `${varName}_{${i + 1}} = ${formatNumber(r)}`),
    ];
    return ok({
      result: `${varName} = ${cleaned.map((r) => formatNumber(r)).join(', ')}`,
      latex: cleaned
        .map((r, i) => `${varName}_{${i + 1}} = ${formatNumber(r)}`)
        .join(', \\quad '),
      type: 'equation',
      steps,
    });
  } catch (err) {
    return fail(`solve() failed: ${(err as Error).message}`);
  }
}

/** Scan [-100, 100] in 0.1 steps for sign changes; refine each by bisection. */
function findRootsNumerically(
  node: any,
  varName: string
): number[] {
  const f = (x: number) => {
    try {
      const v = node.evaluate({ ...getScope(), [varName]: x });
      return typeof v === 'number' ? v : NaN;
    } catch {
      return NaN;
    }
  };

  const roots: number[] = [];
  const lo = -100;
  const hi = 100;
  const step = 0.1;
  let prev = f(lo);
  for (let x = lo + step; x <= hi; x += step) {
    const cur = f(x);
    if (Number.isFinite(prev) && Number.isFinite(cur)) {
      if ((prev < 0 && cur > 0) || (prev > 0 && cur < 0)) {
        const r = bisect(f, x - step, x, 200);
        if (r !== null && !roots.some((q) => Math.abs(q - r) < 1e-4)) {
          roots.push(r);
        }
      } else if (cur === 0) {
        if (!roots.some((q) => Math.abs(q - x) < 1e-4)) roots.push(x);
      }
    }
    prev = cur;
  }
  return roots;
}

function bisect(f: (x: number) => number, a: number, b: number, maxIters: number): number | null {
  let lo = a;
  let hi = b;
  let flo = f(lo);
  let fhi = f(hi);
  if (!Number.isFinite(flo) || !Number.isFinite(fhi) || Math.sign(flo) === Math.sign(fhi)) {
    return null;
  }
  for (let i = 0; i < maxIters; i++) {
    const mid = (lo + hi) / 2;
    const fmid = f(mid);
    if (!Number.isFinite(fmid)) return null;
    if (Math.abs(fmid) < 1e-12 || (hi - lo) / 2 < 1e-12) return mid;
    if (Math.sign(fmid) === Math.sign(flo)) {
      lo = mid;
      flo = fmid;
    } else {
      hi = mid;
      fhi = fmid;
    }
  }
  return (lo + hi) / 2;
}

/** Snap a numerical root to a clean integer / simple fraction if close. */
function cleanRoot(r: number): number {
  const rounded = Math.round(r);
  if (Math.abs(r - rounded) < 1e-6) return rounded;
  // Try simple fractions p/q with q in [2..12].
  for (let q = 2; q <= 12; q++) {
    const p = Math.round(r * q);
    if (Math.abs(r - p / q) < 1e-6) return p / q;
  }
  return Math.round(r * 1e6) / 1e6;
}

/* ================================================================== *
 * Handler — derivative (symbolic, returns MathNode)
 * ================================================================== */
function handleDerivative(normalized: string, mode: InputMode): EvalResult {
  const args = extractArgs(normalized, '(?:derivative|diff)');
  if (!args || args.length < 2) {
    return fail('derivative() needs (expr, var). Example: diff(x^2, x)');
  }
  const expr = args[0];
  const varName = args[1].trim();
  try {
    // Task 4.1 — 分步求导并标注所用法则（幂/乘积/商/链式/和差…）
    const { resultLatex, resultString, steps } = differentiateWithSteps(
      expr,
      varName,
      inputToLatex(expr, mode),
    );

    const check = checkDerivativeAgainstNumeric(expr, resultString, varName);
    if (!check.ok) {
      // **不静默返回**：仍然给出符号结果（它往往在 CAS 语义下是对的），
      // 但明确告知与本机求值语义下的数值导数不符，并给出实测对照。
      return ok({
        result: `⚠ 求导结果未通过数值复核：d/d${varName} [${expr}] = ${resultString}`,
        latex: resultLatex,
        type: 'symbolic',
        hint: `符号结果与本软件的数值求值语义不一致（${check.mismatch}）。若表达式含 log：本软件把 log 当作以 10 为底，而符号求导按自然对数，二者相差 ln(10) 倍；请改用 ln 或 log10 明确底数。`,
        steps: [
          ...steps,
          `\\text{⚠ 数值复核未通过：}${check.mismatch}`,
          '\\text{原因候选：函数名在不同实例里的语义不同（如 log 的底数约定）}',
        ],
      });
    }

    return ok({
      result: `d/d${varName} [${expr}] = ${resultString}`,
      latex: resultLatex,
      type: 'symbolic',
      steps: check.checked > 0
        ? [...steps, `\\text{数值复核：在 } ${check.checked} \\text{ 个点上与本软件求值语义一致}`]
        : steps,
    });
  } catch (err) {
    return fail(`derivative() failed: ${(err as Error).message}`);
  }
}

/* ================================================================== *
 * Handler — integral (numerical, Simpson's 1/3 rule)
 * ================================================================== *
 * Forms:
 *   integrate(expr, var)                → error (symbolic not supported)
 *   integrate(expr, var, a, b)          → numerical definite integral
 */
function handleIntegrate(normalized: string, mode: InputMode): EvalResult {
  const args = extractArgs(normalized, 'integrate');
  if (!args || args.length < 2) {
    return fail('integrate() needs (expr, var). For a numeric result add bounds: integrate(expr, var, a, b)');
  }
  const expr = args[0];
  const varName = args[1].trim();

  if (args.length < 4) {
    return fail(
      'Symbolic integration is not supported yet. Use definite bounds: integrate(expr, var, a, b)',
      'Example: integrate(x^2, x, 0, 1)'
    );
  }

  try {
    const a = math.evaluate(args[2], getScope());
    const b = math.evaluate(args[3], getScope());
    if (typeof a !== 'number' || typeof b !== 'number') {
      return fail('Integration bounds must evaluate to numbers.');
    }
    const node = math.parse(expr);
    const f = (x: number) => {
      try {
        const v = node.evaluate({ ...getScope(), [varName]: x });
        return typeof v === 'number' ? v : NaN;
      } catch {
        return NaN;
      }
    };
    /**
     * 定积分只允许有一套算法。这里原先自带一份**固定 n=1000 的 Simpson**：
     * 无误差界、无自适应、无跨法则校验，却在默认的 4 参数写法上生效
     * （`integrate(exp(-x^2), x, 0, 1)` 就走这条），而带 'symbolic' 标记的
     * 5 参数写法反而走 §8 那套自适应 GL + 复核。同一动词两条路径质量不同，
     * 且较差的那条是用户默认会用的 —— 与 §22.1 的 limit 是同一个形状。
     */
    const q = adaptiveGaussLegendre(f, a, b);
    const latex = `\\int_{${formatNumber(a)}}^{${formatNumber(b)}} ${inputToLatex(
      expr,
      mode
    )} \\, d${varName}${q.value === null ? ' \\text{ 未算出}' : ` \\approx ${formatNumber(q.value)}`}`;

    // 求积拒绝给值（规则自校验不过 / 发散 / 不可求值）：如实报「未算出」，
    // 不硬凑一个数 —— 这正是徽章存在的意义。
    if (q.value === null) {
      return ok({
        result: `∫ from ${a} to ${b} of ${expr} d${varName} 未能求值：${q.reason ?? '未知原因'}`,
        latex,
        type: 'symbolic',
        provenance: {
          status: 'UNEVALUATED',
          significantDigits: 0,
          method: q.method,
          messageCode: 'OMNI-DEFINT-UNEVALUATED',
          conditions: [q.reason ?? '自适应求积未能给出数值'],
        },
        steps: [
          `\\int_{${formatNumber(a)}}^{${formatNumber(b)}} ${inputToLatex(expr, mode)} \\, d${varName}`,
          `\\text{未算出：}${q.reason ?? '求积失败'}`,
        ],
      });
    }

    const boundNote = Number.isFinite(q.errorBound)
      ? `±${q.errorBound.toExponential(2)}，可信 ${q.significantDigits} 位`
      : '误差界不可得';
    return ok({
      result: `∫ from ${a} to ${b} of ${expr} d${varName} ≈ ${formatNumber(q.value)}（${boundNote}）`,
      latex,
      type: 'symbolic',
      provenance: {
        status: 'NUMERIC',
        errorBound: Number.isFinite(q.errorBound) ? q.errorBound : undefined,
        significantDigits: q.significantDigits,
        indistinguishableFromZero: q.indistinguishableFromZero,
        method: q.method,
        messageCode: q.converged
          ? undefined
          : q.reason
            ? 'OMNI-DEFINT-NOTCONVERGED'
            : undefined,
        conditions: q.converged
          ? undefined
          : [q.reason ?? '自适应求积未在预算内收敛，数值仅供参考'],
      },
      steps: [
        `\\int_{${formatNumber(a)}}^{${formatNumber(b)}} ${inputToLatex(expr, mode)} \\, d${varName}`,
        `\\text{方法：自适应 Gauss–Legendre（节点/权重由母程序导出并自检）}`,
        `\\text{子区间 } ${q.panels} \\text{ 个，其中 } ${q.badPanels} \\text{ 个需细分}`,
        `\\text{误差界 } ${boundNote}`,
        `\\approx ${formatNumber(q.value)}`,
        ...(!q.converged ? [`\\text{注：}${q.reason ?? '未达请求精度'}`] : []),
      ],
    });
  } catch (err) {
    return fail(`integrate() failed: ${(err as Error).message}`);
  }
}

/* ================================================================== *
 * Handler — limit (numerical, left & right approach)
 * ================================================================== */
function handleLimit(normalized: string, mode: InputMode): EvalResult {
  const args = extractArgs(normalized, 'limit');
  if (!args || args.length < 3) {
    return fail('limit() needs (expr, var, point). Example: limit(sin(x)/x, x, 0)');
  }
  const expr = args[0];
  const varName = args[1].trim();
  const point = math.evaluate(args[2], getScope());
  if (typeof point !== 'number') {
    return fail('limit point must be a number.');
  }
  try {
    const node = math.parse(expr);
    const f = (x: number) => {
      try {
        const v = node.evaluate({ ...getScope(), [varName]: x });
        return typeof v === 'number' ? v : NaN;
      } catch {
        return NaN;
      }
    };
    /**
     * 与编辑器入口共用同一套外推极限（几何步长 + Aitken + 最优截断 + 左右一致性
     * + 幅值趋势判发散）。不再在这里做任何形式的「取最细样本平均」。
     */
    const r = extrapolatedLimit(f, point);
    const limLatex = `\\lim_{${varName} \\to ${formatNumber(point)}} ${inputToLatex(expr, mode)}`;

    if (r.value === null) {
      const dne = r.exists === 'no';
      return ok({
        result: dne
          ? `Limit does not exist. ${r.reason ?? ''}`.trim()
          : `Limit undetermined: ${r.reason ?? 'not enough evaluable sample points'}`,
        latex: `${limLatex} \\text{ ${dne ? 'DNE' : 'undetermined'} }`,
        type: 'symbolic',
        provenance: {
          status: 'NUMERIC',
          significantDigits: 0,
          method: r.method,
          messageCode: dne ? 'OMNI-LIMIT-DNE-SIDES' : 'OMNI-LIMIT-UNDECIDABLE',
          conditions: [r.reason ?? '无法判定'],
        },
        steps: [
          limLatex,
          `\\text{结论：}${dne ? '\\text{不存在（DNE）}' : '\\text{无法判定}'}`,
          `\\text{依据：}${r.reason ?? '采样点不足'}`,
          `\\text{方法：}${r.method}`,
        ],
      });
    }

    const shown = roundToSignificantDigits(r.value, r.significantDigits);
    const boundNote = Number.isFinite(r.errorBound)
      ? `±${r.errorBound.toExponential(2)}，可信 ${r.significantDigits} 位`
      : '误差界不可得';
    return ok({
      result: `${formatNumber(shown)}（数值外推 ${boundNote}${
        r.exists === 'one-sided' ? '；仅单侧可求值' : ''
      }）`,
      latex: `${limLatex} \\approx ${formatNumber(shown)}`,
      type: 'symbolic',
      provenance: {
        status: 'NUMERIC',
        errorBound: Number.isFinite(r.errorBound) ? r.errorBound : undefined,
        significantDigits: r.significantDigits,
        indistinguishableFromZero: r.indistinguishableFromZero,
        method: r.method,
        messageCode:
          r.exists === 'one-sided'
            ? 'OMNI-LIMIT-ONE-SIDED'
            : r.converged
              ? undefined
              : 'OMNI-LIMIT-NOTCONVERGED',
        conditions: r.exists === 'one-sided' ? [r.reason ?? '仅单侧可求值'] : undefined,
      },
      steps: [
        limLatex,
        `\\approx ${formatNumber(shown)}`,
        `\\text{方法：}${r.method}`,
        `\\text{误差界 } ${boundNote}`,
        ...(r.exists === 'one-sided'
          ? [`\\text{注意：}${r.reason ?? '仅单侧可求值，双侧极限按定义不成立'}`]
          : []),
        ...(!r.converged && r.exists !== 'one-sided'
          ? [`\\text{注：}${r.reason ?? '未达到请求精度'}`]
          : []),
      ],
    });
  } catch (err) {
    return fail(`limit() failed: ${(err as Error).message}`);
  }
}

/* ================================================================== *
 * Handler — Taylor / Maclaurin series
 * ================================================================== *
 * Forms:
 *   taylor(expr, var, order)                 → expand about 0
 *   taylor(expr, var, order, point)          → expand about `point`
 */
function handleTaylor(normalized: string, mode: InputMode): EvalResult {
  const args = extractArgs(normalized, 'taylor');
  if (!args || args.length < 3) {
    return fail('taylor() needs (expr, var, order). Optional: taylor(expr, var, order, point)');
  }
  const expr = args[0];
  const varName = args[1].trim();
  const order = parseInt(args[2].trim(), 10);
  const point =
    args.length >= 4
      ? math.evaluate(args[3], getScope())
      : 0;
  if (!Number.isInteger(order) || order < 0) {
    return fail('Taylor order must be a non-negative integer.');
  }
  // 防止 DoS：限制 Taylor 展开的最大阶数（高阶导计算成本随阶数指数增长）
  const MAX_TAYLOR_ORDER = 50;
  if (order > MAX_TAYLOR_ORDER) {
    return fail(`Taylor order too large (max ${MAX_TAYLOR_ORDER}).`);
  }
  try {
    const node = math.parse(expr);
    // Sum_{n=0..order} f^(n)(point) / n! * (x - point)^n
    let derivative: any = node;
    let factorial = 1;
    const terms: any[] = [];
    const stepStrings: string[] = [];
    for (let n = 0; n <= order; n++) {
      if (n > 0) {
        derivative = math.derivative(derivative, varName);
        factorial *= n;
      }
      let coeff: number;
      try {
        const v = derivative.evaluate({ ...getScope(), [varName]: point });
        coeff = typeof v === 'number' ? v : NaN;
      } catch {
        continue;
      }
      if (!Number.isFinite(coeff) || Math.abs(coeff) < 1e-14) continue;
      const coeffStr = formatNumber(coeff / factorial);
      const termLatex =
        point === 0
          ? `${coeffStr} ${varName}^{${n}}`
          : `${coeffStr} (${varName} - ${formatNumber(point)})^{${n}}`;
      terms.push({ coeff: coeff / factorial, n, latex: termLatex });
      stepStrings.push(`n=${n}: \\frac{f^{(${n})}(${formatNumber(point)})}{${factorial}!} = ${coeffStr}`);
    }
    if (terms.length === 0) {
      return ok({
        result: `Taylor series of ${expr} about ${point} is 0 (all derivatives vanish).`,
        latex: '0',
        type: 'symbolic',
      });
    }
    const latexBody = terms.map((t) => t.latex).join(' + ');
    const latex = `T_{${order}}(${varName}) = ${latexBody}`;
    const result = `T${order}(${varName}) ≈ ${terms
      .map((t) => `(${formatNumber(t.coeff)}) * (${varName}${point === 0 ? '' : ` - ${formatNumber(point)}`})^${t.n}`)
      .join(' + ')}`;
    return ok({
      result,
      latex,
      type: 'symbolic',
      steps: [
        `f(${varName}) = ${inputToLatex(expr, mode)}`,
        `\\text{Expand about } ${varName}_0 = ${formatNumber(point)}`,
        ...stepStrings,
        `T_{${order}}(${varName}) = ${latexBody}`,
      ],
    });
  } catch (err) {
    return fail(`taylor() failed: ${(err as Error).message}`);
  }
}

/* ================================================================== *
 * Handler — eigenvectors (delegating to mathjs)
 * ================================================================== */
function handleEigenvectors(normalized: string): EvalResult {
  const args = extractArgs(normalized, 'eigenvectors?');
  if (!args || args.length < 1) {
    return fail('eigenvectors() needs a matrix argument.');
  }
  try {
    const M = math.evaluate(args[0], getScope());
    const eig = math.eigs(M);
    // mathjs returns { values, eigenvectors: [{ value, vector }] }
    const values = (eig as any).values;
    const vectors = (eig as any).eigenvectors;
    const valuesArr = values.toArray ? values.toArray() : values;
    const steps = [
      `\\text{Eigenvalues: } ${valuesArr.map((v: any) => formatNumber(v)).join(', ')}`,
      ...(vectors || []).map((ev: any, i: number) =>
        `\\lambda_{${i + 1}} = ${formatNumber(ev.value)}, \\quad v_{${i + 1}} = ${resultToLatex(ev.vector)}`
      ),
    ];
    return ok({
      result: `Eigenvalues: ${valuesArr.map((v: any) => formatNumber(v)).join(', ')}`,
      latex: steps.join(' \\\\[6pt] '),
      type: 'symbolic',
      steps,
    });
  } catch (err) {
    return fail(`eigenvectors() failed: ${(err as Error).message}`);
  }
}

/* ================================================================== *
 * Handler — plain scalar / matrix / symbolic evaluation
 * ================================================================== */
function handlePlain(
  normalized: string,
  original: string,
  mode: InputMode
): EvalResult {
  let value: any;
  try {
    value = math.evaluate(normalized, getScope());
  } catch (err) {
    return failWithHint(err as Error, original);
  }

  // ── CRITICAL ORDER: matrix BEFORE scalar ─────────────────────
  if (math.isMatrix(value) || Array.isArray(value)) {
    const arr = toMatrixArray(value);
    return ok({
      result: math.format(value, { precision: 6 }),
      latex: resultToLatex(value),
      type: 'matrix',
      isMatrix: true,
      matrix: arr,
    });
  }

  // ── Symbolic expression result (MathNode) ───────────────────
  if (value && typeof value === 'object' && 'toTex' in value && typeof value.toTex === 'function') {
    return ok({
      result: value.toString(),
      latex: value.toTex({ implicit: 'hide' }),
      type: 'symbolic',
    });
  }

  // ── Complex ────────────────────────────────────────────────
  if (math.typeOf && math.typeOf(value) === 'Complex') {
    return ok({
      result: math.format(value, { precision: 6 }),
      latex: resultToLatex(value),
      type: 'number',
    });
  }

  // ── Plain number / boolean / string ────────────────────────
  if (typeof value === 'number') {
    return ok({
      result: formatNumber(value),
      latex: formatNumber(value),
      type: 'number',
    });
  }
  if (typeof value === 'boolean') {
    return ok({
      result: String(value),
      latex: value ? '\\text{true}' : '\\text{false}',
      type: 'number',
    });
  }
  if (typeof value === 'string') {
    return ok({
      result: value,
      latex: `\\text{${escapeForLatexText(value)}}`,
      type: 'number',
    });
  }

  // Fallback.
  return ok({
    result: math.format(value, { precision: 6 }),
    latex: resultToLatex(value),
    type: 'number',
  });
}

/* ================================================================== *
 * Utility — result builders + scope snapshot
 * ================================================================== */
function ok(partial: Omit<EvalResult, 'success'>): EvalResult {
  return { success: true, ...partial };
}

/**
 * 符号结果 → EvalResult 时**必须把可信度一起搬过来**。
 * 放在一处，是为了让所有委托点用同一份映射逻辑；散在各处写就会有的带、有的不带
 * （界面上表现为有的结果有徽章、有的没有，而那并不是引擎的差异）。
 */
function okFromSymbolic(partial: Omit<EvalResult, 'success'>, sym: SymbolicResult): EvalResult {
  return ok({ ...partial, provenance: provenanceFromSymbolic(sym) });
}

function fail(error: string, hint?: string): EvalResult {
  return {
    success: false,
    result: 'Error',
    latex: `\\textcolor{#ef4444}{\\text{${escapeForLatexText(error)}}}`,
    type: 'error',
    error,
    hint,
  };
}

/** Produce a friendlier error message + suggestion when mathjs rejects
 *  the input. Catches the most common mistakes (unknown function,
 *  missing paren, undefined variable). */
function failWithHint(err: Error, original: string): EvalResult {
  const msg = err.message || 'Unknown error';

  // "Undefined symbol X" → suggest a known alias if close.
  const undefMatch = msg.match(/Undefined symbol ([\w]+)/);
  if (undefMatch) {
    const name = undefMatch[1];
    const suggestion = suggestFunction(name);
    if (suggestion) {
      return fail(
        `Unknown name "${name}".`,
        `Did you mean ${suggestion}? (e.g. ${suggestion}(x))`
      );
    }
    return fail(`Undefined symbol "${name}".`, `Define it first: ${name} = ...`);
  }

  // "Unexpected end of expression" → missing paren.
  if (/end of expression/i.test(msg)) {
    return fail(msg, 'You may be missing a closing parenthesis.');
  }
  if (/parenthes/i.test(msg)) {
    return fail(msg, 'Check that every "(" has a matching ")".');
  }
  // 边输入边计算时最常见的情况：函数参数/括号还没写完（例如 `sin()`、`2*`）。
  // 给一句中文提示，让用户知道是「还没输完」而不是真的算错了。
  if (/too few arguments|too many arguments|unexpected operator|value expected|unexpected type of argument|dimension mismatch/i.test(msg)) {
    return fail(msg, '表达式可能还没输完：补齐括号或函数参数后会自动重新计算。');
  }
  // 隐式方程写错（例如只含 x、y 却带等号）：给出可执行的写法提示。
  if (/left hand side of assignment operator/i.test(msg)) {
    return fail(
      msg,
      '如果是隐式方程，请写成含 x、y、z 的等式（如 x + y + z = 1）；二维曲线写成 y = f(x) 或 plot(...)。',
    );
  }

  return fail(msg);
}

/** Very small Levenshtein-based suggestion engine over the function
 *  allowlist so a user typing "arctn" gets told about "arctan". */
function suggestFunction(typo: string): string | null {
  const candidates = [
    'arctan', 'arcsin', 'arccos', 'atan', 'asin', 'acos',
    'sin', 'cos', 'tan', 'sinh', 'cosh', 'tanh',
    'log', 'log10', 'log2', 'ln', 'lg', 'exp',
    'sqrt', 'cbrt', 'abs', 'sign', 'floor', 'ceil', 'round',
    're', 'im', 'conj', 'arg',
    'det', 'inv', 'transpose', 'trace', 'rank',
    'plot', 'polarplot', 'solve', 'diff', 'integrate', 'limit', 'taylor',
    'factorial', 'gamma', 'mean', 'median', 'std', 'var',
  ];
  let best: string | null = null;
  let bestDist = Infinity;
  for (const c of candidates) {
    const d = levenshtein(typo.toLowerCase(), c.toLowerCase());
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  if (best && bestDist <= Math.max(1, Math.floor(typo.length / 3))) return best;
  return null;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

/** Snapshot the scope for the Variables panel. Strips functions to a
 *  short label so the UI doesn't try to JSON-stringify them. */
function snapshotScope(): Scope {
  const out: Scope = {};
  for (const [k, v] of Object.entries(getScope())) {
    if (typeof v === 'function') {
      out[k] = '<function>';
    } else {
      out[k] = v;
    }
  }
  return out;
}

/** Convert any matrix-like value to a plain number[][] for the UI. */
function toMatrixArray(value: any): number[][] {
  let arr: any[];
  if (math.isMatrix(value)) {
    arr = value.toArray();
  } else if (Array.isArray(value)) {
    arr = value;
  } else {
    return [[value]];
  }
  // Ensure 2D shape.
  if (arr.length > 0 && !Array.isArray(arr[0])) {
    return [arr as unknown as number[]];
  }
  return arr as number[][];
}

/** Best-effort simplify that won't throw on unsupported expressions. */
function safeSimplify(node: any): any {
  try {
    return math.simplify(node);
  } catch {
    return node;
  }
}

/** Escape text for use inside \text{…} (LaTeX). */
function escapeForLatexText(s: string): string {
  return s
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/&/g, '\\&')
    .replace(/%/g, '\\%')
    .replace(/\$/g, '\\$')
    .replace(/#/g, '\\#')
    .replace(/_/g, '\\_')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\^/g, '\\textasciicircum{}');
}

/* ================================================================== *
 * Async entry — evaluateExpressionAsync
 * ================================================================== *
 * Companion to `evaluateExpression` that handles symbolic operations
 * requiring Algebrite (dynamic-loaded). Falls back to the synchronous
 * path for everything else.
 *
 * Currently handles:
 *   • integrate(expr, var)               — symbolic indefinite integral
 *   • integrate(expr, var, a, b, 'sym')  — symbolic definite integral
 *   • limit(expr, var, point)            — symbolic limit (with numeric fallback)
 *   • taylor(expr, var, order, point?)   — symbolic Taylor series
 *
 * For integrate with numeric bounds, the synchronous Simpson's rule
 * path in `evaluateExpression` is preferred (faster, no Algebrite load).
 */
export async function evaluateExpressionAsync(
  rawInput: string,
  mode: InputMode = 'simple'
): Promise<EvalResult> {
  const input = stripComments(rawInput).trim();
  if (!input) {
    return fail('Expression is empty.');
  }

  let normalized: string;
  try {
    normalized = preprocessForMode(normalizeSymbols(input), mode);
  } catch (err) {
    return fail(`Failed to parse input: ${(err as Error).message}`);
  }

  // ── Symbolic indefinite integral: integrate(expr, var) ─────────
  if (/^\s*integrate\s*\(/.test(normalized)) {
    const args = extractArgs(normalized, 'integrate');
    if (args && args.length === 2) {
      const expr = args[0];
      const varName = args[1].trim();
      const { symbolicIntegrate } = await import('./symbolic');
      const sym = await symbolicIntegrate(expr, varName);
      if (sym.success) {
        return okFromSymbolic({
          result: `∫ ${expr} d${varName} = ${sym.expression}`,
          latex: sym.latex,
          type: 'symbolic',
          steps: sym.steps,
        }, sym);
      }
      return fail(sym.error || '符号积分失败');
    }
    // Explicit 'symbolic' flag: integrate(expr, var, a, b, 'symbolic' | 'sym')
    // 注释里承诺的是 `'sym'`，代码原先只认 `'symbolic'` —— 用户照文档写就会
    // 静默落到数值路径（结果看起来完全正常，只是没有闭式）。两种都认。
    if (args && args.length === 5 && /['"](?:symbolic|sym)['"]/.test(args[4])) {
      const expr = args[0];
      const varName = args[1].trim();
      const a = math.evaluate(args[2], getScope());
      const b = math.evaluate(args[3], getScope());
      if (typeof a !== 'number' || typeof b !== 'number') {
        return fail('Integration bounds must evaluate to numbers.');
      }
      const { symbolicDefiniteIntegral } = await import('./symbolic');
      const sym = await symbolicDefiniteIntegral(expr, varName, a, b);
      if (sym.success) {
        return okFromSymbolic({
          result: `∫ from ${a} to ${b} of ${expr} d${varName} = ${sym.expression}${sym.numerical !== undefined ? ` ≈ ${sym.numerical}` : ''}`,
          latex: sym.latex,
          type: 'symbolic',
          steps: sym.steps,
        }, sym);
      }
      return fail(sym.error || '符号定积分失败');
    }
    // Otherwise fall through to synchronous numeric integration.
  }

  // ── Symbolic limit: limit(expr, var, point) ───────────────────
  if (/^\s*limit\s*\(/.test(normalized)) {
    const args = extractArgs(normalized, 'limit');
    if (args && args.length === 3) {
      const expr = args[0];
      const varName = args[1].trim();
      const pointRaw = args[2].trim();
      // Try symbolic first; if it fails, fall back to numeric.
      const { symbolicLimit } = await import('./symbolic');
      // Accept infinity as a special point.
      const point: number | string = /inf|∞/i.test(pointRaw)
        ? pointRaw
        : (() => {
            try {
              return math.evaluate(pointRaw, getScope()) as number;
            } catch {
              return pointRaw;
            }
          })();
      const sym = await symbolicLimit(expr, varName, point);
      if (sym.success) {
        return okFromSymbolic({
          result: `lim ${varName}→${point} of ${expr} = ${sym.expression}${sym.numerical !== undefined ? ` (≈ ${sym.numerical})` : ''}`,
          latex: sym.latex,
          type: 'symbolic',
          steps: sym.steps,
        }, sym);
      }
      // Fall back to the numeric path.
    }
  }

  // ── Symbolic Taylor series: taylor(expr, var, order, point?) ──
  if (/^\s*taylor\s*\(/.test(normalized)) {
    const args = extractArgs(normalized, 'taylor');
    if (args && args.length >= 3) {
      const expr = args[0];
      const varName = args[1].trim();
      const order = parseInt(args[2].trim(), 10);
      const point = args.length >= 4
        ? (math.evaluate(args[3], getScope()) as number)
        : 0;
      if (Number.isInteger(order) && order >= 0) {
        const { symbolicSeries } = await import('./symbolic');
        const sym = await symbolicSeries(expr, varName, order, point);
        if (sym.success) {
          return ok({
            result: `T${order}(${varName}) = ${sym.expression}`,
            latex: sym.latex,
            type: 'symbolic',
            steps: sym.steps,
          });
        }
        // Fall back to the numeric derivative-based path.
      }
    }
  }

  // ── Default: delegate to synchronous evaluator ────────────────
  return evaluateExpression(rawInput, mode);
}
