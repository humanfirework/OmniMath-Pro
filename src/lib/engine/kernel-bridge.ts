/**
 * OmniMath Pro — 内核桥接（P1 回滚开关）
 *
 * 目标：让调用方可以在「旧引擎」与「新内核」之间切换，而**不需要**
 * 改动现有调用点或测试：
 *
 *   - 开关关闭（默认）：直接走旧实现，行为与 P0 完全一致。
 *   - 开关打开：动态 import `@/kernel-client/client`，经 Worker 调用
 *     内核能力，再把结果适配回旧的 `EvalResult` / `PlotSample[]` 形状。
 *
 * 开关优先级：URL `?kernel=1|0` > localStorage `omnimath:kernel` >
 * 环境变量 `NEXT_PUBLIC_OMNIMATH_KERNEL` > 默认关闭。
 *
 * 为什么默认关闭：P1 只完成「内核可用 + 可切换」，UI 尚未迁移；
 * 默认打开会让未迁移的组件在 Worker 冷启动时多一次异步等待。
 */

import type { EvalResult, InputMode } from './types';
import { evaluateExpressionAsync } from './evaluator';
import { math, symbolicMath } from './mathInstance';
import { sampleFunction, type Plot2DType, type PlotSample } from '@/lib/plots/plot2d';
import type { KernelResult } from '@/kernel/result';
import { matrixToRows } from '@/kernel/values/convert';

const STORAGE_KEY = 'omnimath:kernel';
const URL_PARAM = 'kernel';

/** 开关来源，便于诊断面板显示「为什么现在是开/关」。 */
export type KernelFlagSource = 'url' | 'storage' | 'env' | 'default';

function readUrlFlag(): boolean | null {
  if (typeof window === 'undefined') return null;
  try {
    const value = new URLSearchParams(window.location.search).get(URL_PARAM);
    if (value === '1' || value === 'true') return true;
    if (value === '0' || value === 'false') return false;
  } catch {
    // ignore
  }
  return null;
}

function readStorageFlag(): boolean | null {
  if (typeof window === 'undefined') return null;
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (value === '1') return true;
    if (value === '0') return false;
  } catch {
    // ignore
  }
  return null;
}

function readEnvFlag(): boolean | null {
  const value = process.env.NEXT_PUBLIC_OMNIMATH_KERNEL;
  if (value === undefined || value === '') return null;
  return value === '1' || value === 'true';
}

export function kernelFlagSource(): KernelFlagSource {
  if (readUrlFlag() !== null) return 'url';
  if (readStorageFlag() !== null) return 'storage';
  if (readEnvFlag() !== null) return 'env';
  return 'default';
}

/** 当前是否启用新内核（每调用一次读取一次，便于热切换）。 */
export function isKernelEnabled(): boolean {
  return readUrlFlag() ?? readStorageFlag() ?? readEnvFlag() ?? false;
}

/** 持久化开关（浏览器环境）；传 null 清除覆盖。 */
export function setKernelEnabled(enabled: boolean | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (enabled === null) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Storage 不可用时静默（隐私模式 / file:// 限制）
  }
}

/* ================================================================== *
 * 结果适配：KernelResult → 旧的 EvalResult
 * ================================================================== */

function failureFromKernel(result: KernelResult): EvalResult {
  const first = result.diagnostics.find((d) => d.severity === 'error') ?? result.diagnostics[0];
  return {
    success: false,
    result: '',
    latex: '',
    type: 'error',
    error: first?.message ?? '计算失败',
    hint: first?.hint,
  };
}

