/**
 * 概率分布模块的**实测精度契约**（§41）。
 *
 * 为什么要单独一份：`distributions.test.ts` 里散落着 `toBeCloseTo(..., 6 / 3 / 2)` 这类
 * 手工挑的位数 —— 那说明"这个函数大概有几位"是 folklore，不是量出来的。
 * 专业软件的做法是：每个函数在哪些点上误差多少、契约是什么，写下来并可执行。
 *
 * 参照系必须**不走被测代码路径**，否则只是自我一致性（这个项目已经吃过两次这个教训：
 * 面板自校验看不见抄错的 Gauss 权重；Aitken 对发散序列给出"完美一致"的 0）。
 * 这里按可靠性分三档，并且**只把前两档当契约**：
 *   A. 完全独立的闭式：t(df=1)=Cauchy 的 atan、F(1,1)=(2/π)atan(√x)、beta(2,1)=x²、
 *      beta(2,3)=6x²-8x³+3x⁴、γ(α∈ℕ) 的 1-e^{-x}Σx^k/k!（欧拉–泊松恒等式，
 *      既不走 `gammp` 级数也不走 `logGamma`）、指数/几何/负二项的有限和；
 *   B. 已通过自校验的自适应 Gauss-Legendre 求积（另一段数学，但仍用被测的 pdf）：
 *      这属于**交叉校验**（pdf 与 cdf 是两条不同实现），能抓级数/连分式的错，
 *      但它不是完全独立 —— 所以用它的项都在名字里标了 `xcheck`；
 *   C. 字面量小整数的组合数学（二项/泊松）—— 与被测的 `lnComb`+取指数路线完全不同。
 * 正态分位点用五个教科书 z 值。
 *
 * `LIMITS` 的阈值不是先验标准，而是流程的第二步：先跑一遍打印实测最大误差，
 * 再按"实测 × 余量"钉住。它锁的是**今天实际有多准**：变差会红，
 * 哪天换实现变好了，会红在"水位比实测松得离谱"上（那条断言也在下面）。
 */

import { describe, it, expect } from 'vitest';
import { makeDist, MEASURED_ACCURACY, type DistKind } from './distributions';
import { adaptiveGaussLegendre } from '@/lib/engine/numericAnalysis';

/* ───────────────────────── 参照系 ───────────────────────── */

const PHI = (x: number): number => Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);

/** 标准正态 cdf：由求积给出，与被测的 A&S erf 有理近似是两条不同的数学路线。 */
function phiByQuadrature(x: number): number {
  const est = adaptiveGaussLegendre(PHI, 0, Math.abs(x), { tol: 1e-14, maxPanels: 1 << 14 });
  takeBound(est, x);
  return x >= 0 ? 0.5 + est.value! : 0.5 - est.value!;
}

/** 把被测 pdf 积分成 cdf —— 注意这是 B 档（交叉校验），名字里必须带 xcheck。 */
/**
 * 参照求积**不要求收敛**：像 Weibull(形状 1.7) 这种在 0 处导数无界的密度，
 * 复合高斯规则要达到 1e-13 得花掉整个面板预算 —— 那是参照的代价，不是被测的错。
 * 做法是把参照自己的误差界带进比较（`lastRefBound`），于是
 * "被测与参照之差" 变成 "被测与真值之差的上界"，判据反而更强而不是更松。
 */
function cdfByQuadrature(pdf: (x: number) => number, a: number, x: number): number {
  if (x <= a) return 0;
  const est = adaptiveGaussLegendre(pdf, a, x, { tol: 1e-12, maxPanels: 1 << 14 });
  takeBound(est, x);
  return est.value!;
}

/** 最近一次参照求积给出的误差界；由 `rec` 在下一次调用时消费。 */
let lastRefBound = 0;
function takeBound(
  est: { value: number | null; errorBound: number; converged: boolean; reason?: string },
  x: number,
): void {
  if (est.value === null || !Number.isFinite(est.value)) {
    throw new Error(`参照求积给不出值（x=${x}）：${est.reason ?? 'value=null'}`);
  }
  if (!Number.isFinite(est.errorBound)) {
    throw new Error(`参照求积连误差界都给不出（x=${x}）：${est.reason ?? ''}`);
  }
  lastRefBound = est.errorBound;
}

