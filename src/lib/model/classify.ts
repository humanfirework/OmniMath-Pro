/**
 * OmniMath Pro — 行级意图分类
 *
 * 用一张**优先级表**决定「这一行是什么」，而不是散落在各处的正则。
 * 分类只影响两件事：日志上的标签，以及「看起来要画图却没画出来」的提示。
 * 它**不改变执行语义** —— 真正的执行仍然走 `evaluateExpressionAsync`，
 * 所以不会出现「分类器与引擎各说一套」。
 *
 * 冲突规则（重要）：`f(x) = …` 永远是函数定义，不是图形。否则
 * `f(x) = x^2` 会被误画成一条曲线，这是最常见的误伤。
 */

import type { SourceSpan } from './ids';
import type { FigureSpec, NumericInput } from './figure';

export type BlockIntent = 'section' | 'comment' | 'param' | 'figure' | 'statement';

export interface ParamDecl {
  name: string;
  value: number;
  min: number;
  max: number;
  step: number;
  play?: 'bounce' | 'forward' | 'reverse' | 'once';
  span: SourceSpan;
}

export type Classification =
  | { intent: 'section' }
  | { intent: 'comment' }
  | { intent: 'param'; params: ParamDecl[] }
  /**
   * `inferred` 表示这条图形是**声明式**推断出来的（如 `y = x^2`、裸表达式），
   * 而不是显式的 `plot(...)` 命令。推断出来的图即使引擎最终没给出
   * plotExpression，也不该报警 —— 引擎对赋值有自己的语义。
   */
  | { intent: 'figure'; spec: FigureSpec; inferred: boolean }
  | { intent: 'statement'; text: string };

/** 显式绘图命令 → 图元种类。 */
const EXPLICIT_FIGURE_FNS: Record<string, FigureSpec['kind']> = {
  plot: 'cartesian',
  plot2d: 'cartesian',
  fplot: 'cartesian',
  polar: 'polar',
  polarplot: 'polar',
  plot3d: 'surface3d',
  surface: 'surface3d',
  surf: 'surface3d',
};

export const DEFAULT_X_DOMAIN: [number, number] = [-10, 10];
export const DEFAULT_THETA_DOMAIN: [number, number] = [0, Math.PI * 2];
export const DEFAULT_YZ_DOMAIN: [number, number] = [-5, 5];

