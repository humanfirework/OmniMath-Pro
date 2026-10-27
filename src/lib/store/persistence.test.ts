/**
 * 持久化写入器 —— 防抖上限、退出落盘、失败必报。
 *
 * 这三件事对应此前 `catch { /* ignore quota errors *\/ }` + 纯 trailing 防抖
 * 造成的两类真实故障：「越用越卡且随时可能崩掉丢数据」与「存储满之后静默不保存」。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createSaver,
  createWriter,
  flushAllPersisted,
  installPersistenceGuards,
  setPersistenceFailureHandler,
  type PersistFailure,
} from './persistence';

/** 记录每次写入的假 sink。 */
function sink() {
  const writes: string[] = [];
  return {
    writes,
    write: (p: string) => {
      writes.push(p);
    },
  };
}

const DEBOUNCE = 400;
const MAX_WAIT = 2000;

function makeSaver(over: Partial<Parameters<typeof createSaver>[0]> = {}) {
  const s = sink();
  const saver = createSaver({
    key: 'test-key',
    serialize: () => 'PAYLOAD',
    write: s.write,
    debounceMs: DEBOUNCE,
    maxWaitMs: MAX_WAIT,
    ...over,
  });
  return { saver, writes: s.writes };
}

describe('createSaver 的调度语义', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    setPersistenceFailureHandler(null);
  });

  it('静止 debounceMs 后才落盘，且多次变更合并成一次写入', () => {
    const { saver, writes } = makeSaver();
    saver.schedule();
    saver.schedule();
    saver.schedule();
    vi.advanceTimersByTime(DEBOUNCE - 1);
    expect(writes).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(writes).toEqual(['PAYLOAD']);
    saver.dispose();
  });

  it('连续不停变更时，最迟 maxWaitMs 必须落一次（纯防抖会永远不写）', () => {
    const { saver, writes } = makeSaver();
    // 每 100ms 变更一次，持续 5s —— 每次都在 debounce 窗口内，纯防抖将永不落盘。
    for (let i = 0; i < 50; i++) {
      vi.advanceTimersByTime(100);
      saver.schedule();
    }
    expect(writes.length).toBeGreaterThanOrEqual(2);
    // 且写入间隔不应超过 maxWait + 一个变更步长
    expect(writes.length).toBeLessThanOrEqual(Math.ceil(5000 / MAX_WAIT) + 1);
    saver.dispose();
  });

  it('flush 立即落盘并清空待写状态；没有待写内容时 flush 不产生写入', () => {
    const { saver, writes } = makeSaver();
    saver.flush();
    expect(writes).toHaveLength(0); // 没改动就不该白写一次

    saver.schedule();
    expect(saver.hasPending()).toBe(true);
    saver.flush();
    expect(writes).toEqual(['PAYLOAD']);
    expect(saver.hasPending()).toBe(false);

    saver.flush();
    expect(writes).toHaveLength(1); // 第二次 flush 是空的
    saver.dispose();
  });

  it('flush 之后再有变更会重新调度，不会失活', () => {
    const { saver, writes } = makeSaver();
    saver.schedule();
    saver.flush();
    saver.schedule();
    vi.advanceTimersByTime(DEBOUNCE);
    expect(writes).toHaveLength(2);
    saver.dispose();
  });
});

describe('退出/切后台落盘守卫', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('pagehide 触发待写内容同步落盘', () => {
    const { saver, writes } = makeSaver();
    saver.schedule(); // schedule 内部会装守卫
    window.dispatchEvent(new Event('pagehide'));
    expect(writes).toEqual(['PAYLOAD']);
    saver.dispose();
  });

  it('visibilitychange → hidden 落盘；回到 visible 不落盘也不报错', () => {
    const { saver, writes } = makeSaver();
    installPersistenceGuards();
    saver.schedule();
    document.dispatchEvent(new Event('visibilitychange')); // jsdom 下仍是 visible
    expect(writes).toHaveLength(0);
    flushAllPersisted();
    expect(writes).toEqual(['PAYLOAD']);
    saver.dispose();
  });

  it('flushAllPersisted 里一个 store 抛错不能阻止其它 store 落盘', () => {
    const a = makeSaver();
    const reported: PersistFailure[] = [];
    const boom = createSaver({
      key: 'boom',
      serialize: () => 'X',
      debounceMs: DEBOUNCE,
      maxWaitMs: MAX_WAIT,
      write: () => {
        throw new Error('disk gone');
      },
    });
    setPersistenceFailureHandler((f) => reported.push(f));
    // a 先注册、boom 后注册；反过来也要求成立，所以两个都排进去再统一 flush。
    a.saver.schedule();
    boom.schedule();
    expect(() => flushAllPersisted()).not.toThrow();
    expect(a.writes).toEqual(['PAYLOAD']);
    expect(reported.map((f) => f.key)).toEqual(['boom']);
    a.saver.dispose();
    boom.dispose();
  });
});

