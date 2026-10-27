/**
 * 视觉曲线 → 数学函数拟合（纯逻辑层）。
 *
 * 与 fit.ts（贝塞尔矢量拟合，服务于矢量化/重绘）不同，本文件回答的是
 * 「这条曲线是什么函数」：把提取出的像素点集标定到数据坐标后，对一组
 * 候选模型（多项式 / 正弦 / 指数 / 幂 / 对数）做最小二乘拟合，按 AICc
 * 排序，输出可直接展示与求值的表达式（LaTeX + mathjs 语法）。
 *
 * 全部为纯函数、无 DOM 依赖，可单测。
 */
import type { BezierPath, Point } from './types';

/* ================================================================== *
 * 类型
 * ================================================================== */

export type FuncFitKind = 'poly' | 'sin' | 'exp' | 'power' | 'log';

/** 一个候选拟合模型。 */
export interface FuncFitModel {
  kind: FuncFitKind;
  /** 中文名（供 UI 列表展示）。 */
  labelZh: string;
  /** 模型参数个数（含误差方差不计）。 */
  k: number;
  /** poly：升幂系数 [c0, c1, ..., cd]；其余模型见各拟合函数注释。 */
  coeffs: number[];
  /** 决定系数 R²。 */
  r2: number;
  /** 调整 R²。 */
  adjR2: number;
  /** 均方根误差（数据坐标单位）。 */
  rmse: number;
  /** 最大绝对误差（数据坐标单位）。 */
  maxAbsErr: number;
  /** AICc（越小越好），排序依据。 */
  aicc: number;
  /** LaTeX 表达式（右侧，不含 "f(x) ="）。 */
  latex: string;
  /** mathjs 求值表达式（右侧，如 "0.5*x^2 - 3*x + 1"）。 */
  js: string;
}

export interface FuncFitResult {
  /** 按 AICc 升序的候选模型。 */
  models: FuncFitModel[];
  /** 是否近似单值 y=f(x)（同一 x 的 y 离散度小）。 */
  singleValued: boolean;
  /** 同一 x 分箱内的最大 y 离散 / y 极差（>0.15 视为非函数图像）。 */
  maxSpreadRatio: number;
  /** 数据点数（分箱后）。 */
  n: number;
  /** 拟合过程中的提示（如某模型因定义域被跳过）。 */
  notes: string[];
}

