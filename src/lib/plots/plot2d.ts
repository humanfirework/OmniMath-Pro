/**
 * OmniMath Pro — 2D plot sampling & helpers
 *
 * Pure math utilities consumed by the 2D plot components
 * (Plot2DCanvas / Plot2DPanel / PlotExpandDialog). No React, no DOM —
 * safe to call from any context.
 *
 * Public surface:
 *   - PlotSample            — a single sampled point { x, y } (NaN = gap)
 *   - niceNumber(range, n)  — "nice" tick step + tick values for a range
 *   - formatCoord(x, y)     — human-readable "(x, y)" coordinate string
 *   - autoYRange(samples)   — auto-computed Y range with padding (legacy)
 *   - smartYRange(...)      — quantile-based smart Y range (P5/P95)
 *   - coordinatedYRange(..) — multi-curve coordinated Y range w/ outlier detection
 *   - sampleFunction(...)   — sample y = f(x) (cartesian / polar / parametric)
 *   - samplePolar(...)      — sample r = f(θ) over an explicit θ range
 *   - sampleParametric(...) — sample x = f(t), y = g(t) over a t range
 *   - sampleCurve(...)      — dispatch on a Curve2DSpec (mode + exprs + range)
 *   - findExtrema(samples)  — local maxima, minima, and zero crossings
 *
 * Evaluation uses the shared configured mathjs instance and merges the
 * live user scope, so plots see console variables (`a = 3` →
 * `plot(sin(a*x))` works) and the log/ln semantics match the console.
 */

import { getEvalScope } from '@/lib/engine/mathInstance';
import { compileCached } from '@/lib/engine/compileCache';

// Re-export the smart-range algorithm so callers can import everything
// from a single module (`@/lib/plots/plot2d`).
export {
  smartYRange,
  coordinatedYRange,
  isOutlierCurve,
  type SmartRangeOptions,
  type CoordinatedRangeResult,
} from './smartRange';

/* ------------------------------------------------------------------ */
/*  Types                                                             */
/* ------------------------------------------------------------------ */

/**
 * A single sampled point on a curve.
 *
 * `x` is the parameter value (cartesian x, polar θ, or parametric t),
 * `y` is the plotted ordinate. When either coordinate is `NaN` the
 * renderer treats it as a discontinuity (pen-up / gap) — used for
 * asymptotes (tan x) and evaluation failures.
 */
export interface PlotSample {
  x: number;
  y: number;
}

/** Supported 2D plot modes. */
export type Plot2DType = 'cartesian' | 'polar' | 'parametric';

/** Default θ range for polar plots (one full revolution). */
export const DEFAULT_POLAR_THETA_RANGE: [number, number] = [0, Math.PI * 2];

/** Default t range for parametric plots. */
export const DEFAULT_PARAMETRIC_T_RANGE: [number, number] = [-10, 10];

/**
 * Module-level default sample count for 2D curve sampling.
 *
 * Pure library file (no React) so it cannot read the settingsStore directly.
 * Workbench mounts a `useEffect` that calls `setDefaultSampleCount(...)` with
 * the value of `advancedPlotSamples` whenever that setting changes, keeping
 * the sampling density in sync with the user's "高级 → 2D 曲线采样点数".
 */
let defaultSampleCount = 800;

/** Update the module-level default sample count used by `sampleFunction` /
 * `samplePolar` / `sampleParametric` / `sampleCurve` when no explicit count
 * is passed. Called from a React effect in Workbench. */
export function setDefaultSampleCount(n: number): void {
  if (!Number.isFinite(n)) return;
  defaultSampleCount = Math.max(2, Math.min(2000, Math.round(n)));
}

/**
 * 读取当前采样密度设置。
 *
 * 存在的理由是一个静默失效的配置：`Plot2DCanvas` 过去总是传入自己算出的
 * 显式 count，于是「高级 → 2D 曲线采样点数」在这条主绘制路径上**完全不生效**
 * （设 400 得 2000，设 1500 也得 2000）。把值暴露出来，画布才能尊重用户设置。
 */
export function getDefaultSampleCount(): number {
  return defaultSampleCount;
}

/**
 * Canvas padding (screen pixels) shared between Plot2DCanvas and RegionZoom
 * so the screen→world coordinate transform is identical in both. Previously
 * each file hard-coded its own copy, which silently drifted.
 */
export const PLOT_PADDING = { left: 48, right: 16, top: 16, bottom: 32 } as const;

/**
 * Canvas 文字统一 UI 字体栈，与 globals.css 的 --font-sans 保持一致。
 * 中文回退紧跟 Inter，避免界面文字与刻度标注之间出现字体 fallback 抖动。
 * 所有 canvas 刻度、交点标签、坐标标注、轴标签均通过该常量组合 ctx.font。
 * 导出供 Plot2DCanvas / FacetGrid 等共享，避免切换模式时刻度字体跳变。
 */
export const PLOT_FONT_FAMILY =
  'Inter, "Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", ui-sans-serif, system-ui, sans-serif';

/**
 * 数据读出（tooltip）用的等宽字体栈，与 globals.css 的 --font-mono 一致，
 * 保证悬浮读数中的坐标数字按列对齐。
 */
export const PLOT_MONO_FAMILY =
  '"JetBrains Mono", "SF Mono", "Fira Code", "Cascadia Code", "Roboto Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/**
 * A fully-resolved 2D curve description: which mode to sample in, the
 * expression(s), and the parameter range for non-cartesian modes.
 *
 * `xRange` (the view window) is NOT part of the spec — cartesian curves
 * re-sample over whatever window is visible, while polar / parametric
 * curves are fully determined by their own parameter range and stay
 * stable under pan & zoom.
 */
export interface Curve2DSpec {
  mode: Plot2DType;
  /** Cartesian y = f(x), polar r = f(θ), or parametric x = f(t). */
  exprX: string;
  /** Parametric y = g(t). Only used when `mode === 'parametric'`. */
  exprY: string;
  /** θ range (polar) / t range (parametric). Ignored for cartesian. */
  paramRange: [number, number];
  /** 可选：用表达式（可含变量，如 `t`、`2*pi`）覆盖 paramRange 的端点。
   *  采样时对实时 scope 求值，变量变化（如滑块调 t）会自动重新采样。
   *  为空 / 非法时回退到 paramRange 的对应数字。 */
  paramMinExpr?: string;
  paramMaxExpr?: string;
}

/**
 * 解析曲线参数范围的端点，支持表达式覆盖。
 * 每个端点：若提供了 `param*Expr` 且能对实时 scope 求值得到有限数，则用之；
 * 否则回退到 `paramRange` 里对应的数字。
 */
export function resolveParamRange(spec: Curve2DSpec): [number, number] {
  const [a, b] = spec.paramRange;
  const evalEndpoint = (expr: string | undefined, fallback: number): number => {
    if (!expr || !expr.trim()) return fallback;
    const compiled = safeCompile(expr);
    if (!compiled) return fallback;
    // 用「实时作用域 + 仅在未定义时补默认」求值：若用户通过滑块把 t 设为某值
    // （如 θ 上限 = t），这里应取真实的 t，而不是被 0 覆盖。x/θ 同理。
    const base = getEvalScope();
    const scope = {
      ...base,
      t: base.t ?? 0,
      x: base.x ?? 0,
      theta: base.theta ?? 0,
      θ: base.θ ?? 0,
    };
    const v = evalNum(compiled, scope);
    return Number.isFinite(v) ? v : fallback;
  };
  return [evalEndpoint(spec.paramMinExpr, a), evalEndpoint(spec.paramMaxExpr, b)];
}

