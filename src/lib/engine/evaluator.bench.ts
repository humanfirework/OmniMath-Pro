/**
 * 引擎热路径基线 —— 度量 UI 真正调用的入口。
 *
 * 为什么需要它：浏览器里量延迟会被「后台标签页把 setTimeout 钳到 1Hz」污染，
 * 而内核与采样都是同步纯函数，在 Node 里可以量到微秒级。两者互补：
 *   - 本文件回答「一次求值 / 一次重采样本身要多久」；
 *   - 浏览器 longtask 回答「这一步有没有把主线程卡住 >50ms」。
 *
 * 运行：`npx vitest bench`（不进 `npm test`，因为文件名不是 *.test.ts）。
 * 绝对值随机器而变，用途是改动前后对比。
 *
 * 2026-09-25 首轮实测（20 核 / 16 GB，mean ms）：
 *   2+2 ≈ 0.06 ｜ inverse/eigen 2x2 ≈ 0.11 ｜ det 3x3 ≈ 0.10
 *   diff ≈ 0.07 ｜ integrate ≈ 0.07 ｜ limit ≈ 0.25
 *   定积分（自适应 GL + Simpson 交叉校验 + FTC 验证）≈ 1.78
 *   solve ≈ 4.73（最慢的单次求值）
 *   sampleFunction 600 ≈ 0.33 ｜ 2000 ≈ 1.25 ｜ 2000×5 曲线 ≈ 6.34
 *   compileCached 命中 ≈ 0.009 ｜ 每次清缓存 ≈ 1.64（缓存约 178×）
 *
 * 结论（docs/专业化体检与改进路线.md §19.2）：**内核不是瓶颈** —— 最重的单次
 * 交互数学也低于 60 Hz 的 16.7 ms 帧预算，所以「卡顿」只能来自 React 侧的重复
 * 计算；「为了流畅而换 CAS 内核」是伪收益。
 */

import { bench, describe } from 'vitest';
import { evaluateExpression } from './evaluator';
import { compileCached, clearCompileCache } from './compileCache';
import { sampleFunction, sampleCurve, type Curve2DSpec } from '@/lib/plots/plot2d';

const opts = { time: 400 };

describe('求值入口（简单表达式）', () => {
  bench('2+2', () => {
    evaluateExpression('2+2');
  }, opts);
  bench('normalizeSymbols+preprocess 成本占比', () => {
    evaluateExpression('sin(pi/3)+ln(e^2)');
  }, opts);
});

describe('符号内核（Algebrite / mathjs）', () => {
  bench('diff(sin(x^2), x)', () => {
    evaluateExpression('diff(sin(x^2), x)');
  }, opts);
  bench('integrate(x^2*sin(x), x)', () => {
    evaluateExpression('integrate(x^2*sin(x), x)');
  }, opts);
  bench('limit(sin(x)/x, x, 0)', () => {
    evaluateExpression('limit(sin(x)/x, x, 0)');
  }, opts);
  bench('定积分：闭式 + 自适应GL + Simpson交叉校验 + FTC验证', () => {
    evaluateExpression('integrate(exp(-x^2), x, 0, 1)');
  }, opts);
  bench('solve(x^2-5x+6=0)', () => {
    evaluateExpression('solve(x^2-5*x+6=0, x)');
  }, opts);
});

describe('线性代数', () => {
  bench('inverse 2x2', () => {
    evaluateExpression('inverse([[1,2],[3,4]])');
  }, opts);
  bench('eigenvalue 2x2', () => {
    evaluateExpression('eigenvalue([[2,1],[1,2]])');
  }, opts);
  bench('det 3x3', () => {
    evaluateExpression('det([[1,2,3],[4,5,6],[7,8,10]])');
  }, opts);
});

/* ------------------------------------------------------------------ *
 * 绘图重采样：这是「拖动视图就卡」的直接成本来源。
 * 一次 2D 重绘 = 每条曲线一次 sampleFunction；count 与
 * Plot2DCanvas 的 deviceBudget 上限（2000）对齐。
 * ------------------------------------------------------------------ */
describe('2D 重采样（每帧每曲线的成本）', () => {
  bench('sampleFunction 600 点', () => {
    sampleFunction('sin(x) + x^2/10', [-10, 10], 'cartesian', 600);
  }, opts);
  bench('sampleFunction 2000 点', () => {
    sampleFunction('sin(x) + x^2/10', [-10, 10], 'cartesian', 2000);
  }, opts);
  bench('sampleFunction 2000 点 × 5 曲线', () => {
    for (let i = 0; i < 5; i++) sampleFunction(`sin(x + ${i}) + x^2/10`, [-10, 10], 'cartesian', 2000);
  }, opts);

  // 缓存对照：证明 compileCached 有效（若无收益则应删掉这层缓存）。
  bench('compile 命中缓存 × 200 次', () => {
    for (let i = 0; i < 200; i++) compileCached('sin(x) + x^2/10');
  }, opts);
  bench('compile 每次都清空缓存 × 200 次', () => {
    for (let i = 0; i < 200; i++) {
      clearCompileCache();
      compileCached('sin(x) + x^2/10');
    }
  }, opts);
});

/* ------------------------------------------------------------------ *
 * 主绘制路径真实走的是 sampleCurve，不是 sampleFunction：
 * Plot2DPanel 给每条曲线都建了 curveSpecs（Plot2DPanel.tsx:220），
 * 而 Plot2DCanvas 的分支是「有 spec 就用 spec」。所以采样成本必须按
 * sampleCurve 量，否则量到的是没人调用的那条路径。
 * 三个分辨率对应一次 scope 变更的三遍：自适应 Y(300) → 低质量预览(≈1/3) → 全精度。
 * ------------------------------------------------------------------ */
describe('主绘制路径采样（sampleCurve）', () => {
  const spec: Curve2DSpec = {
    mode: 'cartesian',
    exprX: 'sin(x) + x^2/10',
    exprY: '',
    paramRange: [0, 1],
  };
  bench('sampleCurve 300 点（自适应 Y 那遍）', () => {
    sampleCurve(spec, [-10, 10], 300);
  }, opts);
  bench('sampleCurve 266 点（拖动低质量预览）', () => {
    sampleCurve(spec, [-10, 10], 266);
  }, opts);
  bench('sampleCurve 800 点（恢复全精度）', () => {
    sampleCurve(spec, [-10, 10], 800);
  }, opts);
  bench('一次 scope 变更 × 1 条曲线（三遍合计）', () => {
    sampleCurve(spec, [-10, 10], 300);
    sampleCurve(spec, [-10, 10], 266);
    sampleCurve(spec, [-10, 10], 800);
  }, opts);
});
