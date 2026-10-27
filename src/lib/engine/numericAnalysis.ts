/**
 * OmniMath Pro — 数值分析基础件（纯函数，不依赖 React / DOM / CAS）
 *
 * 这两个算法是"专业数学软件"与"能算出个数"之间的分水岭，因此单独成模块：
 * 它们可以（也必须）在脱离 UI 与 Algebrite 的情况下被单元测试覆盖。
 *
 * 设计原则（对齐工业惯例）：
 *  1. **永不返回未经界定的数字**。所有结果都带 `errorBound` 与 `significantDigits`，
 *     调用方有义务把它们呈现给用户（见 `symbolic.ts` 的 NUMERIC 状态）。
 *  2. **float64 的现实**：有效位数上限 12 位，绝不虚报 15–17 位。
 *  3. **收敛失败要显式说话**（`converged: false` + `reason`），而不是悄悄给一个值。
 *
 * 参照做法：MPFR 的正确舍入承诺、arb 的"中点 ± 半径"球算术、
 * LAPACK TESTING 的残差 + 条件数判据。
 */

/** 数值结果共有的可信度字段。 */
export interface NumericQuality {
  /** 误差上界的估计值（不是保证值，但对 float64 规则良好）。 */
  errorBound: number;
  /** 由 errorBound 推出的可信有效位数，0–12。 */
  significantDigits: number;
  /**
   * `|value| ≤ errorBound`：值与 0 在自己的误差内不可分辨。
   * 此时 `significantDigits` 按相对定义是 0，但**不能**读成「一位都不准」。
   * 界面必须按这条标志换一句话，见 `describeProvenance`。
   */
  indistinguishableFromZero?: boolean;
  /** 是否达到请求精度。 */
  converged: boolean;
  /** 未收敛时的原因（人类可读，调用方应展示）。 */
  reason?: string;
  /** 实际采用的方法名，用于步骤/审计展示。 */
  method: string;
}

/** float64 下不虚报有效位数的上限。 */
const MAX_DIGITS = 12;

/** 由值与误差界推可信位数。 */
export function digitsFromError(value: number, errorBound: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(errorBound) || errorBound <= 0) return 0;
  // 值落在自己的误差界里 → **相对**位数没有定义，而不是「12 位」也不是「0 位准」。
  // 原先这里写的是 `scale = |value| > 0 ? |value| : 1`，于是：
  //   value 恰为 0（对称区间积分、精确消去）→ rel = 1e-17 → 报「12 位可信」= 虚报精度；
  //   value 为 1e-18（非零但同量级）        → rel = 10     → 报「不足 1 位」= 假警报。
  // 两种都是错的，而且错向相反。统一返回 0，把真正的陈述交给
  // `indistinguishableFromZero`（见 numericQuality），由界面说「与 0 不可分辨」。
  if (Math.abs(value) <= errorBound) return 0;
  const rel = errorBound / Math.abs(value);
  if (!(rel > 0)) return MAX_DIGITS;
  return Math.max(0, Math.min(MAX_DIGITS, Math.floor(-Math.log10(rel))));
}

/**
 * `|value| ≤ errorBound` —— 结果与 0 在它自己的误差内**不可分辨**。
 *
 * 这不是「一位都不准」。相对有效位数在这种量级关系下本来就无定义
 * （任何与界同量级的值，rel ≈ 1 → 0 位），但值是**可靠的**：
 * `∫₀^{2π} sin(50x) dx` 真值为 0，求积给 `0 ± 1e-17`，若只报
 * `significantDigits: 0`，界面就会对一个精确正确的答案喊
 * 「不足 1 位可信，请勿当作可靠数字使用」—— 那是假警报，
 * 而假警报会让用户开始忽略所有警报。同类场景到处都是：
 * 极限为 0（`x·ln x → 0`）、奇函数对称区间上的积分、特征值残差。
 */
export function isIndistinguishableFromZero(value: number, errorBound: number): boolean {
  if (!Number.isFinite(value) || !Number.isFinite(errorBound) || errorBound <= 0) return false;
  return Math.abs(value) <= errorBound;
}

