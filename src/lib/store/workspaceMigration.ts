/**
 * OmniMath Pro — 工作区数据迁移（v1 → v2）
 *
 * v1：`kv/file-tree-v1` 里一个对象，节点自带 `content` / `language`。
 * v2：`kv/file-tree-v2` 只存树结构，正文拆到 `docs` object store。
 *
 * 三条纪律：
 *   1. **幂等** —— 以 `kv/schema` 标记为准；有标记直接返回。
 *   2. **读失败绝不当作「没有数据」** —— 读抛错就让调用方冻结落盘并报错，
 *      否则会用默认示例覆盖用户的脚本树（这个坑 v1 已经踩过一次）。
 *   3. **「标记存在 ⇒ 数据完整」** —— 写入顺序：备份 → docs → 树 → 标记。
 *
 * 这个模块不 import store、不碰全局 localStorage：后端靠注入，所以能用
 * fake backend 覆盖迁移/幂等/中止三条路径。
 */

import { createDocument, type Document } from '@/lib/model/document';
import { DRAFT_DOC_ID, type DocId } from '@/lib/model/ids';
import type { InputMode } from '@/lib/engine/types';

/* ------------------------------------------------------------------ */
/*  Types                                                             */
/* ------------------------------------------------------------------ */

/** v1 节点（带正文）。字段全部 unknown 校验，不信任磁盘数据。 */
export interface V1Node {
  id?: unknown;
  name?: unknown;
  type?: unknown;
  parentId?: unknown;
  content?: unknown;
  language?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  expanded?: unknown;
}

/** v2 节点（纯结构）。 */
export interface V2Node {
  id: string;
  name: string;
  type: 'file' | 'folder';
  parentId: string | null;
  createdAt: number;
  updatedAt: number;
  expanded?: boolean;
}

export interface MigrationBackend {
  readKv: (key: string) => Promise<unknown>;
  writeKv: (key: string, value: unknown) => Promise<void>;
  /** 批量写入文档（单事务多 record）。 */
  writeDocs: (docs: Document[]) => Promise<void>;
}

export interface MigrationInput {
  backend: MigrationBackend;
  /** localStorage 里的 editorContent（没有则 null）。 */
  legacyEditorText: string | null;
  now?: number;
  /** i18n 文案由调用方注入，迁移器不引 i18n。 */
  draftName?: string;
  recoveredName?: string;
}

export type MigrationResult =
  | { status: 'already-v2' }
  | { status: 'fresh' }
  | {
      status: 'migrated';
      nodes: Record<string, V2Node>;
      docs: Record<DocId, Document>;
      openTabs: string[];
      activeTabId: string | null;
    }
  | { status: 'aborted'; reason: string };

export const MIGRATION_SCHEMA_KEY = 'schema';
export const LEGACY_FS_KEY = 'file-tree-v1';
export const FS_KEY_V2 = 'file-tree-v2';
export const LEGACY_BACKUP_KEY = 'migration-backup-v1';
export const MIGRATION_VERSION = 2;

/* ------------------------------------------------------------------ */
/*  Helpers                                                           */
/* ------------------------------------------------------------------ */

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function toLanguage(v: unknown): InputMode {
  return v === 'python' || v === 'matlab' ? v : 'simple';
}

