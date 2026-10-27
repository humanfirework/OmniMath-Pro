/**
 * Statistics category node definitions — 统计采样、汇总、分布与相关分析。
 *
 * 数据通过 'any' 端口以 number[] 传输。随机采样统一走 rng.ts 的可种子化
 * 生成器，分布计算统一走 distributions.ts 的 makeDistNamed，保证与面板、
 * 引擎表达式作用域三处行为一致且可复现。
 */

import type { NodeTypeDef, NodeConfigField } from '../pipelineEngine';
import type { ResultProvenance } from '@/lib/engine/types';
import {
  makeDistNamed,
  resolveDist,
  accuracyFor,
  DISCRETE_KINDS,
  DIST_OPTIONS,
  type DistKind,
} from '@/lib/probability/distributions';
import { numericQuality } from '@/lib/engine/numericAnalysis';
import { mulberry32, toSeed } from '@/lib/probability/rng';

/**
 * 分位点的**残量反推**：x = inv(p) 之后，用 `|cdf(x) - p|` 与局部密度下界把误差换回 x 方向。
 *
 * 推导：p = cdf(x*)，残量 ρ = |ĉdf(x) - p|，ĉdf 自身有界 cdfAbs，
 * 且在 x 与 x* 之间 pdf ≥ m，则 |x - x*| ≤ (ρ + cdfAbs) / m。
 * m 用 x 附近几个点的**最小**密度近似（单点会低估区间内的下界），
 * 并把窗口按当前估计放大一次再取最小 —— 一遍粗化换来的是"界不至于偏乐观"。
 *
 * 这不是自我收敛当证据：ρ 是在**被测 cdf** 上量出的真实残差，
 * 而 cdf 的界来自 §41 用独立闭式量过的那张表。
 */
function quantileErrorBound(
  dist: { cdf: (x: number) => number; pdf: (x: number) => number },
  p: number,
  x: number,
  cdfAbs: number,
): number | undefined {
  if (!Number.isFinite(x)) return undefined;
  const rho = Math.abs(dist.cdf(x) - p);
  if (!Number.isFinite(rho)) return undefined;
  let est = (rho + cdfAbs) / Math.max(Math.abs(dist.pdf(x)), 1e-300);
  if (!Number.isFinite(est)) return undefined;
  for (let round = 0; round < 2; round++) {
    const w = Math.max(Math.abs(est), Math.abs(x) * 1e-9, 1e-12);
    let m = Infinity;
    for (const t of [x - 2 * w, x - w, x, x + w, x + 2 * w]) {
      const v = dist.pdf(t);
      if (Number.isFinite(v) && v > 0 && v < m) m = v;
    }
    if (!(m > 0)) return undefined;
    est = (rho + cdfAbs) / m;
    if (!Number.isFinite(est)) return undefined;
  }
  return est;
}

/** 从任意输入解析为 number[]；容错处理嵌套与非数值。 */
function toNumberArray(v: unknown): number[] {
  if (Array.isArray(v)) {
    return v
      .map((x) => (typeof x === 'number' ? x : Number(x)))
      .filter((n) => Number.isFinite(n));
  }
  return [];
}

