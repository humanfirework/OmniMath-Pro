'use client';

/**
 * OmniMath Kernel — React 绑定
 *
 * 只是薄封装：组件拿到共享客户端 / 调用状态，不直接接触 Worker 协议。
 * 内核本身与 React 无关，这里不写任何数学逻辑。
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { KernelResult } from '@/kernel/result';
import type { KernelProgress } from '@/kernel/capabilities/types';
import { getKernelClient, type KernelClient, type KernelClientStatus } from './client';

export interface KernelClientOptions {
  timeoutMs?: number;
  preferWorker?: boolean;
}

/** 取共享内核客户端（首屏不会创建 Worker，调用时才懒启动）。 */
export function useKernel(): KernelClient {
  return useMemo(() => getKernelClient(), []);
}

/** 订阅客户端状态（idle / starting / ready / thread-fallback / failed）。 */
export function useKernelStatus(): KernelClientStatus {
  const client = useKernel();
  return useSyncExternalStore(
    (listener) => client.subscribeStatus(listener),
    () => client.getStatus(),
    () => 'idle' as KernelClientStatus,
  );
}

export interface UseCapabilityState<R extends KernelResult = KernelResult> {
  status: 'idle' | 'running' | 'done' | 'error';
  result: R | null;
  progress: KernelProgress | null;
  error: string | null;
}

export interface UseCapabilityRunOptions {
  timeoutMs?: number;
  scope?: Record<string, unknown>;
}

/**
 * 以声明式方式调用一个内核能力：
 *
 *   const { run, result, status } = useCapability<EvaluateInput>('core.evaluate');
 *   await run({ input: 'sin(x)' });
 *
 * 组件卸载会自动取消进行中的调用。
 */
export function useCapability<I, R extends KernelResult = KernelResult>(capability: string) {
  const client = useKernel();
  const [state, setState] = useState<UseCapabilityState<R>>({
    status: 'idle',
    result: null,
    progress: null,
    error: null,
  });
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const run = useCallback(
    async (input: I, options: UseCapabilityRunOptions = {}): Promise<R> => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setState({ status: 'running', result: null, progress: null, error: null });

      const result = (await client.invoke(capability, input, {
        timeoutMs: options.timeoutMs,
        scope: options.scope,
        signal: controller.signal,
        onProgress: (progress) => setState((prev) => ({ ...prev, progress })),
      })) as R;

      if (abortRef.current === controller) abortRef.current = null;
      setState({
        status: result.ok ? 'done' : 'error',
        result,
        progress: null,
        error: result.ok ? null : result.diagnostics[0]?.message ?? '计算失败',
      });
      return result;
    },
    [capability, client],
  );

  const cancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  return { ...state, run, cancel };
}