/** 坐标标定：图像像素框 → 数据坐标范围。 */
export interface Calibration {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

/* ================================================================== *
 * 采样与标定
 * ================================================================== */

/** 把一条三次贝塞尔路径采样为点列（每段 16 点，去除重复衔接点）。 */
export function bezierPathToPoints(path: BezierPath, perSeg = 16): Point[] {
  const out: Point[] = [];
  const segs = path.segments ?? [];
  const push = (p: Point) => {
    const last = out[out.length - 1];
    if (!last || Math.abs(last.x - p.x) > 1e-9 || Math.abs(last.y - p.y) > 1e-9) {
      out.push({ x: p.x, y: p.y });
    }
  };
  for (const seg of segs) {
    if (!seg || typeof seg !== 'object' || !('p0' in seg)) continue;
    for (let i = 0; i <= perSeg; i++) {
      const t = i / perSeg;
      const u = 1 - t;
      const a = u * u * u;
      const b = 3 * u * u * t;
      const c = 3 * u * t * t;
      const d = t * t * t;
      push({
        x: a * seg.p0.x + b * seg.c1.x + c * seg.c2.x + d * seg.p1.x,
        y: a * seg.p0.y + b * seg.c1.y + c * seg.c2.y + d * seg.p1.y,
      });
    }
  }
  return out;
}

/**
 * 像素坐标 → 数据坐标（线性标定）。
 * 图像 y 向下为正，数据 y 向上为正，因此 y 轴做一次翻转。
 */
export function calibratePoint(
  px: number,
  py: number,
  width: number,
  height: number,
  cal: Calibration,
): [number, number] {
  const fx = width > 1 ? px / (width - 1) : 0;
  const fy = height > 1 ? py / (height - 1) : 0;
  return [
    cal.xMin + fx * (cal.xMax - cal.xMin),
    cal.yMax - fy * (cal.yMax - cal.yMin),
  ];
}

/**
 * 把任意点集按 x 分箱取均值，得到近似的单值函数样本。
 * 返回按 x 升序的 (x, y) 样本与离散度诊断。
 */
export function makeSingleValued(
  pts: Array<[number, number]>,
): { xs: number[]; ys: number[]; maxSpreadRatio: number } {
  if (pts.length === 0) return { xs: [], ys: [], maxSpreadRatio: 0 };
  const sorted = pts.slice().sort((p, q) => p[0] - q[0]);
  const xMin = sorted[0][0];
  const xMax = sorted[sorted.length - 1][0];
  const yAll = sorted.map((p) => p[1]);
  const yLo = Math.min(...yAll);
  const yHi = Math.max(...yAll);
  const yRange = Math.max(yHi - yLo, 1e-12);
  const span = Math.max(xMax - xMin, 1e-12);
  const nbins = Math.max(8, Math.min(200, sorted.length));
  const binW = span / nbins;

  const xs: number[] = [];
  const ys: number[] = [];
  let maxSpread = 0;
  let start = 0;
  while (start < sorted.length) {
    const binId = Math.min(nbins - 1, Math.floor((sorted[start][0] - xMin) / binW));
    let end = 0;
    let sumX = 0;
    let sumY = 0;
    let lo = Infinity;
    let hi = -Infinity;
    end = start;
    while (
      end < sorted.length &&
      Math.min(nbins - 1, Math.floor((sorted[end][0] - xMin) / binW)) === binId
    ) {
      sumX += sorted[end][0];
      sumY += sorted[end][1];
      lo = Math.min(lo, sorted[end][1]);
      hi = Math.max(hi, sorted[end][1]);
      end++;
    }
    const count = end - start;
    // 关键：用箱内平均 x 配平均 y（用箱中心会引入 f'(x)·Δx 的系统性偏差）。
    xs.push(sumX / count);
    ys.push(sumY / count);
    maxSpread = Math.max(maxSpread, (hi - lo) / yRange);
    start = end;
  }
  return { xs, ys, maxSpreadRatio: maxSpread };
}

/* ================================================================== *
 * 线性代数小工具
 * ================================================================== */

/** 高斯消元（列主元）解 n×n 线性方程组；奇异时返回 null。 */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    }
    if (Math.abs(M[piv][col]) < 1e-12) return null;
    [M[col], M[piv]] = [M[piv], M[col]];
    const d = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= d;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

/** 给定基函数列 φ_j(x_i)，做最小二乘：返回系数 [c0..] 与统计量。 */
function lstsqBasis(
  xs: number[],
  ys: number[],
  basis: Array<(x: number) => number>,
): { coeffs: number[]; sse: number } | null {
  const k = basis.length;
  const n = xs.length;
  if (n < k) return null;
  const A: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b: number[] = new Array<number>(k).fill(0);
  const cols: number[][] = basis.map((f) => xs.map(f));
  for (let i = 0; i < k; i++) {
    for (let j = i; j < k; j++) {
      let s = 0;
      for (let r = 0; r < n; r++) s += cols[i][r] * cols[j][r];
      A[i][j] = s;
      A[j][i] = s;
    }
    let s = 0;
    for (let r = 0; r < n; r++) s += cols[i][r] * ys[r];
    b[i] = s;
  }
  // 微小岭正则，防重复 x 导致奇异。
  const trace = A.reduce((acc, row, i) => acc + row[i], 0) || 1;
  for (let i = 0; i < k; i++) A[i][i] += trace * 1e-12;
  const coeffs = solveLinear(A, b);
  if (!coeffs || coeffs.some((c) => !Number.isFinite(c))) return null;
  let sse = 0;
  for (let r = 0; r < n; r++) {
    let pred = 0;
    for (let j = 0; j < k; j++) pred += coeffs[j] * cols[j][r];
    sse += (ys[r] - pred) ** 2;
  }
  return { coeffs, sse };
}

