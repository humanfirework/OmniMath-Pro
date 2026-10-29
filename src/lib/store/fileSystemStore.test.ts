/**
 * Unit tests for the multi-tab editing logic in fileSystemStore.
 *
 * Covered:
 *   - openFile: append / reactivate / ignore non-files
 *   - closeTab: neighbor activation, empty state, no-op for unknown ids
 *   - createFile / setActiveFile / deleteNode keeping tabs in sync
 *   - closeTabPure / sanitizeRestoredTabs (restore filtering of invalid
 *     ids, legacy migration) as pure functions
 *   - 落盘纪律：读失败不得覆盖磁盘、写失败必须上报、防抖/上限/关窗落盘
 *
 * IndexedDB is unavailable under jsdom, so the persistence cases inject a
 * fake backend through `setFsIdbBackendForTests` (the real idbGet/idbSet now
 * propagate errors instead of swallowing them).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  useFileSystemStore,
  closeTabPure,
  sanitizeRestoredTabs,
  setFsIdbBackendForTests,
  findFirstFileId,
  type FileNode,
  type FsIdbBackend,
} from './fileSystemStore';
import {
  flushAllPersisted,
  setPersistenceFailureHandler,
  type PersistFailure,
} from './persistence';
import type { Document } from '@/lib/model/document';
import { useWorkbenchStore } from './workbench';

/* ─── Helpers ──────────────────────────────────────────────────── */

function makeFile(id: string, parentId: string | null = null): FileNode {
  return {
    id,
    name: `${id}.omni`,
    type: 'file',
    parentId,
    createdAt: 0,
    updatedAt: 0,
  };
}

function makeFolder(id: string, parentId: string | null = null): FileNode {
  return {
    id,
    name: id,
    type: 'folder',
    parentId,
    createdAt: 0,
    updatedAt: 0,
  };
}

/** Reset the store and seed it with the given nodes (+ 空正文文档). */
function seed(...nodes: FileNode[]) {
  const map: Record<string, FileNode> = {};
  const docs: Record<string, Document> = {};
  for (const n of nodes) {
    map[n.id] = n;
    if (n.type === 'file') {
      docs[n.id] = { id: n.id, text: '', language: 'simple', revision: 1, updatedAt: 0, origin: 'user' };
    }
  }
  useFileSystemStore.setState({
    nodes: map,
    docs,
    openTabs: [],
    activeTabId: null,
    activeFileId: null,
    loaded: true,
  });
}

const store = () => useFileSystemStore.getState();

/* 全文件统一的隔离：
 *   - 后端换成假实现 —— jsdom 里没有 IndexedDB，真后端会 reject 并污染 console；
 *   - 定时器全部 fake —— 落盘动作不推进就不发生，afterEach 撤掉即等于丢弃待写
 *     内容。否则前一用例留下的 400ms 定时器会在后面的用例里随机写一笔。 */
beforeEach(() => {
  setFsIdbBackendForTests({
    get: async () => null,
    set: async () => {},
    putDocs: async () => {},
    getAllDocs: async () => [],
  });
  vi.useFakeTimers();
});
afterEach(() => {
  // 排空模块级待写状态：saver 是模块单例，脏标记不带进下一个用例的话，
  // 下个用例里一次 flushAllPersisted() 就会多写一笔，看起来像实现的 bug。
  flushAllPersisted();
  vi.useRealTimers();
  setFsIdbBackendForTests(null);
});

/* ─── openFile ─────────────────────────────────────────────────── */

describe('openFile', () => {
  beforeEach(() => seed());

  it('appends a new tab and activates it', () => {
    seed(makeFile('a'), makeFile('b'));
    store().openFile('a');
    expect(store().openTabs).toEqual(['a']);
    expect(store().activeTabId).toBe('a');
    expect(store().activeFileId).toBe('a');

    store().openFile('b');
    expect(store().openTabs).toEqual(['a', 'b']);
    expect(store().activeTabId).toBe('b');
    expect(store().activeFileId).toBe('b');
  });

  it('reactivates an already-open tab without duplicating it', () => {
    seed(makeFile('a'), makeFile('b'));
    store().openFile('a');
    store().openFile('b');
    store().openFile('a');
    expect(store().openTabs).toEqual(['a', 'b']);
    expect(store().activeTabId).toBe('a');
  });

  it('ignores folders and unknown ids', () => {
    seed(makeFile('a'), makeFolder('dir'));
    store().openFile('dir');
    store().openFile('ghost');
    expect(store().openTabs).toEqual([]);
    expect(store().activeTabId).toBeNull();
    expect(store().activeFileId).toBeNull();
  });
});

