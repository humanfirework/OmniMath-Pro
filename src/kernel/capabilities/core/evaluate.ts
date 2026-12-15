/**
 * 能力 `core.evaluate` — 通用求值
 *
 * P1 阶段直接复用旧引擎的 `evaluateExpressionAsync`（赋值、绘图分发、
 * 微积分动词、矩阵运算全部保留），只把结果翻译成内核 `MathValue`。
 * 这样差分测试可以做到「旧测试不改仍全绿」，同时 UI 拿到的是统一值类型。
 */

import { z } from 'zod';
import { CAPABILITY_IDS, step, type KernelCapability, type KernelContext } from '../types';
import { kernelOk, kernelFail, type KernelResult, type Step } from '../../result';
import { DIAGNOSTIC_CODES, diag, type Diagnostic } from '../../diagnostics';
import type { MathValue } from '../../values/types';
import { symbolic } from '../../values/types';
import { displayText, rowsToMatrix } from '../../values/convert';
import { legacyEvaluate } from '../../engines/legacy';

type LegacyEvalResult = Awaited<ReturnType<typeof legacyEvaluate>>;

export const evaluateInputSchema = z.object({
  input: z.string().min(1).max(20000),
  mode: z.enum(['simple', 'python', 'matlab']).default('simple'),
  /** 变量快照（数字 / 数字数组 / 字符串 / 布尔）。 */
  scopeSnapshot: z.record(z.string(), z.unknown()).optional(),
  /** 是否要求返回教学步骤（旧引擎支持时才返回）。 */
  wantSteps: z.boolean().default(true),
});

export type EvaluateInput = z.infer<typeof evaluateInputSchema>;

/** 数字 / 复数文本 → 结构化数值。解析失败返回 null。 */
export function parseNumericText(text: string): MathValue | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  if (/^[+-]?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?$/.test(trimmed)) {
    return { kind: 'number', value: Number(trimmed) };
  }
  if (/^[+-]?∞$/.test(trimmed)) {
    return { kind: 'number', value: trimmed.startsWith('-') ? -Infinity : Infinity };
  }
  // 复数：3 + 4i / -2i / i / 3-4i
  const complexMatch = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))?\s*([+-])\s*((?:\d+(?:\.\d+)?|\.\d+))?\s*i$/.exec(
    trimmed,
  );
  if (complexMatch) {
    const re = complexMatch[1] ? Number(complexMatch[1]) : 0;
    const sign = complexMatch[2] === '-' ? -1 : 1;
    const im = sign * (complexMatch[3] ? Number(complexMatch[3]) : 1);
    return { kind: 'complex', re, im };
  }
  if (/^([+-])?i$/.test(trimmed)) {
    return { kind: 'complex', re: 0, im: trimmed.startsWith('-') ? -1 : 1 };
  }
  // 纯虚数：2i / -3.5i
  const pureImaginary = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))i$/.exec(trimmed);
  if (pureImaginary) {
    return { kind: 'complex', re: 0, im: Number(pureImaginary[1]) };
  }
  return null;
}

function stepsFromLegacy(raw: string[] | undefined): Step[] | undefined {
  if (!raw || raw.length === 0) return undefined;
  return raw.map((latex, index) => step(`step-${index + 1}`, `步骤 ${index + 1}`, latex));
}

/** 旧结果 → 内核值 + 诊断。导出供差分测试与内核内部复用。 */
export function mapLegacyEval(
  res: LegacyEvalResult,
  input: EvaluateInput,
): { value: MathValue; display: { text: string; latex?: string }; diagnostics: Diagnostic[]; steps?: Step[] } {
  const display = { text: res.result ?? '', latex: res.latex || undefined };

  if (!res.success || res.type === 'error') {
    return {
      value: { kind: 'error', code: DIAGNOSTIC_CODES.parse, message: res.error || res.result || '求值失败' },
      display,
      diagnostics: [
        diag(DIAGNOSTIC_CODES.parse, 'error', res.error || res.result || '求值失败', {
          hint: res.hint,
        }),
      ],
    };
  }

  switch (res.type) {
    case 'number': {
      const parsed = parseNumericText(String(res.result ?? ''));
      return {
        value: parsed ?? symbolic(String(res.result ?? ''), res.latex),
        display,
        diagnostics: [],
      };
    }
    case 'matrix': {
      const rows = Array.isArray(res.matrix) ? res.matrix : [];
      return { value: rowsToMatrix(rows), display, diagnostics: [] };
    }
    case 'plot':
    case 'polar': {
      const mode = res.plotType === 'polar' ? 'polar' : res.plotType === 'parametric' ? 'parametric' : 'cartesian';
      return {
        value: {
          kind: 'curve2d',
          mode,
          points: new Float64Array(0),
          count: 0,
          range: (res.plotRange ?? [-10, 10]) as [number, number],
          expression: res.plotExpression ?? input.input,
        },
        display,
        diagnostics: [
          diag('I_PLOT_SPEC', 'info', '结果是一条曲线定义；采样请调用 plot.sample2d。'),
        ],
      };
    }
    case 'symbolic':
    case 'equation':
    case 'assignment':
    default:
      return {
        value: symbolic(String(res.result ?? input.input), res.latex),
        display,
        diagnostics: [],
        steps: input.wantSteps ? stepsFromLegacy(res.steps) : undefined,
      };
  }
}

export const evaluateCapability: KernelCapability<EvaluateInput, MathValue> = {
  id: CAPABILITY_IDS.evaluate,
  version: '1',
  title: '通用求值',
  description:
    '对一个表达式求值，支持标量、矩阵、赋值、绘图定义、方程求解与微积分动词；返回统一 MathValue。',
  inputSchema: evaluateInputSchema,
  outputKinds: ['number', 'complex', 'matrix', 'symbolic', 'curve2d', 'error'],
  workerSafe: true,
  timeoutMs: 15000,
  examples: [
    { input: { input: '2 + 3 * 4' }, note: '标量' },
    { input: { input: 'det([1, 2; 3, 4])' }, note: '矩阵函数' },
    { input: { input: 'a = 3', scopeSnapshot: {} }, note: '赋值写入 scope' },
  ],
  async run(input: EvaluateInput, ctx: KernelContext): Promise<KernelResult<MathValue>> {
    const source = input.input.trim();
    if (!source) {
      return kernelFail({
        capability: evaluateCapability.id,
        diagnostics: [
          diag(DIAGNOSTIC_CODES.emptyInput, 'error', '表达式为空', {
            hint: '输入例如 `2 + 2`。',
          }),
        ],
      });
    }
    if (ctx.signal?.aborted) {
      return kernelFail({
        capability: evaluateCapability.id,
        aborted: true,
        diagnostics: [diag(DIAGNOSTIC_CODES.cancelled, 'info', '已取消')],
      });
    }

    const res = await legacyEvaluate(source, input.mode);
    const mapped = mapLegacyEval(res, input);
    const ok = mapped.value.kind !== 'error';

    if (!ok) {
      return kernelFail({
        capability: evaluateCapability.id,
        capabilityVersion: evaluateCapability.version,
        diagnostics: mapped.diagnostics,
        engine: ctx.engine,
      });
    }

    return kernelOk(mapped.value, {
      capability: evaluateCapability.id,
      capabilityVersion: evaluateCapability.version,
      display: { text: mapped.display.text || displayText(mapped.value), latex: mapped.display.latex },
      diagnostics: mapped.diagnostics,
      steps: mapped.steps,
      engine: ctx.engine,
    });
  },
};