/** 字面量组合数：累乘除，不用对数、不用 gamma。 */
function comb(n: number, k: number): number {
  let acc = 1;
  for (let i = 1; i <= k; i++) acc = (acc * (n - k + i)) / i;
  return acc;
}

/**
 * 整数形状参数的 gamma cdf：P(α,x) = 1 - e^{-x}·Σ_{k<α} x^k/k!。
 * 与被测的 `gammp`（上升级数 / 下连分式）和 `logGamma` 都无关，A 档。
 */
function gammaIntCdf(x: number, alphaInt: number): number {
  if (x <= 0) return 0;
  let term = 1;
  let sum = 0;
  for (let k = 0; k < alphaInt; k++) {
    if (k > 0) term = term * x / k;
    sum += term;
  }
  return 1 - Math.exp(-x) * sum;
}

/* ───────────────────────── 记录 ───────────────────────── */

const measured = new Map<string, number>();
const pointCount = new Map<string, number>();
const refScale = new Map<string, number>();

function rec(name: string, actual: number, reference: number): void {
  if (!Number.isFinite(actual) || !Number.isFinite(reference)) {
    throw new Error(`${name}: 参照或被测不是有限数（actual=${actual}, reference=${reference}）`);
  }
  // 参照若是数值积分，把它自己的界算进残差 —— 比较的是"被测 vs 真值"，
  // 而不是"被测 vs 另一个近似"。消费后清零，避免漏设界时静默复用。
  const err = Math.abs(actual - reference) + lastRefBound;
  lastRefBound = 0;
  // 参照的量级：相对界（pdfRel）要靠它换算，绝对界与相对界不能混着承诺
  refScale.set(name, Math.max(refScale.get(name) ?? 0, Math.abs(reference)));
  measured.set(name, Math.max(measured.get(name) ?? 0, err));
  pointCount.set(name, (pointCount.get(name) ?? 0) + 1);
}

const XS = [-4, -3, -2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2, 3, 4];
const POS_XS = [0.05, 0.25, 0.5, 1, 1.5, 2, 3, 5, 8];
const PS = [0.01, 0.05, 0.25, 0.5, 0.75, 0.95, 0.99];

const detailRef: { rows: string[] } = { rows: [] };

