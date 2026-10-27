/**
 * OmniMath Pro — 统一概率分布模块 (pure logic, no React)
 *
 * 为面板、蓝图节点、引擎表达式作用域三处共用的唯一分布实现。每个分布提供
 * `pdf / cdf / inv / sample` 四件套，共享底层特殊函数（logGamma /
 * incompleteBeta / gammp / erf / normInv），避免三处重复实现导致行为漂移。
 *
 * 所有采样统一接收可种子化 `Rng`（见 rng.ts），保证可复现。
 */

import type { Rng } from './rng';
import { mulberry32 } from './rng';

/* ================================================================== *
 * 特殊函数层（自包含，供各分布复用）
 * ================================================================== */

/** Lanczos approximation for log-gamma. */
export function logGamma(x: number): number {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  }
  x -= 1;
  let a = c[0];
  const t = x + g + 0.5;
  for (let i = 1; i < g + 2; i++) {
    a += c[i] / (x + i);
  }
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Continued fraction for incomplete beta. */
function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200;
  const EPS = 3e-12;
  const FPMIN = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let cv = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    cv = 1 + aa / cv;
    if (Math.abs(cv) < FPMIN) cv = FPMIN;
    d = 1 / d;
    h *= d * cv;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    cv = 1 + aa / cv;
    if (Math.abs(cv) < FPMIN) cv = FPMIN;
    d = 1 / d;
    const del = d * cv;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** Regularized incomplete beta function I_x(a, b). */
export function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lbeta = logGamma(a + b) - logGamma(a) - logGamma(b);
  const bt = Math.exp(lbeta + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/** Series expansion for lower incomplete gamma P(a, x). */
export function gammp(a: number, x: number): number {
  if (x < 0 || a <= 0) return 0;
  if (x < a + 1) {
    const gln = logGamma(a);
    let ap = a;
    let sum = 1 / a;
    let s = sum;
    for (let n = 0; n < 200; n++) {
      ap += 1;
      const d = (sum * x) / ap;
      s += d;
      if (Math.abs(d) < Math.abs(s) * 3e-12) break;
      sum = d;
    }
    return s * Math.exp(-x + a * Math.log(x) - gln);
  }
  const gln = logGamma(a);
  let b = x + 1 - a;
  let c = 1 / 1e-30;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= 200; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = b + an / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-12) break;
  }
  return 1 - Math.exp(-x + a * Math.log(x) - gln) * h;
}

/** 误差函数 erf(x)（Abramowitz–Stegun 7.1.26，|ε|≤1.5e-7）。 */
export function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  x = Math.abs(x);
  const a = [0.254829592, -0.284496736, 1.421413741, -1.453152027, 1.061405429];
  const p = 0.3275911;
  const t = 1 / (1 + p * x);
  let y = 0;
  for (let i = a.length - 1; i >= 0; i--) y = y * t + a[i];
  return sign * (1 - y * t * Math.exp(-x * x));
}

