/**
 * OmniMath Kernel — 差分测试（新内核 vs 旧引擎）
 *
 * 目标不是「覆盖率」，而是证明 P1 的包装层没有改变语义：
 *
 *   core.evaluate   → evaluateExpression（同步路径）
 *   core.simplify   → symbolicMath.simplify
 *   plot.sample2d   → sampleFunction
 *   linalg.det      → math.det
 *
 * 逐项比较数值 / 点集 / 字符串；所有差异都必须是「已解释」的（例如
 * evaluate 返回的展示文本由旧引擎生成，因此文本天然一致）。
 */

import { describe, it, expect } from 'vitest';
import { evaluateExpression } from '@/lib/engine/evaluator';
import { math, symbolicMath } from '@/lib/engine/mathInstance';
import { sampleFunction, type Plot2DType } from '@/lib/plots/plot2d';
import { capabilities } from '../capabilities';
import { parseNumericText } from '../capabilities/core/evaluate';
import { GOLDEN_CASES } from './golden-cases';
import { nearlyEqual } from './signature';

const evaluateCases = GOLDEN_CASES.filter((c) => c.capability === 'core.evaluate');
const simplifyCases = GOLDEN_CASES.filter((c) => c.capability === 'core.simplify');
const sampleCases = GOLDEN_CASES.filter((c) => c.capability === 'plot.sample2d');
const detCases = GOLDEN_CASES.filter((c) => c.capability === 'linalg.det');

describe('差分：core.evaluate vs evaluateExpression', () => {
  for (const goldenCase of evaluateCases) {
    it(`${goldenCase.id} 数值一致`, async () => {
      const input = goldenCase.input as { input: string };
      const legacy = evaluateExpression(input.input);
      const kernel = await capabilities.invoke('core.evaluate', goldenCase.input);

      expect(kernel.ok).toBe(legacy.success);
      // 展示文本直接来自旧引擎结果，必须逐字一致。
      expect(kernel.display.text).toBe(legacy.result);

      // 数值也要一致（旧结果字符串 → 解析 → 与内核值比较）。
      if (legacy.type === 'number' && kernel.value) {
        const parsed = parseNumericText(legacy.result);
        expect(parsed).not.toBeNull();
        if (parsed?.kind === 'number' && kernel.value.kind === 'number') {
          expect(nearlyEqual(parsed.value, kernel.value.value)).toBe(true);
        }
        if (parsed?.kind === 'complex' && kernel.value.kind === 'complex') {
          expect(nearlyEqual(parsed.re, kernel.value.re)).toBe(true);
          expect(nearlyEqual(parsed.im, kernel.value.im)).toBe(true);
        }
      }
    });
  }
});

describe('差分：core.simplify vs symbolicMath.simplify', () => {
  for (const goldenCase of simplifyCases) {
    it(`${goldenCase.id} 化简结果一致`, async () => {
      const input = goldenCase.input as { input: string };
      const legacyText = symbolicMath.simplify(input.input).toString();
      const kernel = await capabilities.invoke('core.simplify', goldenCase.input);

      expect(kernel.ok).toBe(true);
      expect(kernel.value?.kind).toBe('symbolic');
      if (kernel.value?.kind === 'symbolic') {
        expect(kernel.value.source).toBe(legacyText);
      }
    });
  }
});

describe('差分：plot.sample2d vs sampleFunction', () => {
  for (const goldenCase of sampleCases) {
    it(`${goldenCase.id} 点集逐点一致`, async () => {
      const input = goldenCase.input as {
        expression: string;
        range: [number, number];
        mode?: Plot2DType;
        count: number;
      };
      const legacy = sampleFunction(
        input.expression,
        input.range,
        input.mode ?? 'cartesian',
        input.count,
      );
      const kernel = await capabilities.invoke('plot.sample2d', goldenCase.input);

      expect(kernel.ok).toBe(true);
      expect(kernel.value?.kind).toBe('curve2d');
      if (kernel.value?.kind !== 'curve2d') return;

      expect(kernel.value.count).toBe(legacy.length);
      let mismatches = 0;
      for (let i = 0; i < legacy.length; i++) {
        const kx = kernel.value.points[i * 2];
        const ky = kernel.value.points[i * 2 + 1];
        const okX = Number.isNaN(legacy[i].x) ? Number.isNaN(kx) : nearlyEqual(legacy[i].x, kx);
        const okY = Number.isNaN(legacy[i].y) ? Number.isNaN(ky) : nearlyEqual(legacy[i].y, ky);
        if (!okX || !okY) mismatches++;
      }
      expect(mismatches).toBe(0);
    });
  }
});

describe('差分：linalg.det vs math.det', () => {
  for (const goldenCase of detCases) {
    it(`${goldenCase.id} 行列式一致`, async () => {
      const input = goldenCase.input as { matrix: number[][] };
      const legacy = Number(math.det(input.matrix));
      const kernel = await capabilities.invoke('linalg.det', goldenCase.input);

      expect(kernel.ok).toBe(true);
      expect(kernel.value?.kind).toBe('number');
      if (kernel.value?.kind === 'number') {
        expect(nearlyEqual(kernel.value.value, legacy)).toBe(true);
      }
    });
  }
});
