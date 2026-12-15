/**
 * OmniMath Kernel — Worker 线协议
 *
 * 极简 JSON 消息：请求 / 响应严格成对（`id` 关联），进度是单向推送。
 * 值全部是可结构化克隆的普通对象 + TypedArray，不需要额外序列化。
 */

import type { KernelResult } from '../result';
import type { KernelProgress } from '../capabilities/types';
import type { Diagnostic } from '../diagnostics';

export type WorkerRequest =
  | { type: 'invoke'; id: string; capability: string; input: unknown; timeoutMs?: number; scope?: Record<string, unknown> }
  | { type: 'cancel'; id: string }
  | { type: 'ping'; id: string }
  | { type: 'describe'; id: string }
  | { type: 'reset' };

export type WorkerResponse =
  | { type: 'ready'; capabilities: string[] }
  | { type: 'result'; id: string; result: KernelResult }
  | { type: 'progress'; id: string; progress: KernelProgress }
  | { type: 'pong'; id: string }
  | { type: 'described'; id: string; text: string }
  | { type: 'fatal'; id: string; diagnostic: Diagnostic };

let seq = 0;

/** 生成请求 id（Worker 内不需要跨进程唯一，只需进程内单调）。 */
export function nextRequestId(prefix = 'req'): string {
  seq = (seq + 1) % Number.MAX_SAFE_INTEGER;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}`;
}

export function isWorkerResponse(value: unknown): value is WorkerResponse {
  return !!value && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string';
}