/* ------------------------------------------------------------------ */
/*  Numeric helpers                                                   */
/* ------------------------------------------------------------------ */

/**
 * Compute a "nice" tick step (1 / 2 / 5 × 10^n) for the given range and
 * approximate tick count, plus the list of tick values that fall inside
 * the range (inclusive).
 *
 * Used by the grid + axis renderer: `niceNumber(vx, 10)` returns the
 * major tick step and tick positions for the X axis.
 *
 * The step is chosen so that the number of ticks is close to
 * `targetTickCount` but never exceeds ~10, preventing overly dense grids
 * (e.g. 0.1-unit ticks) that make the graph look blurry.
 */
export function niceNumber(
  range: [number, number],
  targetTickCount: number,
): { tickStep: number; ticks: number[] } {
  const [lo, hi] = range;
  const span = hi - lo;
  if (!Number.isFinite(span) || span <= 0) {
    return { tickStep: 1, ticks: [0] };
  }

  const target = Math.max(2, Math.floor(targetTickCount));
  const roughStep = span / target;
  const exponent = Math.floor(Math.log10(roughStep));
  const fraction = roughStep / Math.pow(10, exponent);

  let normalizedStep: number;
  if (fraction <= 1) normalizedStep = 1;
  else if (fraction <= 2) normalizedStep = 2;
  else if (fraction <= 5) normalizedStep = 5;
  else normalizedStep = 10;

  let step = normalizedStep * Math.pow(10, exponent);

  // Hard cap to avoid dense/blurry ticks (e.g. 0.1-unit grids).
  while (span / step > 10) {
    if (normalizedStep === 1) normalizedStep = 2;
    else if (normalizedStep === 2) normalizedStep = 5;
    else normalizedStep = 10;
    step = normalizedStep * Math.pow(10, exponent);
  }

  const ticks: number[] = [];
  const start = Math.ceil((lo - 1e-12) / step) * step;
  for (let v = start; v <= hi + step * 1e-12; v += step) {
    const snapped = Math.round(v / step) * step;
    if (snapped >= lo - 1e-12 && snapped <= hi + 1e-12) {
      ticks.push(snapped);
    }
  }
  return { tickStep: step, ticks };
}

/**
 * Format a coordinate pair for display in tooltips / readouts.
 *
 * Handles very small / large numbers (scientific notation), trims
 * trailing zeros, and returns "—" for non-finite values.
 */
export function formatCoord(x: number, y: number): string {
  return `(${fmt(x)}, ${fmt(y)})`;
}

/** Format a single number compactly for coordinate display. */
function fmt(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const abs = Math.abs(v);
  if (abs >= 1e5 || abs < 1e-3) {
    return v.toExponential(2).replace('e+', 'e').replace('e-0', 'e-');
  }
  const s = v.toFixed(3);
  return parseFloat(s).toString();
}

/**
 * Auto-compute a Y range from sampled points with 10% padding on each
 * side. Returns a sensible default `[-6, 6]` when no finite samples
 * exist, and gives a flat line some breathing room.
 */
export function autoYRange(samples: PlotSample[]): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const s of samples) {
    if (Number.isFinite(s.y)) {
      if (s.y < min) min = s.y;
      if (s.y > max) max = s.y;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return [-6, 6];
  }
  if (min === max) {
    const pad = Math.max(1, Math.abs(min) * 0.1);
    return [min - pad, max + pad];
  }
  const pad = (max - min) * 0.1;
  return [min - pad, max + pad];
}

/* ------------------------------------------------------------------ */
/*  Sampling                                                          */
/* ------------------------------------------------------------------ */

/**
 * Sample a math expression across a range.
 *
 * @param expr     Math expression (mathjs syntax). `x` is the variable
 *                 for cartesian & polar; `t` (or `x`) for parametric.
 * @param xRange   The parameter range `[lo, hi]`.
 * @param plotType `'cartesian'` (y = f(x)), `'polar'` (r = f(θ), θ = x,
 *                 plotted as (r·cos θ, r·sin θ)), or `'parametric'`
 *                 (expression evaluates to `[x, y]` for each t).
 * @param count    Number of sample points (clamped to [2, 2000]).
 * @returns        Array of `{ x, y }` samples. Points where evaluation
 *                 fails or yields a non-real value get `NaN` (rendered
 *                 as gaps). Returns `[]` if the expression won't compile.
 */
export function sampleFunction(
  expr: string,
  xRange: [number, number],
  plotType: Plot2DType = 'cartesian',
  count = defaultSampleCount,
): PlotSample[] {
  if (!expr || !expr.trim()) return [];
  // Defensive: reject malformed ranges so downstream code never hits a
  // TypeError by destructuring null/undefined or looping NaN spans.
  if (
    !Array.isArray(xRange) || xRange.length !== 2 ||
    !Number.isFinite(xRange[0]) || !Number.isFinite(xRange[1]) ||
    xRange[0] === xRange[1]
  ) {
    return [];
  }
  // Compile via the LRU cache: re-sampling the same expression (slider
  // drags, scope changes) reuses the parsed expression instead of
  // re-parsing on every call.
  let compiled: { evaluate: (scope?: Record<string, unknown>) => unknown };
  try {
    compiled = compileCached(expr);
  } catch {
    return [];
  }

  const [lo, hi] = xRange;
  const n = Math.max(2, Math.min(2000, Math.floor(count)));
  const samples: PlotSample[] = new Array(n);

  // 复用同一个求值作用域（而不是每个采样点都 getEvalScope 复制整个 scope）。
  // scope 的复制是采样阶段的最大 CPU 开销（拖动滑块时每帧 800~2000 次），
  // 改为一次复制 + 原位改写参数，动画可逼近 Desmos 的流畅度。
  const scope = getEvalScope();

  for (let i = 0; i < n; i++) {
    const t = lo + ((hi - lo) * i) / (n - 1);
    let xVal: number;
    let yVal: number;
    try {
      if (plotType === 'polar') {
        // r = f(θ), θ = x. Convert to cartesian for rendering.
        scope.x = t; scope.t = t;
        const r = toNumber(compiled.evaluate(scope));
        xVal = r * Math.cos(t);
        yVal = r * Math.sin(t);
      } else if (plotType === 'parametric') {
        // Expression should evaluate to [x(t), y(t)].
        scope.t = t; scope.x = t;
        const v = compiled.evaluate(scope);
        if (Array.isArray(v) && v.length >= 2) {
          xVal = toNumber(v[0]);
          yVal = toNumber(v[1]);
        } else {
          xVal = NaN;
          yVal = NaN;
        }
      } else {
        // cartesian: y = f(x)
        xVal = t;
        scope.x = t;
        yVal = toNumber(compiled.evaluate(scope));
      }
    } catch {
      xVal = NaN;
      yVal = NaN;
    }
    samples[i] = { x: xVal, y: yVal };
  }

  // Post-process: detect asymptote-like discontinuities (e.g. tan x near
  // π/2) where a finite-but-huge value sits between two opposite-sign
  // neighbors, and convert them to NaN gaps so the polyline lifts the pen.
  if (plotType === 'cartesian') {
    for (let i = 1; i < n - 1; i++) {
      const prev = samples[i - 1].y;
      const cur = samples[i].y;
      const next = samples[i + 1].y;
      if (!Number.isFinite(prev) || !Number.isFinite(cur) || !Number.isFinite(next)) continue;
      const signFlip = Math.sign(prev) !== Math.sign(next) && prev !== 0 && next !== 0;
      const hugeCur = Math.abs(cur) > Math.abs(prev) * 5 && Math.abs(cur) > Math.abs(next) * 5;
      if (signFlip && hugeCur) {
        samples[i].y = NaN;
      }
    }

    // Desmos 式质量升级：自适应加密（弯曲大/跳跃大的区间二分细分）
    // + 跳跃断点检测（同号大跳变如 1/(x-1)^2、floor 也会抬笔）。
    return adaptiveRefineCartesian(samples, compiled, scope, lo, hi);
  }

  return samples;
}

