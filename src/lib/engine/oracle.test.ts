import { describe, it, expect } from 'vitest';
import {
  verifyAntiderivative,
  verifyDefiniteIntegral,
  verifyLimit,
  verifySolutionRoots,
  verifyIdentity,
  numericDerivative,
  evaluateClosedForm,
  compileUnary,
} from './oracle';

/**
 * 裁判层的测试重点是**它必须能抓住错答**，而不仅是"能给出通过"。
 * 反例不是编造的：全部取自本报告 §7 对真实 CAS 输出的实测。
 */

describe('oracle — 能识别正确结论', () => {
  it('FTC 复核通过：正确原函数', () => {
    const cases: [string, string, [number, number]?][] = [
      ['1/3*x^3', 'x^2'],
      ['-cos(x)', 'sin(x)'],
      ['log(x)*x-x', 'log(x)', [0.05, 6]],
      ['(1/2)*log(x^2+1)', 'x/(1+x^2)'],
      ['-log(cos(x))', 'tan(x)', [0.05, 1.2]],
      ['(1/2)*exp(x)*(sin(x)+cos(x))', 'exp(x)*cos(x)'],
    ];
    for (const [F, f, domain] of cases) {
      const r = verifyAntiderivative(F, f, 'x', domain ?? [-5, 5]);
      expect(r.maxResidual, `${F} 的残差`).toBeLessThan(1e-6);
      expect(r.checkedPoints, `${F} 的有效样本数`).toBeGreaterThanOrEqual(3);
      expect(r.passed, `passed: ${F} | ${r.reason ?? ''}`).toBe(true);
    }
  });

  it('数值导数：d/dx sin(x) 在 0 = 1，且给出误差界', () => {
    const r = numericDerivative((x) => Math.sin(x), 0);
    expect(Math.abs((r.value ?? NaN) - 1)).toBeLessThan(1e-9);
    expect(r.errorBound).toBeGreaterThan(0);
  });

  it('闭式求值：常数闭式给 double 全精度；Algebrite float() 只有 6 位', () => {
    expect(evaluateClosedForm('1/3')).toBeCloseTo(1 / 3, 15);
    expect(Math.abs((evaluateClosedForm('1/3') as number) - 1 / 3)).toBeLessThan(1e-15);
    expect(evaluateClosedForm('2*pi^(1/2)')).toBeCloseTo(2 * Math.sqrt(Math.PI), 12);
  });

  it('闭式求值：含自由变量时拒绝求值（不当作常量）', () => {
    expect(evaluateClosedForm('1/3*x^3')).toBeNull();
    expect(evaluateClosedForm('this is not math')).toBeNull();
  });

  /**
   * 回归：mathjs 的 AST 里函数名本身就是一个 SymbolNode，早先的「自由变量」
   * 预检查因此把**任何带函数的闭式**都判成含自由变量 —— `sqrt(2)`、
   * `1/2*pi^(1/2)*erf(1)` 全部返回 null，调用方只好退回 CAS 的 6 位 float()。
   */
  it('闭式求值：函数名不是自由变量（sqrt / erf 闭式要能全精度求值）', () => {
    expect(evaluateClosedForm('sqrt(2)')).toBeCloseTo(Math.SQRT2, 12);
    expect(evaluateClosedForm('1/2*pi^(1/2)*erf(1)')).toBeCloseTo(0.7468241328124271, 12);
    expect(evaluateClosedForm('log(2)')).toBeCloseTo(Math.LN2, 12);
    // 仍然要拒绝真正的自由变量
    expect(evaluateClosedForm('sqrt(x)')).toBeNull();
  });

  it('恒等式抽样：sin(2x) 与 2 sin x cos x 一致', () => {
    const r = verifyIdentity('sin(2*x)', '2*sin(x)*cos(x)', 'x');
    expect(r.passed).toBe(true);
    expect(r.checkedPoints).toBeGreaterThanOrEqual(6);
  });

  it('方程根残差：x^2-2 的 ±√2 通过，3 不通过', () => {
    const ok = verifySolutionRoots([Math.SQRT2, -Math.SQRT2], 'x^2-2', 'x');
    expect(ok.passed).toBe(true);
    const bad = verifySolutionRoots([3], 'x^2-2', 'x');
    expect(bad.passed).toBe(false);
    expect(bad.maxResidual).toBeGreaterThan(1);
  });
});

describe('oracle — 必须抓住错答（反例均来自实测的真实 CAS 输出）', () => {
  it('nerdamer 对 ∫1/(x+√x)dx 给的 -log(√x+x) 是错的 → FTC 必须判失败', () => {
    // 真值形如 2√x − 2ln(1+√x)；报告 §7.2 实测该答案为错答。
    const r = verifyAntiderivative('-log(sqrt(x)+x)', '1/(x+sqrt(x))', 'x', [0.01, 9]);
    expect(r.passed).toBe(false);
    expect(r.maxResidual).toBeGreaterThan(1e-6);
    expect(r.reason).toContain('残差');
  });

  it('algebrite 对 ∫arctan(x)dx 的 "Unsupported function atan" 文案不可作为原函数', () => {
    const r = verifyAntiderivative('Unsupported function atan', 'atan(x)', 'x');
    expect(r.passed).toBe(false);
  });

  it('nerdamer 对 lim_{x→∞} e^{-x}x² 生成的无意义表达式不是极限值', () => {
    // 该引擎实测输出：119696244^inf*325368125^(-inf)*inf^2（真值 0）
    const garbage = evaluateClosedForm('119696244^inf');
    expect(garbage === null || !Number.isFinite(garbage)).toBe(true);
    const v = verifyLimit(Number.NaN, 'exp(-x)*x^2', 'x', Infinity, 'infinity');
    expect(v.passed).toBe(false);
  });

  it('极限复算：sin(1/x) 在 0 处不存在 → 裁判不得放行', () => {
    const r = verifyLimit(0, 'sin(1/x)', 'x', 0, 'two-sided');
    expect(r.passed).toBe(false);
    expect(r.reason).toBeTruthy();
  });

  it('定积分裁判：把 1/3 说成 0.4 必须被拒', () => {
    const r = verifyDefiniteIntegral(0.4, 'x^2', 'x', 0, 1);
    expect(r.passed).toBe(false);
    expect(r.maxResidual).toBeGreaterThan(0.05);
  });

  it('恒等式裁判：sin(2x) ≠ 2sin(x) → 必须判不恒等', () => {
    const r = verifyIdentity('sin(2*x)', '2*sin(x)', 'x');
    expect(r.passed).toBe(false);
  });
});

describe('oracle — 校验强度不足时必须承认，而不是给个通过', () => {
  it('表达式无法求值时 checkedPoints=0 且 passed=false', () => {
    const r = verifyAntiderivative('WHATISTHIS(x)', 'sin(x)', 'x');
    expect(r.checkedPoints).toBe(0);
    expect(r.passed).toBe(false);
    expect(r.reason).toContain('无法完成');
  });

  it('抽样一致也只声明"在抽样点上成立"（不冒充证明）', () => {
    const r = verifyIdentity('x^2', 'x*x', 'x');
    expect(r.passed).toBe(true);
    expect(r.method).toContain('抽样');
  });

  it('compileUnary 对定义域外返回 NaN 而非抛错', () => {
    const f = compileUnary('log(x)', 'x');
    expect(Number.isNaN(f(-1))).toBe(true);
    expect(f(Math.E)).toBeCloseTo(1, 12);
  });
});
