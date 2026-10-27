/**
 * 迁移器：幂等、失败中止、写入顺序。
 *
 * 这几条是本轮唯一会「动用户数据」的代码，所以判据必须比实现更严格：
 *   - 跑两遍不能多出文档；
 *   - 读失败必须抛出去（由 store 冻结落盘），不能当成「没有数据」；
 *   - schema 标记必须最后写，否则崩溃会留下「标记在、数据缺」的死局。
 */
import { describe, it, expect } from 'vitest';
import {
  migrateToV2,
  FS_KEY_V2,
  LEGACY_BACKUP_KEY,
  LEGACY_FS_KEY,
  MIGRATION_SCHEMA_KEY,
  type MigrationBackend,
  type V1Node,
} from './workspaceMigration';
import { DRAFT_DOC_ID } from '@/lib/model/ids';
import type { Document } from '@/lib/model/document';

/** 内存后端；记录写入顺序，便于断言「标记最后写」。 */
function makeBackend(initial: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>(Object.entries(initial));
  const docs = new Map<string, Document>();
  const writeOrder: string[] = [];
  let failRead: string | null = null;

  const backend: MigrationBackend = {
    readKv: async (key) => {
      if (failRead === key) throw new Error(`read failed: ${key}`);
      return kv.has(key) ? kv.get(key) : null;
    },
    writeKv: async (key, value) => {
      writeOrder.push(key);
      kv.set(key, value);
    },
    writeDocs: async (batch) => {
      writeOrder.push('docs');
      for (const d of batch) docs.set(d.id, d);
    },
  };

  return {
    backend,
    kv,
    docs,
    writeOrder,
    failOnRead: (key: string) => {
      failRead = key;
    },
  };
}

function fileNode(id: string, name: string, content: string, extra: Partial<V1Node> = {}): V1Node {
  return {
    id,
    name,
    type: 'file',
    parentId: null,
    content,
    language: 'simple',
    createdAt: 1000,
    updatedAt: 2000,
    ...extra,
  };
}

const folderNode = (id: string, name: string): V1Node => ({
  id,
  name,
  type: 'folder',
  parentId: null,
  createdAt: 1000,
  updatedAt: 1000,
  expanded: true,
});

function v1Tree(nodes: Record<string, V1Node>, extra: Record<string, unknown> = {}) {
  return {
    [LEGACY_FS_KEY]: {
      nodes,
      activeFileId: Object.keys(nodes)[0] ?? null,
      openTabs: Object.keys(nodes).filter((id) => nodes[id].type === 'file'),
      activeTabId: Object.keys(nodes)[0] ?? null,
      ...extra,
    },
  };
}

describe('migrateToV2 — 首启与幂等', () => {
  it('没有任何 v1 数据 → fresh，且不写任何标记', async () => {
    const b = makeBackend();
    const r = await migrateToV2({ backend: b.backend, legacyEditorText: null });
    expect(r.status).toBe('fresh');
    expect(b.writeOrder).toEqual([]);
  });

  it('已有 schema v2 → already-v2，不重复迁移', async () => {
    const b = makeBackend({
      [MIGRATION_SCHEMA_KEY]: { version: 2, at: 1 },
      ...v1Tree({ a: fileNode('a', 'a.omni', 'old') }),
    });
    const r = await migrateToV2({ backend: b.backend, legacyEditorText: null });
    expect(r.status).toBe('already-v2');
    expect(b.writeOrder).toEqual([]);
  });

  it('连续迁移两次，第二次不再写盘、文档不增', async () => {
    const b = makeBackend(v1Tree({ a: fileNode('a', 'a.omni', 'x = 1') }));
    const first = await migrateToV2({ backend: b.backend, legacyEditorText: null });
    expect(first.status).toBe('migrated');
    const docCount = b.docs.size;

    const second = await migrateToV2({ backend: b.backend, legacyEditorText: null });
    expect(second.status).toBe('already-v2');
    expect(b.docs.size).toBe(docCount);
  });
});

