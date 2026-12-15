/**
 * 能力 `linalg.det` — 行列式
 *
 * 输入是纯数字矩阵（zod 强校验方阵），输出 number（实数）或 complex。
 * 这是第一个线代能力，用于验证「统一内核 + 能力注册」在数学模块上
 * 的接入方式；P2 的 inv / eigen / solve 会沿用同一形状。
 */

import { z } from 'zod';
import { CAPABILITY_IDS, type KernelCapability, type KernelContext } from '../types';
import { kernelOk, kernelFail, type KernelResult } from '../../result';
import { DIAGNOSTIC_CODES, diag } from '../../diagnostics';
import type { MathValue } from '../../values/types';
import { formatNumber } from '../../values/convert';
import { legacyDet } from '../../engines/legacy';

export const detInputSchema = z
  .object({
    matrix: z.array(z.array(z.number().finite()).min(1).max(64)).min(1).max(64),
  })
  .superRefine((value, ctx) => {
    const rows = value.matrix.length;
    for (let i = 0; i < rows; i++) {
      if (value.matrix[i].length !== rows) {
        ctx.addIssue({
          code: 'custom',
          path: ['matrix', i],
          message: `矩阵必须是方阵：第 ${i + 1} 行长度为 ${value.matrix[i].length}，期望 ${rows}`,
        });
      }
    }
  });

export type DetInput = z.infer<typeof detInputSchema>;

export const detCapability: KernelCapability<DetInput, MathValue> = {
  id: CAPABILITY_IDS.det,
  version: '1',
  title: '矩阵行列式',
  description: '计算实数方阵的行列式，返回 number。',
  inputSchema: detInputSchema,
  outputKinds: ['number', 'complex', 'error'],
  workerSafe: true,
  timeoutMs: 8000,
  examples: [
    { input: { matrix: [[1, 2], [3, 4]] }, note: '2×2 → -2' },
    { input: { matrix: [[2, 0, 1], [1, 3, 2], [1, 1, 1]] }, note: '3×3' },
  ],
  run(input: DetInput, ctx: KernelContext): KernelResult<MathValue> {
    if (ctx.signal?.aborted) {
      return kernelFail({
        capability: detCapability.id,
        aborted: true,
        diagnostics: [diag(DIAGNOSTIC_CODES.cancelled, 'info', '已取消')],
      });
    }
    try {
      const value = legacyDet(input.matrix);
      if (!Number.isFinite(value)) {
        return kernelFail({
          capability: detCapability.id,
          capabilityVersion: detCapability.version,
          diagnostics: [
            diag(DIAGNOSTIC_CODES.nonFinite, 'error', `行列式计算结果非有限：${value}`),
          ],
          engine: ctx.engine,
        });
      }
      return kernelOk(
        { kind: 'number', value },
        {
          capability: detCapability.id,
          capabilityVersion: detCapability.version,
          display: { text: formatNumber(value) },
          engine: ctx.engine,
        },
      );
    } catch (error) {
      return kernelFail({
        capability: detCapability.id,
        capabilityVersion: detCapability.version,
        diagnostics: [
          diag(DIAGNOSTIC_CODES.invalidInput, 'error', `行列式计算失败：${(error as Error).message}`),
        ],
        engine: ctx.engine,
      });
    }
  },
};