describe('写入失败必须上报，不得静默', () => {
  afterEach(() => setPersistenceFailureHandler(null));

  it('QuotaExceededError → reason=quota，并带上体积', () => {
    const seen: PersistFailure[] = [];
    setPersistenceFailureHandler((f) => seen.push(f));
    const saver = createSaver({
      key: 'omnimath-pro-v2',
      serialize: () => 'Z'.repeat(1234),
      write: () => {
        throw new DOMException('quota', 'QuotaExceededError');
      },
    });
    saver.schedule();
    saver.flush();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.reason).toBe('quota');
    expect(seen[0]!.key).toBe('omnimath-pro-v2');
    expect(seen[0]!.bytes).toBe(1234);
    saver.dispose();
  });

  it('其它异常 → reason=unavailable', () => {
    const seen: string[] = [];
    setPersistenceFailureHandler((f) => seen.push(f.reason));
    const saver = createSaver({
      key: 'k',
      serialize: () => 'x',
      write: () => {
        throw new Error('localStorage disabled');
      },
    });
    saver.schedule();
    saver.flush();
    expect(seen).toEqual(['unavailable']);
    saver.dispose();
  });

  it('serialize 抛错时不写入、也不误报写入失败', () => {
    const writes: string[] = [];
    const reasons: string[] = [];
    setPersistenceFailureHandler((f) => reasons.push(f.reason));
    const saver = createSaver({
      key: 'k',
      serialize: () => {
        throw new Error('circular state');
      },
      write: (p) => writes.push(p),
    });
    saver.schedule();
    expect(() => saver.flush()).not.toThrow();
    expect(writes).toHaveLength(0);
    expect(reasons).toHaveLength(0);
    saver.dispose();
  });
});

/** 等微任务队列排空（异步后端的 reject 回调要跑一轮）。 */
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('createWriter：异步后端（IndexedDB）', () => {
  afterEach(() => setPersistenceFailureHandler(null));

  it('write 返回 reject 的 Promise 时同样上报，体积按 JSON 长度估算', async () => {
    const seen: PersistFailure[] = [];
    setPersistenceFailureHandler((f) => seen.push(f));
    const payload = { nodes: { a: 1 }, openTabs: ['a'] };
    const saver = createWriter<typeof payload>({
      key: 'file-tree-v1',
      serialize: () => payload,
      write: () => Promise.reject(new DOMException('quota', 'QuotaExceededError')),
    });
    saver.schedule();
    saver.flush();
    await settled();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.reason).toBe('quota');
    expect(seen[0]!.bytes).toBe(JSON.stringify(payload).length);
    saver.dispose();
  });

  it('异步写入成功时不上报', async () => {
    const reasons: string[] = [];
    setPersistenceFailureHandler((f) => reasons.push(f.reason));
    const written: unknown[] = [];
    const saver = createWriter<object>({
      key: 'k',
      serialize: () => ({ ok: true }),
      write: (p) => {
        written.push(p);
        return Promise.resolve();
      },
    });
    saver.schedule();
    saver.flush();
    await settled();
    expect(written).toEqual([{ ok: true }]);
    expect(reasons).toHaveLength(0);
    saver.dispose();
  });

  it('write 同步抛错也走同一条上报路径', () => {
    const seen: PersistFailure[] = [];
    setPersistenceFailureHandler((f) => seen.push(f));
    const saver = createWriter<string>({
      key: 'k2',
      serialize: () => 'abcde',
      write: () => {
        throw new Error('boom');
      },
    });
    saver.schedule();
    saver.flush();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.reason).toBe('unavailable');
    expect(seen[0]!.bytes).toBe(5);
    saver.dispose();
  });
});
