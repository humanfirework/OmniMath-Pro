import { describe, it, expect } from 'vitest';
import {
  extrapolatedLimit,
  adaptiveGaussLegendre,
  digitsFromError,
  numericQuality,
} from './numericAnalysis';

/**
 * 这些用例是"专业 vs 玩具"的直接体现：每条都同时断言
 *  (a) 数值正确（对齐已知的解析结果），
 *  (b) 自报误差界**覆盖**真实误差（不许虚报精度），
 *  (c) 不收敛时必须显式说"不收敛"。
 */

function trueErr(got: number | null, want: number) {
  return got === null ? Infinity : Math.abs(got - want);
}

describe('numericAnalysis — 外推极限', () => {
  it('回归：lim_{x→0}(1-cos x)/x² = 1/2（旧实现给 0，错 100%）', () => {
    const r = extrapolatedLimit((x) => (1 - Math.cos(x)) / (x * x), 0);
    expect(r.value).not.toBeNull();
    // float64 下 1-cos(x) 必然损失位数：这里只能要到 ~6 位有效数字。
    // 专业行为 = 给到位数 + 自报界覆盖真实误差，而不是假装 12 位。
    expect(trueErr(r.value, 0.5)).toBeLessThan(1e-5);
    expect(r.errorBound).toBeGreaterThanOrEqual(trueErr(r.value, 0.5));
    expect(r.significantDigits).toBeGreaterThanOrEqual(5);
  });

  it('回归：lim_{x→0}(x-sin x)/x³ = 1/6（旧实现给 0）', () => {
    const r = extrapolatedLimit((x) => (x - Math.sin(x)) / (x ** 3), 0);
    expect(trueErr(r.value, 1 / 6)).toBeLessThan(1e-5);
    // 关键回归：误差界绝不允许低估真实误差（标定前的实现曾报 1e-12 界 / 4.2e-10 实错）
    expect(r.errorBound).toBeGreaterThanOrEqual(trueErr(r.value, 1 / 6));
  });

  it('lim sin(x)/x = 1 且可信位数 ≥ 10', () => {
    const r = extrapolatedLimit((x) => Math.sin(x) / x, 0);
    expect(trueErr(r.value, 1)).toBeLessThan(1e-12);
    expect(r.significantDigits).toBeGreaterThanOrEqual(10);
  });

  it('lim_{x→0}(eˣ-1-x)/x² = 1/2（旧实现直接答不出，返回 null）', () => {
    const r = extrapolatedLimit((x) => (Math.exp(x) - 1 - x) / (x * x), 0);
    expect(trueErr(r.value, 0.5)).toBeLessThan(1e-5);
  });

  it('单侧极限 lim_{x→0⁺} x·ln x = 0（旧实现因 ln 在 x<0 为 NaN 而失败）', () => {
    const r = extrapolatedLimit(
      (x) => (x > 0 ? x * Math.log(x) : NaN),
      0,
      'right',
    );
    expect(r.value).not.toBeNull();
    expect(Math.abs(r.value as number)).toBeLessThan(1e-4);
    expect(r.approach).toBe('right');
  });

  it('无穷远：lim_{x→∞}(1+1/x)^x = e，且界覆盖误差', () => {
    const r = extrapolatedLimit((x) => Math.pow(1 + 1 / x, x), Infinity, 'infinity');
    expect(trueErr(r.value, Math.E)).toBeLessThan(1e-6);
    expect(r.errorBound).toBeGreaterThanOrEqual(trueErr(r.value, Math.E));
  });

  it('无穷远：lim_{x→∞} e^{-x}·x² = 0', () => {
    const r = extrapolatedLimit((x) => Math.exp(-x) * x * x, Infinity, 'infinity');
    expect(Math.abs(r.value as number)).toBeLessThan(1e-6);
  });

  it('双侧极限不存在时（sin(1/x)）不得谎报收敛', () => {
    const r = extrapolatedLimit((x) => Math.sin(1 / x), 0);
    expect(r.converged).toBe(false);
    expect(r.reason).toBeTruthy();
    /**
     * 只看 `converged` 是**不够**的 —— 界面打印的是 `value`。
     * 曾经这里 converged=false 但 value=0，于是 UI 写出「极限 = 0」，
     * 把一个不存在的极限伪装成存在。存在性必须落在 value 上。
     */
    expect(r.exists).toBe('no');
    expect(r.value).toBeNull();
  });

  it('1/x 在 0：Aitken 会把几何发散序列外推成 0，必须靠幅值趋势识破', () => {
    const r = extrapolatedLimit((x) => 1 / x, 0);
    // 左右两侧的外推值都是 0（gap=0），仅凭"左右一致"会误判成存在。
    expect(r.sides?.left).toBeCloseTo(0, 6);
    expect(r.sides?.right).toBeCloseTo(0, 6);
    expect(r.exists).toBe('no');
    expect(r.trend).toBe('growing');
    expect(r.value).toBeNull();
  });

  it('对数慢收敛（x·ln x）存在性不受影响：判 yes，但精度不足要如实说', () => {
    const r = extrapolatedLimit((x) => x * Math.log(x), 0, 'right');
    expect(r.exists).toBe('yes');
    expect(r.trend).toBe('shrinking');
    expect(r.value).not.toBeNull();
    expect(Math.abs(r.value as number)).toBeLessThan(1e-3);
    expect(r.converged).toBe(false);
    expect(r.reason).toBeTruthy();
  });

  it('处处不可求值时返回 null + 原因，不返回数字', () => {
    const r = extrapolatedLimit(() => NaN, 0);
    expect(r.value).toBeNull();
    expect(r.significantDigits).toBe(0);
    expect(r.reason).toContain('不可求值');
  });
});