/* ------------------------------------------------------------------ */
/*  Adaptive refinement (Desmos-style)                                */
/* ------------------------------------------------------------------ */

/** 自适应细分最大深度（每层对可疑区间二分，总点数上限 4n）。 */
const REFINE_DEPTH = 4;
/** 段间转角阈值（归一化后，弧度）。超过则细分。 */
const TURN_ANGLE = 0.6;
/** 跳跃候选阈值：|Δy| 超过稳健值域的该倍数 → 中点求值验证断点。 */
const JUMP_CANDIDATE = 0.5;
/** 断点验证：中点实际值偏离线性插值超过 jump 的该比例 → 判为断点抬笔。 */
const JUMP_VERIFY = 0.3;

/**
 * 对笛卡尔采样做一次自适应加密与断点检测。
 *
 *  1. 细分：相邻两段在「y 按稳健值域归一化」的空间里转角超过阈值时二分，
 *     最多 REFINE_DEPTH 层 —— 曲线弯曲处（如 sin(20x)、|x| 的角点）
 *     会自动加密，平缓处保持稀疏，点数总预算 4n。
 *  2. 断点：相邻有限样本间 |Δy| 超过稳健值域 50% 时作为候选，用中点求值
 *     验证 —— 中点值偏离线性插值（真有竖直渐近线/跳跃，如 tan、floor、
 *     1/(x-1)²）则插 NaN 抬笔；陡峭但连续的曲线（exp）验证通过保留连线。
 *
 * 值域用 P5–P95 分位数而非 min/max：tan 的渐近线巨值不再主导阈值，
 * 这是朴素极差检测漏掉渐近线的根因。
 */
function adaptiveRefineCartesian(
  samples: PlotSample[],
  compiled: { evaluate: (scope?: Record<string, unknown>) => unknown },
  scope: Record<string, unknown>,
  lo: number,
  hi: number,
): PlotSample[] {
  // 1) 稳健值域：以全极差为基准；样本足够时用 P5–P95 分位数覆盖 ——
  //    tan 的渐近线巨值不再主导阈值（朴素极差检测漏检渐近线的根因）。
  let yMin = Infinity;
  let yMax = -Infinity;
  const ys: number[] = [];
  for (const s of samples) {
    if (!Number.isFinite(s.y)) continue;
    ys.push(s.y);
    if (s.y < yMin) yMin = s.y;
    if (s.y > yMax) yMax = s.y;
  }
  if (!Number.isFinite(yMin)) return samples; // 全 NaN：无段可言
  let ySpan = yMax - yMin;
  if (ys.length >= 8) {
    ys.sort((a, b) => a - b);
    const p5 = ys[Math.floor(ys.length * 0.05)];
    const p95 = ys[Math.min(ys.length - 1, Math.floor(ys.length * 0.95))];
    if (p95 - p5 > 1e-9) ySpan = p95 - p5;
  }
  if (ySpan < 1e-9) ySpan = 1; // 完全平坦（常数）兜底

  // 2) 找可疑区间索引（转角大 / 跳变大），逐层二分。
  //    用 segments 数组持有 [x0, y0, x1, y1] 四元组，避免对象开销。
  //    没有有效段（如 sqrt(-x) 全 NaN）时原样返回，保持 NaN gap 行为。
  type Seg = [number, number, number, number];
  let segs: Seg[] = [];
  for (let i = 0; i + 1 < samples.length; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    if (Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(b.x) && Number.isFinite(b.y)) {
      segs.push([a.x, a.y, b.x, b.y]);
    }
  }
  if (segs.length === 0) return samples;

  const evalAt = (x: number): number => {
    scope.x = x;
    return toNumber(compiled.evaluate(scope));
  };
  /** 中点求值为无穷的段（竖直渐近线穿段），输出阶段统一抬笔。 */
  const infMids = new Set<number>();

  for (let depth = 0; depth < REFINE_DEPTH; depth++) {
    const xs = (hi - lo) || 1;
    const turn = (s1: Seg, s2: Seg): number => {
      // 归一化方向向量的转角：x 除以 span、y 除以 span 归到同一尺度，
      // 转角才反映真实弯曲程度（否则 x 跨度或 y 尺度会主导判定）。
      const a1 = Math.atan2((s1[3] - s1[1]) / ySpan, (s1[2] - s1[0]) / xs);
      const a2 = Math.atan2((s2[3] - s2[1]) / ySpan, (s2[2] - s2[0]) / xs);
      let d = Math.abs(a2 - a1);
      if (d > Math.PI) d = 2 * Math.PI - d;
      return d;
    };
    const next: Seg[] = [];
    let added = 0;
    const CAP = samples.length * 4;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const last = next[next.length - 1];
      next.push(s);
      if (next.length >= CAP) continue;
      const steepTurn = last && turn(last, s) > TURN_ANGLE;
      const bigJump = Math.abs(s[3] - s[1]) > JUMP_CANDIDATE * ySpan;
      if (!steepTurn && !bigJump) continue;
      const xm = (s[0] + s[2]) / 2;
      const ym = evalAt(xm);
      if (!Number.isFinite(ym)) {
        // 中点求值无穷/失败（如 1/(x-1)^2 在 x=1）→ 竖直渐近线穿段而过，
        // 无法用中点拆分；记录为断点，输出阶段在此抬笔。
        infMids.add(xm);
        continue;
      }
      // 跳跃候选但中点贴合线性插值 → 陡峭但连续（exp / 直线），不细分。
      if (!steepTurn && bigJump && Math.abs(ym - (s[1] + s[3]) / 2) <= Math.abs(s[3] - s[1]) * JUMP_VERIFY) {
        continue;
      }
      next[next.length - 1] = [s[0], s[1], xm, ym];
      next.push([xm, ym, s[2], s[3]]);
      added++;
    }
    if (added === 0) break;
    segs = next;
  }

  // 3) 输出 + 断点抬笔：跳跃候选且中点验证失败、或中点求值无穷 → 插 NaN。
  //    另：segs 只含有限点，求值失败区两侧的段不相连 —— 输出时若相邻两段
  //    的终点/起点不衔接（中间跨过了 NaN 区域），插入 NaN 防止渲染连线跨坑。
  const out: PlotSample[] = [];
  let lastX = NaN;
  for (let i = 0; i < segs.length; i++) {
    const [x0, y0, x1, y1] = segs[i];
    if (out.length === 0) {
      out.push({ x: x0, y: y0 });
    } else if (x0 !== lastX) {
      out.push({ x: NaN, y: NaN });
      out.push({ x: x0, y: y0 });
    }
    const jump = Math.abs(y1 - y0);
    let lift = false;
    if (jump > JUMP_CANDIDATE * ySpan) {
      const ym = evalAt((x0 + x1) / 2);
      const midInterp = (y0 + y1) / 2;
      // 中点远离线性插值（偏向上/下无穷）→ 视为断点抬笔。
      if (!Number.isFinite(ym) || Math.abs(ym - midInterp) > jump * JUMP_VERIFY) lift = true;
    }
    if (!lift && infMids.has((x0 + x1) / 2)) lift = true;
    if (lift) out.push({ x: NaN, y: NaN });
    out.push({ x: x1, y: y1 });
    lastX = x1;
  }
  return out;
}

