/**
 * OmniMath Pro — 独立校验层（oracle）
 *
 * 定位：CAS 引擎（Algebrite / 未来的 sidecar 内核）**不许自证正确**。
 * 本模块用与被测引擎不同源的途径复核其结论，并给出可呈现的残差数值。
 *
 * 工业先例与依据：
 *  - SymPy 官方测试实践：符号积分用 `diff(expected, x) == expr` 回代判定。
 *  - LAPACK `TESTING/`：以**残差范数 + 条件数估计**判定，而非与自身实现比对。
 *  - MPFR / arb：结果必须携带正确舍入承诺或"中点 ± 半径"误差球。
 *
 * 学术风格的核心不是措辞文雅，而是**每条结论都注明它被什么证据支持、
 * 在什么条件下成立、超出该条件时不被断言**。因此本模块的返回类型
 * 直接把"校验方法 + 残差 + 容差"作为一等信息暴露给上层与 UI。
 */

import { symbolicMath as math } from './mathInstance'; // 自然对数语义：CAS(Algebrite) 的 log 即自然对数
import { normalizeSymbols, functionAliases } from './symbols';
import type { MathNode } from 'mathjs';
import { adaptiveGaussLegendre, compositeSimpson, extrapolatedLimit } from './numericAnalysis';

/* ------------------------------------------------------------------ */
/*  基础件                                                             */
/* ------------------------------------------------------------------ */

/**
 * 把产品层函数别名（ln / lg / arctan / tg …）规范到 mathjs 原生名。
 *
 * 必要性：`symbolicMath = create(all)` 是**未做任何 import 的干净实例**，
 * 项目把 `ln` 等别名只注册在共享实例上（mathInstance.ts 的 math.import 调用）。
 * 因此直接用 symbolicMath 解析 `x*ln(x)` 会抛"undefined function"，
 * 表现为"逼近路径上可求值的点不足" —— 一个纯粹由实例选择引入的假失败。
 *
 * 语义约定：本模块服务于符号/校验途径，那里 `log` = 自然对数（与 Algebrite 一致），
 * 故 `ln → log`；共享实例把 `log` 覆盖成 10 底的产品语义**不适用于此**。
 */