describe('migrateToV2 — 拆树', () => {
  it('正文进 docs，节点不再带 content/language', async () => {
    const b = makeBackend(
      v1Tree({
        f1: folderNode('f1', '示例'),
        a: fileNode('a', 'a.omni', 'plot(sin(x))', { parentId: 'f1' }),
        b: fileNode('b', 'b.omni', 'y = x^2', { language: 'matlab' }),
      }),
    );

    const r = await migrateToV2({ backend: b.backend, legacyEditorText: null });
    expect(r.status).toBe('migrated');
    if (r.status !== 'migrated') return;

    expect(Object.keys(r.nodes)).toEqual(['f1', 'a', 'b']);
    expect(r.nodes.a).toEqual({
      id: 'a',
      name: 'a.omni',
      type: 'file',
      parentId: 'f1',
      createdAt: 1000,
      updatedAt: 2000,
    });
    expect('content' in r.nodes.a).toBe(false);
    expect('language' in r.nodes.a).toBe(false);

    expect(r.docs.a.text).toBe('plot(sin(x))');
    expect(r.docs.b.language).toBe('matlab');
    expect(r.docs.b.text).toBe('y = x^2');
    // 文件夹不产生文档
    expect(r.docs.f1).toBeUndefined();
  });

  it('非法树形状 → aborted，不写盘', async () => {
    const b = makeBackend({
      [LEGACY_FS_KEY]: { nodes: { a: { id: 'a', name: '', type: 'file' } } },
    });
    const r = await migrateToV2({ backend: b.backend, legacyEditorText: null });
    expect(r.status).toBe('aborted');
    expect(b.writeOrder).toEqual([]);
  });

  it('读写顺序：备份 → docs → 树 → 标记', async () => {
    const b = makeBackend(v1Tree({ a: fileNode('a', 'a.omni', 'x') }));
    await migrateToV2({ backend: b.backend, legacyEditorText: null });
    expect(b.writeOrder).toEqual([
      LEGACY_BACKUP_KEY,
      'docs',
      FS_KEY_V2,
      MIGRATION_SCHEMA_KEY,
    ]);
  });
});

describe('migrateToV2 — 读失败', () => {
  it('读 schema 失败 → 抛出（由调用方冻结落盘）', async () => {
    const b = makeBackend(v1Tree({ a: fileNode('a', 'a.omni', 'x') }));
    b.failOnRead(MIGRATION_SCHEMA_KEY);
    await expect(migrateToV2({ backend: b.backend, legacyEditorText: null })).rejects.toThrow(
      /read failed/,
    );
    expect(b.writeOrder).toEqual([]);
  });

  it('读 v1 树失败 → 抛出，绝不落盘', async () => {
    const b = makeBackend(v1Tree({ a: fileNode('a', 'a.omni', 'x') }));
    b.failOnRead(LEGACY_FS_KEY);
    await expect(migrateToV2({ backend: b.backend, legacyEditorText: null })).rejects.toThrow();
    expect(b.writeOrder).toEqual([]);
  });
});

describe('migrateToV2 — 老 localStorage 草稿', () => {
  it('唯一正文 → 救回成固定 id 的草稿', async () => {
    const b = makeBackend(v1Tree({ a: fileNode('a', 'a.omni', 'x = 1') }));
    const r = await migrateToV2({ backend: b.backend, legacyEditorText: 'plot(cos(x))' });
    if (r.status !== 'migrated') throw new Error('expected migrated');

    expect(r.docs[DRAFT_DOC_ID].text).toBe('plot(cos(x))');
    expect(r.docs[DRAFT_DOC_ID].origin).toBe('recovered');
    expect(r.nodes[DRAFT_DOC_ID].type).toBe('file');
  });

  it('与某份文件逐字相同 → 不额外建草稿（避免重复文件）', async () => {
    const text = 'x = 1';
    const b = makeBackend(v1Tree({ a: fileNode('a', 'a.omni', text) }));
    const r = await migrateToV2({ backend: b.backend, legacyEditorText: text });
    if (r.status !== 'migrated') throw new Error('expected migrated');
    expect(r.docs[DRAFT_DOC_ID]).toBeUndefined();
    expect(Object.keys(r.docs)).toEqual(['a']);
  });

  it('空白草稿不建文档', async () => {
    const b = makeBackend(v1Tree({ a: fileNode('a', 'a.omni', 'x') }));
    const r = await migrateToV2({ backend: b.backend, legacyEditorText: '   \n  ' });
    if (r.status !== 'migrated') throw new Error('expected migrated');
    expect(r.docs[DRAFT_DOC_ID]).toBeUndefined();
  });
});

describe('migrateToV2 — tab 修复', () => {
  it('丢弃指向已删除节点的 tab，并修复「有 tab 无激活」', async () => {
    const b = makeBackend({
      [LEGACY_FS_KEY]: {
        nodes: { a: fileNode('a', 'a.omni', 'x'), b: fileNode('b', 'b.omni', 'y') },
        openTabs: ['a', 'ghost', 'b'],
        activeTabId: 'ghost',
        activeFileId: 'ghost',
      },
    });
    const r = await migrateToV2({ backend: b.backend, legacyEditorText: null });
    if (r.status !== 'migrated') throw new Error('expected migrated');
    expect(r.openTabs).toEqual(['a', 'b']);
    expect(r.activeTabId).toBe('b');
  });
});