/* ─── closeTab ─────────────────────────────────────────────────── */

describe('closeTab', () => {
  beforeEach(() => seed());

  it('activates the right neighbor when the active tab closes', () => {
    seed(makeFile('a'), makeFile('b'), makeFile('c'));
    store().openFile('a');
    store().openFile('b');
    store().openFile('c');
    store().openFile('b'); // activate middle tab
    store().closeTab('b');
    expect(store().openTabs).toEqual(['a', 'c']);
    expect(store().activeTabId).toBe('c');
    expect(store().activeFileId).toBe('c');
  });

  it('activates the left neighbor when the rightmost active tab closes', () => {
    seed(makeFile('a'), makeFile('b'), makeFile('c'));
    store().openFile('a');
    store().openFile('b');
    store().openFile('c'); // 'c' active
    store().closeTab('c');
    expect(store().openTabs).toEqual(['a', 'b']);
    expect(store().activeTabId).toBe('b');
  });

  it('keeps the active tab when closing a non-active tab', () => {
    seed(makeFile('a'), makeFile('b'), makeFile('c'));
    store().openFile('a');
    store().openFile('b');
    store().openFile('c'); // 'c' active
    store().closeTab('a');
    expect(store().openTabs).toEqual(['b', 'c']);
    expect(store().activeTabId).toBe('c');
  });

  it('关掉最后一个标签 → 自动给一个未命名草稿（永远有地方可写）', () => {
    seed(makeFile('a'));
    store().openFile('a');
    store().closeTab('a');
    // 不再留空编辑器：草稿用固定 id，所以反复关也只会有一个。
    expect(store().openTabs).toEqual(['__scratch__']);
    expect(store().activeTabId).toBe('__scratch__');
    expect(store().activeFileId).toBe('__scratch__');
    expect(store().nodes['__scratch__']?.type).toBe('file');
  });

  it('反复关闭最后一个标签不会堆出多个草稿', () => {
    seed(makeFile('a'));
    store().openFile('a');
    store().closeTab('a');
    store().closeTab('__scratch__');
    expect(store().openTabs).toEqual(['__scratch__']);
    expect(Object.keys(store().nodes).filter((id) => id === '__scratch__')).toHaveLength(1);
  });

  it('is a no-op for an id that is not open', () => {
    seed(makeFile('a'), makeFile('b'));
    store().openFile('a');
    store().closeTab('b');
    expect(store().openTabs).toEqual(['a']);
    expect(store().activeTabId).toBe('a');
  });
});

/* ─── Other actions keeping tabs in sync ───────────────────────── */

