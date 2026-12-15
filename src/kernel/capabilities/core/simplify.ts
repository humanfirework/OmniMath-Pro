/**
 * 能力 `core.simplify` — 符号化简
 *
 * 使用保持 mathjs 原生语义（log = ln）的独立实例，避免产品语义里
 * `log` 被改成 10 底之后污染符号系数（历史 bug：d/dx 2^x 系数变 0.301）。
 */

import { z } from 'zod';
import { CAPABILITY_IDS, step, type KernelCapability, type KernelContext } from '../types';
import { kernelOk, kernelFail, type KernelResult } from '../../result';
import { DIAGNOSTIC_CODES, diag } from '../../diagnostics';
import type { MathValue } from '../../values/types';
import { symbolic } from '../../values/types';
import { displayText } from '../../values/convert';
import { legacySimplify } from '../../engines/legacy';

export const simplifyInputSchema = z.object({
  input: z.string().min(1).max(20000),
  /** 是否返回一步「化简结果」说明（供教学面板展示）。 */
  wantSteps: z.boolean().default(false),
});

export type SimplifyInput = z.infer<typeof simplifyInputSchema>;

export const simplifyCapability: KernelCapability<SimplifyInput, MathValue> = {
  id: CAPABILITY_IDS.simplify,
  version: '1',
  title: '符号化简',
  description: '把表达式化简为等价的最简符号形式，返回 symbolic 值（同时给出 LaTeX）。',
  inputSchema: simplifyInputSchema,
  outputKinds: ['symbolic', 'error'],
  workerSafe: true,
  timeoutMs: 10000,
  examples: [
    { input: { input: '2x + 3x' }, note: '合并同类项' },
    { input: { input: '(x^2 - 1)/(x - 1)' }, note: '约分' },
  ],
  run(input: SimplifyInput, ctx: KernelContext): KernelResult<MathValue> {
    if (ctx.signal?.aborted) {
      return kernelFail({
        capability: simplifyCapability.id,
        aborted: true,
        diagnostics: [diag(DIAGNOSTIC_CODES.cancelled, 'info', '已取消')],
      });
    }
    let simplified: { text: string; latex: string };
    try {
      simplified = legacySimplify(input.input);
    } catch (error) {
      return kernelFail({
        capability: simplifyCapability.id,
        capabilityVersion: simplifyCapability.version,
        diagnostics: [
          diag(DIAGNOSTIC_CODES.parse, 'error', `无法化简：${(error as Error).message}`, {
            hint: '检查括号、运算符与函数名是否正确。',
          }),
        ],
        engine: ctx.engine,
      });
    }

    const value = symbolic(simplified.text, simplified.latex);
    return kernelOk(value, {
      capability: simplifyCapability.id,
      capabilityVersion: simplifyCapability.version,
      display: { text: simplified.text || displayText(value), latex: simplified.latex },
      steps: input.wantSteps
        ? [step('simplify-1', '化简结果', simplified.latex || `\\text{${simplified.text}}`)]
        : undefined,
      engine: ctx.engine,
    });
  },
};