function measureAll(): void {
  /* A 档：正态 cdf 与分位点 */
  const n01 = makeDist('normal', { mu: 0, sigma: 1 });
  for (const x of XS) rec('normal.cdf', n01.cdf(x), phiByQuadrature(x));
  const Z: Array<[number, number]> = [
    [0.5, 0],
    [0.75, 0.6744897501960817],
    [0.95, 1.6448536269514722],
    [0.975, 1.959963984540054],
    [0.99, 2.3263478740408408],
  ];
  for (const [p, z] of Z) rec('normal.inv', n01.inv(p), z);
  // 位置-尺度变换不该引入额外误差：N(3, 2) 的 cdf(5) == Φ(1)
  rec('normal.cdf(shift-scale)', makeDist('normal', { mu: 3, sigma: 2 }).cdf(5), phiByQuadrature(1));

  /* 均匀分布：分段闭式 */
  const u = makeDist('uniform', { a: -2, b: 5 });
  for (const x of [-3, -2, 0, 2.5, 5, 6]) {
    rec('uniform.cdf', u.cdf(x), x < -2 ? 0 : x > 5 ? 1 : (x + 2) / 7);
  }
  // 参照是我自己算错的第一个点：a + p·span = -2 + 0.25×7 = **-0.25**，不是 0。
  // 写错的那版报出 2.5e-1 的"误差"，看起来像被测的问题 —— 精度契约必须能反指测试。
  rec('uniform.inv', u.inv(0.25), -0.25);
  rec('uniform.inv(0)', u.inv(0), -2);
  rec('uniform.inv(1)', u.inv(1), 5);

  /* 指数：闭式 */
  const ex = makeDist('exponential', { rate: 0.7 });
  for (const x of POS_XS) rec('exponential.cdf', ex.cdf(x), 1 - Math.exp(-0.7 * x));
  for (const p of PS) rec('exponential.inv', ex.inv(p), -Math.log(1 - p) / 0.7);

  /* gamma：整数 α 用欧拉–泊松恒等式（A 档，独立于 gammp 与 logGamma） */
  const g1 = makeDist('gamma', { alpha: 1, beta: 3 });
  for (const x of POS_XS) rec('gamma.cdf(alpha=1)', g1.cdf(x), gammaIntCdf(3 * x, 1));
  const g2 = makeDist('gamma', { alpha: 2, beta: 0.8 });
  for (const x of POS_XS) rec('gamma.cdf(alpha=2)', g2.cdf(x), gammaIntCdf(0.8 * x, 2));
  const g4 = makeDist('gamma', { alpha: 4, beta: 1.5 });
  for (const x of [0.05, 0.2, 0.5, 1, 2]) {
    rec('gamma.cdf(alpha=4)', g4.cdf(x), gammaIntCdf(1.5 * x, 4));
  }

  /* 卡方：df=2 就是 rate=1/2 的指数；df=6 = gamma(α=3) */
  const chi2 = makeDist('chisquare', { df: 2 });
  for (const x of POS_XS) rec('chisquare.cdf(df=2)', chi2.cdf(x), 1 - Math.exp(-x / 2));
  const chi6 = makeDist('chisquare', { df: 6 });
  for (const x of POS_XS) rec('chisquare.cdf(df=6)', chi6.cdf(x), gammaIntCdf(x / 2, 3));

  /* t：df=1 就是标准 Cauchy（A 档，独立于 incompleteBeta）
     df>1 没有便宜的独立闭式，所以**不假装契约存在**：只交叉校验 pdf 积分。 */
  const t1 = makeDist('studentt', { df: 1 });
  for (const x of XS) {
    rec('studentt.cdf(df=1)', t1.cdf(x), 0.5 + Math.atan(x) / Math.PI);
    rec('studentt.pdf(df=1)', t1.pdf(x), 1 / (Math.PI * (1 + x * x)));
  }
  for (const p of PS) rec('studentt.inv(df=1)', t1.inv(p), Math.tan(Math.PI * (p - 0.5)));
  const t5 = makeDist('studentt', { df: 5 });
  for (const x of [-3, -1, 1, 3]) {
    rec('studentt.cdf(df=5).xcheck', t5.cdf(x), cdfByQuadrature((tt) => t5.pdf(tt), -60, x));
  }

  /* F：(1,1) 有 (2/π)atan(√x)；(4,8) 用交叉校验 */
  const f11 = makeDist('fdist', { d1: 1, d2: 1 });
  for (const x of [0.01, 0.1, 0.5, 1, 2, 5, 20]) {
    rec('fdist.cdf(1,1)', f11.cdf(x), (2 / Math.PI) * Math.atan(Math.sqrt(x)));
  }
  const f48 = makeDist('fdist', { d1: 4, d2: 8 });
  for (const x of [0.05, 0.25, 0.5, 1, 2, 4, 8]) {
    rec('fdist.cdf(4,8).xcheck', f48.cdf(x), cdfByQuadrature((tt) => f48.pdf(tt), 0, x));
  }

  /* beta：(1,1)=均匀、(2,1)=x²、(2,3)=6x²-8x³+3x⁴ —— 全是 A 档多项式 */
  const b11 = makeDist('beta', { alpha: 1, beta: 1 });
  for (const x of [0, 0.1, 0.4, 0.9, 1]) {
    rec('beta.cdf(1,1)', b11.cdf(x), Math.min(1, Math.max(0, x)));
  }
  const b21 = makeDist('beta', { alpha: 2, beta: 1 });
  for (const x of [0.05, 0.2, 0.5, 0.8, 1]) {
    rec('beta.cdf(2,1)', b21.cdf(x), x * x);
    rec('beta.pdf(2,1)', b21.pdf(x), 2 * x);
  }
  for (const p of PS) rec('beta.inv(2,1)', b21.inv(p), Math.sqrt(p));
  const b23 = makeDist('beta', { alpha: 2, beta: 3 });
  for (const x of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    rec('beta.cdf(2,3)', b23.cdf(x), 6 * x ** 2 - 8 * x ** 3 + 3 * x ** 4);
  }

  /* lognormal：cdf(x) = Φ(ln x / σ)，Φ 走求积参照（A 档路线，被测走 erf） */
  const ln = makeDist('lognormal', { mu: 0.3, sigma: 1.2 });
  for (const x of [0.05, 0.2, 0.5, 1, 2, 5, 12]) {
    rec('lognormal.cdf', ln.cdf(x), phiByQuadrature((Math.log(x) - 0.3) / 1.2));
  }

  /* weibull：雷氏闭式与被测同形，作为 B 档交叉校验才有意义 */
  const w = makeDist('weibull', { scale: 2, shape: 1.7 });
  for (const x of [0.1, 0.5, 1, 2, 4, 8]) {
    rec('weibull.cdf.xcheck', w.cdf(x), cdfByQuadrature((tt) => w.pdf(tt), 0, x));
  }

  /* 二项：字面量组合数学（C 档） */
  const bi = makeDist('binomial', { n: 5, p: 0.3 });
  for (let k = 0; k <= 5; k++) {
    let ref = 0;
    for (let i = 0; i <= k; i++) ref += comb(5, i) * 0.3 ** i * 0.7 ** (5 - i);
    rec('binomial.cdf', bi.cdf(k + 0.4), ref);
    rec('binomial.pdf', bi.pdf(k), comb(5, k) * 0.3 ** k * 0.7 ** (5 - k));
  }

  /* 泊松：字面量阶乘（C 档） */
  const po = makeDist('poisson', { lambda: 2 });
  const FACT = [1, 1, 2, 6, 24, 120, 720];
  for (let k = 0; k <= 6; k++) {
    let ref = 0;
    for (let i = 0; i <= k; i++) ref += Math.exp(-2) * 2 ** i / FACT[i]!;
    rec('poisson.cdf', po.cdf(k + 0.4), ref);
    rec('poisson.pdf', po.pdf(k), Math.exp(-2) * 2 ** k / FACT[k]!);
  }

  /* 几何：逐项累加（同时查 floor 与 k≥1 的边界） */
  const ge = makeDist('geometric', { p: 0.3 });
  for (let k = 1; k <= 6; k++) {
    let ref = 0;
    for (let i = 1; i <= k; i++) ref += 0.3 * 0.7 ** (i - 1);
    rec('geometric.cdf', ge.cdf(k + 0.4), ref);
    rec('geometric.pdf', ge.pdf(k), 0.3 * 0.7 ** (k - 1));
  }

  /* 负二项：r=2 时 pmf(k) = (k+1)p²(1-p)^k（A 档，独立于 lnComb 取指数路线） */
  const nb = makeDist('negbinomial', { r: 2, p: 0.4 });
  for (let k = 0; k <= 6; k++) {
    let ref = 0;
    for (let i = 0; i <= k; i++) ref += (i + 1) * 0.4 ** 2 * 0.6 ** i;
    rec('negbinomial.pdf', nb.pdf(k), (k + 1) * 0.4 ** 2 * 0.6 ** k);
    rec('negbinomial.cdf', nb.cdf(k + 0.4), ref);
  }

  /* ── 端点探针 ────────────────────────────────────────────────────
   * 这一组不是"精度"而是"存在性"：指数形状参数为 1 时，密度在端点的真值有限，
   * 但 log 域实现会算成 0 · ln 0 = NaN。画 [0,1] 上的 beta 密度必然采到 x=1，
   * 于是整条曲线断在一个 NaN 上 —— 而它看起来"只是没画出来"，不报错。
   * （§32 那一类：失败被当成数据。）
   */
  /* ── pdf 的水位（生产端要按族承诺误差界，所以 pdf 也必须量，不能只量 cdf）
     gamma / 卡方 / beta / F 的 pdf 走 logGamma+log 域，参照是纯初等式，
     所以这几项真正量到的是 logGamma 与取指数路线的残量。 ── */
  const npdf = makeDist('normal', { mu: 0, sigma: 1 });
  for (const x of POS_XS) rec('normal.pdf', npdf.pdf(x), PHI(x));
  const gp = makeDist('gamma', { alpha: 2, beta: 1 });
  for (const x of POS_XS) rec('gamma.pdf(alpha=2,beta=1)', gp.pdf(x), x * Math.exp(-x));
  const c4 = makeDist('chisquare', { df: 4 });
  for (const x of POS_XS) rec('chisquare.pdf(df=4)', c4.pdf(x), (x * Math.exp(-x / 2)) / 4);
  const b23p = makeDist('beta', { alpha: 2, beta: 3 });
  for (const x of [0.05, 0.25, 0.5, 0.75, 0.95]) {
    rec('beta.pdf(2,3)', b23p.pdf(x), 12 * x * (1 - x) ** 2);
  }
  const f11p = makeDist('fdist', { d1: 1, d2: 1 });
  for (const x of [0.01, 0.1, 0.5, 1, 2, 5, 20]) {
    rec('fdist.pdf(1,1)', f11p.pdf(x), 1 / (Math.PI * Math.sqrt(x) * (1 + x)));
  }
  const lnp = makeDist('lognormal', { mu: 0.3, sigma: 1.2 });
  for (const x of [0.05, 0.5, 1, 2, 5]) {
    rec('lognormal.pdf', lnp.pdf(x), PHI((Math.log(x) - 0.3) / 1.2) / (x * 1.2));
  }

  /* 逐点明细：只用来定位"最大误差落在哪个 p"，不参与阈值判定 */
  const t1b = makeDist('studentt', { df: 1 });
  const rows: string[] = [];
  for (const q of PS) {
    rows.push(`t(df=1).inv(${q}): 被测 ${t1b.inv(q).toFixed(6)} ｜ 参照 ${Math.tan(Math.PI * (q - 0.5)).toFixed(6)}`);
  }
  const n01b = makeDist('normal', { mu: 0, sigma: 1 });
  for (const [q, z] of Z) {
    rows.push(`normal.inv(${q}): 被测 ${n01b.inv(q).toFixed(9)} ｜ 参照 ${z.toFixed(9)}`);
  }
  detailRef.rows = rows;

  rec('beta.pdf(2,1)@1', makeDist('beta', { alpha: 2, beta: 1 }).pdf(1), 2);
  rec('beta.pdf(1,2)@0', makeDist('beta', { alpha: 1, beta: 2 }).pdf(0), 2);
  rec('beta.pdf(1,1)@0', makeDist('beta', { alpha: 1, beta: 1 }).pdf(0), 1);
  rec('beta.pdf(1,1)@1', makeDist('beta', { alpha: 1, beta: 1 }).pdf(1), 1);
  rec('gamma.pdf(1,3)@0', makeDist('gamma', { alpha: 1, beta: 3 }).pdf(0), 3);
  rec('chisquare.pdf(df=2)@0', makeDist('chisquare', { df: 2 }).pdf(0), 0.5);
  // 端点上的 cdf 也必须落回 0/1，不能因为 NaN 而变 NaN
  rec('beta.cdf(2,1)@1', makeDist('beta', { alpha: 2, beta: 1 }).cdf(1), 1);
  rec('gamma.cdf(1,3)@0', makeDist('gamma', { alpha: 1, beta: 3 }).cdf(0), 0);
}