describe('tab synchronization in other actions', () => {
  beforeEach(() => seed());

  it('createFile opens a tab for the new file', () => {
    const id = store().createFile('new.omni', null);
    expect(store().openTabs).toEqual([id]);
    expect(store().activeTabId).toBe(id);
    expect(store().activeFileId).toBe(id);
  });

  it('setActiveFile routes through openFile (tab membership guaranteed)', () => {
    seed(makeFile('a'));
    store().setActiveFile('a');
    expect(store().openTabs).toEqual(['a']);
    expect(store().activeTabId).toBe('a');
  });

  it('setActiveFile(null) keeps remaining tabs and activates the last one', () => {
    seed(makeFile('a'), makeFile('b'));
    store().openFile('a');
    store().openFile('b');
    store().setActiveFile(null);
    expect(store().openTabs).toEqual(['a', 'b']);
    expect(store().activeTabId).toBe('b');
    expect(store().activeFileId).toBe('b');
  });

  it('deleteNode removes the file from tabs and activates a neighbor', () => {
    seed(makeFile('a'), makeFile('b'), makeFile('c'));
    store().openFile('a');
    store().openFile('b');
    store().openFile('c');
    store().openFile('b');
    store().deleteNode('b');
    expect(store().nodes['b']).toBeUndefined();
    expect(store().openTabs).toEqual(['a', 'c']);
    expect(store().activeTabId).toBe('c');
    expect(store().activeFileId).toBe('c');
  });

  it('deleteNode on a folder removes descendant tabs', () => {
    const dir = makeFolder('dir');
    seed(dir, makeFile('a', 'dir'), makeFile('b', 'dir'), makeFile('c'));
    store().openFile('a');
    store().openFile('b');
    store().openFile('c');
    store().openFile('a'); // active tab lives inside the folder
    store().deleteNode('dir');
    expect(store().openTabs).toEqual(['c']);
    expect(store().activeTabId).toBe('c');
    expect(store().activeFileId).toBe('c');
  });

  it('删掉最后一个文件 → 自动给草稿，且编辑器正文随之切换', () => {
    seed(makeFile('a'));
    store().openFile('a');
    store().deleteNode('a');
    // 不再留空：草稿是固定 id，反复删也只有一个。
    expect(store().openTabs).toEqual(['__scratch__']);
    expect(store().activeTabId).toBe('__scratch__');
    expect(store().activeFileId).toBe('__scratch__');
    // 关键：投影必须跟着换文档（否则 activeFileId 指向新文档、正文还是旧的，
    // 用户敲一个字就会把旧正文写进新文档）。
    expect(useWorkbenchStore.getState().editorContent).toBe('');
  });

  it('删掉 A 之后继续打字，A 的正文不会被写进 B', () => {
    seed(makeFile('a'), makeFile('b'));
    store().openFile('a');
    store().updateDocText('a', 'AAA');
    store().openFile('b');
    store().deleteNode('a');

    // 这一步就是过去会造成数据损坏的操作：删完 A 直接打字。
    store().updateDocText('b', 'BBB!');

    expect(store().docs['a']).toBeUndefined();
    expect(store().docs['b']?.text).toBe('BBB!');
    expect(store().docs['b']?.text).not.toContain('AAA');
  });

  it('并发调用 loadFromStorage 只读一次盘', async () => {
    // 统计「读文档表」的次数：一次加载只会读它一次，两遍并发就会是 2。
    // （不数 backend.get：迁移逻辑本身也会读别的 key。）
    let docReads = 0;
    const { backend } = fakeIdb(null);
    setFsIdbBackendForTests({
      ...backend,
      getAllDocs: async () => {
        docReads++;
        return backend.getAllDocs();
      },
    });

    await Promise.all([store().loadFromStorage(), store().loadFromStorage()]);
    expect(docReads).toBe(1);
  });

  it('删掉 A 后编辑器立刻显示相邻的 B，而不是 A 的残留正文', () => {
    seed(makeFile('a'), makeFile('b'));
    store().openFile('a');
    store().updateDocText('a', 'AAA');
    store().openFile('b');
    store().updateDocText('b', 'BBB');
    store().openFile('a'); // 回到 A，正文是 AAA

    store().deleteNode('a');
    expect(store().activeFileId).toBe('b');
    expect(useWorkbenchStore.getState().editorContent).toBe('BBB');
  });
});

/* ─── closeTabPure ─────────────────────────────────────────────── */

describe('closeTabPure', () => {
  it('returns the same references for an unknown id', () => {
    const tabs = ['a', 'b'];
    const r = closeTabPure(tabs, 'ghost', 'a');
    expect(r.openTabs).toBe(tabs);
    expect(r.activeTabId).toBe('a');
  });

  it('does not change activation when closing a non-active tab', () => {
    const r = closeTabPure(['a', 'b', 'c'], 'a', 'b');
    expect(r.openTabs).toEqual(['b', 'c']);
    expect(r.activeTabId).toBe('b');
  });
});

/* ─── sanitizeRestoredTabs (persistence restore) ───────────────── */

describe('sanitizeRestoredTabs', () => {
  const nodes = {
    a: makeFile('a'),
    b: makeFile('b'),
    dir: makeFolder('dir'),
  };

  it('filters ids that are missing or not files, and dedupes', () => {
    const r = sanitizeRestoredTabs(nodes, {
      openTabs: ['a', 'dir', 'ghost', 'a', 42],
      activeTabId: 'a',
    });
    expect(r.openTabs).toEqual(['a']);
    expect(r.activeTabId).toBe('a');
  });

  it('migrates a legacy activeFileId (no tab state) into a tab', () => {
    const r = sanitizeRestoredTabs(nodes, { activeFileId: 'b' });
    expect(r.openTabs).toEqual(['b']);
    expect(r.activeTabId).toBe('b');
  });

  it('appends a valid active tab missing from the persisted tab list', () => {
    const r = sanitizeRestoredTabs(nodes, {
      openTabs: ['a'],
      activeTabId: 'b',
    });
    expect(r.openTabs).toEqual(['a', 'b']);
    expect(r.activeTabId).toBe('b');
  });

  it('falls back to the last tab when the persisted active tab is invalid', () => {
    const r = sanitizeRestoredTabs(nodes, {
      openTabs: ['a', 'b'],
      activeTabId: 'ghost',
    });
    expect(r.openTabs).toEqual(['a', 'b']);
    expect(r.activeTabId).toBe('b');
  });

  it('returns the empty state when nothing valid persists', () => {
    const r = sanitizeRestoredTabs(nodes, {
      openTabs: ['ghost', 'dir'],
      activeTabId: 'ghost',
      activeFileId: 'ghost',
    });
    expect(r.openTabs).toEqual([]);
    expect(r.activeTabId).toBeNull();
  });
});

