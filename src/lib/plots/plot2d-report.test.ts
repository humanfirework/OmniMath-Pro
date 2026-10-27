/**
 * `sampleCurveWithReport` —— 「画不出来」必须说清楚为什么。
 *
 * 回归背景：`sampleCurve` 在编译失败、定义域为空、范围非法三种情况下
 * 都返回 `[]`，调用方无法区分，只能渲染一张空白画布。这里的断言锁死
 * 「不同失败原因必须给出不同 code」，防止以后再退回静默空数组。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  sampleCurveWithReport,
  summarizeSamples,
  DEFAULT_POLAR_THETA_RANGE,
  type Curve2DSpec,
} from './plot2d';
import { resetScope, setScopeVar } from '@/lib/engine/mathInstance';

function cartesian(expr: string): Curve2DSpec {
  return { mode: 'cartesian', exprX: expr, exprY: '', paramRange: [0, 1] };
}

function polar(expr: string): Curve2DSpec {
  return {
    mode: 'polar',
    exprX: expr,
    exprY: '',
    paramRange: [...DEFAULT_POLAR_THETA_RANGE],
  };
}

beforeEach(() => {
  resetScope();
});

describe('sampleCurveWithReport — 正常曲线', () => {
  it('sin(x) 在 [-10,10] 上可绘制，无 failure', () => {
    const { points, report } = sampleCurveWithReport(cartesian('sin(x)'), [-10, 10], 400);
    expect(points.length).toBeGreaterThan(10);
    expect(report.failure).toBeNull();
    expect(report.finite).toBeGreaterThan(10);
    expect(report.finiteRatio).toBeGreaterThan(0.9);
    expect(report.degenerate).toBe(false);
  });

  it('极坐标 r = 2 可绘制，半径恒为 2', () => {
    const { points, report } = sampleCurveWithReport(polar('2'), [-10, 10], 400);
    expect(report.failure).toBeNull();
    const finite = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    expect(finite.length).toBeGreaterThan(10);
    for (const p of finite.slice(0, 20)) {
      expect(Math.hypot(p.x, p.y)).toBeCloseTo(2, 6);
    }
  });

  it('引用已声明变量也能绘制（plot(a*x) 语义）', () => {
    setScopeVar('a', 2);
    const { report } = sampleCurveWithReport(cartesian('a*x'), [-10, 10], 400);
    expect(report.failure).toBeNull();
  });
});

describe('sampleCurveWithReport — 失败原因必须可区分', () => {
  it('未定义变量 → noRealValues（不是空数组静默通过）', () => {
    const { points, report } = sampleCurveWithReport(cartesian('sin(y)'), [-10, 10], 400);
    expect(points.every((p) => !Number.isFinite(p.y))).toBe(true);
    expect(report.failure?.code).toBe('noRealValues');
  });

  it('语法错误 → compileFailed', () => {
    const { report } = sampleCurveWithReport(cartesian('sin(x'), [-10, 10], 400);
    expect(report.failure?.code).toBe('compileFailed');
    expect(report.failure?.detail).toBeTruthy();
  });

  it('空表达式 → compileFailed', () => {
    const { report } = sampleCurveWithReport(cartesian('   '), [-10, 10], 400);
    expect(report.failure?.code).toBe('compileFailed');
  });

  it('起点等于终点 → invalidRange', () => {
    const { points, report } = sampleCurveWithReport(cartesian('x^2'), [1, 1], 400);
    expect(points).toHaveLength(0);
    expect(report.failure?.code).toBe('invalidRange');
  });

  it('NaN 范围 → invalidRange', () => {
    const { report } = sampleCurveWithReport(cartesian('x'), [NaN, 10], 400);
    expect(report.failure?.code).toBe('invalidRange');
  });

  it('定义域内无实数值 → noRealValues（sqrt(-1-x^2)）', () => {
    const { report } = sampleCurveWithReport(cartesian('sqrt(-1-x^2)'), [-10, 10], 400);
    expect(report.failure?.code).toBe('noRealValues');
  });
});

describe('summarizeSamples', () => {
  it('全部有限点相同 → degenerate', () => {
    const report = summarizeSamples(
      [
        { x: 1, y: 1 },
        { x: 1, y: 1 },
        { x: 1, y: 1 },
      ],
      3,
    );
    expect(report.degenerate).toBe(true);
    // 退化不等于失败：它仍然是一条合法的「点」曲线
    expect(report.failure).toBeNull();
  });

  it('断点计入 gaps，有限点比例按实际采样数计算', () => {
    const report = summarizeSamples(
      [
        { x: 0, y: 0 },
        { x: 1, y: NaN },
        { x: 2, y: 0 },
        { x: 3, y: NaN },
      ],
      4,
    );
    expect(report.finite).toBe(2);
    expect(report.gaps).toBe(2);
    expect(report.finiteRatio).toBeCloseTo(0.5, 6);
    expect(report.failure).toBeNull();
  });

  it('只有 1 个有限点 → tooFewFinite', () => {
    const report = summarizeSamples([{ x: 0, y: 1 }, { x: 1, y: NaN }], 2);
    expect(report.failure?.code).toBe('tooFewFinite');
  });

  it('传入 compileFailure 时优先报告编译失败', () => {
    const report = summarizeSamples([], 100, 'Unexpected end of expression');
    expect(report.failure?.code).toBe('compileFailed');
    expect(report.failure?.detail).toContain('Unexpected');
  });
});