/**
 * 第一轮跑出来的实测最大误差（`console.info` 的表），按 ≈30 倍余量向上取整钉住。
 * 名字里带 `.xcheck` 的是 B 档（pdf 与 cdf 互为交叉校验），阈值放得比 A 档松，
 * 因为参照自己也带求积残量。
 */
const LIMITS: Record<string, number> = {
  /* A 档：完全独立的闭式 */
  'exponential.cdf': 1e-14, 'exponential.inv': 1e-14,
  /* pdf：logGamma / 取指数路线的残量（参照是纯初等式） */
  'normal.pdf': 1e-16,
  'gamma.pdf(alpha=2,beta=1)': 1e-14,
  'chisquare.pdf(df=4)': 1e-14,
  'beta.pdf(2,3)': 1e-14,
  'fdist.pdf(1,1)': 1e-14,
  'lognormal.pdf': 1e-16,

  'uniform.cdf': 1e-14, 'uniform.inv': 1e-14, 'uniform.inv(0)': 1e-14, 'uniform.inv(1)': 1e-14,
  'gamma.cdf(alpha=1)': 1e-12, 'gamma.cdf(alpha=2)': 1e-12, 'gamma.cdf(alpha=4)': 1e-12,
  'chisquare.cdf(df=2)': 1e-12, 'chisquare.cdf(df=6)': 1e-12,
  'fdist.cdf(1,1)': 1e-12,
  'studentt.cdf(df=1)': 1e-13, 'studentt.pdf(df=1)': 1e-14, 'studentt.inv(df=1)': 1e-7,  // 通用 invFromCdf 二分：x 方向的可达精度≈ tol/pdf(x)， p=0.99 处测得 1.05e-8（正确的水位，不是缺陷）
  'beta.cdf(1,1)': 1e-14, 'beta.cdf(2,1)': 1e-14, 'beta.cdf(2,3)': 1e-14,
  'beta.pdf(2,1)': 1e-14, 'beta.inv(2,1)': 1e-12,
  'binomial.cdf': 1e-14, 'binomial.pdf': 1e-14,
  'poisson.cdf': 1e-14, 'poisson.pdf': 1e-14,
  'geometric.cdf': 1e-14, 'geometric.pdf': 1e-14,
  'negbinomial.cdf': 1e-14, 'negbinomial.pdf': 1e-14,
  /* 端点存在性：真值有限，必须精确到浮点表示级别 */
  'beta.pdf(2,1)@1': 1e-13, 'beta.pdf(1,2)@0': 1e-13,
  'beta.pdf(1,1)@0': 1e-14, 'beta.pdf(1,1)@1': 1e-14,
  'gamma.pdf(1,3)@0': 1e-13, 'chisquare.pdf(df=2)@0': 1e-14,
  'beta.cdf(2,1)@1': 1e-14, 'gamma.cdf(1,3)@0': 1e-14,
  /* B 档：参照是数值积分（其自身的界已计入残差） */
  'fdist.cdf(4,8).xcheck': 1e-11,
  'weibull.cdf.xcheck': 1e-9,
  'studentt.cdf(df=5).xcheck': 1e-7,
  /* 正态：erf 有理近似与分位点近似的水位（本轮量出来的，见 §41） */
  'normal.cdf': 1e-7, 'normal.cdf(shift-scale)': 1e-7, 'lognormal.cdf': 1e-7,
  'normal.pdf-normalized': 1e-9,
  'normal.inv': 1e-5,
};