/** 标准正态分位数 Φ⁻¹(p)（Acklam 有理逼近 + Halley 校正）。 */
export function normInv(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  // Acklam
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425;
  const phigh = 1 - plow;
  let q: number, r: number, x: number;
  if (p < plow) {
    q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= phigh) {
    q = p - 0.5;
    r = q * q;
    x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  // Halley 校正
  const phi = Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
  const f = 0.5 * (1 + erf(x / Math.SQRT2)) - p;
  const step = f / phi;
  return x - step / (1 + (x * step) / 2);
}

/** 标准正态 CDF Φ(x)。 */
export function normCdf(x: number): number {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

/** 标准正态 PDF φ(x)。 */
export function normPdf(x: number): number {
  return Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
}

/** 通用逆 CDF：二分锁定 + 收敛。 */
export function invFromCdf(cdf: (x: number) => number, p: number, lo: number, hi: number, tol = 1e-12): number {
  if (!(p > 0) || !(p < 1)) return NaN;
  let guard = 0;
  while (cdf(lo) > p && guard++ < 200) lo *= 2;
  guard = 0;
  while (cdf(hi) < p && guard++ < 200) hi *= 2;
  for (let i = 0; i < 120; i++) {
    const m = (lo + hi) / 2;
    if (cdf(m) < p) lo = m;
    else hi = m;
    if (hi - lo < tol) return (lo + hi) / 2;
  }
  return (lo + hi) / 2;
}

/* ================================================================== *
 * 分布枚举与工厂
 * ================================================================== */

export type DistKind =
  | 'normal' | 'uniform' | 'exponential' | 'gamma' | 'beta'
  | 'chisquare' | 'studentt' | 'fdist' | 'lognormal' | 'weibull'
  | 'binomial' | 'poisson' | 'geometric' | 'negbinomial';

export interface Dist {
  kind: DistKind;
  params: Record<string, number>;
  pdf(x: number): number;
  cdf(x: number): number;
  inv(p: number): number;
  sample(rng?: Rng): number;
}

/** 标准正态采样（Box-Muller）。 */
export function normalSample(rng: Rng): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Gamma 采样（Marsaglia–Tsang）。 */
function gammaSample(alpha: number, beta: number, rng: Rng): number {
  if (alpha < 1) return gammaSample(alpha + 1, beta, rng) * Math.pow(rng(), 1 / alpha);
  const d = alpha - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x = rng();
    let v = 0;
    do {
      x = rng();
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x * x * x * x) return (d * v) / beta;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return (d * v) / beta;
  }
}

/** 二项采样：n 次独立 Bernoulli。 */
function binomialSample(n: number, p: number, rng: Rng): number {
  let k = 0;
  for (let i = 0; i < n; i++) if (rng() < p) k++;
  return k;
}

/** 泊松采样（Knuth，λ 适中）。 */
function poissonSample(lambda: number, rng: Rng): number {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rng();
  } while (p > L);
  return k - 1;
}