/**
 * Sample a polar curve r = f(θ) over an explicit θ range.
 *
 * The expression may reference `x`, `t`, or `theta` — all three are bound
 * to the current θ, matching the engine's `polar(...)` / `polarplot(...)`
 * conventions. Each sample is converted to cartesian
 * `(r·cos θ, r·sin θ)` for rendering.
 *
 * Samples are returned in PARAMETER ORDER (θ ascending) and never
 * re-sorted by x — the renderer connects them as a polyline, so sorting
 * would scramble closed curves (e.g. a circle). Points where evaluation
 * fails or yields a non-real / non-finite value become `{ NaN, NaN }`,
 * which the renderer draws as a pen-up gap (same convention as
 * `sampleFunction`).
 *
 * @param expr     r(θ) expression (mathjs syntax).
 * @param thetaMin θ range lower bound.
 * @param thetaMax θ range upper bound.
 * @param count    Number of sample points (clamped to [2, 2000]).
 * @returns        Array of `{ x, y }` samples, or `[]` when the range is
 *                 malformed or the expression won't compile.
 */
export function samplePolar(
  expr: string,
  thetaMin: number,
  thetaMax: number,
  count = defaultSampleCount,
): PlotSample[] {
  if (!expr || !expr.trim()) return [];
  if (
    !Number.isFinite(thetaMin) || !Number.isFinite(thetaMax) ||
    thetaMin === thetaMax
  ) {
    return [];
  }
  let compiled: { evaluate: (scope?: Record<string, unknown>) => unknown };
  try {
    compiled = compileCached(expr);
  } catch {
    return [];
  }

  const n = Math.max(2, Math.min(2000, Math.floor(count)));
  const samples: PlotSample[] = new Array(n);
  const scope = getEvalScope();
  for (let i = 0; i < n; i++) {
    const theta = thetaMin + ((thetaMax - thetaMin) * i) / (n - 1);
    let xVal: number;
    let yVal: number;
    try {
      // Bind both `theta` and the unicode `θ` (normalizeSymbols turns the
      // latin `theta` into `θ` for display, so the stored expression may
      // reference either spelling).
      scope.x = theta; scope.t = theta; scope.theta = theta; scope.θ = theta;
      const r = toNumber(compiled.evaluate(scope));
      xVal = r * Math.cos(theta);
      yVal = r * Math.sin(theta);
    } catch {
      xVal = NaN;
      yVal = NaN;
    }
    samples[i] = { x: xVal, y: yVal };
  }
  return samples;
}

/**
 * Sample a parametric curve x = f(t), y = g(t) over an explicit t range.
 *
 * Both expressions may reference `t` (and `x`, bound to t, for parity
 * with the engine's simple-mode conventions). Unlike the legacy
 * `'parametric'` branch of `sampleFunction` (which expects ONE expression
 * evaluating to a `[x, y]` vector), this takes the two component
 * expressions separately — sidestepping the mathjs Matrix-vs-Array
 * pitfall entirely.
 *
 * Samples are returned in PARAMETER ORDER (t ascending) and never
 * re-sorted by x, so closed / self-intersecting curves (circles,
 * Lissajous figures) render correctly. A point becomes `{ NaN, NaN }`
 * (pen-up gap) when either component fails to evaluate or yields a
 * non-real value — e.g. the t = 0 sample of `x = 1/t`.
 *
 * @param exprX x(t) expression (mathjs syntax).
 * @param exprY y(t) expression (mathjs syntax).
 * @param tMin  t range lower bound.
 * @param tMax  t range upper bound.
 * @param count Number of sample points (clamped to [2, 2000]).
 * @returns     Array of `{ x, y }` samples, or `[]` when the range is
 *              malformed or either expression won't compile.
 */
export function sampleParametric(
  exprX: string,
  exprY: string,
  tMin: number,
  tMax: number,
  count = defaultSampleCount,
): PlotSample[] {
  if (!exprX || !exprX.trim() || !exprY || !exprY.trim()) return [];
  if (
    !Number.isFinite(tMin) || !Number.isFinite(tMax) ||
    tMin === tMax
  ) {
    return [];
  }
  let compiledX: { evaluate: (scope?: Record<string, unknown>) => unknown };
  let compiledY: { evaluate: (scope?: Record<string, unknown>) => unknown };
  try {
    compiledX = compileCached(exprX);
    compiledY = compileCached(exprY);
  } catch {
    return [];
  }

  const n = Math.max(2, Math.min(2000, Math.floor(count)));
  const samples: PlotSample[] = new Array(n);
  const scope = getEvalScope();
  for (let i = 0; i < n; i++) {
    const t = tMin + ((tMax - tMin) * i) / (n - 1);
    let xVal: number;
    let yVal: number;
    try {
      scope.t = t; scope.x = t;
      xVal = toNumber(compiledX.evaluate(scope));
      yVal = toNumber(compiledY.evaluate(scope));
    } catch {
      xVal = NaN;
      yVal = NaN;
    }
    samples[i] = { x: xVal, y: yVal };
  }
  return samples;
}

/**
 * Sample a fully-resolved curve spec.
 *
 * - cartesian  → adaptive recursive sampling (`sampleAdaptive`) over the
 *                 view-following window, then universal break detection;
 * - polar      → adaptive parametric sampling (`sampleParametricAdaptive`)
 *                 with r = f(θ) → (r·cos θ, r·sin θ), stable under pan/zoom;
 * - parametric → adaptive parametric sampling (`sampleParametricAdaptive`)
 *                 over x = f(t), y = g(t).
 *
 * All branches keep their natural order (x ascending for cartesian, t/θ
 * ascending for polar/parametric) so closed / self-intersecting curves
 * render correctly.
 */