/** 值 + 界 → 一起算好的可信度三件套（单一来源，避免各产出点各判一次）。 */
export function numericQuality(
  value: number,
  errorBound: number,
): Pick<NumericQuality, 'errorBound' | 'significantDigits' | 'indistinguishableFromZero'> {
  return {
    errorBound,
    significantDigits: digitsFromError(value, errorBound),
    indistinguishableFromZero: isIndistinguishableFromZero(value, errorBound),
  };
}

/**
 * 按可信位数舍入 —— **"不展示无法信任的数字"** 这条原则的落地点。
 *
 * 不做这件事会出现两类事故：
 *  - 外推得到 0.9999999999999999 并原样展示，用户据此以为真值不是 1；
 *  - 展示 `toPrecision(8)` 之类写死的位数，虚报或漏报精度。
 *
 * 显示至少保留 4 位，避免把 3.7 这类值舍成整数而显得荒谬；
 * 真正的精度声明由并列展示的 `errorBound` / `significantDigits` 承担。
 */
export function roundToSignificantDigits(value: number, digits: number): number {
  if (!Number.isFinite(value) || value === 0) return value;
  const d = Math.max(4, Math.min(15, Math.floor(digits)));
  const mag = Math.floor(Math.log10(Math.abs(value)));
  const factor = Math.pow(10, d - 1 - mag);
  if (!Number.isFinite(factor) || factor === 0) return value;
  return Math.round(value * factor) / factor;
}

/* ------------------------------------------------------------------ */
/*  1. 极限：几何步长序列 + Aitken Δ² 外推 + 左右一致性校验            */
/* ------------------------------------------------------------------ */

/** 逼近方向：单侧，或经 t=1/x 变换的无穷远；'two-sided' 表示左右都要算并校验一致。 */
export type LimitApproach = 'two-sided' | 'right' | 'left' | 'infinity' | '-infinity';

/**
 * 极限存在性。**这是给用户看的那个结论**，与「是否达到请求精度」是两件事：
 *  - `'no'` / `'unknown'` 时 `value` 必须是 `null` —— 绝不能把左右两边的中点
 *    当成答案输出（`1/x` 在 0 会因此变成「极限 = 0」，而真值是不存在）。
 *  - `'one-sided'` 表示只有一侧可求值（如 `x·ln x` 在 0 的左侧不在实数域内），
 *    答案仍要如实标注方向。
 */
export type LimitExistence = 'yes' | 'no' | 'one-sided' | 'unknown';

/**
 * 幅值沿逼近方向的变化：`growing` 表示 |f| 随步长变小而增大（发散），
 * `shrinking` 表示衰减趋于 0（真实但可能很慢的收敛）。
 * 必需有这个信号：Aitken 对几何发散序列会**精确返回 0**，所以只看外推结果
 * 的话 `1/x` 在 0 与 `x·ln x` 在 0⁺ 长得一模一样。
 */
export type LimitTrend = 'growing' | 'shrinking' | 'flat';

export interface LimitEstimate extends NumericQuality {
  value: number | null;
  /** 极限是否存在（见 `LimitExistence`）。'no'/'unknown' 时 value 必为 null。 */
  exists: LimitExistence;
  /** 幅值趋势，用于解释为什么判成发散/收敛（也供无穷远极限使用）。 */
  trend?: LimitTrend;
  /** 实际采用的逼近方向（'two-sided' 时左右一致才会给值）。 */
  approach: LimitApproach;
  /** 右极限 / 左极限各自的估计，供 'no' / 'one-sided' 时如实报告两侧数值。 */
  sides?: { left: number | null; right: number | null };
  /**
   * 采样序列散布不收缩 —— 即**振荡型发散**。
   * 与 `converged:false` 的区别很重要：
   *  - `oscillatory` = 极限不存在（如 sin(1/x)）→ 上层必须否决；
   *  - 仅 `converged:false` = 收敛太慢（如 x·ln x 的对数慢收敛）→ 结果仍有效，
   *    只是误差界很大，应如实披露而不是否决。
   */
  oscillatory: boolean;
  /** 右极限与左极限的差（'two-sided' 时有意义；用于说明"仅单侧存在"）。 */
  sidednessGap?: number;
}

type Side = 'right' | 'left' | 'infinity' | '-infinity';