/* ─── 落盘纪律（注入的假 IndexedDB 后端） ─────────────────────────── */

interface SavedSnapshot {
  key: string;
  value: { nodes: Record<string, FileNode>; openTabs: string[]; activeTabId: string | null };
}

function fakeIdb(
  initial: unknown | null,
  opts: { getErr?: unknown; setErr?: unknown; putErr?: unknown } = {},
): { saved: SavedSnapshot[]; docs: Document[]; backend: FsIdbBackend } {
  const saved: SavedSnapshot[] = [];
  const docs: Document[] = [];
  return {
    saved,
    docs,
    backend: {
      // 只有 v2 树键返回数据：v1 键与 schema 标记返回 null，表示
      // 「这份数据已经是迁移后的形态」，否则迁移器会把它当成 v1 再搬一遍。
      get: async (key) => {
        if (opts.getErr !== undefined) throw opts.getErr;
        return key === 'file-tree-v2' ? initial : null;
      },
      set: async (key, value) => {
        if (opts.setErr !== undefined) throw opts.setErr;
        saved.push({ key, value: value as SavedSnapshot['value'] });
      },
      putDocs: async (batch) => {
        if (opts.putErr !== undefined) throw opts.putErr;
        docs.push(...batch);
      },
      // 从初始树推导出「已经落过盘的空文档」，避免每次恢复都被当成
      // 「有节点没正文」而触发一次修复写入。
      getAllDocs: async () => {
        if (opts.getErr !== undefined) throw opts.getErr;
        const tree = initial as { nodes?: Record<string, FileNode> } | null;
        return Object.entries(tree?.nodes ?? {})
          .filter(([, n]) => n.type === 'file')
          .map(([id]) => ({
            id,
            text: '',
            language: 'simple' as const,
            revision: 1,
            updatedAt: 0,
            origin: 'user' as const,
          }));
      },
    },
  };
}

/** 排空微任务：异步后端的 reject 回调要跑一轮才落到上报里。 */
async function tick() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

const RESTORED: unknown = {
  nodes: { a: makeFile('a') },
  activeFileId: null,
  openTabs: ['a'],
  activeTabId: 'a',
};