export function sampleCurve(
  spec: Curve2DSpec,
  xRange: [number, number],
  count = defaultSampleCount,
): PlotSample[] {
  const opts: AdaptiveOptions = {
    // Map the user-facing sample count onto the adaptive budget: the coarse
    // grid is a fraction of `count`, and the recursion is capped so the total
    // never explodes on high-frequency curves.
    initSegments: Math.max(16, Math.min(256, Math.round(count / 8))),
    maxPoints: Math.max(1024, Math.min(4000, count * 4)),
  };
  if (spec.mode === 'polar') {
    const compiledX = safeCompile(spec.exprX);
    if (!compiledX) return [];
    const range = resolveParamRange(spec);
    const scope = getEvalScope();
    const bind = (t: number): void => {
      scope.x = t; scope.t = t; scope.theta = t; scope.θ = t;
    };
    const px = (t: number): number => {
      bind(t);
      const r = evalNum(compiledX, scope);
      return r * Math.cos(t);
    };
    const py = (t: number): number => {
      bind(t);
      const r = evalNum(compiledX, scope);
      return r * Math.sin(t);
    };
    return sampleParametricAdaptive(px, py, range, opts);
  }
  if (spec.mode === 'parametric') {
    const compiledX = safeCompile(spec.exprX);
    const compiledY = safeCompile(spec.exprY);
    if (!compiledX || !compiledY) return [];
    const range = resolveParamRange(spec);
    const scope = getEvalScope();
    const px = (t: number): number => { scope.t = t; scope.x = t; return evalNum(compiledX, scope); };
    const py = (t: number): number => { scope.t = t; scope.x = t; return evalNum(compiledY, scope); };
    return sampleParametricAdaptive(px, py, range, opts);
  }
  // cartesian
  const samples = sampleAdaptive(spec.exprX, xRange, opts);
  return detectBreaks(samples);
}

/* ------------------------------------------------------------------ */
/*  Structured sample report — "why is this curve invisible?"         */
/* ------------------------------------------------------------------ */

/**
 * 一条曲线画不出来的原因。
 *
 * 此前 `sampleCurve` 把「编译失败」「定义域内没有实数值」「范围非法」
 * 全都返回 `[]`，调用方无法区分，只能画一张空白画布 —— 这是「写了脚本
 * 但画不出来、还不知道为什么」的根因。这里把失败原因结构化。
 */
export type SampleFailureCode =
  | 'invalidRange'
  | 'compileFailed'
  | 'noRealValues'
  | 'tooFewFinite';

/** 采样结果的可观测描述。`failure === null` 表示可以正常绘制。 */
export interface SampleReportData {
  /** 请求的采样预算（点数）。 */
  requested: number;
  /** 实际得到有限坐标的点数。 */
  finite: number;
  /** NaN 断点数量（渐近线、定义域缺口）。 */
  gaps: number;
  /** finite / 实际采样点数，落在 [0, 1]。 */
  finiteRatio: number;
  /** 所有有限点缩成一个点（如极坐标 r=0），屏幕上只会出现一个像素。 */
  degenerate: boolean;
  failure: { code: SampleFailureCode; detail?: string } | null;
}

/** 一次带报告的采样：点集 + 为什么（不）能画。 */
export interface SampledCurve {
  points: PlotSample[];
  report: SampleReportData;
}

/**
 * 从已采样点反推报告。
 *
 * @param points          采样点（NaN 表示断点）
 * @param requested       采样预算，仅用于展示
 * @param compileFailure  编译阶段已判定失败时传入错误信息
 */
export function summarizeSamples(
  points: PlotSample[],
  requested: number,
  compileFailure?: string,
): SampleReportData {
  let finite = 0;
  let gaps = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const p of points) {
    if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
      finite++;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    } else {
      gaps++;
    }
  }

  // 分母用实际采样点数（自适应采样会返回多于/少于预算的点），
  // 这样有限点比例才有物理意义。
  const sampled = points.length > 0 ? points.length : Math.max(1, requested);
  const finiteRatio = Math.min(1, finite / sampled);
  const degenerate = finite > 0 && maxX - minX < 1e-12 && maxY - minY < 1e-12;

  let failure: SampleReportData['failure'] = null;
  if (compileFailure) {
    failure = { code: 'compileFailed', detail: compileFailure };
  } else if (finite === 0) {
    failure = { code: 'noRealValues' };
  } else if (finite < 2 || finiteRatio < 0.02) {
    failure = { code: 'tooFewFinite', detail: `${finite}/${sampled}` };
  }

  return { requested, finite, gaps, finiteRatio, degenerate, failure };
}

/**
 * `sampleCurve` 的可诊断版本：同样是采样，但永远返回「为什么画不出来」。
 *
 * 与 `sampleCurve` 使用完全相同的采样路径（自适应细分 / 断点检测），
 * 因此可以作为预检使用而不会与渲染结果分叉。
 */
export function sampleCurveWithReport(
  spec: Curve2DSpec,
  xRange: [number, number],
  count = defaultSampleCount,
): SampledCurve {
  const requested = Math.max(2, Math.min(2000, Math.floor(count)));
  const invalidRange = (): SampledCurve => ({
    points: [],
    report: {
      requested,
      finite: 0,
      gaps: 0,
      finiteRatio: 0,
      degenerate: false,
      failure: { code: 'invalidRange' },
    },
  });

  if (
    !Array.isArray(xRange) ||
    xRange.length !== 2 ||
    !Number.isFinite(xRange[0]) ||
    !Number.isFinite(xRange[1]) ||
    xRange[0] === xRange[1]
  ) {
    return invalidRange();
  }

  // 编译探测：`sampleCurve` 在编译失败时和「定义域为空」一样返回 []，
  // 这里单独确认一次才能把两种原因分开。compileCached 有 LRU，探测
  // 本身不会重复解析。
  const targets = spec.mode === 'parametric' ? [spec.exprX, spec.exprY] : [spec.exprX];
  for (const target of targets) {
    if (!target || !target.trim()) {
      return { points: [], report: summarizeSamples([], requested, 'empty expression') };
    }
    try {
      compileCached(target);
    } catch (err) {
      return {
        points: [],
        report: summarizeSamples([], requested, err instanceof Error ? err.message : String(err)),
      };
    }
  }

  let points: PlotSample[];
  try {
    points = sampleCurve(spec, xRange, requested);
  } catch (err) {
    return {
      points: [],
      report: summarizeSamples([], requested, err instanceof Error ? err.message : String(err)),
    };
  }
  return { points, report: summarizeSamples(points, requested) };
}