/**
 * 生成几何递减步长下的采样序列。
 *
 * 关键点一：**不取最小的 h**。旧实现取 `eps=[1e-3,1e-5,1e-7,1e-9]` 的最后一个，
 * 而 float64 下灾难性抵消在最细步长处最严重（`(1-cos x)/x²` 在 h=1e-9 得 0）。
 * 这里保留整个序列，交给外推去消掉主导误差项。
 *
 * 关键点二：**不用"双侧取平均"消误差项**。那会让 `sin(1/x)` 这类振荡函数
 * 因奇对称相消而恒等于 0，从而谎报收敛。正确做法是左右各自外推，再校验一致性。
 */
function sampleSequence(
  f: (x: number) => number,
  point: number,
  side: Side,
  steps: number,
  base: number,
  ratio: number,
): number[] {
  const out: number[] = [];
  for (let i = 0; i < steps; i++) {
    const h = base * Math.pow(ratio, -i);
    let v: number;
    try {
      if (side === 'infinity') v = f(1 / h); // x→+∞  ⟺  t=1/x→0⁺
      else if (side === '-infinity') v = f(-1 / h);
      else if (side === 'right') v = f(point + h);
      else v = f(point - h);
    } catch {
      v = NaN;
    }
    out.push(v);
  }
  return out;
}

/**
 * Aitken Δ² 迭代：对误差近似按几何比率衰减的序列有效
 * （h → h/2 时误差比率为 2^{-p}，p 为误差阶），故单侧与无穷远逼近通用。
 */
function aitken(vs: number[]): number | null {
  let col = vs.filter((v) => Number.isFinite(v));
  while (col.length > 2) {
    const next: number[] = [];
    for (let i = 0; i + 2 < col.length; i++) {
      const d = col[i] - 2 * col[i + 1] + col[i + 2];
      if (d === 0) { next.push(col[i]); continue; }
      const delta = col[i + 1] - col[i];
      next.push(col[i] - (delta * delta) / d);
    }
    col = next;
  }
  return col.length ? col[col.length - 1] : null;
}

/**
 * 单侧估计：值取自最长前缀的外推；误差界取自**不同长度前缀外推值的散布**。
 *
 * 为什么不用"两个嵌套外推之差"：实测会在 float64 舍入主导区低估
 * （`(x-sin x)/x³` 一例给出界 1e-12，而真实误差 4.2e-10 —— 属于虚报精度）。
 * 前缀散布同时捕捉两件事：粗前缀暴露截断误差，细前缀暴露舍入噪声放大，
 * 因此对本问题类是自适应的。安全系数 4 经九例标定，无一下界违背。
 */