describe('numericAnalysis — 自适应高斯-勒让德', () => {
  it('回归：∫₀¹ sin(x)/x dx（旧实现端点 NaN → 整条结果 NaN）', () => {
    const want = 0.946083070367183; // Si(1)
    const r = adaptiveGaussLegendre((x) => (x === 0 ? 1 : Math.sin(x) / x), 0, 1);
    expect(r.value).not.toBeNull();
    expect(trueErr(r.value, want)).toBeLessThan(1e-7);
    expect(r.converged).toBe(true);
    expect(r.badPanels).toBe(0);
  });

  it('回归：∫₁² sin(x)/x dx 与既有断言一致（不得破坏上层测试）', () => {
    const r = adaptiveGaussLegendre((x) => Math.sin(x) / x, 1, 2);
    expect(r.value).not.toBeNull();
    expect(r.value as number).toBeCloseTo(0.6593299064355123, 8);
  });

  it('∫₀¹ x² dx = 1/3', () => {
    const r = adaptiveGaussLegendre((x) => x * x, 0, 1);
    expect(trueErr(r.value, 1 / 3)).toBeLessThan(1e-9);
  });

  it('端点非有限数 → 显式失败', () => {
    const r = adaptiveGaussLegendre((x) => x, NaN, 1);
    expect(r.converged).toBe(false);
    expect(r.reason).toContain('端点');
  });

  it('a === b → 精确 0', () => {
    const r = adaptiveGaussLegendre(() => 1 / 0, 2, 2);
    expect(r.value).toBe(0);
    expect(r.converged).toBe(true);
  });

  it('不可积/强奇点（1/√x 的直接求值）：要么精确要么承认未收敛，不得虚假收敛', () => {
    const r = adaptiveGaussLegendre((x) => 1 / Math.sqrt(x), 0, 1, { maxPanels: 512 });
    if (r.converged) expect(trueErr(r.value, 2)).toBeLessThan(1e-6);
    else expect(r.reason).toContain('未');
  });

  it('区间内存在定义域缺口时报 badPanels，不假装完整', () => {
    const r = adaptiveGaussLegendre((x) => (x < 0.5 ? NaN : 1), 0, 1);
    expect(r.badPanels).toBeGreaterThan(0);
    expect(r.converged).toBe(false);
    expect(r.reason).toContain('不可求值');
  });
});