/** Pearson 相关系数（两序列长度一致时）。 */
function pearson(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return NaN;
  const ma = a.reduce((s, x) => s + x, 0) / n;
  const mb = b.reduce((s, x) => s + x, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const den = Math.sqrt(da * db);
  return den === 0 ? (da === 0 && db === 0 ? 1 : NaN) : num / den;
}

/**
 * 分布参数的**唯一一份**用户可见定义：面板字段、执行时的参数翻译、覆盖率与活性测试都从它生成。
 *
 * 为什么用表驱动，而不是在两个节点里各手写一遍 schema：
 *  - `engine` 记的是 `makeDist` 真正读的 `params.X`，所以「这个字段宣称对某分布有效」
 *    可以被自动校验（那个分布的参数集合里必须有它）—— 声明一个引擎不读的参数就会红；
 *  - `def` 一律等于 `makeDist` 内部那个 `?? 值`。**把参数暴露出来这件事本身因此不改变
 *    任何已有图形的结果**，只有用户真去动它才生效。若给一个共享字段随便挑默认值
 *    （例如为了迁就 gamma 把 beta 分布的 β 从 2 改成 1），就是在不惊动任何人的情况下
 *    改掉旧图形的数值 —— 那是比缺参数更糟的事。
 *  - 所以语义或默认值不同的地方刻意拆成不同字段：`gammaBeta`(θ=1) / `betaShapeB`(β=2)、
 *    `dfChi`(1) / `dfT`(5)、`p`(0.5) / `pGeom`(0.3)。
 */
export interface DistFieldDef {
  key: string;
  /** makeDist 实际读取的参数名 */
  engine: string;
  label: string;
  kinds: DistKind[];
  def: number;
  min: number;
  max: number;
  step: number;
}

export const DIST_FIELDS: DistFieldDef[] = [
  { key: 'mu', engine: 'mu', label: '均值 μ', kinds: ['normal', 'lognormal'], def: 0, min: -1e6, max: 1e6, step: 0.1 },
  { key: 'sigma', engine: 'sigma', label: '标准差 σ（>0）', kinds: ['normal', 'lognormal'], def: 1, min: 1e-6, max: 1e6, step: 0.1 },
  { key: 'min', engine: 'a', label: '均匀分布下界 a', kinds: ['uniform'], def: 0, min: -1e6, max: 1e6, step: 0.1 },
  { key: 'max', engine: 'b', label: '均匀分布上界 b', kinds: ['uniform'], def: 1, min: -1e6, max: 1e6, step: 0.1 },
  { key: 'rate', engine: 'rate', label: '率 λ（>0）', kinds: ['exponential'], def: 1, min: 1e-6, max: 1e6, step: 0.1 },
  { key: 'alpha', engine: 'alpha', label: '形状 α（>0）', kinds: ['gamma', 'beta'], def: 2, min: 1e-6, max: 1e6, step: 0.1 },
  { key: 'gammaBeta', engine: 'beta', label: '尺度 θ（>0）', kinds: ['gamma'], def: 1, min: 1e-6, max: 1e6, step: 0.1 },
  { key: 'betaShapeB', engine: 'beta', label: '形状 β（>0）', kinds: ['beta'], def: 2, min: 1e-6, max: 1e6, step: 0.1 },
  { key: 'dfChi', engine: 'df', label: '自由度（>0）', kinds: ['chisquare'], def: 1, min: 1e-6, max: 1e6, step: 0.5 },
  { key: 'dfT', engine: 'df', label: '自由度（>0）', kinds: ['studentt'], def: 5, min: 1e-6, max: 1e6, step: 0.5 },
  { key: 'd1', engine: 'd1', label: '分子自由度（>0）', kinds: ['fdist'], def: 5, min: 1e-6, max: 1e6, step: 0.5 },
  { key: 'd2', engine: 'd2', label: '分母自由度（>0）', kinds: ['fdist'], def: 5, min: 1e-6, max: 1e6, step: 0.5 },
  { key: 'scale', engine: 'scale', label: '尺度（>0）', kinds: ['weibull'], def: 1, min: 1e-6, max: 1e6, step: 0.1 },
  { key: 'shape', engine: 'shape', label: '形状（>0）', kinds: ['weibull'], def: 1, min: 1e-6, max: 1e6, step: 0.1 },
  { key: 'n', engine: 'n', label: '试验次数 n', kinds: ['binomial'], def: 10, min: 1, max: 100000, step: 1 },
  { key: 'p', engine: 'p', label: '成功概率 p（0~1）', kinds: ['binomial', 'negbinomial'], def: 0.5, min: 0, max: 1, step: 0.01 },
  { key: 'pGeom', engine: 'p', label: '成功概率 p（0~1）', kinds: ['geometric'], def: 0.3, min: 0, max: 1, step: 0.01 },
  { key: 'lambda', engine: 'lambda', label: '强度 λ（>0）', kinds: ['poisson'], def: 1, min: 1e-6, max: 1e6, step: 0.1 },
  { key: 'r', engine: 'r', label: '目标成功次数 r（>0）', kinds: ['negbinomial'], def: 5, min: 1e-6, max: 1e6, step: 1 },
];

/** 由表生成面板字段：`showIf` 让每个参数只出现在真正读它的那些分布下。 */
export function distSchemaFields(): NodeConfigField[] {
  return DIST_FIELDS.map((f) => ({
    key: f.key,
    label: f.label,
    type: 'number' as const,
    min: f.min,
    max: f.max,
    step: f.step,
    default: f.def,
    showIf: { key: 'distribution', equals: f.kinds },
  }));
}

/** 由表生成默认值（与 makeDist 的内部回退一致 → 暴露参数不改变旧图形结果）。 */
export function distDefaultConfig(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of DIST_FIELDS) out[f.key] = f.def;
  return out;
}