/** 把内核统一结果翻译回旧 UI 认识的 EvalResult（字段级兼容）。 */
export function kernelResultToEvalResult(result: KernelResult): EvalResult {
  if (!result.ok || !result.value) return failureFromKernel(result);
  const value = result.value;
  const base = {
    success: true,
    result: result.display.text,
    latex: result.display.latex ?? '',
  };

  switch (value.kind) {
    case 'number':
      return { ...base, type: 'number' };
    case 'complex':
      return { ...base, type: 'number' };
    case 'bool':
      return { ...base, type: 'number' };
    case 'matrix':
      return {
        ...base,
        type: 'matrix',
        isMatrix: true,
        matrix: matrixToRows(value),
      };
    case 'curve2d':
      return {
        ...base,
        type: value.mode === 'polar' ? 'polar' : 'plot',
        plotExpression: value.expression,
        plotRange: value.range,
        plotType: value.mode,
      };
    case 'symbolic':
      return {
        ...base,
        result: value.source,
        latex: value.latex ?? base.latex,
        type: 'symbolic',
        steps: result.steps?.map((s) => s.latex),
      };
    case 'error':
      return failureFromKernel(result);
    default:
      return { ...base, type: 'symbolic' };
  }
}

/* ================================================================== *
 * 可切换入口（异步）
 * ================================================================== */

/** 求值（可切换）：关闭时等价于 `evaluateExpressionAsync`。 */
export async function evaluateExpressionViaKernel(
  rawInput: string,
  mode: InputMode = 'simple',
): Promise<EvalResult> {
  if (!isKernelEnabled()) return evaluateExpressionAsync(rawInput, mode);
  try {
    const { getKernelClient } = await import('@/kernel-client/client');
    const result = await getKernelClient().invoke('core.evaluate', { input: rawInput, mode });
    return kernelResultToEvalResult(result);
  } catch {
    // 内核链路异常必须可回滚：退回旧实现。
    return evaluateExpressionAsync(rawInput, mode);
  }
}

/** 符号化简（可切换）。 */
export async function simplifyViaKernel(input: string): Promise<{ text: string; latex: string }> {
  if (!isKernelEnabled()) {
    const node = symbolicMath.simplify(input);
    return { text: node.toString(), latex: node.toTex({ parenthesis: 'auto', implicit: 'hide' }) };
  }
  try {
    const { getKernelClient } = await import('@/kernel-client/client');
    const result = await getKernelClient().invoke('core.simplify', { input });
    if (result.ok && result.value?.kind === 'symbolic') {
      return {
        text: result.value.source,
        latex: result.value.latex ?? result.display.latex ?? '',
      };
    }
    throw new Error(result.diagnostics[0]?.message ?? '化简失败');
  } catch {
    const node = symbolicMath.simplify(input);
    return { text: node.toString(), latex: node.toTex({ parenthesis: 'auto', implicit: 'hide' }) };
  }
}

/** 2D 采样（可切换）：返回值与 `sampleFunction` 完全一致。 */
export async function sample2dViaKernel(
  expression: string,
  range: [number, number],
  mode: Plot2DType = 'cartesian',
  count = 800,
  extraScope?: Record<string, number>,
): Promise<PlotSample[]> {
  if (!isKernelEnabled()) return sampleFunction(expression, range, mode, count, { extraScope });
  try {
    const { getKernelClient } = await import('@/kernel-client/client');
    const result = await getKernelClient().invoke('plot.sample2d', {
      expression,
      range,
      mode,
      count,
      extraScope,
    });
    if (result.ok && result.value?.kind === 'curve2d') {
      const points = result.value.points;
      const samples: PlotSample[] = new Array(points.length / 2);
      for (let i = 0; i < samples.length; i++) {
        samples[i] = { x: points[i * 2], y: points[i * 2 + 1] };
      }
      return samples;
    }
    throw new Error(result.diagnostics[0]?.message ?? '采样失败');
  } catch {
    return sampleFunction(expression, range, mode, count, { extraScope });
  }
}

/** 行列式（可切换）。 */
export async function detViaKernel(matrix: number[][]): Promise<number> {
  if (!isKernelEnabled()) {
    const value = math.det(matrix);
    return typeof value === 'number' ? value : Number(value);
  }
  try {
    const { getKernelClient } = await import('@/kernel-client/client');
    const result = await getKernelClient().invoke('linalg.det', { matrix });
    if (result.ok && result.value?.kind === 'number') return result.value.value;
    throw new Error(result.diagnostics[0]?.message ?? '行列式计算失败');
  } catch {
    const value = math.det(matrix);
    return typeof value === 'number' ? value : Number(value);
  }
}