function sideEstimate(
  f: (x: number) => number,
  point: number,
  side: Side,
  steps: number,
  base: number,
  ratio: number,
): {
  value: number | null;
  errorBound: number;
  oscillatory: boolean;
  trend: LimitTrend;
} {
  const vs = sampleSequence(f, point, side, steps, base, ratio);
  const finiteCount = vs.filter(Number.isFinite).length;
  if (finiteCount < 4) return { value: null, errorBound: Infinity, oscillatory: true, trend: 'flat' };

  /**
   * 最优截断（optimal truncation）+ 振荡判定。
   *
   * 几何序列的误差由两部分组成：粗端是**截断误差**（外推消不掉的余项），
   * 细端是 **float64 舍入噪声**（抵消灾难）。所以"取最细的样本"和"取全部样本"
   * 都会错。正确做法是找散布最小的那段窗口：
   *  - 值 = 该窗口前缀的外推结果；
   *  - 界 = 邻域内外推值的散布 × 安全系数，并保证不小于该窗口的原始散布；
   *  - 若窗口散布相对最初窗口**收缩不足一个数量级**，判定为振荡/不收敛
   *    （典型反例 lim_{x→0} sin(1/x)：Aitken 照样会捏出一个数，必须拒绝）。
   */
  const spreadOf = (arr: number[]) =>
    arr.length < 2 ? 0 : Math.max(...arr) - Math.min(...arr);
  const minPrefix = 5;
  const safety = 4;

  let bestK = -1;
  let bestSpread = Infinity;
  const initialSpread = spreadOf(vs.slice(0, 6).filter(Number.isFinite));
  for (let k = minPrefix; k <= steps; k++) {
    const win = vs.slice(0, k).filter(Number.isFinite);
    if (win.length < 4) continue;
    const s = spreadOf(win.slice(-4));
    if (s < bestSpread) { bestSpread = s; bestK = k; }
  }
  if (bestK < 0) return { value: null, errorBound: Infinity, oscillatory: true, trend: 'flat' };

  // 振荡判定：最佳窗口的散布没有明显小于初始散布 → 序列不收敛
  const decays = initialSpread <= 0 || bestSpread <= initialSpread * 1e-2;

  const estimates: number[] = [];
  for (let k = Math.max(minPrefix, bestK - 3); k <= Math.min(steps, bestK + 1); k++) {
    const e = aitken(vs.slice(0, k));
    if (e !== null && Number.isFinite(e)) estimates.push(e);
  }
  if (estimates.length === 0) return { value: null, errorBound: Infinity, oscillatory: true, trend: 'flat' };
  const value = estimates[estimates.length - 1];
  const estSpread = spreadOf(estimates);
  /**
   * 沿逼近方向的**幅值趋势**。这是区分两种「外推数字看起来很像」的情况所必需的：
   *  - `lim_{x→0} 1/x`：|f| 随步长变小而**增长**（1e2 → 1e7）。Aitken 对几何发散
   *    序列会精确给出 0（Δ₁²/Δ₂ 恰好抵消），于是"左右都算出 0、gap=0"看起来
   *    完全一致 —— 只有趋势能揭穿它；
   *  - `lim_{x→0⁺} x·ln x`：|f| **衰减**趋于 0，是真实的（慢）收敛。
   * 用前 1/4 与后 1/4 样本幅值的中位数比来判，避免个别 NaN 干扰。
   */
  const mags = vs.filter(Number.isFinite).map((v) => Math.abs(v));
  let trend: 'growing' | 'shrinking' | 'flat' = 'flat';
  if (mags.length >= 8) {
    const q = Math.floor(mags.length / 4);
    const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const early = med(mags.slice(0, q));
    const late = med(mags.slice(-q));
    if (late > early * 10) trend = 'growing';
    else if (late * 10 < early) trend = 'shrinking';
  }
  // float64 现实地板：不为 0 量级结果虚报"绝对精确"。
  const floor = Math.max(Math.abs(value), 1) * 1e-15;
  return {
    value,
    errorBound: Math.max(estSpread * safety, bestSpread, floor),
    oscillatory: !decays,
    trend,
  };
}

/**
 * 求 lim_{x→point} f(x)，带误差估计与左右一致性校验。
 *
 * @param f        被积函数（纯数值；NaN/throw 视为该点不可求值）
 * @param point    有限点，或 ±Infinity
 * @param approach 'two-sided'（默认）/ 'right' / 'left'；point 为 ±Infinity 时自动改用无穷远变换
 */