function toTime(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/**
 * 形状校验：只要有节点的 id/type 不合法就判整棵树不可信。
 *
 * 不猜、不修补 —— 迁移失败的代价是「本次会话只读」，而错误修补的代价是
 * 用户文件被悄悄改名或丢失。
 */
function isPlausibleTree(raw: unknown): raw is Record<string, V1Node> {
  if (!isRecord(raw)) return false;
  const entries = Object.entries(raw);
  if (entries.length === 0) return false;
  return entries.every(([key, node]) => {
    if (!isRecord(node)) return false;
    if (typeof node.id !== 'string' || node.id !== key) return false;
    if (node.type !== 'file' && node.type !== 'folder') return false;
    if (typeof node.name !== 'string' || !node.name) return false;
    if (node.parentId !== null && typeof node.parentId !== 'string') return false;
    return true;
  });
}

/** 过滤掉失效的 tab（节点不存在或不是文件），并修复「有 tab 无激活」。 */
function sanitizeTabs(
  nodes: Record<string, V2Node>,
  openTabs: unknown,
  activeTabId: unknown,
  legacyActiveFileId: unknown,
): { openTabs: string[]; activeTabId: string | null } {
  const isFile = (id: unknown): id is string =>
    typeof id === 'string' && nodes[id]?.type === 'file';

  const tabs: string[] = [];
  if (Array.isArray(openTabs)) {
    for (const id of openTabs) {
      if (isFile(id) && !tabs.includes(id)) tabs.push(id);
    }
  }
  let active: string | null = null;
  for (const candidate of [activeTabId, legacyActiveFileId]) {
    if (isFile(candidate)) {
      active = candidate;
      break;
    }
  }
  if (!active && tabs.length > 0) active = tabs[tabs.length - 1];
  if (active && !tabs.includes(active)) tabs.push(active);
  return { openTabs: tabs, activeTabId: active };
}

/* ------------------------------------------------------------------ */
/*  Migration                                                         */
/* ------------------------------------------------------------------ */

export async function migrateToV2(input: MigrationInput): Promise<MigrationResult> {
  const now = input.now ?? Date.now();
  const draftName = input.draftName ?? '未命名草稿';
  const recoveredName = input.recoveredName ?? '恢复的草稿';
  const { backend } = input;

  // ① 幂等闸门。读标记失败必须冒泡（调用方据此冻结落盘）。
  const schema = await backend.readKv(MIGRATION_SCHEMA_KEY);
  if (isRecord(schema) && typeof schema.version === 'number' && schema.version >= MIGRATION_VERSION) {
    return { status: 'already-v2' };
  }

  // ② 读 v1 树。抛错 → 冒泡。
  const legacy = await backend.readKv(LEGACY_FS_KEY);
  if (legacy === null || legacy === undefined) {
    return { status: 'fresh' };
  }
  if (!isRecord(legacy) || !isPlausibleTree(legacy.nodes)) {
    return { status: 'aborted', reason: 'malformed-v1-tree' };
  }

  // ③ 拆树：正文进 docs，节点只留结构。
  const v1Nodes = legacy.nodes;
  const nodes: Record<string, V2Node> = {};
  const docs: Record<DocId, Document> = {};

  for (const [id, node] of Object.entries(v1Nodes)) {
    const type = node.type as 'file' | 'folder';
    const parentId = (node.parentId as string | null) ?? null;
    const createdAt = toTime(node.createdAt, now);
    const updatedAt = toTime(node.updatedAt, now);

    if (type === 'file') {
      nodes[id] = {
        id,
        name: node.name as string,
        type,
        parentId,
        createdAt,
        updatedAt,
      };
      docs[id] = createDocument(
        id,
        typeof node.content === 'string' ? node.content : '',
        toLanguage(node.language),
        'user',
        updatedAt,
      );
    } else {
      const expanded = node.expanded === true ? true : undefined;
      nodes[id] = { id, name: node.name as string, type, parentId, createdAt, updatedAt, expanded };
    }
  }

  // ④ 老 localStorage 草稿：只有当没有任何文档与它逐字相同时才救回。
  //    逐字相同说明它只是某份文件的最新副本，再存一遍就会变成重复文件。
  const legacyText = input.legacyEditorText ?? '';
  const duplicated = Object.values(docs).some((d) => d.text === legacyText);
  if (legacyText.trim() !== '' && !duplicated) {
    const id = DRAFT_DOC_ID;
    nodes[id] = {
      id,
      name: recoveredName || draftName,
      type: 'file',
      parentId: null,
      createdAt: now,
      updatedAt: now,
    };
    docs[id] = createDocument(id, legacyText, 'simple', 'recovered', now);
  }

  const tabs = sanitizeTabs(nodes, legacy.openTabs, legacy.activeTabId, legacy.activeFileId);

  // ⑤ 写入顺序：备份 → docs → 树 → 标记。
  await backend.writeKv(LEGACY_BACKUP_KEY, legacy);
  await backend.writeDocs(Object.values(docs));
  await backend.writeKv(FS_KEY_V2, {
    nodes,
    openTabs: tabs.openTabs,
    activeTabId: tabs.activeTabId,
    activeFileId: tabs.activeTabId,
  });
  await backend.writeKv(MIGRATION_SCHEMA_KEY, { version: MIGRATION_VERSION, at: now });

  return {
    status: 'migrated',
    nodes,
    docs,
    openTabs: tabs.openTabs,
    activeTabId: tabs.activeTabId,
  };
}