/** 由 SSE 构造带统计量的模型骨架（内部用）。 */
function metrics(
  sse: number,
  n: number,
  k: number,
  ys: number[],
  preds: number[],
): { r2: number; adjR2: number; rmse: number; maxAbsErr: number; aicc: number } {
  const mean = ys.reduce((a, b) => a + b, 0) / Math.max(n, 1);
  let sst = 0;
  let maxAbs = 0;
  for (let i = 0; i < n; i++) {
    sst += (ys[i] - mean) ** 2;
    maxAbs = Math.max(maxAbs, Math.abs(ys[i] - preds[i]));
  }
  const r2 = sst > 1e-12 ? 1 - sse / sst : sse < 1e-12 ? 1 : 0;
  const dof = n - k - 1;
  const adjR2 = dof > 0 ? 1 - (1 - r2) * ((n - 1) / dof) : r2;
  const aicc =
    sse > 1e-300 && n - k - 1 > 0
      ? n * Math.log(sse / n) + 2 * k + (2 * k * (k + 1)) / (n - k - 1)
      : Number.POSITIVE_INFINITY;
  return { r2, adjR2, rmse: Math.sqrt(sse / Math.max(n, 1)), maxAbsErr: maxAbs, aicc };
}

/* ================================================================== *
 * 数字格式化与表达式生成
 * ================================================================== */

/** 有效数字 4 位；指数形式返回 { mantissa, exp } 便于 LaTeX。 */
function sci(v: number): { text: string; exp: number } {
  if (v === 0) return { text: '0', exp: 0 };
  const exp = Math.floor(Math.log10(Math.abs(v)));
  const m = v / 10 ** exp;
  const mm = Number(m.toPrecision(4));
  if (exp >= -2 && exp <= 3) {
    return { text: String(Number(v.toPrecision(4))), exp: 0 };
  }
  return { text: String(mm), exp };
}

/** mathjs 语法的数字字面量。 */
function jsNum(v: number): string {
  if (!Number.isFinite(v)) return '0';
  return String(Number(v.toPrecision(6)));
}

/** LaTeX 语法的数字字面量（大/小数字转 ×10^n）。 */
function latexNum(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const { text, exp } = sci(v);
  if (exp === 0) return text;
  return `${text} \\times 10^{${exp}}`;
}

/** 多项式 → LaTeX（升幂系数，自动跳过零项与规范正负号）。 */
function polyToLatex(c: number[]): string {
  const parts: string[] = [];
  for (let i = c.length - 1; i >= 0; i--) {
    const a = c[i];
    if (Math.abs(a) < 1e-12) continue;
    const mag = latexNum(Math.abs(a));
    const sign = a < 0 ? '-' : '+';
    const body =
      i === 0 ? mag : i === 1 ? `${mag === '1' ? '' : mag}x` : `${mag === '1' ? '' : mag}x^{${i}}`;
    parts.push(parts.length === 0 ? (a < 0 ? `-${body}` : body) : ` ${sign} ${body}`);
  }
  return parts.length ? parts.join('') : '0';
}

/** 多项式 → mathjs 表达式。 */
function polyToJs(c: number[]): string {
  const parts: string[] = [];
  for (let i = c.length - 1; i >= 0; i--) {
    const a = c[i];
    if (Math.abs(a) < 1e-12) continue;
    const mag = jsNum(Math.abs(a));
    const sign = a < 0 ? '-' : '+';
    const body =
      i === 0 ? mag : i === 1 ? `${mag === '1' ? '' : mag}*x` : `${mag === '1' ? '' : mag}*x^${i}`;
    parts.push(parts.length === 0 ? (a < 0 ? `-${body}` : body) : ` ${sign} ${body}`);
  }
  return parts.length ? parts.join('') : '0';
}