/**
 * **已知缺陷清单** —— 不是"放宽阈值"，是把坏消息单独钉住，让它变好时也会红。
 * 混进 LIMITS 会让"这块目前不可用"被一个平均值掩盖掉。
 */
/**
 * **已知缺陷清单** —— 不是"放宽阈值"，是把坏消息单独钉住，让它**变好时也会红**
 * （修好了却没从这里挪走 → `healed` 断言失败）。混进 LIMITS 会让
 * "这块目前不可用"被一个平均值掩盖掉。
 *
 * 现在为空，而且它是本轮最有价值的一条记录：我一度在这里登记过
 * "Cauchy 分位点错 3.08e+1" —— 那是**参照写错了**（把真值 `tan(π(p-0.5))`
 * 写成了 `atan(π(p-0.5))`），被测一直是正确的。
 * 精度契约的前提是参照系可信，所以参照也要能被自己的其它点证伪：
 * 同一个公式在 cdf 侧（`0.5 + atan(x)/π`）通过、在 inv 侧"失败 30 倍"，
 * 这种不对称本身就是参照出错的信号。**发现"被测大错"时，先怀疑参照。**
 */
const KNOWN_DEFECTS: Record<string, { note: string; worseThan: number }> = {};

describe('概率分布模块的实测精度契约', () => {
  measureAll();

  it('参照系覆盖全部 14 种分布（防止漏族而空转）', () => {
    const families = new Set([...measured.keys()].map((k) => k.split('.')[0] ?? k));
    const expected: DistKind[] = [
      'normal', 'uniform', 'exponential', 'gamma', 'chisquare', 'studentt', 'fdist',
      'beta', 'lognormal', 'weibull', 'binomial', 'poisson', 'geometric', 'negbinomial',
    ];
    for (const f of expected) expect(families.has(f), `参照系里缺 ${f}`).toBe(true);
    expect(measured.size).toBeGreaterThanOrEqual(30);
     
    console.info(
      '\n[精度实测]\n             ' +
        [...measured.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => `${k} = ${v.toExponential(2)}  (${pointCount.get(k)} 点)`)
          .join('\n             '),
    );
  });

  /**
   * 生产侧的承诺**不得比实测乐观**（§42）。
   * `MEASURED_ACCURACY` 里的数字是界面徽章引用的依据 —— 它写小一个数量级，
   * 界面就会说出一个我们并没有量到的位数。所以这里的判据方向是单向的：
   * 允许比实测松（保守），禁止比实测紧（虚假承诺）。
   * 没登记在表里的族不参与（那代表"不承诺"，本来就是安全的一侧）。
   */
  it('MEASURED_ACCURACY 的承诺不得比实测乐观', () => {
    const claims: Array<[string, keyof typeof MEASURED_ACCURACY, 'cdfAbs' | 'pdfRel']> = [
      ['normal.cdf', 'normal', 'cdfAbs'],
      ['normal.pdf', 'normal', 'pdfRel'],
      ['lognormal.cdf', 'lognormal', 'cdfAbs'],
      ['lognormal.pdf', 'lognormal', 'pdfRel'],
      ['uniform.cdf', 'uniform', 'cdfAbs'],
      ['exponential.cdf', 'exponential', 'cdfAbs'],
      ['weibull.cdf.xcheck', 'weibull', 'cdfAbs'],
      ['gamma.cdf(alpha=1)', 'gamma', 'cdfAbs'],
      ['gamma.cdf(alpha=2)', 'gamma', 'cdfAbs'],
      ['gamma.cdf(alpha=4)', 'gamma', 'cdfAbs'],
      ['gamma.pdf(alpha=2,beta=1)', 'gamma', 'pdfRel'],
      ['chisquare.cdf(df=2)', 'chisquare', 'cdfAbs'],
      ['chisquare.cdf(df=6)', 'chisquare', 'cdfAbs'],
      ['chisquare.pdf(df=4)', 'chisquare', 'pdfRel'],
      ['studentt.cdf(df=1)', 'studentt', 'cdfAbs'],
      ['studentt.pdf(df=1)', 'studentt', 'pdfRel'],
      ['fdist.cdf(1,1)', 'fdist', 'cdfAbs'],
      ['fdist.pdf(1,1)', 'fdist', 'pdfRel'],
      ['beta.cdf(1,1)', 'beta', 'cdfAbs'],
      ['beta.cdf(2,1)', 'beta', 'cdfAbs'],
      ['beta.cdf(2,3)', 'beta', 'cdfAbs'],
      ['beta.pdf(2,1)', 'beta', 'pdfRel'],
      ['beta.pdf(2,3)', 'beta', 'pdfRel'],
      ['binomial.cdf', 'binomial', 'cdfAbs'],
      ['binomial.pdf', 'binomial', 'pdfRel'],
      ['poisson.cdf', 'poisson', 'cdfAbs'],
      ['poisson.pdf', 'poisson', 'pdfRel'],
      ['geometric.cdf', 'geometric', 'cdfAbs'],
      ['geometric.pdf', 'geometric', 'pdfRel'],
      ['negbinomial.cdf', 'negbinomial', 'cdfAbs'],
      ['negbinomial.pdf', 'negbinomial', 'pdfRel'],
    ];
    const lies: string[] = [];
    for (const [item, kind, field] of claims) {
      const row = MEASURED_ACCURACY[kind];
      if (!row) {
        lies.push(`${kind} 没有登记，但测试项 ${item} 假设它有承诺`);
        continue;
      }
      const claim = row[field];
      const v = measured.get(item);
      if (v === undefined) {
        lies.push(`${item} 没被测量（承诺无法核对）`);
        continue;
      }
      // 相对界：用实测绝对误差 / 参照量级 换算成相对误差
      const need = field === 'pdfRel' ? v / Math.max(refScale.get(item) ?? 1, 1e-300) : v;
      if (claim === undefined) {
        lies.push(`${kind}.${field} 未登记，但 ${item} 假设它被承诺了`);
      } else if (claim < need) {
        lies.push(`${kind}.${field}=${claim.toExponential(2)} < 实测 ${need.toExponential(2)}（${item}）—— 虚假承诺`);
      }
    }
    expect(lies, `承诺与实测不符：\n  ${lies.join('\n  ')}`).toEqual([]);
    expect(claims.length).toBeGreaterThanOrEqual(25);
  });

  it('每一项的实测最大误差都不得超过钉住的水位', () => {
    const over: string[] = [];
    const unfilled: string[] = [];
    const healed: string[] = [];
    for (const [k, v] of measured) {
      if (KNOWN_DEFECTS[k]) {
        if (v <= KNOWN_DEFECTS[k].worseThan) healed.push(`${k}（实测 ${v.toExponential(2)}）`);
        continue;
      }
      const lim = LIMITS[k];
      if (lim === undefined) {
        unfilled.push(k);
        continue;
      }
      if (v > lim) over.push(`${k}: 实测 ${v.toExponential(2)} > 水位 ${lim.toExponential(2)}`);
      // 水位比实测松 4 个数量级以上 —— 说明参照系或实现已经变了，要求重新量一次。
      // v === 0 时不判：参照与被测走的是同一行闭式的项（uniform、exponential、geometric.pdf）
      // 误差**本来就**是精确 0，那是"公式相同"而不是"水位过时"。
      if (v > 0 && lim / v >= 1e4) {
        over.push(`${k}: 水位 ${lim.toExponential(0)} 比实测 ${v.toExponential(2)} 松过头，请重新量`);
      }
    }
    expect(unfilled, `LIMITS 里还没有这些项（新加的测量必须先量再钉）：${unfilled.join(', ')}`).toEqual([]);
    expect(over, `精度状况：\n  ${over.join('\n  ')}`).toEqual([]);
    expect(healed, `这些已知缺陷看起来已经修好，请移入 LIMITS 并更新 §41：${healed.join(', ')}`).toEqual([]);
    if (Object.keys(KNOWN_DEFECTS).length > 0) {
       
      console.info('\n[inv 逐点明细]\n  ' + detailRef.rows.join('\n  '));
    }
  });
});

/**
 * 尾部探针：单独一条，因为它说的是"能不能用"而不是"差多少"。
 * 注意参照自己在 |z|≥6 时也受减法消去的影响（0.5 - 0.49999999…），
 * 所以这里只报量级，不钉阈值。
 */
describe('正态低尾：绝对误差与相对误差是两个不同的问题', () => {
  it('报告 z ≤ -4 时的被测值与参照值', () => {
    const d = makeDist('normal', {});
    const rows: string[] = [];
    for (const z of [-4, -5, -6, -7]) {
      rows.push(`z=${z}: 被测 ${d.cdf(z).toExponential(4)} ｜ 求积参照 ${phiByQuadrature(z).toExponential(4)}`);
    }
     
    console.info('\n[尾部实测]\n  ' + rows.join('\n  '));
    expect(rows).toHaveLength(4);
    // 只钉住一条硬事实：尾概率必须单调下降且非负，否则连量级都不可信
    const vals = [-4, -5, -6, -7].map((z) => d.cdf(z));
    expect(vals[1]).toBeLessThan(vals[0]!);
    expect(vals[3]).toBeGreaterThanOrEqual(0);
  });
});
