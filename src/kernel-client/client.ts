/**
 * OmniMath Kernel — Worker 客户端
 *
 * 职责：
 *   1. 懒创建 Worker（首屏不付 mathjs 代价）。
 *   2. 请求/响应配对、超时、取消、进度转发。
 *   3. Worker 不可用或崩溃时，**动态** import 能力实现并回退到同线程执行。
 *      动态 import 保证 mathjs 只在真正需要时才加载，绝不进首屏静态包。
 */

import type { KernelResult } from '@/kernel/result';
import type { KernelProgress } from '@/kernel/capabilities/types';
import { nextRequestId, type WorkerRequest, type WorkerResponse } from '@/kernel/worker/protocol';

export type KernelClientStatus =
  | 'idle'
  | 'starting'
  | 'ready'
  | 'thread-fallback'
  | 'failed';

export interface KernelClientOptions {
  /** 单次调用默认超时（毫秒）。 */
  timeoutMs?: number;
  /** 是否优先使用 Worker（默认 true；设为 false 直接走同线程，便于排查）。 */
  preferWorker?: boolean;
  /** 测试注入：自定义 Worker 工厂。 */
  workerFactory?: () => Worker;
  /** Worker ready 等待上限（毫秒）。 */
  readyTimeoutMs?: number;
}

export interface KernelInvokeOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: KernelProgress) => void;
  scope?: Record<string, unknown>;
}

interface PendingRequest {
  id: string;
  capability: string;
  input: unknown;
  options: KernelInvokeOptions;
  resolve: (result: KernelResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
  detachAbort?: () => void;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_READY_TIMEOUT_MS = 5_000;

/** 构造取消 / 超时信封（与注册表的返回结构保持一致）。 */
function failureResult(
  capability: string,
  code: string,
  message: string,
  extra: { aborted?: boolean; timedOut?: boolean } = {},
): KernelResult {
  return {
    ok: false,
    value: { kind: 'error', code, message },
    display: { text: message },
    diagnostics: [{ code, severity: extra.aborted ? 'info' : 'error', message }],
    meta: {
      capability,
      capabilityVersion: '1',
      durationMs: 0,
      engine: 'unknown',
      aborted: extra.aborted,
      timedOut: extra.timedOut,
    },
  };
}

export class KernelClient {
  private worker: Worker | null = null;
  private workerUnavailable = false;
  private status: KernelClientStatus = 'idle';
  private readonly pending = new Map<string, PendingRequest>();
  private readonly describePending = new Map<string, (text: string) => void>();
  private readonly statusListeners = new Set<(status: KernelClientStatus) => void>();
  private readyPromise: Promise<void> | null = null;

  constructor(private readonly options: KernelClientOptions = {}) {}

  getStatus(): KernelClientStatus {
    return this.status;
  }

  subscribeStatus(listener: (status: KernelClientStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private setStatus(status: KernelClientStatus): void {
    if (this.status === status) return;
    this.status = status;
    for (const listener of this.statusListeners) {
      try {
        listener(status);
      } catch {
        // 监听器异常不影响内核
      }
    }
  }

  /** 预热：提前建 Worker 并等 ready（失败静默，真正调用时再回退）。 */
  prewarm(): void {
    void this.ensureWorker().catch(() => undefined);
  }

  /** 主动取消一个正在执行的请求。 */
  cancel(requestId: string): void {
    const entry = this.pending.get(requestId);
    if (!entry) return;
    this.post({ type: 'cancel', id: requestId });
    this.settle(entry, failureResult(entry.capability, 'E_CANCELLED', '请求已取消', { aborted: true }));
  }

  async invoke(
    capability: string,
    input: unknown,
    options: KernelInvokeOptions = {},
  ): Promise<KernelResult> {
    if (this.workerUnavailable || this.options.preferWorker === false) {
      return this.invokeInThread(capability, input, options);
    }

    try {
      await this.ensureWorker();
      return await this.invokeOnWorker(capability, input, options);
    } catch (error) {
      // 传输层失败（worker 创建失败 / 崩溃）：本次直接回退同线程。
      if (options.signal?.aborted) {
        return failureResult(capability, 'E_CANCELLED', '请求已取消', { aborted: true });
      }
      this.workerUnavailable = true;
      this.setStatus('thread-fallback');
      void error;
      return this.invokeInThread(capability, input, options);
    }
  }

  /** 能力自省（给 AI / 调试面板）。 */
  async describe(): Promise<string> {
    if (this.workerUnavailable) {
      const module = await import('../kernel/capabilities');
      return module.capabilities.describeForAI();
    }
    try {
      await this.ensureWorker();
      const id = nextRequestId('describe');
      const text = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.describePending.delete(id);
          reject(new Error('describe timed out'));
        }, this.options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS);
        this.describePending.set(id, (value) => {
          clearTimeout(timer);
          resolve(value);
        });
        this.post({ type: 'describe', id });
      });
      return text;
    } catch {
      const module = await import('../kernel/capabilities');
      return module.capabilities.describeForAI();
    }
  }

  /** 释放 Worker（测试 / 卸载时调用）。 */
  dispose(): void {
    for (const entry of this.pending.values()) {
      this.settle(entry, failureResult(entry.capability, 'E_CANCELLED', '客户端已释放', { aborted: true }));
    }
    this.pending.clear();
    this.describePending.clear();
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
    this.readyPromise = null;
    this.setStatus('idle');
  }

  /* ── 内部实现 ─────────────────────────────────────────────── */

  private post(message: WorkerRequest): void {
    this.worker?.postMessage(message);
  }