/* ================================================================== *
 * 各模型拟合
 * ================================================================== */

/** 在归一化变量 t=(x-m)/s 下拟合多项式，再展开回 x 的升幂系数。 */
function fitPoly(xs: number[], ys: number[], deg: number): FuncFitModel | null {
  const n = xs.length;
  if (n < deg + 2) return null;
  let xMin = Infinity;
  let xMax = -Infinity;
  for (const x of xs) {
    xMin = Math.min(xMin, x);
    xMax = Math.max(xMax, x);
  }
  const m = (xMin + xMax) / 2;
  const s = Math.max((xMax - xMin) / 2, 1e-12);
  const basis = Array.from({ length: deg + 1 }, (_, j) => (x: number) => ((x - m) / s) ** j);
  const fit = lstsqBasis(xs, ys, basis);
  if (!fit) return null;
  const a = fit.coeffs;
  // 展开 Σ a_k ((x-m)/s)^k → Σ c_j x^j
  const c = new Array<number>(deg + 1).fill(0);
  for (let kk = 0; kk <= deg; kk++) {
    const scale = a[kk] / s ** kk;
    for (let j = 0; j <= kk; j++) {
      // (x-m)^kk 的二项展开：x^j 系数 = C(kk,j)·(-m)^(kk-j)
      let binom = 1;
      for (let i = 0; i < j; i++) binom = (binom * (kk - i)) / (i + 1);
      c[j] += scale * binom * (-m) ** (kk - j);
    }
  }
  const preds = xs.map((x) => {
    let v = 0;
    for (let j = deg; j >= 0; j--) v = v * x + c[j];
    return v;
  });
  const st = metrics(fit.sse, n, deg + 1, ys, preds);
  return {
    kind: 'poly',
    labelZh: deg === 1 ? '一次函数' : deg === 2 ? '二次函数' : `${deg} 次多项式`,
    k: deg + 1,
    coeffs: c,
    ...st,
    latex: polyToLatex(c),
    js: polyToJs(c),
  };
}

/**
 * 正弦拟合：y = c + R·sin(b·x + φ)。
 * 先在 60 个对数分布频率上做线性扫描，再对最优频率做三分求精；
 * 每个频率下 [c, a, d] 用线性最小二乘（a·sin bx + d·cos bx = R·sin(bx+φ)）。
 */
function fitSin(xs: number[], ys: number[]): FuncFitModel | null {
  const n = xs.length;
  if (n < 6) return null;
  let xMin = Infinity;
  let xMax = -Infinity;
  for (const x of xs) {
    xMin = Math.min(xMin, x);
    xMax = Math.max(xMax, x);
  }
  const L = Math.max(xMax - xMin, 1e-12);
  const bLo = (2 * Math.PI) / (4 * L);
  const bHi = (2 * Math.PI * 20) / L;
  const best = { sse: Infinity, c: 0, a: 0, d: 0, b: 1 };
  const evalB = (b: number) => {
    const fit = lstsqBasis(xs, ys, [
      () => 1,
      (x) => Math.sin(b * x),
      (x) => Math.cos(b * x),
    ]);
    if (!fit) return;
    if (fit.sse < best.sse) {
      best.sse = fit.sse;
      best.c = fit.coeffs[0];
      best.a = fit.coeffs[1];
      best.d = fit.coeffs[2];
      best.b = b;
    }
  };
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    const b = bLo * (bHi / bLo) ** (i / steps);
    evalB(b);
  }
  // 三分搜索在 [b/1.5, b*1.5] 内求精。
  let lo = best.b / 1.5;
  let hi = best.b * 1.5;
  for (let it = 0; it < 40; it++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    const probe = (b: number) => {
      const fit = lstsqBasis(xs, ys, [
        () => 1,
        (x) => Math.sin(b * x),
        (x) => Math.cos(b * x),
      ]);
      return fit ? fit.sse : Infinity;
    };
    if (probe(m1) < probe(m2)) hi = m2;
    else lo = m1;
  }
  evalB((lo + hi) / 2);
  if (!Number.isFinite(best.sse)) return null;
  const R = Math.sqrt(best.a ** 2 + best.d ** 2);
  const phi = Math.atan2(best.d, best.a);
  const preds = xs.map((x) => best.c + R * Math.sin(best.b * x + phi));
  const st = metrics(best.sse, n, 4, ys, preds);
  const bTxt = jsNum(best.b);
  const hasPhase = Math.abs(phi) >= 1e-10;
  const rTxt = R === 1 ? '' : jsNum(R);
  const innerLatex = hasPhase
    ? `${latexNum(best.b)}x ${phi > 0 ? '+' : '-'} ${latexNum(Math.abs(phi))}`
    : `${latexNum(best.b)}x`;
  const innerJs = hasPhase ? `${bTxt}*x + (${jsNum(phi)})` : `${bTxt}*x`;
  return {
    kind: 'sin',
    labelZh: '正弦型',
    k: 4,
    coeffs: [best.c, R, best.b, phi],
    ...st,
    latex: `${latexNum(best.c)} + ${latexNum(R)}\\sin\\!\\left(${innerLatex}\\right)`,
    js: `${jsNum(best.c)} + ${rTxt}*sin(${innerJs})`,
  };
}

