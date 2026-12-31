import { describe, expect, it } from 'vitest';
import {
  fitBestCurve,
  fitPolynomial,
  pixelsToMathPoints,
  polynomialToExpression,
} from './curveFit';

describe('白板智能曲线拟合', () => {
  it('像素点映射：居中、翻转 y 轴，长边映射到 [-5, 5]', () => {
    const pts = pixelsToMathPoints([
      { x: 0, y: 0 },
      { x: 200, y: 100 },
    ]);
    expect(pts[0].x).toBeCloseTo(-5, 6);
    expect(pts[1].x).toBeCloseTo(5, 6);
    // 屏幕 y=0 在上方 → 数学 y 为正；短边等比缩放，保持宽高比
    expect(pts[0].y).toBeCloseTo(2.5, 6);
    expect(pts[1].y).toBeCloseTo(-2.5, 6);
  });

  it('最小二乘拟合抛物线 y = 0.5x² - x + 2', () => {
    const pts = Array.from({ length: 21 }, (_, i) => {
      const x = -5 + i * 0.5;
      return { x, y: 0.5 * x * x - x + 2 };
    });
    const fit = fitPolynomial(pts, 2);
    expect(fit).not.toBeNull();
    expect(fit!.coefficients[0]).toBeCloseTo(2, 4);
    expect(fit!.coefficients[1]).toBeCloseTo(-1, 4);
    expect(fit!.coefficients[2]).toBeCloseTo(0.5, 4);
    expect(fit!.r2).toBeCloseTo(1, 6);
  });

  it('fitBestCurve 对直线选择 1 次而不是过拟合到 3 次', () => {
    const pts = Array.from({ length: 30 }, (_, i) => {
      const x = -5 + i * (10 / 29);
      return { x, y: 2 * x - 1 };
    });
    const fit = fitBestCurve(pts);
    expect(fit).not.toBeNull();
    expect(fit!.degree).toBe(1);
    expect(fit!.expression).toContain('x');
  });

  it('fitBestCurve 对抛物线选择 2 次并输出引擎可解析表达式', () => {
    const pts = Array.from({ length: 25 }, (_, i) => {
      const x = -5 + i * (10 / 24);
      return { x, y: 0.5 * x * x + 1 };
    });
    const fit = fitBestCurve(pts);
    expect(fit).not.toBeNull();
    expect(fit!.degree).toBe(2);
    expect(fit!.expression).toContain('x^2');
    expect(fit!.r2).toBeGreaterThan(0.999);
  });

  it('竖线/涂鸦不成曲线：返回 null', () => {
    const vertical = Array.from({ length: 20 }, (_, i) => ({ x: 1, y: i * 0.2 }));
    expect(fitBestCurve(vertical)).toBeNull();
    expect(fitBestCurve([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBeNull();
  });

  it('表达式格式化：跳过 0 系数、处理负号与 ±1', () => {
    expect(polynomialToExpression([0.5, -1, 1])).toBe('x^2 - x + 0.5');
    expect(polynomialToExpression([0, 0, 2])).toBe('2*x^2');
    expect(polynomialToExpression([0, 0, 0])).toBe('0');
  });
});