import { describe, it, expect } from 'vitest';
import {
  symbolicIntegrate,
  symbolicDefiniteIntegral,
  symbolicLimit,
  symbolicSeries,
} from './symbolic';

describe('symbolic（Algebrite 封装）', () => {
  describe('symbolicIntegrate', () => {
    it('幂函数积分 ∫x^2 dx = x^3/3', async () => {
      const r = await symbolicIntegrate('x^2', 'x');
      expect(r.success).toBe(true);
      expect(r.expression).toBe('1/3*x^3');
      expect(r.latex).toBe('\\frac{x^3}{3}');
    });

    it('呈现为学术记录：方法 + 独立性校验 + 适用条件（教学式提示改为按需）', async () => {
      const r = await symbolicIntegrate('x^2', 'x');
      const joined = r.steps.join('\n');
      // 默认输出是**可验证的推导记录**，不是"幂函数积分公式提示"那种教学话术
      expect(joined).toContain('独立性校验');
      expect(joined).toContain('微积分基本定理');
      expect(joined).toContain('+ C');
      expect(r.status).toBe('EXACT');
      expect(r.verification?.passed).toBe(true);
      expect(r.conditions?.length).toBeGreaterThan(0);
      // 教学式提示仍可用，但必须显式开启
      expect(joined).not.toContain('幂函数积分');
      const teaching = await symbolicIntegrate('x^2', 'x', { derivationHints: true });
      expect(teaching.steps.join('\n')).toContain('幂函数积分');
    });

    it('三角函数积分 ∫sin(x) dx = -cos(x)', async () => {
      const r = await symbolicIntegrate('sin(x)', 'x');
      expect(r.success).toBe(true);
      expect(r.expression).toBe('-cos(x)');
    });

    it('高斯积分返回 erf 形式（Algebrite 支持）', async () => {
      const r = await symbolicIntegrate('e^(-x^2)', 'x');
      expect(r.success).toBe(true);
      expect(r.expression).toContain('erf');
    });

    it('语法错误输入不再被当作成功结果（原为"疑似 bug"，已修）', async () => {
      // 旧行为：Algebrite 的多行输出 "integral(x +, ?  x)\nStop: syntax error"
      // 因 algebriteFailed 只测首行而漏检，错误文案以 success:true 返回。
      const r = await symbolicIntegrate('x +', 'x');
      expect(r.success).toBe(false);
      expect(r.status).toBe('UNEVALUATED');
      expect(r.error).toBeTruthy();
    });
  });

  describe('symbolicDefiniteIntegral', () => {
    it('闭式解：∫₀¹ x^2 dx = 1/3，附数值结果', async () => {
      const r = await symbolicDefiniteIntegral('x^2', 'x', 0, 1);
      expect(r.success).toBe(true);
      expect(r.expression).toBe('1/3');
      expect(r.latex).toBe('\\frac{1}{3}');
      expect(r.numerical).toBeCloseTo(1 / 3, 5);
      expect(r.steps.join('\n')).toContain('\\int_{0}^{1}');
    });

    it('无闭式解时回退到自适应高斯-勒让德，并给出误差界与可信位数', async () => {
      // Algebrite 无法给出 sin(x)/x 的闭式 defint → 数值回退
      const r = await symbolicDefiniteIntegral('sin(x)/x', 'x', 1, 2);
      expect(r.success).toBe(true);
      expect(r.status).toBe('NUMERIC');
      expect(r.numerical).toBeCloseTo(0.6593299064355123, 8);
      expect(r.errorBound).toBeGreaterThan(0);
      expect(Number.isFinite(r.errorBound)).toBe(true);
      expect(r.significantDigits).toBeGreaterThanOrEqual(6);
      // 关键契约：自报误差界必须覆盖真实误差
      expect(Math.abs((r.numerical ?? 0) - 0.6593299064355123)).toBeLessThanOrEqual(
        (r.errorBound ?? 0) * 10,
      );
      expect(r.steps.join('\n')).toContain('高斯-勒让德');
    });

    it('端点可去奇点不再污染结果（原为"疑似 bug"，已修）', async () => {
      // 旧行为：∫₀¹ sin(x)/x dx 因 f(0)=0/0=NaN 直接进入求和，整条结果 NaN 却 success:true。
      // 新高斯-勒让德节点全在子区间内部，天然避开端点：Si(1) = 0.946083070367183。
      const r = await symbolicDefiniteIntegral('sin(x)/x', 'x', 0, 1);
      expect(r.success).toBe(true);
      expect(Number.isNaN(r.numerical as number)).toBe(false);
      expect(r.numerical).toBeCloseTo(0.946083070367183, 6);
    });
  });

  describe('symbolicLimit', () => {
    it('lim sin(x)/x → 0 = 1（Algebrite 不实现 limit，走数值回退）', async () => {
      const r = await symbolicLimit('sin(x)/x', 'x', 0);
      expect(r.success).toBe(true);
      expect(r.numerical).toBeCloseTo(1, 4);
    });

    it('多项式极限 lim x^2 → 2 = 4', async () => {
      const r = await symbolicLimit('x^2', 'x', 2);
      expect(r.success).toBe(true);
      expect(r.numerical).toBeCloseTo(4, 4);
    });

    it('步骤包含极限表达式本身', async () => {
      const r = await symbolicLimit('sin(x)/x', 'x', 0);
      expect(r.steps[0]).toContain('\\lim_{x \\to 0}');
    });
  });

  describe('symbolicSeries', () => {
    it('exp(x) 三阶麦克劳林展开', async () => {
      const r = await symbolicSeries('exp(x)', 'x', 3, 0);
      expect(r.success).toBe(true);
      expect(r.expression).toBe('1/6*x^3+1/2*x^2+x+1');
      expect(r.latex).toBe('1+x+\\frac{x^2}{2}+\\frac{x^3}{6}');
    });

    it('sin(x) 三阶展开', async () => {
      const r = await symbolicSeries('sin(x)', 'x', 3, 0);
      expect(r.success).toBe(true);
      expect(r.expression).toBe('-1/6*x^3+x');
    });

    it('语法错误输入不再被当作成功结果（原为"疑似 bug"，已修）', async () => {
      const r = await symbolicSeries('x +', 'x', 3, 0);
      expect(r.success).toBe(false);
      expect(r.status).toBe('UNEVALUATED');
    });
  });

  describe('极限的数值回退（原实现会给出确定性错误答案）', () => {
    it('lim_{x→0}(1-cos x)/x² = 1/2 —— 旧实现返回 0', async () => {
      const r = await symbolicLimit('(1-cos(x))/x^2', 'x', 0);
      expect(r.success).toBe(true);
      expect(r.status).toBe('NUMERIC');
      expect(r.numerical).toBeCloseTo(0.5, 5);
      expect(r.errorBound).toBeGreaterThan(0);
      expect(Math.abs((r.numerical ?? 0) - 0.5)).toBeLessThanOrEqual((r.errorBound ?? 0) * 10);
    });

    it('lim_{x→0}(x-sin x)/x³ = 1/6 —— 旧实现返回 0', async () => {
      const r = await symbolicLimit('(x-sin(x))/x^3', 'x', 0);
      expect(r.numerical).toBeCloseTo(1 / 6, 5);
    });

    it('lim_{x→0}(eˣ-1-x)/x² = 1/2 —— 旧实现答不出（null）', async () => {
      const r = await symbolicLimit('(exp(x)-1-x)/x^2', 'x', 0);
      expect(r.numerical).toBeCloseTo(0.5, 5);
    });

    it('单侧极限：lim_{x→0⁺} x·ln x = 0（旧实现因双侧采样而失败）', async () => {
      const r = await symbolicLimit('x*ln(x)', 'x', '0+');
      expect(r.success).toBe(true);
      expect(Math.abs(r.numerical as number)).toBeLessThan(1e-3);
      // 这是**对数慢收敛**问题：必须如实反映为低可信位数，而不是假装精确
      expect(r.significantDigits).toBeLessThanOrEqual(3);
      expect(r.verification).toBeTruthy();
      expect(r.steps.join('\n')).toContain('独立性校验');
    });

    it('不存在的极限要说"不存在"，不能给一个数（1/x 与 sin(1/x) 在 0）', async () => {
      for (const expr of ['1/x', 'sin(1/x)']) {
        const r = await symbolicLimit(expr, 'x', '0');
        // 「不存在」是一个**答案**，不是失败：必须 success，且不得带数值。
        expect(r.success).toBe(true);
        expect(r.expression).toBe('does not exist');
        expect(r.numerical).toBeUndefined();
        expect(r.status).toBe('NUMERIC');
        expect(r.significantDigits).toBe(0);
        expect(r.messageCode).toMatch(/^OMNI-LIMIT-DNE/);
        expect(r.steps.join(' ')).toContain('不存在');
      }
      // 发散与振荡是两种不同的不存在，msgID 要能区分。
      expect((await symbolicLimit('1/x', 'x', '0')).messageCode).toBe('OMNI-LIMIT-DNE-DIVERGENCE');
      expect((await symbolicLimit('sin(1/x)', 'x', '0')).messageCode).toBe('OMNI-LIMIT-DNE-OSCILLATION');
    });

    it('无穷远：lim_{x→∞}(1+1/x)^x = e（旧实现按绝对差 1e-4 判定）', async () => {
      const r = await symbolicLimit('(1+1/x)^x', 'x', 'inf');
      expect(r.numerical).toBeCloseTo(Math.E, 4);
      expect(Math.abs((r.numerical ?? 0) - Math.E)).toBeLessThanOrEqual(
        (r.errorBound ?? 0) * 10,
      );
    });

    it('步骤里必须声明方法与误差界（不许静默降级）', async () => {
      const r = await symbolicLimit('sin(x)/x', 'x', 0);
      const joined = r.steps.join('\n');
      expect(joined).toContain('Aitken');
      expect(joined).toContain('误差界');
    });
  });

  describe('引擎失败文案不得作为答案返回', () => {
    it('∫atan(x)dx：Algebrite 返回 "Unsupported function atan"，应判为未求解', async () => {
      const r = await symbolicIntegrate('atan(x)', 'x');
      expect(r.success).toBe(false);
      expect(r.status).toBe('UNEVALUATED');
      expect(r.latex).not.toMatch(/Unsupported/i);
      expect(r.expression).not.toMatch(/Unsupported/i);
    });
  });
});