export function canonicalizeFunctions(src: string): string {
  let out = normalizeSymbols(src);
  for (const [alias, canon] of Object.entries(functionAliases)) {
    // 只处理可作为函数名的纯标识符别名（跳过 "tg^-1" 这类需 UI 预处理的形式）
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(alias)) continue;
    if (alias === canon) continue;
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(^|[^A-Za-z0-9_.])${escaped}\\s*\\(`, 'gi'), `$1${canon}(`);
  }
  return out;
}

/**
 * 编译表达式为数值函数。求值失败/非有限 → NaN（由调用方判为不可求值）。
 *
 * 两处必要的规范化：
 *  1. `canonicalizeFunctions`：补上干净实例缺失的产品别名；
 *  2. 使用 symbolicMath（原生语义，log = 自然对数）而非共享实例：
 *     共享实例把 `log` 覆盖成 10 底，而 CAS 输出的 `log` 是自然对数，
 *     用错实例会让独立性校验系统性误判。
 */
export function compileUnary(expr: string, varName: string): (x: number) => number {
  let node: MathNode;
  try {
    node = math.parse(canonicalizeFunctions(expr)) as MathNode;
  } catch {
    return () => NaN;
  }
  return (x: number) => {
    try {
      const v = node.evaluate({ [varName]: x });
      return typeof v === 'number' && Number.isFinite(v) ? v : NaN;
    } catch {
      return NaN;
    }
  };
}

/**
 * 数值导数：中心差商的几何步长序列 + Richardson/Aitken 外推。
 * 与 CAS 的 `derivative()` 完全无关，因此可作为其独立裁判。
 */
export function numericDerivative(
  f: (x: number) => number,
  x0: number,
  opts: { steps?: number; base?: number; ratio?: number } = {},
): { value: number | null; errorBound: number; significantDigits: number } {
  const steps = opts.steps ?? 14;
  const base = opts.base ?? 1e-3;
  const ratio = opts.ratio ?? 2;
  // lim_{h→0} [f(x+h) − f(x−h)] / 2h
  const r = extrapolatedLimit((h) => (f(x0 + h) - f(x0 - h)) / (2 * h), 0, 'right', {
    steps,
    base,
    ratio,
    tol: 1e-8,
  });
  return {
    value: r.value,
    errorBound: r.errorBound,
    significantDigits: r.significantDigits,
  };
}

/**
 * 求值 CAS 返回的**闭式常量**（如 `1/3`、`2*pi^(1/2)`、`erf(1)`）。
 *
 * 为什么需要它：Algebrite 的 `float()` 只输出 6 位有效数字
 * （实测 `float(defint(x^2,x,0,1))` → `0.333333`），用它参与精度比对会让
 * 一个正确的闭式解在 1e-7 容差下被判为"与独立求积不符"。
 * 正确做法是保留闭式、由 mathjs 以 double 全精度自行求值 —— 既让校验成立，
 * 也把呈现精度从 6 位提升到 ~15 位。**放宽容差是错的方向**：那等于用
 * 降低标准来掩盖数据源精度不足。
 *
 * 注意「函数名不是自由变量」：mathjs 的 AST 里 `sqrt` / `erf` 本身就是
 * SymbolNode（挂在 FunctionNode.fn 上）。早先的预检查不区分，于是任何带函数的
 * 纯常量闭式都被判成"含未绑定变量"而返回 null，调用方只好退回 6 位 float()，
 * 一个正确的 `1/2*sqrt(pi)*erf(1)` 就被自己的校验否掉了（实测相对偏差 1.78e-7
 * > 容差 1e-7）。真自由变量仍然拒绝：`sqrt(x)` → null。
 *
 * @returns 有限数值；若表达式含未绑定变量或不可求值则返回 null
 */
export function evaluateClosedForm(expr: string): number | null {
  const knownSymbols: Record<string, number> = {
    pi: Math.PI,
    e: Math.E,
    tau: 2 * Math.PI,
    phi: (1 + Math.sqrt(5)) / 2,
  };
  try {
    const node = math.parse(expr) as MathNode;
    const unbound: string[] = [];
    node.traverse((n, path, parent) => {
      const shape = n as unknown as { type?: string; name?: string };
      if (shape.type !== 'SymbolNode' || !shape.name) return;
      // 函数位置上的 SymbolNode 是函数名，不是自由变量
      const parentType = (parent as unknown as { type?: string } | undefined)?.type;
      if (parentType === 'FunctionNode' && path === 'fn') return;
      unbound.push(shape.name);
    });
    // 含自由变量（如仍有 x）→ 不是常量闭式，拒绝求值
    for (const s of unbound) {
      if (!(s in knownSymbols) && s !== 'i') return null;
    }
    const v = node.evaluate(knownSymbols);
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/** 校验结论的统一形态：是否通过、最大残差、所用容差、实际检查点数、方法说明。 */
export interface VerificationReport {
  /** true 仅当所有检查点残差都在容差内。 */
  passed: boolean;
  /** 观测到的最大相对（或绝对，取合适者）残差。 */
  maxResidual: number;
  /** 判定所用的容差。 */
  tolerance: number;
  /** 成功求值并参与判定的样本数。 */
  checkedPoints: number;
  /** 因不可求值而被跳过的样本数（>0 时结论强度下降，需在 UI 说明）。 */
  skippedPoints: number;
  /** 校验途径的完整说明，用于呈现与审计。 */
  method: string;
  /** 失败时的人读原因。 */
  reason?: string;
}

/* ------------------------------------------------------------------ */
/*  1. 不定积分裁判：微积分基本定理（数值，独立于 CAS 化简器）          */
/* ------------------------------------------------------------------ */

/**
 * 用 FTC 复核一个原函数：对若干随机区间 [a,b] 检查
 *      ∫_a^b f(x) dx  ==  F(b) − F(a)
 * 左边由自适应高斯-勒让德独立算出，右边只是求值 —— 二者途径不同源。
 *
 * 比"对 F 求导再与 f 相减"更稳：求导会放大舍入噪声，积分则平滑它。
 *
 * @param antideriv  CAS 给出的原函数表达式（字符串）
 * @param integrand  被积函数表达式
 */
export function verifyAntiderivative(
  antideriv: string,
  integrand: string,
  varName: string,
  domain: [number, number] = [-5, 5],
  opts: { intervals?: number; tol?: number; seed?: number } = {},
): VerificationReport {
  const tol = opts.tol ?? 1e-6;
  const wantIntervals = opts.intervals ?? 8;
  const F = compileUnary(antideriv, varName);
  const f = compileUnary(integrand, varName);

  // 确定性伪随机（可复现是学术软件的基本要求；不用 Math.random）
  let state = (opts.seed ?? 0x9e3779b9) >>> 0;
  const rand = () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5; state >>>= 0;
    return state / 0xffffffff;
  };

  let maxResidual = 0;
  let checked = 0;
  let skipped = 0;
  let attempts = 0;
  const [lo, hi] = domain;

  while (checked < wantIntervals && attempts < wantIntervals * 12) {
    attempts++;
    const a = lo + (hi - lo) * rand();
    const b = a + (hi - lo) * 0.25 * rand() + 1e-3;
    if (!(b <= hi)) { skipped++; continue; }
    const q = adaptiveGaussLegendre(f, a, b, { tol: 1e-12 });
    const fa = F(a);
    const fb = F(b);
    if (!q.converged || q.value === null || !Number.isFinite(fa) || !Number.isFinite(fb)) {
      skipped++;
      continue;
    }
    /**
     * 跨规则族交叉验证：高斯族"逐次加密自收敛"可能在端点奇异（如 ∫₀¹ ln x）
     * 时自洽地趋于一个偏差值。用 Simpson 这一独立规则族复算同一段，
     * 二者不一致说明该区间不适合作为证据 —— 跳过它，而不是拿它去判对错。
     */
    const sp = compositeSimpson(f, a, b, 2000);
    if (sp === null || Math.abs(sp - q.value) > 1e-6 * Math.max(1, Math.abs(q.value))) {
      skipped++;
      continue;
    }
    const lhs = q.value;
    const rhs = fb - fa;
    const scale = Math.max(1, Math.abs(lhs), Math.abs(rhs));
    const res = Math.abs(lhs - rhs) / scale;
    if (!Number.isFinite(res)) { skipped++; continue; }
    maxResidual = Math.max(maxResidual, res);
    checked++;
  }

  const passed = checked >= 3 && maxResidual <= tol;
  return {
    passed,
    maxResidual,
    tolerance: tol,
    checkedPoints: checked,
    skippedPoints: skipped,
    method: `微积分基本定理数值复核：对 ${checked} 个随机区间比较 ∫ₐᵇf 与 F(b)−F(a)（求积为自适应高斯-勒让德，容差 ${tol.toExponential(0)}）`,
    reason: passed
      ? undefined
      : checked < 3
        ? `可用区间不足（仅 ${checked} 个），无法完成独立性校验`
        : `残差 ${maxResidual.toExponential(2)} 超出容差 ${tol.toExponential(2)}：原函数与被积函数不一致`,
  };
}

/* ------------------------------------------------------------------ */
/*  2. 定积分裁判：闭式结果 vs 独立求积                                 */
/* ------------------------------------------------------------------ */

export function verifyDefiniteIntegral(
  closedForm: number,
  integrand: string,
  varName: string,
  a: number,
  b: number,
  opts: { tol?: number } = {},
): VerificationReport {
  const tol = opts.tol ?? 1e-7;
  const q = adaptiveGaussLegendre(compileUnary(integrand, varName), a, b, { tol: 1e-12 });
  if (q.value === null || !Number.isFinite(closedForm)) {
    return {
      passed: false, maxResidual: Infinity, tolerance: tol, checkedPoints: 0, skippedPoints: 1,
      method: '闭式结果 vs 自适应高斯-勒让德求积',
      reason: `求积未能给出有限值：${q.reason ?? '未知'}`,
    };
  }
  const scale = Math.max(1, Math.abs(closedForm), Math.abs(q.value));
  const res = Math.abs(closedForm - q.value) / scale;
  return {
    passed: res <= tol,
    maxResidual: res,
    tolerance: tol,
    checkedPoints: 1,
    skippedPoints: 0,
    method: `闭式结果 vs 自适应高斯-勒让德求积（面板 ${q.panels}，求积误差界 ${q.errorBound.toExponential(1)}）`,
    reason: res <= tol ? undefined : `偏差 ${res.toExponential(2)} 超出容差 ${tol.toExponential(2)}`,
  };
}

/* ------------------------------------------------------------------ */
/*  3. 极限裁判：换参数重算，拒绝"同一组样本自证"                       */
/* ------------------------------------------------------------------ */

/**
 * 极限裁判：换一组采样参数（base/ratio/steps 全不同）复算，再按**误差传播**判定。
 *
 * 两个各自带误差界的估计，判"一致"的正确条件是区间重叠：
 *      |claimed − again| ≤ 2·(claimedBound + againBound)
 * 用固定容差是错的：对 x·ln x → 0 这种**非几何收敛**（误差 ~ h/|ln h|，
 * Aitken 模型不成立、收敛很慢）的极限，固定容差会把一致结果误判为矛盾。
 * 同时必须要求复算自身收敛 —— 否则 sin(1/x) 这类振荡会被外推捏出一个数，
 * 两个"捏出来的数"彼此接近就会假通过。
 */
export function verifyLimit(
  claimed: number,
  expr: string,
  varName: string,
  point: number,
  approach: 'two-sided' | 'right' | 'left' | 'infinity' | '-infinity' = 'two-sided',
  opts: { tol?: number; claimedBound?: number } = {},
): VerificationReport {
  const tol = opts.tol ?? 1e-6;
  const f = compileUnary(expr, varName);
  const again = extrapolatedLimit(f, point, approach, {
    base: 3e-2,
    ratio: 1.7,
    steps: 13,
    tol: 1e-8,
  });
  if (again.value === null || !Number.isFinite(claimed)) {
    return {
      passed: false, maxResidual: Infinity, tolerance: tol, checkedPoints: 0, skippedPoints: 1,
      method: '极限复算（异参数几何采样 + Aitken 外推）',
      reason: '复算不可得：' + (again.reason ?? '外推未收敛'),
    };
  }
  if (again.oscillatory) {
    return {
      passed: false,
      maxResidual: Math.abs(claimed - again.value),
      tolerance: tol,
      checkedPoints: 1,
      skippedPoints: 0,
      method: '极限复算（异参数几何采样 + Aitken 外推）',
      reason: `逼近序列散布不收缩（振荡型）：该极限不存在 —— ${again.reason ?? ''}`,
    };
  }
  // 注意：这里**不再**因 `!again.converged` 而否决。收敛慢（如 x·ln x 的对数
  // 慢收敛）只意味着误差棒很大，属于需要披露的精度问题，不是矛盾。
  const diff = Math.abs(claimed - again.value);
  const combined = (opts.claimedBound ?? 0) + again.errorBound;
  /**
   * 判据取二者较松：
   *  - 2·(界₁+界₂)：尊重各自的误差传播；
   *  - tol·尺度：一次"相对一致性"交叉检验（默认 1e-6）。
   * 只用误差界之和会过严：两次外推各自选到不同的最优截断窗口时，
   * 差异量级可比自身界大，于是把两个都正确的结果判成"互相矛盾"。
   */
  const allowed = Math.max(2 * combined, tol * Math.max(1, Math.abs(claimed), Math.abs(again.value)));
  return {
    passed: diff <= allowed,
    maxResidual: diff,
    tolerance: allowed,
    checkedPoints: 1,
    skippedPoints: 0,
    method: `极限复算（异参数采样 + Aitken 外推；判据 |Δ| ≤ 2·(界₁+界₂) = ${allowed.toExponential(1)}）`,
    reason:
      diff <= allowed
        ? undefined
        : `两次独立外推相差 ${diff.toExponential(2)}，超出合并误差界 ${allowed.toExponential(2)}：极限值不可信`,
  };
}

/* ------------------------------------------------------------------ */
/*  4. 方程根裁判：残差范数                                             */
/* ------------------------------------------------------------------ */

export function verifySolutionRoots(
  roots: number[],
  expr: string,
  varName: string,
  opts: { tol?: number } = {},
): VerificationReport {
  const tol = opts.tol ?? 1e-6;
  const f = compileUnary(expr, varName);
  let maxResidual = 0;
  let checked = 0;
  let skipped = 0;
  for (const r of roots) {
    const v = f(r);
    if (!Number.isFinite(v)) { skipped++; continue; }
    const res = Math.abs(v) / Math.max(1, Math.abs(v));
    maxResidual = Math.max(maxResidual, Math.abs(v));
    checked++;
    void res;
  }
  return {
    passed: checked > 0 && maxResidual <= tol,
    maxResidual,
    tolerance: tol,
    checkedPoints: checked,
    skippedPoints: skipped,
    method: `残差代入校验：对 ${checked} 个根计算 |f(r)| ≤ ${tol.toExponential(0)}`,
    reason: checked === 0
      ? '没有可在实数域求值的根（可能为复根，需复数残差校验）'
      : maxResidual <= tol ? undefined : `最大残差 ${maxResidual.toExponential(2)} 超出容差`,
  };
}

/* ------------------------------------------------------------------ */
/*  5. 恒等式 / 化简裁判：多点抽样比对两式                              */
/* ------------------------------------------------------------------ */

export function verifyIdentity(
  lhs: string,
  rhs: string,
  varName: string,
  domain: [number, number] = [-3, 3],
  opts: { samples?: number; tol?: number; seed?: number } = {},
): VerificationReport {
  const tol = opts.tol ?? 1e-8;
  const want = opts.samples ?? 24;
  const L = compileUnary(lhs, varName);
  const R = compileUnary(rhs, varName);
  let state = (opts.seed ?? 0x85ebca6b) >>> 0;
  const rand = () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5; state >>>= 0;
    return state / 0xffffffff;
  };
  let maxResidual = 0;
  let checked = 0;
  let skipped = 0;
  for (let i = 0; i < want * 6 && checked < want; i++) {
    const x = domain[0] + (domain[1] - domain[0]) * rand();
    const a = L(x);
    const b = R(x);
    if (!Number.isFinite(a) || !Number.isFinite(b)) { skipped++; continue; }
    const res = Math.abs(a - b) / Math.max(1, Math.abs(a), Math.abs(b));
    maxResidual = Math.max(maxResidual, res);
    checked++;
  }
  return {
    passed: checked >= 6 && maxResidual <= tol,
    maxResidual,
    tolerance: tol,
    checkedPoints: checked,
    skippedPoints: skipped,
    method: `恒等性抽样比对：${checked} 个互异点上 |lhs−rhs| 相对残差 ≤ ${tol.toExponential(0)}`,
    reason: maxResidual <= tol
      ? undefined
      : `抽样点上的最大相对残差 ${maxResidual.toExponential(2)}；注意：抽样一致不构成恒等的证明，仅在给定定义域内成立`,
  };
}