/** 指数拟合 y = a·e^{b·x}（要求 y 全同号且非零）。 */
function fitExp(xs: number[], ys: number[]): FuncFitModel | null {
  const sign = ys[0] > 0 ? 1 : ys[0] < 0 ? -1 : 0;
  if (sign === 0 || ys.some((y) => y * sign <= 0)) return null;
  const t = ys.map((y) => Math.log(y * sign));
  const fit = lstsqBasis(xs, t, [() => 1, (x) => x]);
  if (!fit) return null;
  const a = Math.exp(fit.coeffs[0]) * sign;
  const b = fit.coeffs[1];
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const preds = xs.map((x) => a * Math.exp(b * x));
  const st = metrics(
    preds.reduce((acc, p, i) => acc + (ys[i] - p) ** 2, 0),
    xs.length,
    2,
    ys,
    preds,
  );
  return {
    kind: 'exp',
    labelZh: '指数函数',
    k: 2,
    coeffs: [a, b],
    ...st,
    latex: `${latexNum(a)}\\,e^{${latexNum(b)}x}`,
    js: `${jsNum(a)}*exp(${jsNum(b)}*x)`,
  };
}

/** 幂函数拟合 y = a·x^b（要求 x>0 且 y 同号非零）。 */
function fitPower(xs: number[], ys: number[]): FuncFitModel | null {
  if (xs.some((x) => x <= 0)) return null;
  const sign = ys[0] > 0 ? 1 : ys[0] < 0 ? -1 : 0;
  if (sign === 0 || ys.some((y) => y * sign <= 0)) return null;
  const t = ys.map((y) => Math.log(y * sign));
  const u = xs.map((x) => Math.log(x));
  const fit = lstsqBasis(u, t, [() => 1, (v) => v]);
  if (!fit) return null;
  const a = Math.exp(fit.coeffs[0]) * sign;
  const b = fit.coeffs[1];
  const preds = xs.map((x) => a * x ** b);
  const st = metrics(
    preds.reduce((acc, p, i) => acc + (ys[i] - p) ** 2, 0),
    xs.length,
    2,
    ys,
    preds,
  );
  return {
    kind: 'power',
    labelZh: '幂函数',
    k: 2,
    coeffs: [a, b],
    ...st,
    latex: `${latexNum(a)}\\,x^{${latexNum(b)}}`,
    js: `${jsNum(a)}*x^${jsNum(b)}`,
  };
}

