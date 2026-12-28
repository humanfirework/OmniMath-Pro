/**
 * OmniMath Pro — Calculation Engine Type Definitions
 *
 * Pure TypeScript types. No runtime side-effects.
 * Kept framework-agnostic so the engine can run server-side or in a Web Worker.
 */

/** The three input dialects supported by the workbench. */
export type InputMode = 'simple' | 'python' | 'matlab';

/**
 * 结果可信度三态。定义放在这里（引擎的叶子类型文件）而不是某个具体引擎模块里，
 * 因为「状态」是**所有**模块与界面共用的词汇：`symbolic`、`evaluator`、`provenance`、
 * store、UI 都只能引用这一份定义。
 */
export type ComputationStatus = 'EXACT' | 'NUMERIC' | 'UNEVALUATED';

/** 独立复核报告的只读视图（`oracle.VerificationReport` 结构上满足它）。 */
export interface VerificationSummary {
  passed: boolean;
  maxResidual: number;
  tolerance: number;
  checkedPoints: number;
  skippedPoints: number;
  method: string;
  reason?: string;
}

/** 一条计算结果「该信到什么程度」的完整陈述。 */
export interface ResultProvenance {
  status?: ComputationStatus;
  /** status === NUMERIC 时的误差上界估计。 */
  errorBound?: number;
  /** 可信有效位数（0 表示几乎没有 —— 界面必须区别对待）。 */
  significantDigits?: number;
  /**
   * `|value| ≤ errorBound`：与 0 在自身误差内不可分辨。
   * 这时 `significantDigits` 按相对定义是 0，但结论**是可靠的**，
   * 界面必须换一句话（见 `describeProvenance`），不能报「不足 1 位可信」。
   */
  indistinguishableFromZero?: boolean;
  /** 实际使用的方法，供呈现与审计。 */
  method?: string;
  /** 机器可读消息标识（MATLAB msgID 风格）。 */
  messageCode?: string;
  verification?: VerificationSummary;
  /** 结论成立所需的条件 / 已知局限。 */
  conditions?: string[];
}

/** Coarse classification of a computation result, used by the UI to pick a renderer. */
export type CalcType =
  | 'number' // numeric / symbolic scalar (incl. complex)
  | 'matrix' // 2D matrix / vector
  | 'plot' // 2D cartesian plot
  | 'polar' // 2D polar plot
  | 'symbolic' // derivative / integral / taylor / limit
  | 'equation' // root finding / linear solve
  | 'error' // evaluation failed
  | 'assignment'; // variable or function was stored

/** The kind of plot the engine produced. Drives which renderer the UI uses. */
export type PlotType = 'cartesian' | 'polar' | 'parametric' | 'surface3d';

/** A live scope of variables and user-defined functions, keyed by name. */
export type Scope = Record<string, any>;

/** Canonical result envelope returned by `evaluateExpression`. */
export interface EvalResult {
  /** True when evaluation succeeded (no thrown error and not an error type). */
  success: boolean;
  /** Human-readable result string (e.g. "42", "x = 5", "Roots: 2, 3"). */
  result: string;
  /** LaTeX representation of the *result*, ready for KaTeX. */
  latex: string;
  /** Result classification. */
  type: CalcType;
  /** Optional error message (only when `success === false`). */
  error?: string;
  /** Optional suggestion to help the user recover (e.g. "Did you mean arctan(x)?"). */
  hint?: string;
  /** Snapshot of the scope after evaluation (useful for the Variables panel). */
  variables?: Scope;
  /** ─── Plot fields ─────────────────────────────────────────── */
  /** The mathjs expression string used to drive the plot. */
  plotExpression?: string;
  /** [xmin, xmax] for cartesian; [tmin, tmax] for parametric; [thetaMin, thetaMax] for polar. */
  plotRange?: [number, number];
  /** Which renderer to use. */
  plotType?: PlotType;
  /** Optional precomputed sample points (array of [x,y] or [r,θ]). */
  plotData?: any;
  /** ─── Matrix fields ───────────────────────────────────────── */
  /** True when the result is a 2D matrix / vector. */
  isMatrix?: boolean;
  /** The matrix as a plain JS array of arrays of numbers. */
  matrix?: number[][];
  /** ─── Step-by-step symbolic fields ───────────────────────── */
  /** Optional ordered list of explanation steps (LaTeX strings). */
  steps?: string[];
  /**
   * 可信度陈述（三态 + 误差界 + 有效位数 + 独立复核）。缺省表示这条路径
   * 还没有可信度信息 —— 界面据此**不显示**徽章，而不是显示一个假的「精确」。
   */
  provenance?: ResultProvenance;
}

/** Convenience type for the serialized scope entry the UI displays. */
export interface ScopeEntry {
  name: string;
  value: any;
  type: 'number' | 'matrix' | 'function' | 'complex' | 'string' | 'unknown';
  latex?: string;
}

/** Default evaluation range for cartesian plots.
 *
 *  A calculator-style initial viewport ([-10, 10]) keeps periodic
 *  functions (sin, cos, tan) readable instead of collapsing into dense
 *  vertical lines. Users can still pan/zoom to explore beyond this window. */
export const DEFAULT_CARTESIAN_RANGE: [number, number] = [-10, 10];

/** Default range for polar plots — a full revolution. */
export const DEFAULT_POLAR_RANGE: [number, number] = [0, 2 * Math.PI];

/** Default sampling domain for 3D surfaces (x and y share it).
 *
 *  Same [-5, 5] as the 3D panel's own default inputs, so a `plot3d(expr)`
 *  typed in the sheet lands on the same domain as one added from the panel. */
export const DEFAULT_SURFACE_RANGE: [number, number] = [-5, 5];

/** Default range for parametric plots. */
export const DEFAULT_PARAMETRIC_RANGE: [number, number] = [0, 2 * Math.PI];
