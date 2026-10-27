import { describe, expect, it } from 'vitest';
import {
  bezierPathToPoints,
  calibratePoint,
  evalModel,
  fitFunctions,
  makeSingleValued,
  type Calibration,
} from './functionFit';
import type { BezierPath } from './types';

/** 构造三次贝塞尔直线路径。 */
function linePath(x0: number, y0: number, x1: number, y1: number): BezierPath {
  const c1 = { x: x0 + (x1 - x0) / 3, y: y0 + (y1 - y0) / 3 };
  const c2 = { x: x0 + (2 * (x1 - x0)) / 3, y: y0 + (2 * (y1 - y0)) / 3 };
  return { segments: [{ p0: { x: x0, y: y0 }, c1, c2, p1: { x: x1, y: y1 } }], closed: false };
}

describe('bezierPathToPoints', () => {
  it('直线段采样首尾正确且无重复点', () => {
    const pts = bezierPathToPoints(linePath(0, 0, 100, 50), 8);
    expect(pts.length).toBeGreaterThanOrEqual(9);
    expect(pts[0]).toEqual({ x: 0, y: 0 });
    expect(pts[pts.length - 1]).toEqual({ x: 100, y: 50 });
    for (let i = 1; i < pts.length; i++) {
      expect(pts[i].x).not.toBe(pts[i - 1].x);
    }
  });
});

describe('calibratePoint', () => {
  const cal: Calibration = { xMin: 0, xMax: 10, yMin: -5, yMax: 5 };
  it('左下角像素映射到 (xMin, yMin)', () => {
    const [x, y] = calibratePoint(0, 99, 100, 100, cal);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(-5);
  });
  it('右上角像素映射到 (xMax, yMax)', () => {
    const [x, y] = calibratePoint(99, 0, 100, 100, cal);
    expect(x).toBeCloseTo(10);
    expect(y).toBeCloseTo(5);
  });
  it('y 轴翻转：像素 y 越大数据 y 越小', () => {
    const [y1, y2] = [calibratePoint(50, 10, 100, 100, cal)[1], calibratePoint(50, 90, 100, 100, cal)[1]];
    expect(y1).toBeGreaterThan(y2);
  });
});

describe('makeSingleValued', () => {
  it('函数型点集聚合为单值且离散度低', () => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < 200; i++) {
      const x = i / 20;
      pts.push([x, x * x + (Math.random() - 0.5) * 0.01]);
    }
    const r = makeSingleValued(pts);
    expect(r.xs.length).toBeGreaterThan(10);
    expect(r.maxSpreadRatio).toBeLessThan(0.05);
  });
  it('圆（多值）离散度高', () => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < 360; i++) {
      const t = (i / 360) * 2 * Math.PI;
      pts.push([Math.cos(t), Math.sin(t)]);
    }
    const r = makeSingleValued(pts);
    expect(r.maxSpreadRatio).toBeGreaterThan(0.3);
  });
});

