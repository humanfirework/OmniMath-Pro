/**
 * OmniMath Kernel — 注册表契约测试
 *
 * 覆盖「能力契约」本身：输入校验、未知能力、超时、取消、进度、自省。
 * 这些是所有能力共享的行为，比单个数学函数的正确性更早失效。
 */

import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { KernelRegistry } from '../capabilities/registry';
import { CAPABILITY_IDS, type KernelCapability } from '../capabilities/types';
import { kernelOk } from '../result';

const slowCapability: KernelCapability<{ ms: number }> = {
  id: 'test.slow',
  version: '1',
  title: '慢能力',
  description: '用于超时/取消测试',
  inputSchema: z.object({ ms: z.number().default(10_000) }),
  outputKinds: ['number'],
  workerSafe: true,
  timeoutMs: 5_000,
  examples: [],
  run: ({ ms }) =>
    new Promise((resolve) =>
      setTimeout(() => resolve(kernelOk({ kind: 'number', value: ms }, { capability: 'test.slow' })), ms),
    ),
};

const progressCapability: KernelCapability<{ steps: number }> = {
  id: 'test.progress',
  version: '1',
  title: '进度能力',
  description: '用于进度转发测试',
  inputSchema: z.object({ steps: z.number().min(1).default(3) }),
  outputKinds: ['number'],
  workerSafe: true,
  timeoutMs: 5_000,
  examples: [],
  run: ({ steps }, ctx) => {
    for (let i = 1; i <= steps; i++) {
      ctx.onProgress?.({ capability: 'test.progress', phase: 'work', done: i, total: steps });
    }
    return kernelOk({ kind: 'number', value: steps }, { capability: 'test.progress' });
  },
};

function makeRegistry() {
  return new KernelRegistry([slowCapability, progressCapability]);
}

describe('KernelRegistry', () => {
  it('拒绝未知能力并给出可用清单', async () => {
    const registry = makeRegistry();
    const result = await registry.invoke('nope.nothing', {});
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0]?.code).toBe('E_UNSUPPORTED');
    expect(result.diagnostics[0]?.hint).toContain('test.slow');
  });

  it('输入不符合 zod 契约时返回 E_INVALID_INPUT', async () => {
    const registry = makeRegistry();
    const result = await registry.invoke('test.slow', { ms: 'not-a-number' });
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0]?.code).toBe('E_INVALID_INPUT');
  });

  it('超时返回 timedOut 标记而不是抛异常', async () => {
    const registry = makeRegistry();
    const result = await registry.invoke('test.slow', { ms: 10_000 }, { timeoutMs: 40 });
    expect(result.ok).toBe(false);
    expect(result.meta.timedOut).toBe(true);
    expect(result.diagnostics[0]?.code).toBe('E_TIMEOUT');
  });

  it('外部 AbortSignal 取消返回 aborted 标记', async () => {
    const registry = makeRegistry();
    const controller = new AbortController();
    controller.abort();
    const result = await registry.invoke('test.slow', { ms: 10_000 }, { signal: controller.signal });
    expect(result.ok).toBe(false);
    expect(result.meta.aborted).toBe(true);
  });

  it('进度回调按序转发', async () => {
    const registry = makeRegistry();
    const events: number[] = [];
    const result = await registry.invoke(
      'test.progress',
      { steps: 3 },
      { onProgress: (progress) => events.push(progress.done) },
    );
    expect(result.ok).toBe(true);
    expect(events).toEqual([1, 2, 3]);
  });

  it('describeForAI 包含全部能力 id 与输入 schema', () => {
    const registry = makeRegistry();
    const text = registry.describeForAI();
    expect(text).toContain('test.slow');
    expect(text).toContain('input:');
  });

  it('重复注册同一能力会立刻失败（防止静默覆盖）', () => {
    const registry = makeRegistry();
    expect(() => registry.register(slowCapability)).toThrow(/already registered/);
  });

  it('内置能力全部可以通过注册表调用', async () => {
    const registry = new KernelRegistry([
      // 内置能力通过单例导入，避免测试里重复构造依赖链
      ...(await import('../capabilities')).ALL_CAPABILITIES,
    ]);
    const ids = registry.list().map((info) => info.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        CAPABILITY_IDS.evaluate,
        CAPABILITY_IDS.simplify,
        CAPABILITY_IDS.sample2d,
        CAPABILITY_IDS.det,
      ]),
    );
  });
});