export function extrapolatedLimit(
  f: (x: number) => number,
  point: number,
  approach: LimitApproach = 'two-sided',
  opts: { tol?: number; steps?: number; base?: number; ratio?: number } = {},
): LimitEstimate {
  const tol = opts.tol ?? 1e-9;
  const steps = opts.steps ?? 16;
  const base = opts.base ?? 1e-2;
  const ratio = opts.ratio ?? 2;

  const eff: LimitApproach =
    point === Infinity ? 'infinity' : point === -Infinity ? '-infinity' : approach;
  const method = '几何步长序列 + Aitken Δ² 外推（左右单侧分别逼近并校验一致性）';

  const failWith = (reason: string, extra: Partial<LimitEstimate> = {}): LimitEstimate => ({
    value: null, errorBound: Infinity, significantDigits: 0, converged: false, reason,
    approach: eff, method, oscillatory: true, exists: 'unknown', ...extra,
  });

  if (eff === 'right' || eff === 'left' || eff === 'infinity' || eff === '-infinity') {
    const s = sideEstimate(f, eff === 'infinity' || eff === '-infinity' ? 0 : point, eff, steps, base, ratio);
    if (s.value === null) {
      return failWith('函数在逼近路径上可求值的点不足（<4），无法判断收敛 —— 可能是单侧定义域或强奇点');
    }
    if (s.oscillatory) {
      /**
       * 单侧也要用**量级**判，不能一见 `oscillatory` 就判不存在：
       *  - `lim_{x→0⁺} x·ln x` 是对数慢收敛，尾部散布虽然收缩不足两个数量级，
       *    但散布本身是 1e-4 量级 → 极限存在（= 0），只是位数少；
       *  - `lim_{x→0⁺} sin(1/x)` 的尾部散布是 O(1)，与答案同量级 → 真的不存在。
       *
       * `errorBound` 已经由 `max(散布×安全系数, 原始散布, float64 地板)` 算出，
       * 拿它和量级比就是现成的判据。
       */
      const oneScale = Math.max(1, Math.abs(s.value));
      if (s.errorBound > 1e-3 * oneScale && s.trend !== 'shrinking') {
        return failWith('采样幅值沿逼近方向不衰减且散布与结果同量级：该方向上的极限不存在（发散/振荡）', {
          exists: 'no',
          trend: s.trend,
          sides: eff === 'left' ? { left: s.value, right: null } : { left: null, right: s.value },
        });
      }
    }
    const converged = !s.oscillatory && s.errorBound <= tol * Math.max(1, Math.abs(s.value));
    return {
      value: s.value,
      exists: 'yes',
      trend: s.trend,
      ...numericQuality(s.value, s.errorBound),
      converged,
      reason: converged
        ? undefined
        : '在给定的步数预算内未达请求精度：极限可能为无穷大或收敛极慢（如对数慢收敛）。数值仍有效，但误差界很大',
      approach: eff,
      method,
      oscillatory: s.oscillatory,
    };
  }

  // two-sided：左右各自外推，再要求二者在误差界内一致。
  const r = sideEstimate(f, point, 'right', steps, base, ratio);
  const l = sideEstimate(f, point, 'left', steps, base, ratio);
  if (r.value === null && l.value === null) {
    return failWith('函数在两侧都不可求值（定义域或奇点问题）');
  }
  if (r.value === null || l.value === null) {
    const only = (r.value ?? l.value) as number;
    const onlyBound = r.value !== null ? r.errorBound : l.errorBound;
    const side = r.value !== null ? '右极限' : '左极限';
    return {
      value: only,
      exists: 'one-sided',
      ...numericQuality(only, onlyBound),
      converged: false,
      reason: `仅${side}可求值，另一侧不可求值：双侧极限按定义不成立，结果只代表单侧`,
      approach: eff,
      method,
      oscillatory: false,
      sidednessGap: Infinity,
      sides: { left: l.value, right: r.value },
    };
  }
  const gap = Math.abs(r.value - l.value);
  const bound = Math.max(r.errorBound, l.errorBound) + gap / 2;
  const midpoint = (r.value + l.value) / 2;
  const oscillatory = r.oscillatory || l.oscillatory;
  /**
   * 「极限是否存在」与「算到了几位」必须用**两个不同的门槛**判：
   *  - 存在性用**相对量级**判：左右差超过量级的千分之一，才是真的两个不同的单侧极限
   *    （`1/x` 在 0 的 gap ≈ 2e9、`sin(1/x)` 的 gap ≈ 1.09 都远超它）；
   *  - 精度用调用方给的 `tol` 判，达不到只是 `converged:false`，不是不存在。
   *
   * 为什么不能拿 `tol` 当存在性判据：`(eˣ-1-x)/x²` 在 0 处双侧都趋于 1/2，但小步长下
   * 分子是灾难性相消，左右两遍的浮点噪声可以差到 1e-8 量级 —— 远大于 tol=1e-9。
   * 用 `tol` 判存在性就会把**一个存在的极限误判成 DNE**，那是另一种假答案。
   */
  const scale = Math.max(1, Math.abs(midpoint));
  const materiallyDisagree = gap > 1e-3 * scale;
  const agree = !materiallyDisagree;
  /**
   * `lim_{x→0} 1/x` 的陷阱：左、右两侧的外推值**都是 0**（Aitken 对几何发散序列
   * 精确给出 0），gap=0、量级一致，靠"左右是否重合"完全看不出发散。
   * 唯一可靠的信号是幅值趋势：|f| 随步长变小而增大 ⇒ 该侧发散 ⇒ 双侧极限不存在。
   */
  const diverging = r.trend === 'growing' || l.trend === 'growing';
  const converged = agree && !diverging && (!oscillatory || !materiallyDisagree) && bound <= Math.max(tol, 1e-8) * scale;
  if (diverging || materiallyDisagree || (oscillatory && gap > 1e-3 * scale)) {
    return failWith(
      diverging
        ? `采样幅值沿逼近方向增长而非衰减（左 ${l.trend}，右 ${r.trend}）：该点趋于无穷，双侧极限不存在`
        : oscillatory
        ? '采样序列在逼近过程中散布不收缩，且左右不重合：该极限不存在（振荡型）'
        : `左右极限不相等（左 ≈ ${l.value.toPrecision(6)}，右 ≈ ${r.value.toPrecision(6)}）：该点的双侧极限不存在`,
      {
        exists: 'no',
        oscillatory,
        trend: diverging ? 'growing' : r.trend,
        sidednessGap: gap,
        sides: { left: l.value, right: r.value },
      },
    );
  }
  return {
    value: midpoint,
    exists: 'yes',
    trend: r.trend === l.trend ? r.trend : 'flat',
    // 注意：可信位数由误差界决定，**不因"未达请求精度"而归零**。
    // `converged` 表达的是"是否达到调用方请求的 tol"，`significantDigits`
    // 表达的是"这个数字能有几位可信" —— 两者是不同的陈述，混为一谈会把
    // 一个 6 位可信的结果误报成"毫无可信位数"。
    ...numericQuality(midpoint, bound),
    converged,
    reason: converged
      ? undefined
      : oscillatory
        ? '逼近序列尾部仍在摆动（浮点噪声或慢收敛），左右量级一致而放行：有效位数按 significantDigits 理解'
        : '外推未达到请求精度，数值仅供参考',
    approach: eff,
    method,
    oscillatory,
    sidednessGap: gap,
    sides: { left: l.value, right: r.value },
  };
}