/**
 * 用户可见字段 → `makeDist` 的参数名。只翻译「当前分布确实读它」的那些，
 * 且只在 `engine !== key` 时覆盖，避免 `p` 抢掉 `pGeom` 的值。
 */
export function distParams(
  kind: DistKind,
  config: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...config };
  for (const f of DIST_FIELDS) {
    if (f.engine === f.key) continue;
    if (!f.kinds.includes(kind)) continue;
    const v = config[f.key];
    if (v !== undefined) out[f.engine] = v;
  }
  return out;
}

/**
 * `data-input` 的文本 → 数值序列。抽出来给 execute 和 toScript **共用**：
 * 翻译到脚本时如果另写一套解析，两处就会漂移 —— 而漂移的结果是
 * "蓝图里是这组数，导出的脚本里变成了另一组数"。
 */
export function parseDataList(raw: unknown): number[] {
  const text = String(raw ?? '[]');
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text
      .split(/[,\s]+/)
      .map((x) => x.trim())
      .filter((x) => x.length > 0)
      .map((x) => Number(x));
  }
  return toNumberArray(parsed);
}

export const statisticsNodes = {
  'random-sample': {
    type: 'random-sample',
    category: 'statistics',
    labelKey: 'npRandomSample',
    icon: 'Dices',
    color: 'rose',
    inputs: [],
    outputs: [{ id: 'data', labelKey: 'npPortData', type: 'any' }],
    defaultConfig: {
      distribution: 'normal',
      count: 100,
      seed: 0,
      ...distDefaultConfig(),
    },
    /**
     * 面板 = 分布选择 + 样本数 + 种子 + **由 DIST_FIELDS 生成的按分布条件显示参数**。
     * 旧版本只摊了 mu/sigma/min/max 四个字段：对 11 种分布里的大部分都无效（假旋钮），
     * 而它们真正需要的参数（rate/alpha/df/λ/…）一个都没有（§37.3）。
     */
    configSchema: [
      { key: 'distribution', label: '分布', type: 'select', options: DIST_OPTIONS, default: 'normal' },
      { key: 'count', label: '样本数', type: 'number', min: 0, max: 100000, step: 1, default: 100 },
      ...distSchemaFields(),
      { key: 'seed', label: '随机种子（同种子结果可复现）', type: 'number', min: 0, max: 1e9, step: 1, default: 0 },
    ],
    execute: (_inputs, config) => {
      const name = String(config.distribution ?? 'normal');
      const count = Math.max(0, Math.floor(Number(config.count ?? 100)));
      const kind = resolveDist(name) ?? 'normal';
      // 用户可见字段 → makeDist 的参数名（含 uniform 的 a/b、gamma 的 θ 等）
      const params = distParams(kind, config);
      const dist = makeDistNamed(name, params);
      const rng =
        config.seed !== undefined && String(config.seed) !== ''
          ? mulberry32(toSeed(config.seed))
          : undefined;
      const data: number[] = [];
      for (let i = 0; i < count; i++) data.push(dist.sample(rng));
      return { data };
    },
  },

  'mean-variance': {
    type: 'mean-variance',
    category: 'statistics',
    labelKey: 'npMeanVariance',
    icon: 'BarChart3',
    color: 'rose',
    inputs: [{ id: 'data', labelKey: 'npPortData', type: 'any' }],
    outputs: [
      { id: 'mean', labelKey: 'npPortMean', type: 'number' },
      { id: 'variance', labelKey: 'npPortVariance', type: 'number' },
      { id: 'stddev', labelKey: 'npPortStddev', type: 'number' },
    ],
    defaultConfig: {},
    execute: (inputs) => {
      const data = toNumberArray(inputs.data);
      const n = data.length;
      if (n === 0) {
        return { mean: NaN, variance: NaN, stddev: NaN };
      }
      const mean = data.reduce((s, x) => s + x, 0) / n;
      const variance =
        n > 1 ? data.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1) : 0;
      return { mean, variance, stddev: Math.sqrt(variance) };
    },
    /**
     * 一行节点 → 三条语句。刻意用 `variance`/`std` 这两个**内置函数名而不是手算**：
     * 手算式一旦和节点的实现语义不同（比如 n 与 n-1），图上和脚本里就会给出两个数；
     * 用同一个内置名，语义差异会由对分测试当场抓住 —— 见 pipeline-export.test.ts。
     *
     * 唯一的已知不忠实：空序列时节点给 NaN，脚本会让 `mean([])` 报错。
     * 报错比拿到一个 NaN 继续算更诚实，所以这里不假装覆盖了那个分支。
     */
    toScript: (c) => {
      if (!c.wired('data')) return null;
      const d = c.in.data;
      return [
        `${c.out('mean')} = mean(${d})`,
        `${c.out('variance')} = variance(${d})`,
        `${c.out('stddev')} = sqrt(variance(${d}))`,
      ];
    },
  },

  /** 综合汇总：均值/方差/标准差/中位数/最小最大/偏度/峰度。 */
  summary: {
    type: 'summary',
    category: 'statistics',
    labelKey: 'npSummary',
    icon: 'Sigma',
    color: 'rose',
    inputs: [{ id: 'data', labelKey: 'npPortData', type: 'any' }],
    outputs: [
      { id: 'mean', labelKey: 'npPortMean', type: 'number' },
      { id: 'median', labelKey: 'npPortMedian', type: 'number' },
      { id: 'stddev', labelKey: 'npPortStddev', type: 'number' },
      { id: 'result', labelKey: 'npPortResult', type: 'any' },
    ],
    defaultConfig: {},
    execute: (inputs) => {
      const data = toNumberArray(inputs.data);
      const n = data.length;
      if (n === 0) {
        return { mean: NaN, median: NaN, stddev: NaN, result: { n: 0 } };
      }
      const mean = data.reduce((s, x) => s + x, 0) / n;
      const sorted = [...data].sort((a, b) => a - b);
      const mid = Math.floor(n / 2);
      const median = n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      const variance =
        n > 1 ? data.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1) : 0;
      const stddev = Math.sqrt(variance);
      const min = sorted[0];
      const max = sorted[n - 1];
      // 偏度/峰度（样本矩，n>3 时有效）。
      let skewness = NaN;
      let kurtosis = NaN;
      if (n > 3 && stddev > 0) {
        const m2 = data.reduce((s, x) => s + (x - mean) ** 2, 0) / n;
        const m3 = data.reduce((s, x) => s + (x - mean) ** 3, 0) / n;
        const m4 = data.reduce((s, x) => s + (x - mean) ** 4, 0) / n;
        skewness = m3 / Math.pow(m2, 1.5);
        kurtosis = m4 / (m2 * m2) - 3; // 超额峰度
      }
      return {
        mean,
        median,
        stddev,
        result: { n, min, max, median, mean, stddev, variance, skewness, kurtosis },
      };
    },
  },

  /** 分布计算：给定 kind + 参数 + x，输出 pdf/cdf/inv。 */
  distribution: {
    type: 'distribution',
    category: 'statistics',
    labelKey: 'npDistribution',
    icon: 'Bell',
    color: 'rose',
    inputs: [{ id: 'x', labelKey: 'npPortX', type: 'number' }],
    outputs: [
      { id: 'pdf', labelKey: 'npPortPdf', type: 'number' },
      { id: 'cdf', labelKey: 'npPortCdf', type: 'number' },
      { id: 'inv', labelKey: 'npPortInv', type: 'number' },
    ],
    defaultConfig: {
      distribution: 'normal',
      quantile: 0.5,
      // execute 读 `config.x` 作为「没接线时的求值点」，但默认值里一直没有它 ——
      // 和 §34.3 的 integrate.variable 同一类：读得到的键必须能在默认值里找到。
      x: 0,
      ...distDefaultConfig(),
    },
    /**
     * 分位点刻意改名 `quantile`：表里的 `p` 是二项/负二项的**成功概率**，
     * 与本节点 `inv(p)` 的分位点是两个不同的量。沿用 `p` 会让同一个键在
     * 选 binomial 时同时当两种含义用 —— 那不是标签能解决的歧义。
     * （改名不带迁移会静默改掉旧图形的 inv，所以 execute 里保留了
     *  `config.quantile ?? config.p` 垫片；实测模板/示例图里没有 `distribution`
     *  节点，垫片属于「即使现在用不上，也不给以后埋」的保险。）
     */
    configSchema: [
      { key: 'distribution', label: '分布', type: 'select', options: DIST_OPTIONS, default: 'normal' },
      { key: 'x', label: '求值点 x（没接连线时用）', type: 'number', min: -1e6, max: 1e6, step: 0.1, default: 0 },
      { key: 'quantile', label: '分位点 p（inv 用，0~1）', type: 'number', min: 0, max: 1, step: 0.01, default: 0.5 },
      ...distSchemaFields(),
    ],
    execute: (inputs, config) => {
      const name = String(config.distribution ?? 'normal');
      const kind = resolveDist(name) ?? 'normal';
      const params = distParams(kind, config);
      const dist = makeDistNamed(name, params);
      const x = Number(inputs.x ?? config.x ?? 0);
      // `?? config.p` 是**旧图形的迁移垫片**：这个字段的键以前就叫 `p`，而老图形里
      // 没有 `quantile` 键。新建节点会把整个 defaultConfig 铺进 config
      // （NodePipeline.tsx:561），所以垫片只会在「config 里确实没有 quantile」
      // —— 即这份图形是在改名之前保存的 —— 时生效，不会把二项分布的成功概率
      // 误当成分位点。没有它，改名就等于在用户不知情的情况下改了旧图形的 inv。
      const p = Number(config.quantile ?? config.p ?? 0.5);
      const pdf = dist.pdf(x);
      const cdf = dist.cdf(x);
      const inv = dist.inv(p);
      // `q` 不是端口，是给 provenanceOf 看的诊断（与 integrate 的 quad、
      // solve-equation 的 scan 同一套做法）。没登记 / 参数形态没量过时为 null，
      // 那时节点回落到默认的「数值 · 未定误差界」——**没有可说的就不编**。
      // 用**分布实际看到的**参数（`dist.params` 已把 `?? 默认值` 解析完），
      // 不是用户 config。差别是真实的：老图形存的是改名前的 config，里面没有
      // `rate`/`alpha` 这些键，引擎按默认值走 —— 若按 config 判断，
      // "没这个键"会被当成"这个形态没量过"，于是明明量过的 rate=1 也不承诺了。
      // （§38 那条"暴露参数不改变旧图形数值"的守卫正是这样抓到我写错的这一行的。）
      const row = accuracyFor(kind, dist.params as unknown as Record<string, number>);
      const invBound =
        row?.cdfAbs !== undefined && !DISCRETE_KINDS.has(kind)
          ? quantileErrorBound(dist, p, inv, row.cdfAbs)
          : undefined;
      return {
        pdf,
        cdf,
        inv,
        q: {
          kind,
          measuredOn: row?.measuredOn ?? '',
          pdfRel: row?.pdfRel,
          cdfAbs: row?.cdfAbs,
          invBound,
          discrete: DISCRETE_KINDS.has(kind),
          values: { pdf, cdf, inv },
        },
      };
    },
    /**
     * 三态陈述的口径：
     *  - cdf 用表里的**绝对**界（它恒在 [0,1]）；pdf 用**相对**界乘上自身量级；
     *  - inv 用残量反推出来的 x 方向界；离散族不参与（阶跃分位点是定义值的整数）；
     *  - 整体报「最坏的那个」：位数取各输出的最小值、界取最大值 ——
     *    取平均或只报 cdf 的位数，就是给 pdf 和 inv 空头担保。
     */
    provenanceOf: (outputs): ResultProvenance | undefined => {
      const q = outputs.q as
        | {
            kind: string;
            measuredOn: string;
            pdfRel?: number;
            cdfAbs?: number;
            invBound?: number;
            discrete: boolean;
            values: { pdf: number; cdf: number; inv: number };
          }
        | undefined;
      if (!q) return undefined;
      const digits: number[] = [];
      const bounds: number[] = [];
      let allIndistinguishableFromZero = true;
      const notes: string[] = [];
      const v = q.values;
      if (q.cdfAbs !== undefined && Number.isFinite(v.cdf)) {
        const nq = numericQuality(v.cdf, q.cdfAbs);
        digits.push(nq.significantDigits);
        bounds.push(nq.errorBound);
        if (!nq.indistinguishableFromZero) allIndistinguishableFromZero = false;
      }
      if (q.pdfRel !== undefined && Number.isFinite(v.pdf) && v.pdf !== 0) {
        const nq = numericQuality(v.pdf, q.pdfRel * Math.abs(v.pdf));
        digits.push(nq.significantDigits);
        bounds.push(nq.errorBound);
        if (!nq.indistinguishableFromZero) allIndistinguishableFromZero = false;
      }
      if (q.invBound !== undefined && Number.isFinite(v.inv)) {
        const nq = numericQuality(v.inv, q.invBound);
        digits.push(nq.significantDigits);
        bounds.push(nq.errorBound);
        if (!nq.indistinguishableFromZero) allIndistinguishableFromZero = false;
        notes.push(`分位点由 |cdf(x)-p| 与局部密度下界反推（x 方向界 ${q.invBound.toExponential(2)}）`);
      } else if (q.discrete && q.cdfAbs !== undefined) {
        notes.push('离散族：分位点按 cdf 阶跃定义取整数，不参与 x 方向的误差承诺');
      } else if (q.cdfAbs !== undefined) {
        notes.push('分位点的 x 方向界推不出来（局部密度含 0），这一项按未定误差界处理');
      }
      if (digits.length === 0) return undefined;
      const digitsMin = Math.min(...digits);
      const boundMax = Math.max(...bounds);
      return {
        status: 'NUMERIC',
        errorBound: boundMax,
        significantDigits: digitsMin,
        // 三个输出都在各自界内与 0 不可分辨时才是那句话；只要有一个不是，就不贴。
        indistinguishableFromZero: allIndistinguishableFromZero,
        method: `${q.kind}：界取自 §41 实测精度表`,
        conditions: [
          `实测覆盖范围：${q.measuredOn || '（本参数形态未量过，不应出现在这里）'}`,
          ...notes,
          '界是"该族在该参数形态上量到的水位"，不是全局最坏情形证明',
        ],
      };
    },
  },

  /** 相关系数：Pearson 相关系数与决定系数。 */
  correlation: {
    type: 'correlation',
    category: 'statistics',
    labelKey: 'npCorrelation',
    icon: 'HeartPulse',
    color: 'rose',
    inputs: [
      { id: 'a', labelKey: 'npPortA', type: 'any' },
      { id: 'b', labelKey: 'npPortB', type: 'any' },
    ],
    outputs: [
      { id: 'corr', labelKey: 'npPortCorr', type: 'number' },
      { id: 'result', labelKey: 'npPortResult', type: 'any' },
    ],
    defaultConfig: {},
    execute: (inputs) => {
      const a = toNumberArray(inputs.a);
      const b = toNumberArray(inputs.b);
      const corr = pearson(a, b);
      const n = Math.min(a.length, b.length);
      return { corr, result: { corr, r2: corr * corr, n } };
    },
  },

  histogram: {
    type: 'histogram',
    category: 'statistics',
    labelKey: 'npHistogram',
    icon: 'BarChart2',
    color: 'rose',
    inputs: [{ id: 'data', labelKey: 'npPortData', type: 'any' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'any' }],
    defaultConfig: { binCount: 10 },
    configSchema: [
      { key: 'binCount', label: '分箱数', type: 'number', min: 1, max: 500, step: 1, default: 10 },
    ],
    execute: (inputs, config) => {
      const data = toNumberArray(inputs.data);
      const binCount = Math.max(1, Math.floor(Number(config.binCount ?? 10)));
      if (data.length === 0) {
        return { result: { bins: [], counts: [] } };
      }
      const lo = Math.min(...data);
      const hi = Math.max(...data);
      const span = hi - lo;
      const binWidth = span === 0 ? 1 : span / binCount;
      const bins: number[] = [];
      const counts: number[] = new Array(binCount).fill(0);
      for (let i = 0; i < binCount; i++) {
        bins.push(lo + i * binWidth);
      }
      for (const x of data) {
        let idx = span === 0 ? 0 : Math.floor((x - lo) / binWidth);
        if (idx >= binCount) idx = binCount - 1;
        if (idx < 0) idx = 0;
        counts[idx]++;
      }
      return { result: { bins, counts } };
    },
  },

  'data-input': {
    type: 'data-input',
    category: 'statistics',
    labelKey: 'npDataInput',
    icon: 'Brackets',
    color: 'rose',
    inputs: [],
    outputs: [{ id: 'data', labelKey: 'npPortData', type: 'any' }],
    defaultConfig: { data: '[1, 2, 3, 4, 5]' },
    configSchema: [
      {
        key: 'data',
        label: '数据（JSON 数组或逗号/空格分隔）',
        type: 'text',
        default: '[1, 2, 3, 4, 5]',
        placeholder: '1, 2, 3, 4 或 [1,2,3]',
      },
    ],
    execute: (_inputs, config) => ({ data: parseDataList(config.data) }),
    /**
     * 忠实翻译：把**解析后的**数列写成字面量，而不是把原始文本塞进引号里 ——
     * 脚本语言没有这套"JSON 或逗号分隔"的宽容解析，照抄文本会算出别的东西。
     */
    toScript: (c) => `${c.out('data')} = ${JSON.stringify(parseDataList(c.config.data))}`,
  },
} satisfies Record<string, NodeTypeDef>;