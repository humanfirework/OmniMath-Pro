/**
 * OmniMath Pro — 计算性能基线（vitest bench）
 *
 * 运行：npm run baseline:compute
 *   → npx vitest bench --run bench/compute.bench.ts
 *
 * 覆盖用户可感知的四个热点：
 *   1. 标量求值（控制台每次回车）；
 *   2. 2000 点 2D 采样（拖动滑块 / 缩放）；
 *   3. 128×128 3D 网格（旋转曲面）；
 *   4. 符号积分（integrate 一类的重计算）。
 *
 * 这些数字写进 docs/perf-baseline.md；后续阶段的预算以它为准，
 * 允许 ±15% 波动（不同机器/CI 会抖）。
 */

// @vitest-environment node

import { bench, describe } from 'vitest';
import { evaluateExpression, evaluateExpressionAsync } from '@/lib/engine/evaluator';
import { sampleFunction } from '@/lib/plots/plot2d';
import { sampleSurface } from '@/lib/plots/plot3d';

describe('compute baseline', () => {
  bench('scalar eval — 2 + 3 * 4', () => {
    evaluateExpression('2 + 3 * 4');
  });

  bench('sample2d — sin(x) × 2000 pts', () => {
    sampleFunction('sin(x)', [-10, 10], 'cartesian', 2000);
  });

  bench('sample3d — sin(x)*cos(y) × 128²', () => {
    sampleSurface('sin(x) * cos(y)', [-5, 5], [-5, 5], 128);
  });

  bench('symbolic — integrate(x^2, x)', async () => {
    await evaluateExpressionAsync('integrate(x^2, x)');
  });
});