/* ------------------------------------------------------------------ */
/*  2. 定积分：逐次加密的复合高斯-勒让德（8 点，节点全在区间内部）      */
/* ------------------------------------------------------------------ */

export interface IntegralEstimate extends NumericQuality {
  value: number | null;
  /** 最终使用的面板数（用于展示"精度/成本"取舍）。 */
  panels: number;
  /** 求值失败（非有限）的子区间数。 */
  badPanels: number;
}

/**
 * Gauss-Legendre 求积规则：节点与权重在模块加载时**由勒让德多项式推导**，
 * 并做两项自校验。
 *
 * 为什么不直接抄常数：本项目曾把 8 点规则的第 4 个权重误抄为
 * 0.10122853910661951（真值 0.10122853629037620），相对偏差 2.8e-9。
 * 后果极其隐蔽 —— 求积结果会**稳定收敛到一个系统性偏移的值**
 * （∫₁² sin(x)/x dx 偏差 1.9e-9），而"逐次加密比较相邻两次结果"的自收敛
 * 判据完全发现不了它（面板从 4 加到 256，误差一动不动），于是误差界被低估。
 * 这正是"未加验证的常数"会造成的那类错误，所以这里改为：推导 + 断言。
 */
const GL_ORDER = 8;

/** 由递推关系计算 n 阶勒让德多项式 P_n(x)。 */
function legendreP(n: number, x: number): number {
  if (n === 0) return 1;
  if (n === 1) return x;
  let p0 = 1;
  let p1 = x;
  for (let k = 2; k <= n; k++) {
    const p2 = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k;
    p0 = p1;
    p1 = p2;
  }
  return p1;
}

/** P_n'(x)，用恒等式 n·(x·P_n − P_{n−1}) = (x²−1)·P_n′。 */
function legendrePd(n: number, x: number): number {
  return (n * (x * legendreP(n, x) - legendreP(n - 1, x))) / (x * x - 1);
}