  private ensureWorker(): Promise<void> {
    if (this.worker && this.readyPromise) return this.readyPromise;
    if (!this.options.workerFactory && typeof Worker === 'undefined') {
      this.workerUnavailable = true;
      this.setStatus('thread-fallback');
      return Promise.reject(new Error('Worker unavailable in this environment'));
    }

    this.setStatus('starting');
    const readyTimeout = this.options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;

    this.readyPromise = new Promise<void>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = this.options.workerFactory
          ? this.options.workerFactory()
          : // 注意：不要传 `type: 'module'`。Next/webpack 产出的是 classic
            // worker（入口内部用 importScripts 加载共享 chunk），按 module
            // 方式启动会直接抛「Module scripts don't support importScripts」。
            new Worker(new URL('../kernel/worker/math.worker.ts', import.meta.url), {
              name: 'omnimath-kernel',
            });
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }

      let ready = false;

      const timer = setTimeout(() => {
        if (!ready) reject(new Error('kernel worker ready timeout'));
      }, readyTimeout);

      const cleanup = () => {
        clearTimeout(timer);
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
      };

      // 注意：ready 之后**不能**移除 message 监听，否则后续 result /
      // progress 消息会全部丢失（P1 首个实现就踩过这个坑）。
      const onMessage = (event: MessageEvent<WorkerResponse>) => {
        const data = event.data;
        if (!data || typeof data !== 'object') return;
        if (!ready) {
          if (data.type !== 'ready') return;
          ready = true;
          clearTimeout(timer);
          this.worker = worker;
          this.setStatus('ready');
          resolve();
          return;
        }
        this.handleMessage(data);
      };

      const onError = (event: ErrorEvent) => {
        cleanup();
        if (!ready) reject(new Error(event.message || 'kernel worker error'));
        else this.workerUnavailable = true;
      };

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
    });

    // 失败后允许下一次调用重新尝试（或直接回退，由 invoke 决定）。
    this.readyPromise.catch(() => {
      if (this.worker) {
        try {
          this.worker.terminate();
        } catch {
          // ignore
        }
      }
      this.worker = null;
      this.readyPromise = null;
      this.setStatus('failed');
    });

    return this.readyPromise;
  }

  private handleMessage(data: WorkerResponse): void {
    switch (data.type) {
      case 'result': {
        const entry = this.pending.get(data.id);
        if (entry) this.settle(entry, data.result);
        break;
      }
      case 'progress': {
        const entry = this.pending.get(data.id);
        try {
          entry?.options.onProgress?.(data.progress);
        } catch {
          // 进度回调异常不影响结果
        }
        break;
      }
      case 'pong':
        break;
      case 'described': {
        const resolve = this.describePending.get(data.id);
        this.describePending.delete(data.id);
        resolve?.(data.text);
        break;
      }
      case 'fatal': {
        const entry = this.pending.get(data.id);
        if (entry) {
          this.settle(
            entry,
            failureResult(entry.capability, data.diagnostic.code, data.diagnostic.message),
          );
        }
        break;
      }
      default:
        break;
    }
  }

  private invokeOnWorker(
    capability: string,
    input: unknown,
    options: KernelInvokeOptions,
  ): Promise<KernelResult> {
    const id = nextRequestId(capability.replace(/\./g, '-'));
    const timeoutMs = options.timeoutMs ?? this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    return new Promise<KernelResult>((resolve, reject) => {
      const entry: PendingRequest = {
        id,
        capability,
        input,
        options,
        resolve,
        reject,
        timer: null,
      };

      entry.timer = setTimeout(() => {
        this.post({ type: 'cancel', id });
        this.settle(
          entry,
          failureResult(capability, 'E_TIMEOUT', `能力 ${capability} 超过 ${timeoutMs}ms 未完成`, {
            timedOut: true,
          }),
        );
      }, timeoutMs);

      this.pending.set(id, entry);

      if (options.signal) {
        const onAbort = () => this.cancel(id);
        if (options.signal.aborted) {
          this.cancel(id);
          return;
        }
        options.signal.addEventListener('abort', onAbort, { once: true });
        entry.detachAbort = () => options.signal?.removeEventListener('abort', onAbort);
      }

      this.post({
        type: 'invoke',
        id,
        capability,
        input,
        timeoutMs,
        scope: options.scope,
      });
    });
  }

  private settle(entry: PendingRequest, result: KernelResult): void {
    if (entry.timer) clearTimeout(entry.timer);
    entry.detachAbort?.();
    this.pending.delete(entry.id);
    entry.resolve(result);
  }

  private async invokeInThread(
    capability: string,
    input: unknown,
    options: KernelInvokeOptions,
  ): Promise<KernelResult> {
    let module: typeof import('../kernel/capabilities');
    try {
      module = await import('../kernel/capabilities');
    } catch (error) {
      return failureResult(
        capability,
        'E_INTERNAL',
        `内核回退加载失败：${(error as Error).message}`,
      );
    }
    this.setStatus('thread-fallback');
    return module.capabilities.invoke(capability, input, {
      signal: options.signal,
      timeoutMs: options.timeoutMs,
      onProgress: options.onProgress,
      scope: options.scope ?? {},
      engine: 'thread',
    });
  }
}

let shared: KernelClient | null = null;

/** 进程内共享客户端（组件可用 `useKernel()` 获取）。 */
export function getKernelClient(): KernelClient {
  if (!shared) shared = new KernelClient();
  return shared;
}

/** 测试用：重置共享客户端。 */
export function resetKernelClient(): void {
  shared?.dispose();
  shared = null;
}
