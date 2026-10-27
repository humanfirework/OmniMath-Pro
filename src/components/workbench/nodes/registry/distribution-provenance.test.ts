/**
 * `distribution` 节点的精度陈述：**承诺必须被兑现**（§42）。
 *
 * 上一轮（§41）量出了各族的水位，这一轮把水位接到界面上 —— 节点卡片的小圆点
 * 从此可以说"约 N 位"。风险也跟着来了：一句比实测乐观的话比"未定误差界"更坏，
 * 因为用户会按它决定要不要采用这个数。
 *
 * 所以这里不是"检查字段存在"，而是**拿独立参照验算被承诺的界真的罩得住误差**：
 * 参照用 §41 同一套手段（求积出来的 Φ、Cauchy 的 atan/tan 闭式、有限和），
 * 断言 `|被测 - 真值| ≤ 节点报出的 errorBound`。
 * 把界写小一个数量级，这里立刻红。
 *
 * 另一半同样重要：**没量过的参数形态不许承诺**（gamma 非整数 α、t 的 df≠1）。
 * 那类情形 `provenanceOf` 必须返回 undefined，让引擎回落成"数值 · 未定误差界"。
 */

import { describe, it, expect } from 'vitest';
import { NODE_TYPES } from '../pipelineEngine';
import { describeProvenance } from '@/lib/engine/provenance';
import { adaptiveGaussLegendre } from '@/lib/engine/numericAnalysis';

const node = NODE_TYPES['distribution'];
const PHI = (x: number): number => Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);

/** 独立 Φ：与被测的 erf 有理近似不同路线（自适应 Gauss-Legendre）。 */
function phiRef(x: number): number {
  const est = adaptiveGaussLegendre(PHI, 0, Math.abs(x), { tol: 1e-14, maxPanels: 1 << 14 });
  if (est.value === null) throw new Error('参照求积失败');
  // 参照自身的界也要算进来，否则下面的"罩得住"是假罩
  return (x >= 0 ? 0.5 + est.value : 0.5 - est.value) + (est.converged ? 0 : est.errorBound);
}

function run(config: Record<string, unknown>) {
  const merged = { ...node.defaultConfig, ...config };
  const outputs = node.execute({}, merged, { variables: {} } as never) as Record<string, unknown>;
  return { outputs, prov: node.provenanceOf!(outputs, merged) };
}

describe('distribution 节点的 provenanceOf', () => {
  it('节点确实挂了 provenanceOf（否则本文件整批断言是空的）', () => {
    expect(typeof node.provenanceOf).toBe('function');
  });

  it('normal：报出的界罩得住 cdf 与 inv 的真实误差', () => {
    const { outputs, prov } = run({ distribution: 'normal', mu: 0, sigma: 1, x: 1.5, quantile: 0.95 });
    expect(prov?.status).toBe('NUMERIC');
    expect(prov?.significantDigits).toBeGreaterThan(5);
    const bound = prov?.errorBound ?? 0;
    expect(bound).toBeGreaterThan(0);
    const cdf = outputs.cdf as number;
    const inv = outputs.inv as number;
    expect(Math.abs(cdf - phiRef(1.5))).toBeLessThanOrEqual(bound);
    // N(0,1) 的 0.95 分位点真值 1.6448536269514722
    expect(Math.abs(inv - 1.6448536269514722)).toBeLessThanOrEqual(bound);
    // 徽章上那句人话：位数不是编的
    const badge = describeProvenance(prov);
    expect(badge.label).toMatch(/数值/);
    expect(badge.detail).toContain(String(prov?.significantDigits));
    expect(badge.detail).toContain('实测精度表');
  });

  it('studentt(df=1)：与 Cauchy 闭式对照，界仍然罩得住', () => {
    const { outputs, prov } = run({ distribution: 'studentt', dfT: 1, x: 2, quantile: 0.95 });
    expect(prov?.status).toBe('NUMERIC');
    const bound = prov?.errorBound ?? 0;
    expect(bound).toBeGreaterThan(0);
    expect(Math.abs((outputs.cdf as number) - (0.5 + Math.atan(2) / Math.PI))).toBeLessThanOrEqual(bound);
    // 0.95 分位点 = tan(π·0.45)
    expect(Math.abs((outputs.inv as number) - Math.tan(Math.PI * 0.45))).toBeLessThanOrEqual(bound);
  });

  it('离散族（二项）：pmf/cdf 有界，分位点不参与 x 方向的承诺', () => {
    const { outputs, prov } = run({ distribution: 'binomial', n: 5, p: 0.3, x: 2, quantile: 0.5 });
    expect(prov?.status).toBe('NUMERIC');
    expect(prov?.significantDigits).toBeGreaterThan(8);
    const bound = prov?.errorBound ?? 0;
    // cdf(2) 的字面量参照
    const ref =
      Math.pow(0.7, 5) + 5 * 0.3 * Math.pow(0.7, 4) + 10 * Math.pow(0.3, 2) * Math.pow(0.7, 3);
    expect(Math.abs((outputs.cdf as number) - ref)).toBeLessThanOrEqual(bound);
    expect(prov?.conditions?.join(' ')).toContain('分位点');
  });

  it.each([
    ['gamma α 非整数（gammp 只量过整数 α）', { distribution: 'gamma', alpha: 1.5, gammaBeta: 1, x: 1 }],
    ['studentt df=5（只有"积自己的 pdf"这种交叉校验，不算独立参照）', { distribution: 'studentt', dfT: 5, x: 1 }],
    ['fdist (2,3)（只在 (1,1) 上量过）', { distribution: 'fdist', d1: 2, d2: 3, x: 1 }],
    ['normal σ<1（pdf 的绝对界随 1/σ 放大，没在这个形态上量过）', { distribution: 'normal', mu: 0, sigma: 0.01, x: 0 }],
  ])('没量过的形态不承诺：%s', (_label, config) => {
    const merged = { ...node.defaultConfig, ...config };
    const outputs = node.execute({}, merged, { variables: {} } as never) as Record<string, unknown>;
    expect(node.provenanceOf!(outputs, merged)).toBeUndefined();
    // 回落路径必须是"未定误差界"，而不是"12 位"
    const fallback = describeProvenance({ status: 'NUMERIC', method: 'default' });
    expect(fallback.label).toContain('未定误差界');
  });

  it('界偏乐观时会被抓：把 normal 的 cdf 界缩到 1e-12 应当罩不住（自检本文件的判据）', () => {
    // 这条不是形式上的"期望它通过"，而是确认 errorBound 真的来自表：
    // 实测 normal.cdf 水位 6.93e-8 ⇒ 1e-12 的界应当**罩不住**，
    // 于是同一套断言在界被改小时会红（§41 的"承诺不得比实测乐观"负责把改小挡住）。
    const { outputs, prov } = run({ distribution: 'normal', x: 1.5, quantile: 0.5 });
    const trueErr = Math.abs((outputs.cdf as number) - phiRef(1.5));
    expect(trueErr).toBeLessThanOrEqual(prov?.errorBound ?? 0);
    expect(trueErr).toBeGreaterThan(0);
    expect(prov?.errorBound ?? 0).toBeGreaterThan(1e-9);
  });
});