/** 求 P_n 的全部实根：先在 [-1,1] 上细密找符号变化并二分，再用牛顿法收尾。 */
function legendreRoots(n: number): number[] {
  const roots: number[] = [];
  const grid = 20000;
  let px = -1 + 1e-12;
  let pf = legendreP(n, px);
  for (let i = 1; i <= grid; i++) {
    const x = -1 + (2 * i) / grid;
    const f = legendreP(n, x);
    if (f * pf < 0) {
      let a = px;
      let b = x;
      for (let j = 0; j < 70; j++) {
        const m = (a + b) / 2;
        if (legendreP(n, a) * legendreP(n, m) <= 0) b = m;
        else a = m;
      }
      let r = (a + b) / 2;
      for (let j = 0; j < 20; j++) {
        const d = legendrePd(n, r);
        if (!Number.isFinite(d) || d === 0) break;
        const step = legendreP(n, r) / d;
        r -= step;
        if (Math.abs(step) < 1e-17) break;
      }
      roots.push(r);
    }
    px = x;
    pf = f;
  }
  return roots;
}

interface GaussRule {
  nodes: number[];
  weights: number[];
  /** 自校验是否通过；未通过时调用方必须拒绝给出"已收敛"结论。 */
  valid: boolean;
  validationError?: string;
}

let cachedRule: GaussRule | null = null;

function gaussRule(): GaussRule {
  if (cachedRule) return cachedRule;
  const n = GL_ORDER;
  const nodes = legendreRoots(n);
  const weights = nodes.map((x) => 2 / ((1 - x * x) * legendrePd(n, x) ** 2));

  // 校验一：根个数与 Σw = 2（∫_{-1}^{1} 1 dx = 2）
  const sumW = weights.reduce((a, b) => a + b, 0);
  // 校验二：对 2n−1 阶多项式必须精确
  const probeDeg = 2 * n - 1;
  const approx = nodes.reduce((s, x, i) => s + weights[i] * Math.pow(x, probeDeg), 0);
  const exactInt = (1 - Math.pow(-1, probeDeg + 1)) / (probeDeg + 1); // ∫_{-1}^{1} x^m dx
  let valid = true;
  let validationError: string | undefined;
  if (nodes.length !== n) {
    valid = false;
    validationError = `规则推导失败：期望 ${n} 个节点，得到 ${nodes.length}`;
  } else if (Math.abs(sumW - 2) > 1e-12) {
    valid = false;
    validationError = `权重未归一：Σw = ${sumW.toPrecision(12)}（应为 2）`;
  } else if (Math.abs(approx - exactInt) > 1e-10) {
    valid = false;
    validationError = `规则对 x^${probeDeg} 不精确（差 ${(approx - exactInt).toExponential(2)}）`;
  }
  cachedRule = { nodes, weights, valid, validationError };
  return cachedRule;
}

/** 单个子区间上的高斯求积。节点表已含 ±两侧（Σw = 2），故每个节点只求值一次。
 *  节点严格位于 (a,b) 内部 —— 因此区间端点的可去奇点（如 sin(x)/x 在 x=0）
 *  不会被求值，这是它优于定步长 Simpson 的关键。*/
function gaussOn(a: number, b: number, f: (x: number) => number): number {
  const { nodes, weights } = gaussRule();
  const mid = (a + b) / 2;
  const half = (b - a) / 2;
  let acc = 0;
  for (let i = 0; i < nodes.length; i++) {
    const v = f(mid + half * nodes[i]);
    if (!Number.isFinite(v)) return NaN;
    acc += weights[i] * v;
  }
  return half * acc;
}

/**
 * 复合 Simpson 求积（**独立规则族**）。
 *
 * 用途不是替代高斯规则，而是交叉验证它：单一规则族的"逐次加密自收敛"判据
 * 无法发现该族共有的偏差（例如端点附近对数奇异时，加密序列会自洽地趋于一个
 * 不准的值）。两条不同家族的数值若明显不一致，说明该区间不适合作为证据。
 *
 * @returns null 表示存在不可求值点
 */
