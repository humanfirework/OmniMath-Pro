/**
 * OmniMath Kernel — 能力集合
 *
 * `createKernelRegistry()` 每次都返回一个全新注册表（测试隔离），
 * `capabilities` 是进程内单例（Worker / 主线程回退共用）。
 */

import { KernelRegistry } from './registry';
import { evaluateCapability } from './core/evaluate';
import { simplifyCapability } from './core/simplify';
import { sample2dCapability } from './plot/sample2d';
import { detCapability } from './linalg/det';
import type { KernelResult } from '../result';

export const ALL_CAPABILITIES = [
  evaluateCapability,
  simplifyCapability,
  sample2dCapability,
  detCapability,
];

export function createKernelRegistry(): KernelRegistry {
  return new KernelRegistry(ALL_CAPABILITIES);
}

/** 进程内默认注册表（含全部 P1 能力）。 */
export const capabilities = createKernelRegistry();

/**
 * 同线程调用入口（Worker 不可用时的回退路径）。
 * 注意：调用方必须动态 import 本模块，避免 mathjs 进入首屏静态包体。
 */
export function invokeInThread(
  id: string,
  input: unknown,
  options: Parameters<KernelRegistry['invoke']>[2] = {},
): Promise<KernelResult> {
  return capabilities.invoke(id, input, { ...options, engine: 'thread' });
}

export { KernelRegistry, registry } from './registry';
export type {
  CapabilityInfo,
  KernelCapability,
  KernelContext,
  KernelProgress,
  SemanticProfile,
  CapabilityId,
} from './types';
export { CAPABILITY_IDS, DEFAULT_PROFILE, step } from './types';
export { evaluateCapability, evaluateInputSchema, type EvaluateInput } from './core/evaluate';
export { simplifyCapability, simplifyInputSchema, type SimplifyInput } from './core/simplify';
export { sample2dCapability, sample2dInputSchema, type Sample2DInput } from './plot/sample2d';
export { detCapability, detInputSchema, type DetInput } from './linalg/det';