/** 是否引用 `name` 作为自由变量（忽略函数名/标识符内部）。 */
function hasFreeVar(expr: string, name: string): boolean {
  const re = new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`);
  return re.test(expr);
}

/**
 * 三维隐式方程：`x + y + z = 1`、`x^2 + y^2 + z^2 = 9`。
 * 左侧不是普通变量或 `f(...)` 调用、且同时含 x、y、z 的单个等号关系式。
 */
function isImplicit3DEquation(text: string): boolean {
  if (/===|==|<=|>=|!=/.test(text)) return false;
  const m = /^([^=]+)=([^=]+)$/.exec(text);
  if (!m) return false;
  const lhs = m[1].trim();
  const rhs = m[2].trim();
  if (!lhs || !rhs) return false;
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(lhs)) return false;
  if (/^[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)$/.test(lhs)) return false;
  const all = `${lhs} ${rhs}`;
  return hasFreeVar(all, 'x') && hasFreeVar(all, 'y') && hasFreeVar(all, 'z');
}

/**
 * 二维隐式方程：`x^2 + y^2 = 4`、`sin(x) + y = 0`。
 * 单个等号、两侧都是表达式、同时含 x 与 y、不含 z。
 */
function isImplicit2DEquation(text: string): boolean {
  if (/===|==|<=|>=|!=/.test(text)) return false;
  const m = /^([^=]+)=([^=]+)$/.exec(text);
  if (!m) return false;
  const lhs = m[1].trim();
  const rhs = m[2].trim();
  if (!lhs || !rhs) return false;
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(lhs)) return false;
  if (/^[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)$/.test(lhs)) return false;
  const all = `${lhs} ${rhs}`;
  return hasFreeVar(all, 'x') && hasFreeVar(all, 'y') && !hasFreeVar(all, 'z');
}

/** 单变量方程：单个等号、左侧不是单变量或 f(...)，只含 x 或只含 y/t。 */
function isSingleVariableEquation(text: string): boolean {
  if (/===|==|<=|>=|!=/.test(text)) return false;
  const m = /^([^=]+)=([^=]+)$/.exec(text);
  if (!m) return false;
  const lhs = m[1].trim();
  const rhs = m[2].trim();
  if (!lhs || !rhs) return false;
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(lhs)) return false;
  if (/^[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)$/.test(lhs)) return false;
  const all = `${lhs} ${rhs}`;
  const hasX = hasFreeVar(all, 'x');
  const hasY = hasFreeVar(all, 'y');
  const hasZ = hasFreeVar(all, 'z');
  return !hasZ && hasX !== hasY;
}

/** 拆出顶层逗号分隔的参数（跳过嵌套括号与字符串）。 */
export function splitTopLevelArgs(input: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quote) {
      if (c === quote && input[i - 1] !== '\\') quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      out.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function num(value: string | undefined, fallback: number): NumericInput {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : { expr: value };
}

function axis<V extends string>(variable: V, min: NumericInput, max: NumericInput) {
  return { variable, min, max };
}

/** 解析显式绘图命令；不是命令则返回 null。 */
function parseExplicitFigure(text: string): FigureSpec | null {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(([\s\S]*)\)\s*$/.exec(text);
  if (!m) return null;
  const fn = m[1].toLowerCase();
  const kind = EXPLICIT_FIGURE_FNS[fn];
  if (!kind) return null;

  const args = splitTopLevelArgs(m[2]);
  if (args.length === 0) return null;
  const expr = args[0];

  if (kind === 'cartesian') {
    return {
      kind: 'cartesian',
      expr,
      domain: axis('x', num(args[1], DEFAULT_X_DOMAIN[0]), num(args[2], DEFAULT_X_DOMAIN[1])),
    };
  }
  if (kind === 'polar') {
    return {
      kind: 'polar',
      expr,
      domain: axis(
        'theta',
        num(args[1], DEFAULT_THETA_DOMAIN[0]),
        num(args[2], DEFAULT_THETA_DOMAIN[1]),
      ),
    };
  }
  // surface3d: plot3d(expr, xmin, xmax, ymin, ymax)
  return {
    kind: 'surface3d',
    expr,
    domain: {
      x: axis('x', num(args[1], DEFAULT_YZ_DOMAIN[0]), num(args[2], DEFAULT_YZ_DOMAIN[1])),
      y: axis('y', num(args[3], DEFAULT_YZ_DOMAIN[0]), num(args[4], DEFAULT_YZ_DOMAIN[1])),
    },
  };
}

/** 解析 `#@param A = 2.4 min=0 max=4 step=0.02 play=bounce`。 */
const PARAM_RE = /^\s*#\s*@param\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(-?[\d.]+)\s*(.*)$/i;

export function parseParamDirective(line: string, span: SourceSpan): ParamDecl | null {
  const m = PARAM_RE.exec(line);
  if (!m) return null;
  const value = Number(m[2]);
  if (!Number.isFinite(value)) return null;

  const rest = m[3] ?? '';
  const read = (key: string): string | undefined => {
    const km = new RegExp(`\\b${key}\\s*=\\s*([^\\s]+)`).exec(rest);
    return km?.[1];
  };
  const min = Number(read('min'));
  const max = Number(read('max'));
  const step = Number(read('step'));
  const playRaw = read('play');

  return {
    name: m[1],
    value,
    min: Number.isFinite(min) ? min : value - 5,
    max: Number.isFinite(max) ? max : value + 5,
    step: Number.isFinite(step) && step > 0 ? step : 0.01,
    play:
      playRaw === 'bounce' || playRaw === 'forward' || playRaw === 'reverse' || playRaw === 'once'
        ? playRaw
        : undefined,
    span,
  };
}

export interface ClassifyContext {
  /** 文档级开关：裸表达式是否自动成图。 */
  autoPlot?: boolean;
}

/**
 * 分类单行。
 *
 * 优先级（命中即停）：
 *  1. 空行 / 注释
 *  2. `---` / `%%%`               → section（重置 scope）
 *  3. `#@param …`                 → param
 *  4. `plot/polar/plot3d/…(...)`  → figure（显式命令）
 *  5. `f(x) = …`                  → statement（函数定义，**永不成图**）
 *  6. `y = …`                     → figure cartesian（推断）
 *  7. `r = …`                     → figure polar（推断）
 *  8. `z = …`（含 x 与 y）        → figure surface3d（推断）
 *  9. 裸表达式含 x 且 autoPlot 开 → figure cartesian（推断）
 * 10. 其余                        → statement
 */
export function classifyLine(
  line: string,
  span: SourceSpan,
  ctx: ClassifyContext = {},
): Classification {
  const text = line.trim();
  if (!text) return { intent: 'comment' };
  if (text.startsWith('#') && !PARAM_RE.test(text)) return { intent: 'comment' };
  if (text.startsWith('//')) return { intent: 'comment' };
  if (text === '---' || text === '%%%') return { intent: 'section' };

  const param = parseParamDirective(text, span);
  if (param) return { intent: 'param', params: [param] };

  const explicit = parseExplicitFigure(text);
  if (explicit) return { intent: 'figure', spec: explicit, inferred: false };

  // 函数定义：`f(x) = …` / `f(x, y) = …` 永远是 statement。
  if (/^[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)\s*=(?!=)/.test(text)) {
    return { intent: 'statement', text };
  }

  // 二维隐式方程（如 x^2 + y^2 = 4）：两侧都不是单变量、同时含 x 与 y、不含 z。
  // 它不是一个「含 x 的表达式」，不能当作 y = f(x) 去采样 —— 明确归为 statement，
  // 由引擎给出「可改写成 y = … / 极坐标 r = 2」的中文提示，避免画布上出现残影空曲线。
  if (isImplicit2DEquation(text)) {
    return { intent: 'statement', text };
  }

  // 单变量方程（x^2 - 4 = 0、2x = 6）：走求解器，不是曲线，避免生成空的 2D 图。
  if (isSingleVariableEquation(text)) {
    return { intent: 'statement', text };
  }

  // 三维隐式方程（含 x、y、z 的等式）：声明式 3D 曲面。
  if (isImplicit3DEquation(text)) {
    return {
      intent: 'figure',
      inferred: true,
      spec: {
        kind: 'surface3d',
        expr: text,
        domain: {
          x: axis('x', ...DEFAULT_YZ_DOMAIN),
          y: axis('y', ...DEFAULT_YZ_DOMAIN),
        },
      },
    };
  }

  const assign = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*([\s\S]+)$/.exec(text);
  if (assign) {
    const name = assign[1];
    const rhs = assign[2].trim();
    if (name === 'y') {
      return {
        intent: 'figure',
        inferred: true,
        spec: { kind: 'cartesian', expr: rhs, domain: axis('x', ...DEFAULT_X_DOMAIN) },
      };
    }
    if (name === 'r') {
      return {
        intent: 'figure',
        inferred: true,
        spec: { kind: 'polar', expr: rhs, domain: axis('theta', ...DEFAULT_THETA_DOMAIN) },
      };
    }
    if (name === 'z' && hasFreeVar(rhs, 'x') && hasFreeVar(rhs, 'y')) {
      return {
        intent: 'figure',
        inferred: true,
        spec: {
          kind: 'surface3d',
          expr: rhs,
          domain: {
            x: axis('x', ...DEFAULT_YZ_DOMAIN),
            y: axis('y', ...DEFAULT_YZ_DOMAIN),
          },
        },
      };
    }
    return { intent: 'statement', text };
  }

  if (ctx.autoPlot !== false && hasFreeVar(text, 'x')) {
    return {
      intent: 'figure',
      inferred: true,
      spec: { kind: 'cartesian', expr: text, domain: axis('x', ...DEFAULT_X_DOMAIN) },
    };
  }

  return { intent: 'statement', text };
}