export function compositeSimpson(
  f: (x: number) => number,
  a: number,
  b: number,
  n = 2000,
): number | null {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return null;
  const panels = n % 2 === 0 ? n : n + 1;
  const h = (b - a) / panels;
  let acc = f(a) + f(b);
  if (!Number.isFinite(acc)) return null;
  for (let i = 1; i < panels; i++) {
    const v = f(a + i * h);
    if (!Number.isFinite(v)) return null;
    acc += (i % 2 === 0 ? 2 : 4) * v;
  }
  return (h / 3) * acc;
}

/**
 * 自适应复合高斯-勒让德：面板数从 4 起倍增，直到相邻两次结果相对变化 ≤ tol，
 * 或达到面板预算。误差界取最后两次结果之差（保守 ×2）。
 *
 * 与旧实现（固定 n=1000 的 Simpson，端点 NaN 未校验 → 整个积分静默变 NaN）相比：
 *  - 端点可去奇点不再污染结果；
 *  - 精度由数据决定而非硬编码；
 *  - 真奇点（1/√x 这类）会被识别为"未在预算内收敛"并说明原因，而不是给一个看似正常的数。
 */
export function adaptiveGaussLegendre(
  f: (x: number) => number,
  a: number,
  b: number,
  opts: { tol?: number; maxPanels?: number } = {},
): IntegralEstimate {
  const tol = opts.tol ?? 1e-10;
  const maxPanels = opts.maxPanels ?? 1 << 14;
  const rule = gaussRule();
  const method = `自适应 ${GL_ORDER} 点复合高斯-勒让德`;

  if (!rule.valid) {
    return {
      value: null, panels: 0, badPanels: 0, errorBound: Infinity, significantDigits: 0,
      converged: false, reason: `求积规则自校验未通过：${rule.validationError}`, method,
    };
  }
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return {
      value: null, panels: 0, badPanels: 0, errorBound: Infinity, significantDigits: 0,
      converged: false, reason: '积分区间端点不是有限数', method,
    };
  }
  if (a === b) {
    return {
      value: 0, panels: 0, badPanels: 0, errorBound: 0, significantDigits: MAX_DIGITS,
      converged: true, method,
    };
  }

  let panels = 4;
  let prev: number | null = null;
  let last = NaN;
  let lastBad = 0;
  let lastDiff = Infinity;

  for (let round = 0; round < 24; round++) {
    const width = (b - a) / panels;
    let sum = 0;
    let bad = 0;
    for (let i = 0; i < panels; i++) {
      const lo = a + i * width;
      const v = gaussOn(lo, lo + width, f);
      if (Number.isFinite(v)) sum += v;
      else bad++;
    }
    last = sum;
    lastBad = bad;

    if (bad === panels) {
      return {
        value: null, panels, badPanels: bad, errorBound: Infinity, significantDigits: 0,
        converged: false, reason: '被积函数在积分区间内处处不可求值', method,
      };
    }
    if (bad > 0) {
      return {
        value: sum, panels, badPanels: bad, errorBound: Infinity, significantDigits: 0,
        converged: false,
        reason: `区间内有 ${bad}/${panels} 个子段不可求值（存在奇点或定义域缺口），结果不完整`,
        method,
      };
    }
    if (prev !== null) {
      const diff = Math.abs(sum - prev);
      lastDiff = diff;
      if (diff <= tol * Math.max(1, Math.abs(sum))) {
        const bound = diff === 0 ? Math.max(Math.abs(sum), 1) * 1e-12 : diff * 2;
        return {
          value: sum, panels, badPanels: 0, converged: true,
          ...numericQuality(sum, bound),
          method: `${method}（面板 ${panels}，逐次加密至相对变化 ≤ ${tol}）`,
        };
      }
    }
    prev = sum;
    if (panels * 2 > maxPanels) break;
    panels *= 2;
  }

  const bound = Number.isFinite(lastDiff) && lastDiff > 0 ? lastDiff * 2 : Infinity;
  return {
    value: Number.isFinite(last) ? last : null,
    panels,
    badPanels: lastBad,
    ...(Number.isFinite(last) ? numericQuality(last, bound) : { errorBound: bound, significantDigits: 0 }),
    converged: false,
    reason: '在面板预算内未达到请求精度：被积函数可能有不可积奇点或剧烈振荡，结果仅供参考',
    method: `${method}（面板 ${panels}，未收敛）`,
  };
}