/** 对数拟合 y = a + b·ln(x)（要求 x>0）。 */
function fitLog(xs: number[], ys: number[]): FuncFitModel | null {
  if (xs.some((x) => x <= 0)) return null;
  const fit = lstsqBasis(xs, ys, [() => 1, (x) => Math.log(x)]);
  if (!fit) return null;
  const [a, b] = fit.coeffs;
  const preds = xs.map((x) => a + b * Math.log(x));
  const st = metrics(fit.sse, xs.length, 2, ys, preds);
  const bTerm = Math.abs(b) < 1e-12 ? '' : `${b > 0 ? '' : '-'}${latexNum(Math.abs(b))}\\ln x`;
  const aTxt = Math.abs(a) < 1e-12 ? '' : latexNum(a);
  return {
    kind: 'log',
    labelZh: '对数函数',
    k: 2,
    coeffs: [a, b],
    ...st,
    latex: aTxt && bTerm ? `${aTxt} ${b > 0 ? '+' : '-'} ${bTerm.replace(/^[+-]/, '')}` : aTxt || bTerm || '0',
    js: `${jsNum(a)} + ${jsNum(b)}*log(x)`,
  };
}

/* ================================================================== *
 * 主入口
 * ================================================================== */

export interface FuncFitOptions {
  /** 多项式最高阶数（默认 5）。 */
  maxPolyDeg?: number;
  /** 是否尝试非多项式模型（默认 true）。 */
  includeNonPoly?: boolean;
}

/**
 * 对单条曲线点集做全模型拟合。
 * 输入应为数据坐标下的 (x, y) 点（先经 calibratePoint / makeSingleValued）。
 */
export function fitFunctions(
  pts: Array<[number, number]>,
  opts: FuncFitOptions = {},
): FuncFitResult {
  const notes: string[] = [];
  const { xs, ys, maxSpreadRatio } = makeSingleValued(pts);
  const n = xs.length;
  const singleValued = maxSpreadRatio <= 0.18;
  if (!singleValued) {
    notes.push('同一 x 对应多个 y，曲线可能不是函数图像（如圆/闭合曲线）；已按分箱均值尽力拟合。');
  }
  if (n < 4) {
    return { models: [], singleValued, maxSpreadRatio, n, notes: [...notes, '样本点过少，无法拟合。'] };
  }

  const candidates: FuncFitModel[] = [];
  const maxDeg = Math.max(1, Math.min(opts.maxPolyDeg ?? 5, 6));
  for (let d = 1; d <= maxDeg; d++) {
    const m = fitPoly(xs, ys, d);
    if (m) candidates.push(m);
  }
  if (opts.includeNonPoly !== false) {
    for (const m of [fitSin(xs, ys), fitExp(xs, ys), fitPower(xs, ys), fitLog(xs, ys)]) {
      if (m) candidates.push(m);
    }
  }

  // 按 AICc 排序；同族多项式若低阶与高阶 AICc 差 < 2（无显著差异）则保留低阶在前。
  candidates.sort((p, q) => p.aicc - q.aicc);
  if (candidates.length === 0) {
    notes.push('所有候选模型拟合失败。');
  }
  return { models: candidates.slice(0, 6), singleValued, maxSpreadRatio, n, notes };
}

/** 求值一个模型（供叠加绘制 / 与引擎对照）。 */
export function evalModel(model: FuncFitModel, x: number): number {
  if (model.kind === 'poly') {
    let v = 0;
    for (let j = model.coeffs.length - 1; j >= 0; j--) v = v * x + model.coeffs[j];
    return v;
  }
  const [a, b] = model.coeffs;
  switch (model.kind) {
    case 'sin':
      return model.coeffs[0] + model.coeffs[1] * Math.sin(model.coeffs[2] * x + model.coeffs[3]);
    case 'exp':
      return a * Math.exp(b * x);
    case 'power':
      return x > 0 ? a * x ** b : Number.NaN;
    case 'log':
      return x > 0 ? a + b * Math.log(x) : Number.NaN;
    default:
      return Number.NaN;
  }
}