/** Compile via the LRU cache, returning null on parse failure. */
function safeCompile(
  expr: string,
): { evaluate: (scope?: Record<string, unknown>) => unknown } | null {
  if (!expr || !expr.trim()) return null;
  try {
    return compileCached(expr);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/*  Adaptive sampling & break detection                               */
/* ------------------------------------------------------------------ */

/** Options for adaptive sampling (`sampleAdaptive` / `sampleParametricAdaptive`). */
export interface AdaptiveOptions {
  /** Maximum recursion depth per initial segment. Default 14. */
  maxDepth?: number;
  /** Number of initial coarse segments. Default 64. */
  initSegments?: number;
  /**
   * Deviation tolerance, in the curve's own units:
   *  - cartesian: midpoint-to-chord |y| deviation on y = f(x);
   *  - parametric/polar: midpoint-to-chord euclidean distance.
   * A segment is split while its sampled midpoint deviates more than this.
   * Default 1e-3.
   */
  tol?: number;
  /** Hard cap on output points. Default 4000. */
  maxPoints?: number;
  /** Screen-space scale (world units per pixel) for tol interpretation. */
  screenspaceScaler?: number;
}

/** Evaluate a cartesian expression to a number, or NaN on any failure. */
function evalNum(compiled: { evaluate: (scope?: Record<string, unknown>) => unknown }, scope: Record<string, unknown>): number {
  try {
    return toNumber(compiled.evaluate(scope));
  } catch {
    return NaN;
  }
}

/** 向定义域边缘 / 奇点逼近的二分层数：缺口宽度缩到初始间隔的 1/2¹⁰。 */
const EDGE_DEPTH = 10;
/** 逼近探出的区间交回正常细分时，最多再细分的层数。 */
const REFINE_LEVELS = 5;

/**
 * Adaptive (recursive subdivison) sampling for a cartesian curve y = f(x).
 *
 * Replaces blind uniform sampling: starts from a sparse grid and bisects
 * any segment whose midpoint deviates from the chord by more than `tol`,
 * down to `maxDepth`. This concentrates points where the curve is curvy
 * (`sin(1/x)`, steep `1/x`) and thins out where it is flat — without
 * wasting points or dropping peaks.
 *
 * **Inline asymptote detection** — a robust, budget-independent break:
 * once the global |y| scale is known (from a coarse pre-scan), a segment
 * whose endpoints have *opposite signs and both exceed half the global
 * maximum magnitude* is treated as a vertical wall (e.g. `tan` at π/2,
 * `1/x` at 0). The pen is lifted there (a `NaN` gap) instead of spending
 * budget subdividing the unbounded approach. This distinguishes a genuine
 * asymptote from a legitimate zero crossing (small-magnitude sign flip)
 * and from a steep-but-smooth line (`y = 1000x` — sign flip only at the
 * origin, where both values are small).
 *
 * Non-finite values (NaN / ±Infinity) also break the pen. `maxDepth` +
 * `maxPoints` double-guard against pathological inputs.
 */
export function sampleAdaptive(
  expr: string,
  xRange: [number, number],
  opts: AdaptiveOptions = {},
): PlotSample[] {
  if (!expr || !expr.trim()) return [];
  if (
    !Array.isArray(xRange) || xRange.length !== 2 ||
    !Number.isFinite(xRange[0]) || !Number.isFinite(xRange[1]) ||
    xRange[0] === xRange[1]
  ) {
    return [];
  }

  let compiled: { evaluate: (scope?: Record<string, unknown>) => unknown };
  try {
    compiled = compileCached(expr);
  } catch {
    return [];
  }

  const { maxDepth = 14, initSegments = 64, tol = 1e-3, maxPoints = 4000 } = opts;
  const [lo, hi] = xRange;
  const segs = Math.max(1, Math.min(initSegments, 4096));
  const dx = (hi - lo) / segs;

  const scope = getEvalScope();
  const f = (x: number): number => {
    scope.x = x;
    return evalNum(compiled, scope);
  };
  // Cached f values so we don't re-evaluate segment endpoints.
  const cache = new Map<number, number>();
  const ev = (x: number): number => {
    if (!cache.has(x)) cache.set(x, f(x));
    return cache.get(x)!;
  };

  // Coarse pre-scan to establish the function's typical |y| scale. This is
  // the reference for the inline asymptote test below and for the relative
  // subdivision tolerance (an absolute 1e-3 over a wide-y-range function such
  // as `tan` would exhaust the point budget on smooth regions before ever
  // reaching the asymptote wall).
  let maxAbs = 1;
  for (let i = 0; i <= segs; i++) {
    const y = ev(lo + i * dx);
    if (Number.isFinite(y)) maxAbs = Math.max(maxAbs, Math.abs(y));
  }
  const scale = Math.max(1, maxAbs);
  const effectiveTol = tol * scale;
  const wallThreshold = 0.5 * maxAbs;

  const out: PlotSample[] = [];
  const result = new Set<number>();

  // `push` records a real (finite) point; `pushGap` records a pen-up marker
  // that is exempt from the x-dedup set so it always survives to the output.
  const push = (x: number): void => {
    if (result.has(x) || out.length >= maxPoints) return;
    result.add(x);
    out.push({ x, y: ev(x) });
  };
  const pushGap = (x: number): void => {
    if (out.length >= maxPoints) return;
    out.push({ x, y: NaN });
  };
  /**
   * 从有限端 `from` 向非有限的一侧 `to` 二分逼近：探测点有限就记录并把它
   * 当作新的有限端，否则把它当作新的非有限端。没有它，曲线会停在离定义域
   * 边缘（或可去奇点）半个采样间隔处 —— sin(x)/x 的峰顶缺一截、sqrt(1-x²)
   * 到不了端点。必须是真的二分：边缘离哪一端更近事先并不知道。
   */
  const approach = (from: number, to: number): number => {
    let lo = from;
    let hi = to;
    for (let d = 0; d < EDGE_DEPTH && out.length < maxPoints; d++) {
      const m = (lo + hi) / 2;
      if (Number.isFinite(ev(m))) {
        push(m);
        lo = m;
      } else {
        hi = m;
      }
    }
    return lo;
  };

  // 按层广度优先：所有区间先细到第 d 层，才有人进第 d+1 层，预算才分得公平。
  // 此前用栈做深度优先、区间从右往左处理 —— 极点附近的指数级细分会在
  // 轮到左侧区间之前就把预算耗尽，1/(x-1)² 整条左支、cot(x) 最左边一支
  // 就是这样凭空消失的。输出最后按 x 排序，处理顺序本身不影响结果。
  type Segment = { a: number; b: number; depth: number };
  /** 处理一个区间：要么记下三个点，要么把两个半段交给下一层（`next`）。 */
  const step = (a: number, b: number, depth: number, next: Segment[]): void => {
    const mid = (a + b) / 2;
    const fa = ev(a);
    const fb = ev(b);
    const fm = ev(mid);

    // Break detection: any non-finite value → lift the pen across this gap.
    if (!Number.isFinite(fa) || !Number.isFinite(fb) || !Number.isFinite(fm)) {
      const aFin = Number.isFinite(fa);
      const bFin = Number.isFinite(fb);
      const mFin = Number.isFinite(fm);
      // 两端有限、中点非有限：段内有一个奇点。两侧异号（1/x 在 0）或两侧
      // 很陡（1/(x-1)²）都是真极点，两端之间必须抬笔，否则会被画成竖线；
      // 两侧都平（sin(x)/x 在 0 的可去奇点）则保持连线，不在峰顶留缺口。
      if (aFin && bFin && !mFin) {
        const steep = (q: number, end: number): boolean =>
          !Number.isFinite(q) || Math.abs(q - end) > 0.25 * Math.abs(end) + effectiveTol;
        const q1 = ev(a + (b - a) / 4);
        const q3 = ev(a + (3 * (b - a)) / 4);
        if (fa * fb < 0 || steep(q1, fa) || steep(q3, fb)) pushGap(mid);
      }
      // 有限的一侧向奇点（或定义域边缘）逼近，曲线画到边而不是停在半路。
      // 探出的那一段只有在边缘处**有界**时才交回正常的细分（定义域边缘、
      // 可去奇点）；极点处无界，细分会在那里指数级地耗尽预算、把曲线
      // 其余部分饿死 —— 而二分点本身对 1/x、ln(x) 这类奇点已是天然的
      // 对数等距采样，足够画了。
      const bounded = (edge: number, ref: number): boolean =>
        Math.abs(ev(edge)) <= 8 * (Math.abs(ev(ref)) + effectiveTol);
      if (aFin) {
        const lo = approach(a, mFin ? b : mid);
        if (depth < maxDepth && lo > a && bounded(lo, a)) {
          next.push({ a, b: lo, depth: Math.max(depth + 1, maxDepth - REFINE_LEVELS) });
        }
      }
      if (bFin) {
        const hi = approach(b, mFin ? a : mid);
        if (depth < maxDepth && hi < b && bounded(hi, b)) {
          next.push({ a: hi, b, depth: Math.max(depth + 1, maxDepth - REFINE_LEVELS) });
        }
      }
      // 两端都非有限、中点有限：段里藏着一段很窄的定义域（孤岛），
      // 从中点向两侧探出它的边界，再在边界之间做一次正常的细分，
      // 别让它整段消失、也别只剩几个点。
      if (!aFin && !bFin && mFin) {
        const left = approach(mid, a);
        const right = approach(mid, b);
        if (depth < maxDepth && right > left) {
          next.push({ a: left, b: right, depth: Math.max(depth + 1, maxDepth - REFINE_LEVELS) });
        }
      }
      push(a);
      push(b);
      return;
    }

    // Inline asymptote detection: opposite-signed endpoints that are BOTH
    // large relative to the global scale → vertical wall. Lift the pen and
    // stop subdividing so the budget isn't wasted on the unbounded approach.
    if (fa * fb < 0 && Math.abs(fa) > wallThreshold && Math.abs(fb) > wallThreshold) {
      push(a);
      pushGap(b);
      return;
    }

    // Midpoint-to-chord deviation (relative tolerance).
    const deviation = Math.abs(fm - (fa + fb) / 2);
    if (deviation > effectiveTol && depth < maxDepth && out.length < maxPoints) {
      next.push({ a, b: mid, depth: depth + 1 });
      next.push({ a: mid, b, depth: depth + 1 });
    } else {
      push(a);
      push(mid);
      push(b);
    }
  };

  let level: Segment[] = [];
  for (let i = 0; i < segs; i++) level.push({ a: lo + i * dx, b: lo + (i + 1) * dx, depth: 0 });
  while (level.length) {
    const nextLevel: Segment[] = [];
    for (const s of level) step(s.a, s.b, s.depth, nextLevel);
    level = nextLevel;
  }

  // Cartesian: sort by x (NaN gap markers carry a finite x and sort with
  // the rest), then collapse consecutive real points that share an x. A NaN
  // gap is always kept even when it shares an x with a real point (pen-up),
  // and a real point following a gap is kept too (pen-down).
  //
  // 同一 x 上抬笔标记必须排在真实点之前，且不依赖区间的处理顺序：
  // 渐近线右侧的真实点 b 与左侧区间在 b 处的抬笔标记 x 相同，谁在前
  // 决定了是「抬笔再落笔」还是「先把墙画完再抬笔」—— tan(x) 的每条
  // 渐近线都曾被画成一根贯穿画布的竖线，根因就在这里。
  out.sort((p, q) => {
    if (p.x !== q.x) return p.x - q.x;
    const pGap = !Number.isFinite(p.y);
    const qGap = !Number.isFinite(q.y);
    return pGap === qGap ? 0 : pGap ? -1 : 1;
  });
  let result2: PlotSample[] = out;
  if (out.length > 1) {
    const deduped: PlotSample[] = [out[0]];
    for (let i = 1; i < out.length; i++) {
      const prev = deduped[deduped.length - 1];
      const sameX = out[i].x === prev.x;
      if (!sameX || !Number.isFinite(out[i].y) || !Number.isFinite(prev.y)) {
        deduped.push(out[i]);
      }
    }
    result2 = deduped;
  }
  return verifyAsymptotes(result2, ev);
}

/**
 * 预算耗尽时的兜底校验。
 *
 * 细分以 `out.length < maxPoints` 为闸：预算用完后，剩下的段不再细分、
 * 也未经中点验证就直接输出。若此时另一处恰好有一个极大的预扫幅值，
 * 内联的「两侧都超过半个全局幅值」判据对这些渐近线就失效了。
 *
 * 这里只看**异号且两侧都不小**的相邻有限点：正常曲线过零时两侧都很小，
 * 不会成为候选；真正的极点两侧一个很大的正数挨着一个很大的负数。
 * 对候选再求一次中点：落在两端区间之外（超出 1/4 跨度）即判为渐近线抬笔。
 */
function verifyAsymptotes(
  samples: PlotSample[],
  ev: (x: number) => number,
): PlotSample[] {
  // 稳健尺度：|y − 中位数| 的中位数。比「全局最大幅值」可靠得多。
  const ys: number[] = [];
  for (const s of samples) if (Number.isFinite(s.y)) ys.push(s.y);
  if (ys.length < 16) return samples;
  ys.sort((a, b) => a - b);
  const median = ys[ys.length >> 1];
  const devs = ys.map((y) => Math.abs(y - median)).sort((a, b) => a - b);
  const robust = Math.max(1.4826 * devs[devs.length >> 1], 1e-9);
  const threshold = 4 * robust;

  let candidate = false;
  for (let i = 1; i < samples.length; i++) {
    const p = samples[i - 1].y;
    const q = samples[i].y;
    if (p * q < 0 && Math.min(Math.abs(p), Math.abs(q)) > threshold) {
      candidate = true;
      break;
    }
  }
  if (!candidate) return samples;

  const out: PlotSample[] = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const prev = out.length ? out[out.length - 1] : null;
    if (prev && Number.isFinite(prev.y) && Number.isFinite(s.y)) {
      const p = prev.y;
      const q = s.y;
      if (p * q < 0 && Math.min(Math.abs(p), Math.abs(q)) > threshold) {
        const m = ev((prev.x + s.x) / 2);
        const lo = Math.min(p, q);
        const hi = Math.max(p, q);
        const slack = 0.25 * (hi - lo);
        if (!Number.isFinite(m) || m < lo - slack || m > hi + slack) {
          out.push({ x: s.x, y: NaN });
        }
      }
    }
    out.push(s);
  }
  return out;
}

/**
 * Adaptive sampling for a parametric curve x = f(t), y = g(t) or a polar
 * curve r = f(θ) (pass `toXY` to build the cartesian point from the param).
 *
 * Unlike the cartesian version, the parameter `t`/`θ` need not be monotone
 * in x, so subdivision is driven by the euclidean distance from the midpoint
 * point to the chord between the two endpoints. Points are returned in
 * parameter order (never re-sorted), preserving closed curves.
 *
 * @param px  x (or r·cos θ) component evaluator.
 * @param py  y (or r·sin θ) component evaluator.
 */
export function sampleParametricAdaptive(
  px: (t: number) => number,
  py: (t: number) => number,
  tRange: [number, number],
  opts: AdaptiveOptions = {},
): PlotSample[] {
  if (
    !Array.isArray(tRange) || tRange.length !== 2 ||
    !Number.isFinite(tRange[0]) || !Number.isFinite(tRange[1]) ||
    tRange[0] === tRange[1]
  ) {
    return [];
  }
  const { maxDepth = 14, initSegments = 96, tol = 1e-3, maxPoints = 4000, screenspaceScaler = 1 } = opts;
  const effTol = tol / Math.max(1e-12, screenspaceScaler);
  const [lo, hi] = tRange;
  const segs = Math.max(1, Math.min(initSegments, 4096));
  const dt = (hi - lo) / segs;

  const pt = (t: number): { x: number; y: number } => {
    const x = px(t);
    const y = py(t);
    return { x: Number.isFinite(x) ? x : NaN, y: Number.isFinite(y) ? y : NaN };
  };
  const cache = new Map<number, { x: number; y: number }>();
  const P = (t: number): { x: number; y: number } => {
    if (!cache.has(t)) cache.set(t, pt(t));
    return cache.get(t)!;
  };

  const out: PlotSample[] = [];
  const seen = new Set<number>();
  const push = (t: number): void => {
    if (seen.has(t) || out.length >= maxPoints) return;
    seen.add(t);
    const p = P(t);
    out.push(Number.isFinite(p.x) && Number.isFinite(p.y) ? p : { x: NaN, y: NaN });
  };

  const stack: Array<{ a: number; b: number; depth: number }> = [];
  for (let i = 0; i < segs; i++) stack.push({ a: lo + i * dt, b: lo + (i + 1) * dt, depth: 0 });

  while (stack.length) {
    const { a, b, depth } = stack.pop()!;
    const mid = (a + b) / 2;
    const pa = P(a);
    const pb = P(b);
    const pm = P(mid);

    if (!Number.isFinite(pa.x) || !Number.isFinite(pb.x) || !Number.isFinite(pm.x)) {
      push(a);
      push(b);
      continue;
    }
    // Midpoint-to-chord euclidean distance.
    const chordLen = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    const u = chordLen > 1e-12 ? ((pm.x - pa.x) * (pb.x - pa.x) + (pm.y - pa.y) * (pb.y - pa.y)) / (chordLen * chordLen) : 0.5;
    const projX = pa.x + u * (pb.x - pa.x);
    const projY = pa.y + u * (pb.y - pa.y);
    const deviation = Math.hypot(pm.x - projX, pm.y - projY);

    if (deviation > effTol && depth < maxDepth && out.length < maxPoints) {
      stack.push({ a, b: mid, depth: depth + 1 });
      stack.push({ a: mid, b, depth: depth + 1 });
    } else {
      push(a);
      push(mid);
      push(b);
    }
  }

  return out;
}

/**
 * Universal break / discontinuity detection for a sampled polyline.
 *
 * Replaces the `tan`-only heuristic with two complementary, scale-aware
 * tests that run on consecutive finite samples:
 *
 *  1. **Vertical-asymptote (slope) test** — the most robust discriminator.
 *     A genuinely steep-but-smooth curve (e.g. `y = 1000x`) has a finite,
 *     bounded slope no matter how it is sampled, whereas a discontinuity
 *     (`tan` at π/2, `1/x` at 0, `sqrt` domain edges) produces a near-vertical
 *     jump: a huge |Δy| over a tiny |Δx|. If `|Δy / Δx|` exceeds `maxSlope`
 *     the pen is lifted. Because adaptive sampling subdivides curvy regions,
 *     the gap around an asymptote yields a vanishingly small `Δx`, so the
 *     slope explodes far beyond `maxSlope` — without falsely breaking
 *     legitimate steep lines (whose slope is constant and bounded).
 *  2. **Jump / ratio test** — a secondary check for step discontinuities
 *     (`sign`, `floor`) where the value jumps enormously between adjacent
 *     samples even when `Δx` is not tiny.
 *
 * Any resulting sample is turned into a `NaN` gap (pen-up) so the renderer
 * never bridges the discontinuity with a spurious vertical line.
 *
 * @param samples Sampled points (in screen/plot order).
 * @returns       A new array with NaN gaps inserted at discontinuities.
 */
export function detectBreaks(
  samples: PlotSample[],
  opts: { maxJump?: number; maxRatio?: number; maxSlope?: number } = {},
): PlotSample[] {
  const { maxJump = 50, maxRatio = 1e3, maxSlope = 1e5 } = opts;
  const out: PlotSample[] = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!Number.isFinite(s.y)) {
      out.push({ x: s.x, y: NaN });
      continue;
    }
    const prev = out.length ? out[out.length - 1] : null;
    if (prev && Number.isFinite(prev.y)) {
      const dx = Math.abs(s.x - prev.x);
      const dy = Math.abs(s.y - prev.y);
      const absY = Math.abs(s.y);
      const absPrev = Math.abs(prev.y);
      const ratio = absY / Math.max(absPrev, 1e-12);
      // Vertical-asymptote test: tiny horizontal step + unbounded slope.
      const tooVertical = dx > 0 && dy / dx > maxSlope;
      // Jump test: huge absolute jump with a huge magnitude ratio.
      const tooJump = dy > maxJump && ratio > maxRatio;
      if (tooVertical || tooJump) {
        out.push({ x: s.x, y: NaN });
        continue;
      }
    }
    out.push(s);
  }
  return out;
}

