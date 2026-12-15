/**
 * 能力 `plot.sample2d` — 2D 曲线采样
 *
 * 输出 `curve2d` 值：`points` 为 [x0,y0,x1,y1,…] 交错的 Float64Array，
 * 非有限值与渐近线断点统一用 NaN 表示，渲染层只需按 NaN 抬笔。
 * 支持进度回调与协作式取消（长采样可被 UI 立刻中止）。
 */

import { z } from 'zod';
import { CAPABILITY_IDS, type KernelCapability, type KernelContext } from '../types';
import { kernelOk, kernelFail, type KernelResult } from '../../result';
import { DIAGNOSTIC_CODES, diag, type Diagnostic } from '../../diagnostics';
import type { MathValue } from '../../values/types';
import { legacySample2d } from '../../engines/legacy';

export const sample2dInputSchema = z.object({
  expression: z.string().min(1).max(20000),
  range: z.tuple([z.number().finite(), z.number().finite()]),
  mode: z.enum(['cartesian', 'polar', 'parametric']).default('cartesian'),
  count: z.number().int().min(2).max(2000).default(800),
  /** 叠加在用户 scope 之上的参数（滑块 / 动画帧）。 */
  extraScope: z.record(z.string(), z.number()).optional(),
});

export type Sample2DInput = z.infer<typeof sample2dInputSchema>;

export const sample2dCapability: KernelCapability<Sample2DInput, MathValue> = {
  id: CAPABILITY_IDS.sample2d,
  version: '1',
  title: '2D 曲线采样',
  description:
    '对 y=f(x) / r=f(θ) / [x(t),y(t)] 采样成曲线点集；非有限值与渐近线断点用 NaN 标记。',
  inputSchema: sample2dInputSchema,
  outputKinds: ['curve2d', 'error'],
  workerSafe: true,
  timeoutMs: 15000,
  examples: [
    { input: { expression: 'sin(x)', range: [-10, 10], count: 2000 }, note: '2000 点采样' },
    { input: { expression: 'r = sin(3θ)', mode: 'polar', range: [0, 6.283] }, note: '极坐标' },
  ],
  run(input: Sample2DInput, ctx: KernelContext): KernelResult<MathValue> {
    const [lo, hi] = input.range;
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo === hi) {
      return kernelFail({
        capability: sample2dCapability.id,
        capabilityVersion: sample2dCapability.version,
        diagnostics: [
          diag(DIAGNOSTIC_CODES.invalidInput, 'error', '采样区间非法：要求有限且左右端点不同'),
        ],
        engine: ctx.engine,
      });
    }
    if (ctx.signal?.aborted) {
      return kernelFail({
        capability: sample2dCapability.id,
        aborted: true,
        diagnostics: [diag(DIAGNOSTIC_CODES.cancelled, 'info', '已取消')],
      });
    }

    const samples = legacySample2d(input.expression, [lo, hi], input.mode, input.count, {
      extraScope: input.extraScope,
      signal: ctx.signal,
      onProgress: (done, total) =>
        ctx.onProgress?.({
          capability: sample2dCapability.id,
          phase: 'sample',
          done,
          total,
        }),
    });

    const points = new Float64Array(samples.length * 2);
    let nonFinite = 0;
    for (let i = 0; i < samples.length; i++) {
      const { x, y } = samples[i];
      if (!Number.isFinite(x) || !Number.isFinite(y)) nonFinite++;
      points[i * 2] = x;
      points[i * 2 + 1] = y;
    }

    const diagnostics: Diagnostic[] = [];
    if (samples.length === 0) {
      diagnostics.push(
        diag(DIAGNOSTIC_CODES.emptySamples, 'warning', '未产生任何采样点', {
          hint: '检查表达式是否可解析，或区间是否覆盖函数定义域。',
        }),
      );
    } else if (nonFinite === samples.length) {
      diagnostics.push(
        diag(DIAGNOSTIC_CODES.nonFiniteSamples, 'warning', '所有采样点都不可求值', {
          hint: '确认变量名与函数名（笛卡尔模式的自变量是 x）。',
        }),
      );
    } else if (nonFinite > 0) {
      diagnostics.push(
        diag(
          DIAGNOSTIC_CODES.nonFiniteSamples,
          'info',
          `${nonFinite}/${samples.length} 个采样点不可求值，已作为断点处理`,
        ),
      );
    }

    if (ctx.signal?.aborted) {
      return kernelFail({
        capability: sample2dCapability.id,
        aborted: true,
        diagnostics: [diag(DIAGNOSTIC_CODES.cancelled, 'info', '采样被取消')],
        engine: ctx.engine,
      });
    }

    return kernelOk(
      {
        kind: 'curve2d',
        mode: input.mode,
        points,
        count: samples.length,
        range: [lo, hi],
        expression: input.expression,
      },
      {
        capability: sample2dCapability.id,
        capabilityVersion: sample2dCapability.version,
        display: {
          text: `curve2d(${samples.length} pts, [${lo}, ${hi}])`,
        },
        diagnostics,
        engine: ctx.engine,
      },
    );
  },
};