/** 组合数 log：ln C(n,k)。 */
function lnComb(n: number, k: number): number {
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

/** 由 kind + params 构造分布对象。 */
/**
 * **实测精度表**（数字来自 `distributions-accuracy.test.ts` 的契约，见 docs §41/§42）。
 *
 * 为什么放在生产侧：界面要能说"这个数约值几位"，而那句话必须引用**量过的东西**，
 * 不是引用我记在脑子里的"双精度大概 15 位"。
 *
 * 三条自律：
 *  1. 只登记**量过**的族与参数范围。`applies` 是硬闸门 —— 没测过的参数形态
 *     （例如 gamma 的非整数 α、t 的 df≠1）一律不承诺，界面继续显示"未定误差界"。
 *     把 α=2 上量到的界套到 α=1.5 上，就是§22 一路在消灭的"假装有精度"。
 *  2. `pdfRel` 是**相对**界（密度量纲随参数变），`cdfAbs` 是**绝对**界（cdf 恒在 [0,1]）。
 *  3. 表里的值必须**不比实测紧**。这条由契约测试反过来检查（claim 松于实测才放行），
 *     所以这里写小一个数量级都会红 —— 承诺只能偏保守，不能偏乐观。
 */
export interface DistAccuracy {
  /** 密度的相对误差界（实测值 × 余量）。 */
  pdfRel?: number;
  /** 分布函数的绝对误差界。 */
  cdfAbs?: number;
  /** 覆盖的参数范围说明，会进结果的 conditions。 */
  measuredOn: string;
  /** 只有在这个参数形态上量过，才允许引用本行。 */
  applies: (params: Record<string, number>) => boolean;
}

const isInt = (v: number): boolean => Number.isInteger(v);
const num = (v: unknown, fallback = NaN): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export const MEASURED_ACCURACY: Partial<Record<DistKind, DistAccuracy>> = {
  normal: {
    pdfRel: 1e-15,
    cdfAbs: 1e-7,
    measuredOn: 'z∈[-4,4（含 μ=3,σ=2 的位置-尺度探针）；erf 有理近似的实测水位 6.93e-8',
    // cdf 的绝对界在标准化变量上，位置-尺度变换不改变它；pdf 的界随 1/σ 放大，
    // 所以只在 σ≥1 时引用 —— σ 很小时密度的绝对误差会超过这个数。
    applies: (pr) => num(pr.sigma, 1) >= 1,
  },
  lognormal: {
    pdfRel: 1e-15,
    cdfAbs: 1e-7,
    measuredOn: 'x∈[0.05,12]，μ=0.3,σ=1.2；cdf 的界继承 normal（同一 erf 路线）',
    applies: (pr) => num(pr.sigma, 1) >= 1,
  },
  uniform: {
    pdfRel: 1e-15,
    cdfAbs: 1e-15,
    measuredOn: 'a=-2,b=5；与初等一次式逐位一致（实测 0）',
    applies: (pr) => num(pr.b, 1) - num(pr.a, 0) > 0,
  },
  exponential: {
    pdfRel: 1e-15,
    cdfAbs: 1e-15,
    measuredOn: 'rate=0.7, x∈[0.05,8]；与 1-e^{-λx} 逐位一致（实测 0）',
    applies: (pr) => num(pr.rate, 0) > 0,
  },
  weibull: {
    pdfRel: 1e-15,
    cdfAbs: 1e-9,
    measuredOn: 'scale=2,shape=1.7，参照为自适应求积（含参照自身界），实测 3.42e-10',
    applies: (pr) => num(pr.scale, 0) > 0 && num(pr.shape, 0) > 0,
  },
  gamma: {
    pdfRel: 1e-13,
    cdfAbs: 1e-12,
    measuredOn: 'α∈{1,2,4}（欧拉–泊松有限和参照，与 gammp 完全独立），实测 ≤5.53e-14',
    // 非整数 α 没量过 —— gammp 的级数/连分式随 α 变，不替它外推。
    applies: (pr) => isInt(num(pr.alpha, NaN)) && num(pr.beta, 0) > 0,
  },
  chisquare: {
    pdfRel: 1e-13,
    cdfAbs: 1e-12,
    measuredOn: 'df∈{2,4,6}（df=2 用指数闭式、df=6 用有限和、df=4 用初等式），实测 ≤5.53e-14',
    applies: (pr) => {
      const df = num(pr.df, NaN);
      return isInt(df) && df > 0 && isInt(df / 2);
    },
  },
  beta: {
    pdfRel: 1e-13,
    cdfAbs: 1e-13,
    measuredOn: '(α,β)∈{(1,1),(2,1),(1,2),(2,3)}，参照是多项式闭式，实测 ≤4.22e-15',
    applies: (pr) => isInt(num(pr.alpha, NaN)) && isInt(num(pr.beta, NaN)),
  },
  studentt: {
    pdfRel: 1e-14,
    cdfAbs: 1e-13,
    measuredOn: '仅 df=1（与标准 Cauchy 的 atan 闭式逐点对比，实测 ≤6.77e-15）',
    // df=5 只有"积自己的 pdf"这种交叉校验（1.22e-8），那不算独立参照 —— 不承诺。
    applies: (pr) => num(pr.df, NaN) === 1,
  },
  fdist: {
    pdfRel: 1e-14,
    cdfAbs: 1e-13,
    measuredOn: '仅 (d1,d2)=(1,1)（参照 (2/π)atan√x，实测 ≤1.58e-14）',
    applies: (pr) => num(pr.d1, NaN) === 1 && num(pr.d2, NaN) === 1,
  },
  binomial: {
    pdfRel: 1e-14,
    cdfAbs: 1e-14,
    measuredOn: 'n=5,p=0.3 全点，参照是字面量组合数（不走 lnComb），实测 ≤2.11e-15',
    applies: (pr) => isInt(num(pr.n, NaN)) && num(pr.n, 0) > 0,
  },
  poisson: {
    pdfRel: 1e-14,
    cdfAbs: 1e-14,
    measuredOn: 'λ=2, k∈[0,6]，参照是字面量阶乘，实测 ≤3.33e-16',
    applies: (pr) => num(pr.lambda, 0) > 0,
  },
  geometric: {
    pdfRel: 1e-14,
    cdfAbs: 1e-14,
    measuredOn: 'p=0.3, k∈[1,6] 逐项累加参照，实测 ≤5.55e-17',
    applies: (pr) => num(pr.p, 0) > 0 && num(pr.p, 1) < 1,
  },
  negbinomial: {
    pdfRel: 1e-14,
    cdfAbs: 1e-14,
    measuredOn: 'r=2,p=0.4，参照是 (k+1)p²(1-p)^k 初等式，实测 ≤4.44e-16',
    applies: (pr) => isInt(num(pr.r, NaN)) && num(pr.r, 0) > 0,
  },
};

/** 离散族的分位点是阶跃定义下的整数，`cdf(x)=p` 那种反解在这里不适用。 */
export const DISCRETE_KINDS: ReadonlySet<DistKind> = new Set<DistKind>([
  'binomial', 'poisson', 'geometric', 'negbinomial',
]);

/** 本行精度是否适用于这组参数（没登记 / 没量过的形态返回 false）。 */
export function accuracyFor(
  kind: DistKind,
  params: Record<string, number>,
): DistAccuracy | undefined {
  const row = MEASURED_ACCURACY[kind];
  if (!row) return undefined;
  try {
    return row.applies(params) ? row : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 幂因子 base^e 的对数形式，专门处理 `e === 0` 时 `0 * Math.log(0) = NaN` 的坑。
 *
 * 端点上是**可去**的：指数为 0 意味着该因子恒等于 1，根本不该进对数。
 * 之前 beta 的 pdf 在 x=1（β=1）与 x=0（α=1）、gamma 的 pdf 在 x=0（α=1）、
 * 卡方在 df=2 且 x=0 时都返回 NaN —— 而它们各自的真值都是有限的
 * （Beta(2,1) 在 1 处是 2，Exp(rate) 在 0 处是 rate）。
 * 画一条 [0,1] 上的 beta 密度必然采到端点，于是曲线断在一个 NaN 上。
 * 由 `distributions-accuracy.test.ts` 的端点探针锁住。
 */
function logPow(e: number, base: number): number {
  return e === 0 ? 0 : e * Math.log(base);
}

export function makeDist(kind: DistKind, params: Record<string, number>): Dist {
  switch (kind) {
    case 'normal': {
      const mu = params.mu ?? 0;
      const sigma = params.sigma ?? 1;
      return {
        kind, params: { mu, sigma },
        pdf: (x) => normPdf((x - mu) / sigma) / sigma,
        cdf: (x) => normCdf((x - mu) / sigma),
        inv: (p) => mu + sigma * normInv(p),
        sample: (rng = () => Math.random()) => mu + sigma * normalSample(rng),
      };
    }
    case 'uniform': {
      const a = params.a ?? 0;
      const b = params.b ?? 1;
      const span = b - a;
      return {
        kind, params: { a, b },
        pdf: (x) => (x >= a && x <= b ? 1 / span : 0),
        cdf: (x) => (x < a ? 0 : x > b ? 1 : (x - a) / span),
        inv: (p) => a + p * span,
        sample: (rng = () => Math.random()) => a + rng() * span,
      };
    }
    case 'exponential': {
      const rate = params.rate ?? 1;
      return {
        kind, params: { rate },
        pdf: (x) => (x < 0 ? 0 : rate * Math.exp(-rate * x)),
        cdf: (x) => (x < 0 ? 0 : 1 - Math.exp(-rate * x)),
        inv: (p) => -Math.log(1 - p) / rate,
        sample: (rng = () => Math.random()) => -Math.log(rng()) / rate,
      };
    }
    case 'gamma': {
      const alpha = params.alpha ?? 2;
      const beta = params.beta ?? 1;
      return {
        kind, params: { alpha, beta },
        pdf: (x) => {
          if (x < 0) return 0;
          const log = logPow(alpha - 1, x) - beta * x + alpha * Math.log(beta) - logGamma(alpha);
          return Math.exp(log);
        },
        cdf: (x) => (x <= 0 ? 0 : gammp(alpha, beta * x)),
        inv: (p) => invFromCdf((x) => gammp(alpha, beta * x), p, 0, 1e6),
        sample: (rng = () => Math.random()) => gammaSample(alpha, beta, rng),
      };
    }
    case 'beta': {
      const alpha = params.alpha ?? 2;
      const beta = params.beta ?? 2;
      return {
        kind, params: { alpha, beta },
        pdf: (x) => {
          if (x < 0 || x > 1) return 0;
          const logb = logGamma(alpha + beta) - logGamma(alpha) - logGamma(beta);
          return Math.exp(logb + logPow(alpha - 1, x) + logPow(beta - 1, 1 - x));
        },
        cdf: (x) => incompleteBeta(x, alpha, beta),
        inv: (p) => invFromCdf((x) => incompleteBeta(x, alpha, beta), p, 0, 1),
        sample: (rng = () => Math.random()) => {
          const g1 = gammaSample(alpha, 1, rng);
          const g2 = gammaSample(beta, 1, rng);
          return g1 / (g1 + g2);
        },
      };
    }
    case 'chisquare': {
      const df = params.df ?? 1;
      return {
        kind, params: { df },
        pdf: (x) => {
          if (x < 0) return 0;
          const log = logPow(df / 2 - 1, x) - x / 2 - (df / 2) * Math.log(2) - logGamma(df / 2);
          return Math.exp(log);
        },
        cdf: (x) => (x <= 0 ? 0 : gammp(df / 2, x / 2)),
        inv: (p) => invFromCdf((x) => gammp(df / 2, x / 2), p, 0, 1e6),
        sample: (rng = () => Math.random()) => gammaSample(df / 2, 0.5, rng),
      };
    }
    case 'studentt': {
      const df = params.df ?? 5;
      const tCdf = (t: number): number => {
        if (df <= 0) return NaN;
        const x = df / (df + t * t);
        const ib = incompleteBeta(x, df / 2, 0.5);
        return t >= 0 ? 1 - ib / 2 : ib / 2;
      };
      return {
        kind, params: { df },
        pdf: (x) => {
          const log = logGamma((df + 1) / 2) - logGamma(df / 2) - 0.5 * Math.log(df * Math.PI) - ((df + 1) / 2) * Math.log(1 + (x * x) / df);
          return Math.exp(log);
        },
        cdf: tCdf,
        inv: (p) => invFromCdf(tCdf, p, -1e6, 1e6),
        sample: (rng = () => Math.random()) => normalSample(rng) / Math.sqrt(gammaSample(df / 2, 0.5, rng) / (df / 2)),
      };
    }
    case 'fdist': {
      const d1 = params.d1 ?? 5;
      const d2 = params.d2 ?? 5;
      const fCdf = (x: number): number => {
        if (x <= 0) return 0;
        return incompleteBeta((d1 * x) / (d1 * x + d2), d1 / 2, d2 / 2);
      };
      return {
        kind, params: { d1, d2 },
        pdf: (x) => {
          if (x <= 0) return 0;
          const a = d1 / 2;
          const b = d2 / 2;
          const log = a * Math.log(d1) + b * Math.log(d2) + logGamma(a + b) - logGamma(a) - logGamma(b) + (a - 1) * Math.log(x) - (a + b) * Math.log(d1 * x + d2);
          return Math.exp(log);
        },
        cdf: fCdf,
        inv: (p) => invFromCdf(fCdf, p, 0, 1e6),
        sample: (rng = () => Math.random()) => {
          const c1 = gammaSample(d1 / 2, 0.5, rng);
          const c2 = gammaSample(d2 / 2, 0.5, rng);
          return (c1 / d1) / (c2 / d2);
        },
      };
    }
    case 'lognormal': {
      const mu = params.mu ?? 0;
      const sigma = params.sigma ?? 1;
      return {
        kind, params: { mu, sigma },
        pdf: (x) => {
          if (x <= 0) return 0;
          const z = (Math.log(x) - mu) / sigma;
          return Math.exp((-z * z) / 2) / (x * sigma * Math.sqrt(2 * Math.PI));
        },
        cdf: (x) => (x <= 0 ? 0 : normCdf((Math.log(x) - mu) / sigma)),
        inv: (p) => Math.exp(mu + sigma * normInv(p)),
        sample: (rng = () => Math.random()) => Math.exp(mu + sigma * normalSample(rng)),
      };
    }
    case 'weibull': {
      const scale = params.scale ?? 1;
      const shape = params.shape ?? 1;
      return {
        kind, params: { scale, shape },
        pdf: (x) => {
          if (x < 0) return 0;
          const t = x / scale;
          return (shape / scale) * Math.pow(t, shape - 1) * Math.exp(-Math.pow(t, shape));
        },
        cdf: (x) => (x < 0 ? 0 : 1 - Math.exp(-Math.pow(x / scale, shape))),
        inv: (p) => scale * Math.pow(-Math.log(1 - p), 1 / shape),
        sample: (rng = () => Math.random()) => scale * Math.pow(-Math.log(rng()), 1 / shape),
      };
    }
    case 'binomial': {
      const n = Math.round(params.n ?? 10);
      const p = params.p ?? 0.5;
      const pmf = (k: number): number => {
        if (k < 0 || k > n) return 0;
        return Math.exp(lnComb(n, k) + k * Math.log(p) + (n - k) * Math.log(1 - p));
      };
      const cdf = (x: number): number => {
        let s = 0;
        for (let k = 0; k <= Math.floor(x) && k <= n; k++) s += pmf(k);
        return Math.max(0, Math.min(1, s));
      };
      return {
        kind, params: { n, p },
        pdf: pmf,
        cdf,
        inv: (q) => {
          let s = 0;
          for (let k = 0; k <= n; k++) {
            s += pmf(k);
            if (s >= q) return k;
          }
          return n;
        },
        sample: (rng = () => Math.random()) => binomialSample(n, p, rng),
      };
    }
    case 'poisson': {
      const lambda = params.lambda ?? 1;
      const pmf = (k: number): number => {
        if (k < 0 || !Number.isInteger(k)) return 0;
        return Math.exp(-lambda + k * Math.log(lambda) - logGamma(k + 1));
      };
      const cdf = (x: number): number => {
        let s = 0;
        for (let k = 0; k <= Math.floor(x); k++) s += pmf(k);
        return Math.max(0, Math.min(1, s));
      };
      return {
        kind, params: { lambda },
        pdf: pmf,
        cdf,
        inv: (q) => {
          let s = 0;
          for (let k = 0; ; k++) {
            s += pmf(k);
            if (s >= q) return k;
          }
        },
        sample: (rng = () => Math.random()) => poissonSample(lambda, rng),
      };
    }
    case 'geometric': {
      const p = params.p ?? 0.3;
      const pmf = (k: number): number => {
        if (k < 1 || !Number.isInteger(k)) return 0;
        return p * Math.pow(1 - p, k - 1);
      };
      const cdf = (x: number): number => (x < 1 ? 0 : 1 - Math.pow(1 - p, Math.floor(x)));
      return {
        kind, params: { p },
        pdf: pmf,
        cdf,
        inv: (q) => Math.max(1, Math.ceil(Math.log(1 - q) / Math.log(1 - p))),
        sample: (rng = () => Math.random()) => Math.ceil(Math.log(rng()) / Math.log(1 - p)),
      };
    }
    case 'negbinomial': {
      const r = params.r ?? 5;
      const p = params.p ?? 0.5;
      const pmf = (k: number): number => {
        if (k < 0 || !Number.isInteger(k)) return 0;
        return Math.exp(lnComb(k + r - 1, k) + r * Math.log(p) + k * Math.log(1 - p));
      };
      const cdf = (x: number): number => {
        let s = 0;
        for (let k = 0; k <= Math.floor(x); k++) s += pmf(k);
        return Math.max(0, Math.min(1, s));
      };
      return {
        kind, params: { r, p },
        pdf: pmf,
        cdf,
        inv: (q) => {
          let s = 0;
          for (let k = 0; ; k++) {
            s += pmf(k);
            if (s >= q) return k;
          }
        },
        sample: (rng = () => Math.random()) => {
          let failures = 0;
          let successes = 0;
          while (successes < r) {
            if (rng() < p) successes++;
            else failures++;
          }
          return failures;
        },
      };
    }
  }
}

/** 便捷：按名称解析分布（支持中文别名）。 */
export const DIST_ALIASES: Record<string, DistKind> = {
  normal: 'normal', 正态: 'normal',
  uniform: 'uniform', 均匀: 'uniform',
  exponential: 'exponential', 指数: 'exponential',
  gamma: 'gamma', 伽马: 'gamma',
  beta: 'beta',
  chisquare: 'chisquare', 卡方: 'chisquare',
  studentt: 'studentt', t: 'studentt', t分布: 'studentt',
  fdist: 'fdist', f: 'fdist', f分布: 'fdist',
  lognormal: 'lognormal', 对数正态: 'lognormal',
  weibull: 'weibull', 威布尔: 'weibull',
  binomial: 'binomial', 二项: 'binomial',
  poisson: 'poisson', 泊松: 'poisson',
  geometric: 'geometric', 几何: 'geometric',
  negbinomial: 'negbinomial', 负二项: 'negbinomial',
};

/**
 * 给 UI 下拉用的分布选项 —— **从别名表反推**，不另维护清单（清单会漂移）。
 *
 * 只列别名表里存在的键：节点是通过名字走 `resolveDist` 构造分布的，
 * 列一个解析不到的名字等于造一个「选了静默回落到 normal」的假选项
 * （§33.4「控件骗人」那一类，这里是它的第三种形态）。
 * value 取与 kind 同名的那个别名，label 优先用中文别名。
 */
export const DIST_OPTIONS: { value: string; label: string }[] = (() => {
  const byKind = new Map<DistKind, string[]>();
  for (const [alias, kind] of Object.entries(DIST_ALIASES)) {
    byKind.set(kind, [...(byKind.get(kind) ?? []), alias]);
  }
  return [...byKind.entries()].map(([kind, aliases]) => {
    const value = aliases.includes(kind) ? kind : (aliases[0] ?? kind);
    const zh = aliases.find((a) => a !== value && /[\u4e00-\u9fff]/.test(a));
    return { value, label: zh ? `${zh} (${kind})` : value };
  });
})();

/**
 * 每种分布**实际读取**的参数名 —— 与 `makeDist` 各 case 里的 `params.X` 一一对应。
 * 这张表由 `distributions.test.ts` 拿 `makeDist` 源码逐 case 校验，写错或漏一项就会红，
 * 所以它是事实而不是注释。用途：面板只暴露当前分布真正会读的字段（`showIf`），
 * 免得摆一排「改了没反应」的假旋钮（§33.4 那一类）。
 */
export const DIST_PARAMS: Record<DistKind, string[]> = {
  normal: ['mu', 'sigma'],
  uniform: ['a', 'b'],
  exponential: ['rate'],
  gamma: ['alpha', 'beta'],
  beta: ['alpha', 'beta'],
  chisquare: ['df'],
  studentt: ['df'],
  fdist: ['d1', 'd2'],
  lognormal: ['mu', 'sigma'],
  weibull: ['scale', 'shape'],
  binomial: ['n', 'p'],
  poisson: ['lambda'],
  geometric: ['p'],
  negbinomial: ['r', 'p'],
};

/** 便捷：按名称解析分布（支持中文别名）。 */
export function resolveDist(name: string): DistKind | null {
  return DIST_ALIASES[String(name ?? '').toLowerCase()] ?? DIST_ALIASES[String(name ?? '')] ?? null;
}

/** 从任意参数源构造分布（容错 number/string）。 */
export function makeDistNamed(
  name: string,
  rawParams: Record<string, unknown>,
): Dist {
  const kind = resolveDist(name) ?? 'normal';
  const p: Record<string, number> = {};
  for (const [k, v] of Object.entries(rawParams)) {
    const n = typeof v === 'number' ? v : Number(v);
    p[k] = Number.isFinite(n) ? n : (p[k] ?? 0);
  }
  return makeDist(kind, p);
}

/** 带种子的一次性采样（供表达式/教学）：返回 [seedKey] 派生的可复现样本。 */
export function sampleSeeded(name: string, rawParams: Record<string, unknown>, count: number, seed: number): number[] {
  const dist = makeDistNamed(name, rawParams);
  const rng = mulberry32(seed);
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(dist.sample(rng));
  return out;
}