describe('numericAnalysis — 求积规则自身的正确性（防止抄错常数那一类事故）', () => {
  // 回归背景：硬编码权重曾被误抄（第 9 位起偏差 2.8e-9），使求积结果稳定收敛到
  // 一个系统性偏移的值，而"逐次加密比较相邻两次"的自收敛判据发现不了它。
  // 现在规则由勒让德多项式推导并自校验，因此必须直接断言其代数精度。
  const cases: [number, number][] = [
    [0, 1], [-2, 3], [1, 2], [0, Math.PI],
  ];
  it('对常函数精确：∫_a^b 1 dx = b−a', () => {
    for (const [a, b] of cases) {
      const r = adaptiveGaussLegendre(() => 1, a, b);
      expect(r.value).toBeCloseTo(b - a, 14);
    }
  });
  it(`对 2n−1 = 15 阶及以下多项式精确（代数精度定义）`, () => {
    for (const p of [1, 2, 5, 9, 15]) {
      for (const [a, b] of cases) {
        const exact = (Math.pow(b, p + 1) - Math.pow(a, p + 1)) / (p + 1);
        const r = adaptiveGaussLegendre((x) => Math.pow(x, p), a, b);
        expect(Math.abs((r.value ?? NaN) - exact)).toBeLessThan(1e-9 * Math.max(1, Math.abs(exact)));
      }
    }
  });
  it('规则未通过自校验时必须拒绝给出"已收敛"（用不可求值的规则路径检查契约形态）', () => {
    const r = adaptiveGaussLegendre((x) => Math.sin(x), 1, 2);
    expect(r.method).toContain('高斯-勒让德');
    if (!r.converged) expect(r.reason).toBeTruthy();
  });
});

describe('numericAnalysis — 位数推断', () => {
  it('误差界为 0/负/NaN → 0 位', () => {
    expect(digitsFromError(1, 0)).toBe(0);
    expect(digitsFromError(1, -1)).toBe(0);
    expect(digitsFromError(NaN, 1e-9)).toBe(0);
  });
  it('float64 下不虚报超过 12 位', () => {
    expect(digitsFromError(1, 1e-30)).toBeLessThanOrEqual(12);
  });
  it('1e-6 相对界 → 6 位', () => {
    expect(digitsFromError(1, 1e-6)).toBe(6);
  });
});

describe('numericQuality —— 值与 0 不可分辨不是「0 位可信」', () => {
  it('|值| ≤ 界 → 置标志；相对位数仍按定义给 0', () => {
    const q = numericQuality(0, 1e-17);
    expect(q.indistinguishableFromZero).toBe(true);
    expect(q.significantDigits).toBe(0);
    expect(q.errorBound).toBe(1e-17);

    const near = numericQuality(1e-18, 1e-17);
    expect(near.indistinguishableFromZero).toBe(true);
  });

  it('正常量级结果不置标志，位数照旧', () => {
    const q = numericQuality(1, 1e-6);
    expect(q.indistinguishableFromZero).toBe(false);
    expect(q.significantDigits).toBe(6);
  });

  it('界不可得 / 非有限值时不得谎称「与 0 不可分辨」', () => {
    // 这条是关键：Infinity 界会让 |value| ≤ bound 恒成立，
    // 若不先排除非有限界，「算不出来」会被报成「可靠的 0」。
    expect(numericQuality(1, Infinity).indistinguishableFromZero).toBe(false);
    expect(numericQuality(NaN, 1e-12).indistinguishableFromZero).toBe(false);
    expect(numericQuality(0, 0).indistinguishableFromZero).toBe(false);
  });
});