/**
 * Coerce a mathjs evaluation result to a plain number.
 *
 * - numbers pass through (Infinity / NaN preserved),
 * - complex numbers with a non-zero imaginary part → NaN (not plottable),
 * - booleans → 0 / 1,
 * - anything else → NaN.
 */
function toNumber(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v && typeof v === 'object') {
    const obj = v as { re?: unknown; im?: unknown };
    if (typeof obj.re === 'number' && typeof obj.im === 'number') {
      return obj.im === 0 ? obj.re : NaN;
    }
  }
  return NaN;
}

/* ------------------------------------------------------------------ */
/*  Extrema & zeros                                                   */
/* ------------------------------------------------------------------ */

/** Local extrema + zero-crossing result returned by `findExtrema`. */
export interface ExtremaResult {
  /** Local maxima (red markers). */
  maxima: PlotSample[];
  /** Local minima (red markers). */
  minima: PlotSample[];
  /** Zero crossings (blue markers), y ≈ 0. */
  zeros: PlotSample[];
}

/**
 * Find local maxima, local minima, and x-axis crossings in a sampled
 * curve.
 *
 * - Maxima / minima use a strict 3-point comparison on consecutive
 *   finite samples.
 * - Zeros are detected via sign changes between consecutive samples and
 *   refined by linear interpolation to the crossing point (y = 0).
 *
 * Non-finite (NaN) samples act as barriers — extrema are not detected
 * across gaps.
 */
export function findExtrema(samples: PlotSample[]): ExtremaResult {
  const maxima: PlotSample[] = [];
  const minima: PlotSample[] = [];
  const zeros: PlotSample[] = [];

  for (let i = 1; i < samples.length - 1; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    const c = samples[i + 1];
    if (!Number.isFinite(a.y) || !Number.isFinite(b.y) || !Number.isFinite(c.y)) continue;
    if (b.y > a.y && b.y > c.y) {
      maxima.push({ x: b.x, y: b.y });
    } else if (b.y < a.y && b.y < c.y) {
      minima.push({ x: b.x, y: b.y });
    }
  }

  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    if (!Number.isFinite(a.y) || !Number.isFinite(b.y)) continue;
    if (a.y === 0) {
      zeros.push({ x: a.x, y: 0 });
      continue;
    }
    // Sign change → linear-interpolate the crossing.
    if (a.y * b.y < 0) {
      const t = a.y / (a.y - b.y);
      zeros.push({ x: a.x + t * (b.x - a.x), y: 0 });
    }
  }

  return { maxima, minima, zeros };
}