describe('fitFunctions — 模型恢复', () => {
  // 种子化伪随机（LCG）：抖动可复现，测试确定性通过。
  let seed = 42;
  const jitter = (scale: number) => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return (seed / 4294967296 - 0.5) * scale;
  };

  it('恢复二次多项式 2x^2 - 3x + 1', () => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= 80; i++) {
      const x = -2 + (i / 80) * 6;
      pts.push([x, 2 * x * x - 3 * x + 1 + jitter(0.005)]);
    }
    const r = fitFunctions(pts, { includeNonPoly: false });
    expect(r.models.length).toBeGreaterThan(0);
    const best = r.models[0];
    expect(best.kind).toBe('poly');
    expect(best.r2).toBeGreaterThan(0.999);
    expect(best.coeffs[0]).toBeCloseTo(1, 1);
    expect(best.coeffs[1]).toBeCloseTo(-3, 1);
    expect(best.coeffs[2]).toBeCloseTo(2, 1);
    expect(best.js).not.toContain('NaN');
    expect(best.latex).not.toContain('NaN');
  });

  it('恢复正弦 3sin(2x + 0.5) + 1', () => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= 160; i++) {
      const x = 0 + (i / 160) * (4 * Math.PI);
      pts.push([x, 3 * Math.sin(2 * x + 0.5) + 1 + jitter(0.03)]);
    }
    const r = fitFunctions(pts);
    const sin = r.models.find((m) => m.kind === 'sin');
    expect(sin).toBeDefined();
    // 幅值与频率误差 < 2%
    expect(Math.abs(sin!.coeffs[1] - 3)).toBeLessThan(0.06);
    expect(Math.abs(sin!.coeffs[2] - 2)).toBeLessThan(0.04);
    expect(sin!.r2).toBeGreaterThan(0.99);
  });

  it('恢复指数 2·e^{0.5x}', () => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= 60; i++) {
      const x = 0 + (i / 60) * 4;
      pts.push([x, 2 * Math.exp(0.5 * x) + jitter(0.05)]);
    }
    const r = fitFunctions(pts);
    const exp = r.models.find((m) => m.kind === 'exp');
    expect(exp).toBeDefined();
    expect(Math.abs(exp!.coeffs[0] - 2)).toBeLessThan(0.15);
    expect(Math.abs(exp!.coeffs[1] - 0.5)).toBeLessThan(0.02);
    expect(exp!.r2).toBeGreaterThan(0.99);
  });

  it('恢复幂函数 1.5·x^{1.7}', () => {
    const pts: Array<[number, number]> = [];
    for (let i = 1; i <= 60; i++) {
      const x = 0.2 + (i / 60) * 4;
      pts.push([x, 1.5 * x ** 1.7 + jitter(0.02)]);
    }
    const r = fitFunctions(pts);
    const power = r.models.find((m) => m.kind === 'power');
    expect(power).toBeDefined();
    expect(Math.abs(power!.coeffs[0] - 1.5)).toBeLessThan(0.2);
    expect(Math.abs(power!.coeffs[1] - 1.7)).toBeLessThan(0.05);
    expect(power!.r2).toBeGreaterThan(0.99);
  });

  it('恢复对数 0.8 + 2·ln(x)', () => {
    const pts: Array<[number, number]> = [];
    for (let i = 1; i <= 60; i++) {
      const x = 0.5 + (i / 60) * 6;
      pts.push([x, 0.8 + 2 * Math.log(x) + jitter(0.03)]);
    }
    const r = fitFunctions(pts);
    const log = r.models.find((m) => m.kind === 'log');
    expect(log).toBeDefined();
    expect(Math.abs(log!.coeffs[0] - 0.8)).toBeLessThan(0.15);
    expect(Math.abs(log!.coeffs[1] - 2)).toBeLessThan(0.1);
    expect(log!.r2).toBeGreaterThan(0.99);
  });
});

describe('fitFunctions — 边界与诊断', () => {
  it('多值曲线（圆）给出警告并尽力拟合', () => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < 240; i++) {
      const t = (i / 240) * 2 * Math.PI;
      pts.push([5 * Math.cos(t), 5 * Math.sin(t)]);
    }
    const r = fitFunctions(pts);
    expect(r.singleValued).toBe(false);
    expect(r.notes.length).toBeGreaterThan(0);
  });

  it('样本过少返回空模型并提示', () => {
    const r = fitFunctions([[0, 1], [1, 2], [2, 3]]);
    expect(r.models).toHaveLength(0);
    expect(r.notes.join('')).toContain('样本点过少');
  });

  it('evalModel 与拟合表达式一致（多项式）', () => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= 40; i++) {
      const x = -1 + (i / 40) * 2;
      pts.push([x, 0.5 * x ** 3 - x + 2]);
    }
    const r = fitFunctions(pts, { includeNonPoly: false, maxPolyDeg: 3 });
    const m = r.models[0];
    for (const x of [-0.7, 0.2, 0.9]) {
      expect(evalModel(m, x)).toBeCloseTo(0.5 * x ** 3 - x + 2, 1);
    }
  });

  it('指数/幂/对数在定义域外返回 NaN 而非崩溃', () => {
    const expModel = {
      kind: 'exp' as const,
      labelZh: '指数函数',
      k: 2,
      coeffs: [2, 0.5],
      r2: 1,
      adjR2: 1,
      rmse: 0,
      maxAbsErr: 0,
      aicc: 0,
      latex: '2e^{0.5x}',
      js: '2*exp(0.5*x)',
    };
    expect(Number.isFinite(evalModel(expModel, 1))).toBe(true);
    const logModel = { ...expModel, kind: 'log' as const, coeffs: [1, 2] };
    expect(evalModel(logModel, -1)).toBeNaN();
    expect(evalModel(logModel, 1)).toBeCloseTo(1);
  });
});
