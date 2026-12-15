/**
 * OmniMath Kernel Client — Worker 协议测试
 *
 * jsdom 没有 Worker，所以用 FakeWorker 验证线协议本身：
 * 请求/响应配对、进度转发、超时后发 cancel、AbortSignal 取消。
 * 另外验证「无 Worker 环境」会回退到同线程执行（真实能力）。
 */

import { describe, it, expect, vi } from 'vitest';
import { KernelClient } from '../client';
import type { WorkerRequest, WorkerResponse } from '@/kernel/worker/protocol';

interface FakeWorkerOptions {
  /** false = 永不回结果（用于超时测试）。 */
  autoRespond?: boolean;
  /** 回结果前的延迟（毫秒）。 */
  delayMs?: number;
  /** 是否先发一条 progress。 */
  progress?: boolean;
}

class FakeWorker {
  listeners = new Map<string, Set<(event: { data: WorkerResponse } | ErrorEvent) => void>>();
  posted: WorkerRequest[] = [];
  terminated = false;

  constructor(private readonly options: FakeWorkerOptions = {}) {
    setTimeout(() => this.emitMessage({ type: 'ready', capabilities: ['linalg.det'] }), 0);
  }

  addEventListener(type: string, listener: (event: never) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener as never);
  }

  removeEventListener(type: string, listener: (event: never) => void): void {
    this.listeners.get(type)?.delete(listener as never);
  }

  postMessage(message: WorkerRequest): void {
    this.posted.push(message);
    if (message.type !== 'invoke' || this.options.autoRespond === false) return;
    const respond = () => {
      if (this.terminated) return;
      if (this.options.progress) {
        this.emitMessage({
          type: 'progress',
          id: message.id,
          progress: { capability: message.capability, phase: 'work', done: 1, total: 2 },
        });
      }
      this.emitMessage({
        type: 'result',
        id: message.id,
        result: {
          ok: true,
          value: { kind: 'number', value: -2 },
          display: { text: '-2' },
          diagnostics: [],
          meta: { capability: message.capability, capabilityVersion: '1', durationMs: 1, engine: 'worker' },
        },
      });
    };
    setTimeout(respond, this.options.delayMs ?? 5);
  }

  terminate(): void {
    this.terminated = true;
  }

  private emitMessage(data: WorkerResponse): void {
    for (const listener of this.listeners.get('message') ?? []) {
      (listener as (event: { data: WorkerResponse }) => void)({ data });
    }
  }
}

describe('KernelClient（Worker 协议）', () => {
  it('通过 Worker 完成请求并转发进度', async () => {
    const worker = new FakeWorker({ progress: true });
    const client = new KernelClient({ workerFactory: () => worker as unknown as Worker });
    const progress: number[] = [];

    const result = await client.invoke(
      'linalg.det',
      { matrix: [[1, 2], [3, 4]] },
      { onProgress: (p) => progress.push(p.done) },
    );

    expect(result.ok).toBe(true);
    expect(result.meta.engine).toBe('worker');
    expect(progress).toEqual([1]);
    expect(client.getStatus()).toBe('ready');
    const invoke = worker.posted.find((m) => m.type === 'invoke');
    expect(invoke && invoke.type === 'invoke' ? invoke.capability : null).toBe('linalg.det');
    client.dispose();
  });

  it('Worker 不响应时按超时返回 E_TIMEOUT 并发送 cancel', async () => {
    const worker = new FakeWorker({ autoRespond: false });
    const client = new KernelClient({
      workerFactory: () => worker as unknown as Worker,
      timeoutMs: 30,
    });

    const result = await client.invoke('linalg.det', { matrix: [[1]] });

    expect(result.ok).toBe(false);
    expect(result.meta.timedOut).toBe(true);
    expect(result.diagnostics[0]?.code).toBe('E_TIMEOUT');
    expect(worker.posted.some((m) => m.type === 'cancel')).toBe(true);
    client.dispose();
  });

  it('AbortSignal 取消会立即返回 aborted 结果', async () => {
    const worker = new FakeWorker({ delayMs: 500 });
    const client = new KernelClient({ workerFactory: () => worker as unknown as Worker });
    const controller = new AbortController();

    const pending = client.invoke('linalg.det', { matrix: [[1]] }, { signal: controller.signal });
    setTimeout(() => controller.abort(), 10);
    const result = await pending;

    expect(result.ok).toBe(false);
    expect(result.meta.aborted).toBe(true);
    expect(worker.posted.some((m) => m.type === 'cancel')).toBe(true);
    client.dispose();
  });

  it('无 Worker 环境自动回退同线程，真实执行能力', async () => {
    const client = new KernelClient();
    const result = await client.invoke('linalg.det', { matrix: [[1, 2], [3, 4]] });

    expect(result.ok).toBe(true);
    expect(result.meta.engine).toBe('thread');
    expect(result.value?.kind).toBe('number');
    if (result.value?.kind === 'number') expect(result.value.value).toBe(-2);
    expect(client.getStatus()).toBe('thread-fallback');
    client.dispose();
  });

  it('preferWorker=false 时不创建 Worker', async () => {
    const factory = vi.fn(() => new FakeWorker() as unknown as Worker);
    const client = new KernelClient({ preferWorker: false, workerFactory: factory });
    const result = await client.invoke('linalg.det', { matrix: [[2]] });

    expect(result.ok).toBe(true);
    expect(factory).not.toHaveBeenCalled();
    client.dispose();
  });
});