describe('脚本树落盘', () => {
  let failures: PersistFailure[] = [];

  beforeEach(() => {
    failures = [];
    setPersistenceFailureHandler((f) => failures.push(f));
  });
  afterEach(() => {
    setPersistenceFailureHandler(null);
  });

  it('首次启动（磁盘为空）→ 种示例并落盘（树 + 文档 + schema 标记）', async () => {
    const { saved, docs, backend } = fakeIdb(null);
    setFsIdbBackendForTests(backend);
    await store().loadFromStorage();

    expect(Object.keys(store().nodes).length).toBeGreaterThan(0);
    expect(store().loaded).toBe(true);
    // 树写一次、schema 标记写一次（顺序：树 → docs → 标记）
    expect(saved.map((s) => s.key)).toEqual(['file-tree-v2', 'schema']);
    // 示例正文进 docs，而不是节点
    expect(docs).toHaveLength(1);
    expect(docs[0]!.text.length).toBeGreaterThan(0);
    expect(failures).toHaveLength(0);
  });

  /**
   * 首屏必须是内容而不是导航指示。原先种下示例却留 `activeFileId = null`，
   * 于是新用户第一屏看到的是「没有打开的文件」+ 教你怎么找文件的说明，
   * 而应用其实自带一份可运行的示例脚本。
   */
  it('全新会话把示例直接打开，并请求跑一次（首屏即有图与结果）', async () => {
    setFsIdbBackendForTests(fakeIdb(null).backend);
    await store().loadFromStorage();

    const s = store();
    expect(s.openTabs).toHaveLength(1);
    expect(s.activeFileId).toBe(s.openTabs[0]);
    expect(s.nodes[s.activeFileId!]?.type).toBe('file');
    expect(s.autoRunOnce).toBe(true);
    // 一次性：消费一次就失效，重复挂载（StrictMode 双挂载）不该跑两遍
    expect(s.consumeAutoRun()).toBe(true);
    expect(store().consumeAutoRun()).toBe(false);
    // 打开的这份示例确实有正文，不是空文件
    expect((s.docs[s.activeFileId!]?.text ?? '').length).toBeGreaterThan(0);
  });

  it('恢复已有会话不自动运行（老用户每次启动都被跑一遍脚本是骚扰）', async () => {
    setFsIdbBackendForTests(fakeIdb(RESTORED).backend);
    await store().loadFromStorage();

    expect(store().openTabs).toEqual(['a']);
    expect(store().autoRunOnce).toBe(false);
    expect(store().consumeAutoRun()).toBe(false);
  });

  it('读失败的会话不请求自动运行', async () => {
    setFsIdbBackendForTests(fakeIdb(null, { getErr: new Error('IO') }).backend);
    await store().loadFromStorage();
    expect(store().autoRunOnce).toBe(false);
  });

  it('findFirstFileId：只认文件，纯文件夹返回 null', () => {
    expect(findFirstFileId({ d: makeFolder('dir') })).toBeNull();
    expect(findFirstFileId({ d: makeFolder('dir'), a: makeFile('a') })).toBe('a');
    expect(findFirstFileId({})).toBeNull();
  });

  it('磁盘已有树 → 原样恢复，不额外写盘', async () => {
    const { saved, backend } = fakeIdb(RESTORED);
    setFsIdbBackendForTests(backend);
    await store().loadFromStorage();

    expect(Object.keys(store().nodes)).toEqual(['a']);
    expect(store().openTabs).toEqual(['a']);
    expect(saved).toHaveLength(0);
  });

  it('读失败绝不能写成默认示例：冻结落盘 + 说出口', async () => {
    const { saved, backend } = fakeIdb(null, { getErr: new Error('transient IO failure') });
    setFsIdbBackendForTests(backend);
    await store().loadFromStorage();

    // 旧实现在这里会把默认示例写回磁盘，覆盖用户全部脚本。
    expect(saved).toHaveLength(0);
    expect(failures).toHaveLength(1);
    expect(failures[0]!.reason).toBe('unavailable');
    expect(failures[0]!.key).toBe('file-tree-v2');
    expect(failures[0]!.detail).toContain('暂停');
    // 内存里仍给一套可用的树，界面不崩
    expect(store().loaded).toBe(true);
    expect(Object.keys(store().nodes).length).toBeGreaterThan(0);

    // 冻结是整会话的：之后的编辑既不防抖落盘，也不被显式 flush 落盘
    store().createFile('x.omni', null);
    flushAllPersisted();
    vi.advanceTimersByTime(5000);
    expect(saved).toHaveLength(0);
  });

  it('写失败必须上报（IndexedDB 配额 reject）', async () => {
    const { backend } = fakeIdb(RESTORED, {
      putErr: new DOMException('quota', 'QuotaExceededError'),
    });
    setFsIdbBackendForTests(backend);
    await store().loadFromStorage();

    store().updateDocText('a', 'print(1)');
    vi.advanceTimersByTime(400);
    await tick();

    expect(failures.length).toBeGreaterThanOrEqual(1);
    expect(failures[0]!.reason).toBe('quota');
    expect(failures[0]!.bytes).toBeGreaterThan(0);
  });

  it('连续编辑合并成一次写入，且写的是最后一次的内容', async () => {
    const { docs, backend } = fakeIdb(RESTORED);
    setFsIdbBackendForTests(backend);
    await store().loadFromStorage();

    store().updateDocText('a', 'print(1)');
    store().updateDocText('a', 'print(2)');
    vi.advanceTimersByTime(399);
    expect(docs).toHaveLength(0);
    vi.advanceTimersByTime(1);

    expect(docs).toHaveLength(1);
    expect(docs[0]!.text).toBe('print(2)');
  });

  it('持续编辑时 maxWait 必须强制落一次；关窗 pagehide 落最后一次', async () => {
    const { docs, backend } = fakeIdb(RESTORED);
    setFsIdbBackendForTests(backend);
    await store().loadFromStorage();

    // 每 100ms 编辑一次，共 3s —— 纯 400ms 防抖期间 maxWait(2000) 必须兜一次。
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(100);
      store().updateDocText('a', `x = ${i}`);
    }
    expect(docs.length).toBeGreaterThanOrEqual(1);

    // 最后一段改动还在定时器里：关窗必须同步写出去。
    store().updateDocText('a', 'LAST');
    window.dispatchEvent(new Event('pagehide'));
    expect(docs[docs.length - 1]!.text).toBe('LAST');
  });

  it('编辑器不挂载也能落盘（写入调度在 store 里）', async () => {
    const { docs, backend } = fakeIdb(RESTORED);
    setFsIdbBackendForTests(backend);
    await store().loadFromStorage();

    // 不渲染任何组件，直接走 store —— 这正是旧实现丢字的那条路径。
    store().updateDocText('a', 'offline edit');
    vi.advanceTimersByTime(400);

    expect(docs).toHaveLength(1);
    expect(docs[0]!.text).toBe('offline edit');
  });
});
