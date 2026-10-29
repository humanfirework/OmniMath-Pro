/**
 * OmniMath Pro — Virtual File System Store (IndexedDB-backed)
 *
 * A VSCode-like file/folder management system for organizing user code.
 * Files and folders are stored as a flat map of `FileNode` objects with
 * `parentId` references forming a tree. The entire tree is serialized to
 * IndexedDB (key `file-tree-v1`) for persistence across sessions.
 *
 * Why IndexedDB instead of localStorage?
 *   - localStorage has a ~5-10MB limit; code files can be large.
 *   - IndexedDB supports much larger storage (hundreds of MB).
 *   - Async I/O doesn't block the main thread.
 *
 * Integration:
 *   - `activeFileId` tracks the currently-open file in the editor.
 *   - `openTabs` / `activeTabId` power the multi-tab editor: every file
 *     shown in the editor has a tab, and `activeTabId` is always kept
 *     identical to `activeFileId` (single "which file is shown" truth).
 *   - EditorPanel listens to `activeFileId` and loads/saves content.
 *   - FilesPanel renders the tree and calls CRUD actions.
 */

import { create } from 'zustand';
import type { InputMode } from '@/lib/engine/types';
import { createWriter, reportPersistenceFailure, type Saver } from './persistence';
import { createDocument, nextDocRevision, type Document } from '@/lib/model/document';
import { DRAFT_DOC_ID, type DocId } from '@/lib/model/ids';
import { useWorkbenchStore } from './workbench';
import { t } from '@/lib/i18n';
import {
  FS_KEY_V2,
  LEGACY_FS_KEY,
  MIGRATION_SCHEMA_KEY,
  migrateToV2,
  type MigrationResult,
  type V2Node,
} from './workspaceMigration';

/* ------------------------------------------------------------------ */
/*  Types                                                             */
/* ------------------------------------------------------------------ */

/**
 * 树节点 —— **只有结构，没有正文**。
 *
 * 正文在 `docs[id].text`（IndexedDB `docs` store）。此前 content/language
 * 挂在这里，与 workbenchStore.editorContent 构成两份真源，靠四条 flush
 * 路径维持一致；那条路一旦断一条就丢字。
 */
export interface FileNode {
  id: string;
  name: string;
  type: 'file' | 'folder';
  parentId: string | null; // null = root
  createdAt: number;
  updatedAt: number;
  expanded?: boolean; // only for folders
}

interface FileSystemState {
  nodes: Record<string, FileNode>;
  /** 正文唯一真源。键与 nodes 里的 file 节点一一对应。 */
  docs: Record<DocId, Document>;
  activeFileId: string | null;
  /**
   * Multi-tab editing: ids of the open editor tabs, in display order.
   * Every entry must reference an existing *file* node (enforced when
   * tabs are opened and when persisted state is restored).
   */
  openTabs: string[];
  /** Active tab — always kept identical to `activeFileId`. */
  activeTabId: string | null;
  loaded: boolean;
  /**
   * 一次性标志：只有「全新会话被种下示例」时为 true，编辑器消费后立刻清掉。
   * 刻意不进 `persistPayload` —— 老用户每次启动都自动跑一遍自己的脚本是骚扰，
   * 只有第一次打开的那个空壳会话需要「开机即有内容」。
   */
  autoRunOnce: boolean;
  consumeAutoRun: () => boolean;

  // CRUD
  createFile: (name: string, parentId: string | null, content?: string, language?: InputMode) => string;
  /** 用一段外部文本新建文档（示例、导入、图像拟合等）。不动当前文档。 */
  createDocFromText: (name: string, text: string, language?: InputMode, parentId?: string | null) => string;
  createFolder: (name: string, parentId: string | null) => string;
  renameNode: (id: string, name: string) => void;
  deleteNode: (id: string) => void;
  moveNode: (id: string, newParentId: string | null) => void;
  toggleFolderExpanded: (id: string) => void;

  /* ---------------- 正文写入（三个语义） ---------------- */
  /** 打字路径：更新某个文档并调度落盘。不依赖任何组件挂载。 */
  updateDocText: (id: DocId, text: string) => void;
  /** 整篇替换（重置/导入）。 */
  replaceDoc: (id: DocId, text: string) => void;
  /** 整篇替换当前文档；没有当前文档时先建草稿。 */
  replaceActiveDoc: (text: string) => void;
  /** 追加到当前文档末尾（绝不覆盖）。 */
  appendToActiveDoc: (text: string) => void;
  /**
   * 在光标处插入；编辑器没挂载时降级为追加到末尾。
   * 契约与 CodeEditor 的 `omnimath-insert-text` 一致（cancelable）。
   */
  insertTextAtCursor: (text: string) => void;
  /** 保证存在一个「未命名草稿」并返回其 id（固定 id，幂等）。 */
  ensureDraft: () => DocId;
  /** 当前文档正文（没有打开任何文档时为空串）。 */
  activeDocText: () => string;

  // Queries
  getChildren: (parentId: string | null) => FileNode[];
  getPath: (id: string) => string;

  // Active file
  setActiveFile: (id: string | null) => void;

  // Editor tabs
  openFile: (id: string) => void;
  closeTab: (id: string) => void;

  // Persistence
  loadFromStorage: () => Promise<void>;
  /** 真正读盘的实现；外部只应调 `loadFromStorage`（带并发闸）。 */
  loadWorkspaceFromDisk: () => Promise<void>;
  saveToStorage: () => void;
}

/* ------------------------------------------------------------------ */
/*  IndexedDB wrapper (minimal, no external deps)                    */
/* ------------------------------------------------------------------ */

const DB_NAME = 'omnimath-fs';
const DB_VERSION = 2;
const STORE_KV = 'kv';
const STORE_DOCS = 'docs';
/** 当前键（v2）。v1 的 `file-tree-v1` 只读保留，供回滚。 */
const FS_KEY = FS_KEY_V2;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise) return dbPromise;
  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV);
      }
      // 只建表、不在这里搬数据：upgrade 事务里跨 store 读 v1 + 写 docs
      // 一旦中断会留下「版本已升、数据未搬」的死局。搬运在 loadFromStorage
      // 的最前面同步完成（workspaceMigration）。
      if (!db.objectStoreNames.contains(STORE_DOCS)) {
        db.createObjectStore(STORE_DOCS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  dbPromise = pending;
  // 失败的 promise 不能留在缓存里：否则一次瞬时失败（WebView2 冷启动并不罕见）
  // 会让本次会话之后每次保存都失败，而用户完全看不到原因。
  pending.catch(() => {
    if (dbPromise === pending) dbPromise = null;
  });
  return pending;
}

/**
 * 读写都向外抛错。以前这里 `catch` 掉一切，后果比崩一次严重得多：
 * 读失败被当成「没有数据」，于是种默认示例并写回去，把用户已有的脚本树整体覆盖。
 */
async function idbGet(key: string): Promise<unknown> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readonly');
    const req = tx.objectStore(STORE_KV).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    tx.objectStore(STORE_KV).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
    // 配额不足时 Chrome 常从 onabort 收尾而不是 onerror，两个都得接住。
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/** 一个事务写多条文档 —— 比逐条 put 少 N-1 次事务开销。 */
async function idbPutDocs(docs: Document[]): Promise<void> {
  if (docs.length === 0) return;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DOCS, 'readwrite');
    const os = tx.objectStore(STORE_DOCS);
    for (const d of docs) os.put(d, d.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB docs write failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB docs transaction aborted'));
  });
}

/** 读出全部文档（启动时一次性载入；文档总量是「用户文件数」级别）。 */
async function idbGetAllDocs(): Promise<Document[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DOCS, 'readonly');
    const req = tx.objectStore(STORE_DOCS).getAll();
    req.onsuccess = () => resolve((req.result ?? []) as Document[]);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB docs read failed'));
  });
}

export interface FsIdbBackend {
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => Promise<void>;
  putDocs: (docs: Document[]) => Promise<void>;
  getAllDocs: () => Promise<Document[]>;
}

const realBackend: FsIdbBackend = {
  get: idbGet,
  set: idbSet,
  putDocs: idbPutDocs,
  getAllDocs: idbGetAllDocs,
};
let backend: FsIdbBackend = realBackend;

/** 读失败后冻结落盘，见 loadFromStorage 的 catch。 */
let persistenceBlocked = false;

/**
 * 仅测试用：替换存储后端，以便覆盖读/写失败路径（jsdom 里没有 IndexedDB）。
 * 传 null 恢复真实实现。顺带清掉「冻结落盘」标记，让每个用例从干净状态开始。
 */
export function setFsIdbBackendForTests(next: FsIdbBackend | null): void {
  backend = next ?? realBackend;
  persistenceBlocked = false;
  // saver 是模块单例：不在这里连同待写队列一起清掉，上一个用例留下的定时器
  // 会在下一个用例里突然写一笔，看起来像实现的 bug。
  docsSaver?.dispose();
  docsSaver = null;
  dirtyDocs = new Map();
}

/* ------------------------------------------------------------------ */
/*  Persistence helpers                                               */
/* ------------------------------------------------------------------ */

interface PersistedFS {
  nodes: Record<string, FileNode>;
  activeFileId: string | null;
  openTabs: string[];
  activeTabId: string | null;
}

/**
 * 落盘内容（单一真源）。形状必须保持「对象」而不是 JSON 字符串：
 * 磁盘上的历史数据就是结构化克隆的对象，改成字符串会让老用户下次启动读不到树。
 */
function persistPayload(s: FileSystemState): PersistedFS {
  return {
    nodes: s.nodes,
    activeFileId: s.activeFileId,
    openTabs: s.openTabs,
    activeTabId: s.activeTabId,
  };
}

let fsSaver: Saver | null = null;
function getFsSaver(get: () => FileSystemState): Saver {
  if (!fsSaver) {
    fsSaver = createWriter<PersistedFS>({
      key: FS_KEY,
      serialize: () => persistPayload(get()),
      debounceMs: 400,
      write: (payload) => {
        // 冻结做在写入通道上，而不是只做在 schedule 入口：flush（关窗）绕过
        // schedule，若这里不设卡，一次显式 flush 仍能把未校验的树覆盖回磁盘。
        if (persistenceBlocked) return;
        return backend.set(FS_KEY, payload);
      },
    });
  }
  return fsSaver;
}

function genId(): string {
  return `f-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ------------------------------------------------------------------ */
/*  正文写入：唯一写入口                                              */
/* ------------------------------------------------------------------ */

/** 待写文档。只装「有改动的那几条」，不是整个库。 */
let dirtyDocs = new Map<DocId, Document>();
let docsSaver: Saver | null = null;

/** 读盘的并发闸（见 `loadFromStorage`）。 */
let loadInFlight: Promise<void> | null = null;

function getDocsSaver(): Saver {
  if (!docsSaver) {
    docsSaver = createWriter<Document[]>({
      key: STORE_DOCS,
      debounceMs: 400,
      maxWaitMs: 2000,
      /**
       * 取走即清空。
       *
       * createWriter 在调用 serialize 之前已经把 dirtySince 归零，所以这里
       * 「读一次就清」与它的调度语义一致：同一批不会被写两遍。serialize 本身
       * 只是一次数组拷贝，不会抛错；真正的失败由 write 的 rejection 上报。
       */
      serialize: () => {
        const batch = [...dirtyDocs.values()];
        dirtyDocs = new Map();
        return batch;
      },
      write: (batch) => {
        if (persistenceBlocked) return;
        return backend.putDocs(batch);
      },
    });
  }
  return docsSaver;
}

/**
 * 把当前文档正文同步到 `workbenchStore.editorContent`（只读投影）。
 *
 * 单向：docs → 投影。任何反向写入都必须走 `updateDocText`，否则又变成
 * 两份真源。这里绕开 workbench 的 saveToStorage：投影不需要落盘。
 */
function syncProjection(s: {
  docs: Record<DocId, Document>;
  activeFileId: string | null;
}): void {
  const id = s.activeFileId;
  const text = id ? (s.docs[id]?.text ?? '') : '';
  if (useWorkbenchStore.getState().editorContent !== text) {
    useWorkbenchStore.setState({ editorContent: text });
  }
}

/**
 * Guard against duplicate names among siblings (same parent directory).
 * Files and folders share one namespace per directory — like a real FS.
 * Throws so callers (Panels) can surface a toast instead of silently
 * creating ambiguous tree entries.
 */
function assertNoDuplicateName(
  nodes: Record<string, FileNode>,
  parentId: string | null,
  name: string,
  excludeId?: string,
): void {
  const dup = Object.values(nodes).some(
    (n) => n.parentId === parentId && n.name === name && n.id !== excludeId,
  );
  if (dup) throw new Error(`同目录下已存在名为 "${name}" 的文件或文件夹`);
}

/* ------------------------------------------------------------------ */
/*  Default content for first launch                                  */
/* ------------------------------------------------------------------ */

/**
 * 首次启动种下的示例脚本。
 *
 * 只保留这一份 —— 此前 `EditorPanel` 里还有一份内容完全不同的
 * `DEFAULT_SCRIPT`，「重置」和「首启」各灌一份，用户会看到两套官方示例。
 */
const SEED_SCRIPT = `# OmniMath Pro — 示例脚本
# 按 Enter 运行，Shift+Enter 换行

# 矩阵运算
A = [1, 2; 3, 4]
det(A)

# 方程求解
solve(x^2 - 5*x + 6, x)

# 符号积分
integrate(x^2, x)

# 绘图
plot(sin(x))`;

/**
 * 默认树里该在首屏打开的那个文件（纯函数，便于测试）。
 * 规则：根级/任意层级里**第一个** `type === 'file'` 的节点，按 createdAt 稳定 —— 
 * 找不到就返回 null（例如用户把所有脚本都删了）。
 */
export function findFirstFileId(nodes: Record<string, FileNode>): string | null {
  for (const id of Object.keys(nodes)) {
    if (nodes[id]?.type === 'file') return id;
  }
  return null;
}

/** 首启工作区：一棵树 + 对应的文档。树里不再携带正文。 */
function createDefaultWorkspace(now = Date.now()): {
  nodes: Record<string, FileNode>;
  docs: Record<DocId, Document>;
} {
  const folderId = genId();
  const fileId = genId();
  const nodes: Record<string, FileNode> = {
    [folderId]: {
      id: folderId,
      name: '示例',
      type: 'folder',
      parentId: null,
      createdAt: now,
      updatedAt: now,
      expanded: true,
    },
    [fileId]: {
      id: fileId,
      name: '入门.omni',
      type: 'file',
      parentId: folderId,
      createdAt: now,
      updatedAt: now,
    },
  };
  const docs: Record<DocId, Document> = {
    [fileId]: createDocument(fileId, SEED_SCRIPT, 'simple', 'seed', now),
  };
  return { nodes, docs };
}

/* ------------------------------------------------------------------ */
/*  Tab helpers (pure — unit-tested directly)                         */
/* ------------------------------------------------------------------ */

/**
 * Remove `closedId` from the tab list and, if it was the active tab,
 * pick the tab to activate next: the one sliding into the closed slot
 * (right neighbor), or the new last tab when the rightmost tab was
 * closed. Unknown ids are a no-op (same references returned).
 */
export function closeTabPure(
  openTabs: string[],
  closedId: string,
  activeTabId: string | null,
): { openTabs: string[]; activeTabId: string | null } {
  const idx = openTabs.indexOf(closedId);
  if (idx === -1) return { openTabs, activeTabId };
  const nextTabs = openTabs.filter((t) => t !== closedId);
  const nextActive =
    activeTabId === closedId
      ? (nextTabs[Math.min(idx, nextTabs.length - 1)] ?? null)
      : activeTabId;
  return { openTabs: nextTabs, activeTabId: nextActive };
}

/**
 * Validate persisted tab state against the node map:
 *  - drop tab ids that are missing or not files, and dedupe;
 *  - migrate the legacy `activeFileId` (pre-tab sessions) into a tab;
 *  - repair "tabs but no active tab" by activating the last one.
 */
export function sanitizeRestoredTabs(
  nodes: Record<string, FileNode>,
  persisted: { openTabs?: unknown; activeTabId?: unknown; activeFileId?: unknown },
): { openTabs: string[]; activeTabId: string | null } {
  const isFile = (id: unknown): id is string =>
    typeof id === 'string' && nodes[id]?.type === 'file';

  const rawTabs = Array.isArray(persisted.openTabs) ? persisted.openTabs : [];
  const openTabs: string[] = [];
  for (const id of rawTabs) {
    if (isFile(id) && !openTabs.includes(id)) openTabs.push(id);
  }

  let activeTabId: string | null = null;
  for (const candidate of [persisted.activeTabId, persisted.activeFileId]) {
    if (isFile(candidate)) {
      activeTabId = candidate;
      break;
    }
  }
  // Migration: a valid active file from pre-tab data has no tab entry
  // yet — give it one so the tab bar and editor stay in sync.
  if (activeTabId && !openTabs.includes(activeTabId)) openTabs.push(activeTabId);
  // Corrupted state: tabs exist but none is active — activate the last.
  if (!activeTabId && openTabs.length > 0) {
    activeTabId = openTabs[openTabs.length - 1];
  }
  return { openTabs, activeTabId };
}

/* ------------------------------------------------------------------ */
/*  Legacy localStorage（迁移用）                                     */
/* ------------------------------------------------------------------ */

const LEGACY_WORKBENCH_KEY = 'omnimath-pro-v2';
const LEGACY_EDITOR_BACKUP_KEY = 'omnimath-editor-backup-v1';

/**
 * 从老 localStorage 读 `editorContent`（v1 双真源的另一半）。
 *
 * 顺手留一份**一次性**备份：迁移只跑一次，万一出问题用户还能手工找回。
 * 备份失败（配额满）不阻断迁移 —— 迁移本身才是主要目的。
 */
function readLegacyEditorText(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LEGACY_WORKBENCH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { editorContent?: unknown };
    const text = typeof parsed.editorContent === 'string' ? parsed.editorContent : null;
    if (text && !localStorage.getItem(LEGACY_EDITOR_BACKUP_KEY)) {
      try {
        localStorage.setItem(LEGACY_EDITOR_BACKUP_KEY, text);
      } catch {
        // 配额满：备份失败不阻断迁移
      }
    }
    return text;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/*  Store                                                             */
/* ------------------------------------------------------------------ */

export const useFileSystemStore = create<FileSystemState>((set, get) => ({
  nodes: {},
  docs: {},
  activeFileId: null,
  openTabs: [],
  activeTabId: null,
  loaded: false,
  autoRunOnce: false,

  consumeAutoRun: () => {
    if (!get().autoRunOnce) return false;
    set({ autoRunOnce: false });
    return true;
  },

  createFile: (name, parentId, content = '', language = 'simple') => {
    assertNoDuplicateName(get().nodes, parentId, name);
    const id = genId();
    const now = Date.now();
    const node: FileNode = {
      id,
      name,
      type: 'file',
      parentId,
      createdAt: now,
      updatedAt: now,
    };
    set((s) => ({
      nodes: { ...s.nodes, [id]: node },
      docs: { ...s.docs, [id]: createDocument(id, content, language, 'user', now) },
      // Creating a file opens it in a tab right away (create = open).
      openTabs: [...s.openTabs, id],
      activeFileId: id,
      activeTabId: id,
    }));
    syncProjection(get());
    // Auto-expand parent folder so the new file is visible.
    if (parentId) {
      const parent = get().nodes[parentId];
      if (parent && parent.type === 'folder' && !parent.expanded) {
        set((s) => ({
          nodes: { ...s.nodes, [parentId]: { ...s.nodes[parentId], expanded: true } },
        }));
      }
    }
    get().saveToStorage();
    return id;
  },

  createFolder: (name, parentId) => {
    assertNoDuplicateName(get().nodes, parentId, name);
    const id = genId();
    const now = Date.now();
    const node: FileNode = {
      id,
      name,
      type: 'folder',
      parentId,
      createdAt: now,
      updatedAt: now,
      expanded: true,
    };
    set((s) => ({
      nodes: { ...s.nodes, [id]: node },
    }));
    if (parentId) {
      const parent = get().nodes[parentId];
      if (parent && parent.type === 'folder' && !parent.expanded) {
        set((s) => ({
          nodes: { ...s.nodes, [parentId]: { ...s.nodes[parentId], expanded: true } },
        }));
      }
    }
    get().saveToStorage();
    return id;
  },

  renameNode: (id, name) => {
    const node = get().nodes[id];
    if (!node) return;
    // Reject renames that would collide with a sibling in the same
    // directory (excluding the node itself).
    assertNoDuplicateName(get().nodes, node.parentId, name, id);
    set((s) => ({
      nodes: {
        ...s.nodes,
        [id]: { ...s.nodes[id], name, updatedAt: Date.now() },
      },
    }));
    get().saveToStorage();
  },

  deleteNode: (id) => {
    set((s) => {
      const next = { ...s.nodes };
      // Recursively collect all descendants.
      const toDelete: string[] = [id];
      let changed = true;
      while (changed) {
        changed = false;
        for (const node of Object.values(next)) {
          if (toDelete.includes(node.parentId ?? '') && !toDelete.includes(node.id)) {
            toDelete.push(node.id);
            changed = true;
          }
        }
      }
      for (const did of toDelete) delete next[did];
      // 正文随节点一起删；否则 docs 会积累再也打不开的孤儿记录。
      const docs = { ...s.docs };
      for (const did of toDelete) {
        delete docs[did];
        dirtyDocs.delete(did);
      }
      // Remove deleted files from the tab bar too, reactivating a
      // neighbor via the same rule as closeTab when the active tab was
      // among them.
      let openTabs = s.openTabs;
      let activeTabId = s.activeTabId;
      for (const did of toDelete) {
        const r = closeTabPure(openTabs, did, activeTabId);
        openTabs = r.openTabs;
        activeTabId = r.activeTabId;
      }
      const activeFileId = toDelete.includes(s.activeFileId ?? '')
        ? activeTabId
        : s.activeFileId;
      return { nodes: next, docs, activeFileId, openTabs, activeTabId };
    });
    // 删掉的可能是当前正在编辑的文档：必须把投影同步到「下一个活着的文档」。
    //
    // 少了这一步的后果不是显示问题而是数据损坏：
    //   activeFileId 已经指向 B，editorContent 却还是 A 的正文；
    //   此时用户敲一个字 → updateDocText(B, "A 的全文 + 这个字") → B 被覆盖并落盘。
    //   而且点 B 的标签/文件树都会被 `activeFileId === id` 短路掉（"点了没反应"）。
    if (get().openTabs.length === 0) get().ensureDraft();
    syncProjection(get());
    get().saveToStorage();
  },

  moveNode: (id, newParentId) => {
    set((s) => {
      const node = s.nodes[id];
      if (!node) return s;
      // Prevent moving a folder into its own descendant.
      if (node.type === 'folder' && newParentId) {
        let cur: string | null = newParentId;
        while (cur) {
          if (cur === id) return s; // would create a cycle
          cur = s.nodes[cur]?.parentId ?? null;
        }
      }
      return {
        nodes: {
          ...s.nodes,
          [id]: { ...node, parentId: newParentId, updatedAt: Date.now() },
        },
      };
    });
    get().saveToStorage();
  },

  createDocFromText: (name, text, language = 'simple', parentId = null) =>
    get().createFile(name, parentId, text, language),

  /**
   * 打字路径。**唯一**会改变正文的入口。
   *
   * 调度落盘发生在 store 里，与「编辑器有没有挂载」无关 —— 这修掉了
   * 「编辑器隐藏时写入只落 localStorage、重新挂载被旧内容覆盖」的丢字路径。
   */
  updateDocText: (id, text) => {
    const cur = get().docs[id];
    if (!cur) return;
    if (cur.text === text) return; // 无变化不入脏，避免 CodeMirror 回灌抖动
    const next: Document = {
      ...cur,
      text,
      revision: nextDocRevision(cur, text),
      updatedAt: Date.now(),
    };
    // 只写 docs，**不碰 nodes**。
    //
    // 此前这里顺手把 nodes[id].updatedAt 也更新了，于是每按一个键都产生
    // 一个新的 nodes 对象引用 —— 而 FileTreeNode 每个实例都订阅整张 nodes
    // 并在渲染体里 Object.values().filter().sort()，一次按键就放大成 O(N²)。
    // 而 FileNode.updatedAt 全仓没有任何 UI 消费；要显示「最近修改」直接读
    // docs[id].updatedAt 即可。
    set((s) => ({ docs: { ...s.docs, [id]: next } }));
    dirtyDocs.set(id, next);
    getDocsSaver().schedule();
    syncProjection(get());
  },

  replaceDoc: (id, text) => {
    const cur = get().docs[id];
    if (cur) {
      if (cur.text === text) return;
      get().updateDocText(id, text);
      return;
    }
    // 节点在、文档缺（迁移异常/手工造的数据）：补一条而不是静默丢弃。
    if (get().nodes[id]?.type !== 'file') return;
    const doc = createDocument(id, text);
    set((s) => ({ docs: { ...s.docs, [id]: doc } }));
    dirtyDocs.set(id, doc);
    getDocsSaver().schedule();
    syncProjection(get());
  },

  replaceActiveDoc: (text) => {
    const id = get().activeFileId ?? get().ensureDraft();
    get().replaceDoc(id, text);
  },

  appendToActiveDoc: (text) => {
    const id = get().activeFileId ?? get().ensureDraft();
    const cur = get().docs[id]?.text ?? '';
    const next = cur.trim() ? `${cur.replace(/\s+$/, '')}\n\n${text}` : text;
    get().replaceDoc(id, next);
  },

  insertTextAtCursor: (text) => {
    // dispatchEvent 是同步的：编辑器在场就由它 preventDefault 并在光标处插入，
    // 否则立刻降级为追加。两条路都不会覆盖既有正文。
    if (typeof window !== 'undefined') {
      const evt = new CustomEvent('omnimath-insert-text', { detail: text, cancelable: true });
      window.dispatchEvent(evt);
      if (evt.defaultPrevented) return;
    }
    get().appendToActiveDoc(text);
  },

  ensureDraft: () => {
    const existing = get().nodes[DRAFT_DOC_ID];
    if (existing?.type === 'file') {
      if (!get().openTabs.includes(DRAFT_DOC_ID)) {
        set((s) => ({
          openTabs: [...s.openTabs, DRAFT_DOC_ID],
          activeTabId: DRAFT_DOC_ID,
          activeFileId: DRAFT_DOC_ID,
        }));
        syncProjection(get());
        get().saveToStorage();
      }
      return DRAFT_DOC_ID;
    }
    const now = Date.now();
    const doc = createDocument(DRAFT_DOC_ID, '', 'simple', 'scratch', now);
    set((s) => ({
      nodes: {
        ...s.nodes,
        [DRAFT_DOC_ID]: {
          id: DRAFT_DOC_ID,
          name: t('docUntitled'),
          type: 'file',
          parentId: null,
          createdAt: now,
          updatedAt: now,
        },
      },
      docs: { ...s.docs, [DRAFT_DOC_ID]: doc },
      openTabs: [...s.openTabs.filter((x) => x !== DRAFT_DOC_ID), DRAFT_DOC_ID],
      activeTabId: DRAFT_DOC_ID,
      activeFileId: DRAFT_DOC_ID,
    }));
    dirtyDocs.set(DRAFT_DOC_ID, doc);
    getDocsSaver().schedule();
    syncProjection(get());
    get().saveToStorage();
    return DRAFT_DOC_ID;
  },

  activeDocText: () => {
    const id = get().activeFileId;
    return id ? (get().docs[id]?.text ?? '') : '';
  },

  toggleFolderExpanded: (id) => {
    set((s) => {
      const node = s.nodes[id];
      if (!node || node.type !== 'folder') return s;
      // The UI treats `expanded === undefined` as expanded
      // (`node.expanded !== false`), so negating the raw value is wrong:
      // toggling an undefined-expanded folder used to set it to `true`,
      // producing no visible change on the first click. Negate the
      // *displayed* state instead.
      return {
        nodes: {
          ...s.nodes,
          [id]: { ...node, expanded: node.expanded === false },
        },
      };
    });
    get().saveToStorage();
  },

  getChildren: (parentId) => {
    const { nodes } = get();
    return Object.values(nodes)
      .filter((n) => n.parentId === parentId)
      .sort((a, b) => {
        // Folders first, then files; alphabetical within each group.
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return a.name.localeCompare(b.name, 'zh-CN');
      });
  },

  getPath: (id) => {
    const { nodes } = get();
    const parts: string[] = [];
    let cur: string | null = id;
    while (cur && nodes[cur]) {
      parts.unshift(nodes[cur].name);
      cur = nodes[cur].parentId;
    }
    return '/' + parts.join('/');
  },

  setActiveFile: (id) => {
    if (id !== null) {
      // Route through openFile so the tab bar always contains the file
      // shown in the editor.
      get().openFile(id);
      return;
    }
    set((s) => {
      // Keep the "tabs ⇒ active tab" invariant: fall back to the last
      // open tab instead of leaving the bar without an active file.
      const activeTabId =
        s.openTabs.length > 0 ? s.openTabs[s.openTabs.length - 1] : null;
      return { activeFileId: activeTabId, activeTabId };
    });
    // 一个 tab 都没有时不留空编辑器：给一个可写的草稿。
    if (!get().activeFileId) get().ensureDraft();
    syncProjection(get());
    get().saveToStorage();
  },

  openFile: (id) => {
    const node = get().nodes[id];
    if (!node || node.type !== 'file') return;
    set((s) => ({
      // Already open → just reactivate; otherwise append and activate.
      openTabs: s.openTabs.includes(id) ? s.openTabs : [...s.openTabs, id],
      activeTabId: id,
      activeFileId: id,
    }));
    // 正文由 store 载入编辑器投影，不再依赖 EditorPanel 的 effect。
    syncProjection(get());
    get().saveToStorage();
  },

  closeTab: (id) => {
    // 正文一直在 docs 里，关标签不丢内容（重开即恢复）。
    set((s) => {
      const { openTabs, activeTabId } = closeTabPure(s.openTabs, id, s.activeTabId);
      if (openTabs === s.openTabs) return s; // unknown id — no-op
      return { openTabs, activeTabId, activeFileId: activeTabId };
    });
    // 关掉最后一个标签后自动给一个未命名草稿，永远有地方可写。
    if (get().openTabs.length === 0) get().ensureDraft();
    syncProjection(get());
    get().saveToStorage();
  },

  loadFromStorage: async () => {
    // 并发闸：首屏的 EditorPanel 与 FilesPanel 在同一批 commit 里各自判断
    // `!loaded`，于是会**同时**调这个函数 —— 两遍读盘、两遍迁移/播种。
    // 第二遍晚到，还会把用户刚敲进去、尚在 400ms 防抖里的正文覆盖掉
    // （表现为「内容自己倒回上一版」）。这里让并发调用复用同一次加载。
    if (loadInFlight) return loadInFlight;
    loadInFlight = get()
      .loadWorkspaceFromDisk()
      .catch((err) => {
        // 读盘失败不该变成 unhandled rejection（调用方多是 `void loadFromStorage()`），
        // 否则界面上什么都不发生、控制台一条红字都没有。
        reportPersistenceFailure(FS_KEY, err, '脚本库读取失败，已保留当前内存状态。');
      })
      .finally(() => {
        loadInFlight = null;
      });
    return loadInFlight;
  },

  loadWorkspaceFromDisk: async () => {
    /* ── 1. 迁移前置：读老 localStorage 草稿（只读，顺带留一份备份） ── */
    const legacyEditorText = readLegacyEditorText();

    const migrationBackend = {
      readKv: (key: string) => backend.get(key),
      writeKv: (key: string, value: unknown) => backend.set(key, value),
      writeDocs: (docs: Document[]) => backend.putDocs(docs),
    };

    let result: MigrationResult;
    try {
      result = await migrateToV2({
        backend: migrationBackend,
        legacyEditorText,
        now: Date.now(),
        draftName: t('docUntitled'),
        recoveredName: t('docRecoveredDraft'),
      });
    } catch (err) {
      // 「读不到」≠「磁盘上没有」：冻结落盘，用内存默认树继续，绝不覆盖。
      persistenceBlocked = true;
      reportPersistenceFailure(
        FS_KEY,
        err,
        '脚本库读取失败：本次会话已暂停自动保存，以免覆盖已有文件。请导出重要脚本后重启应用。',
      );
      const { nodes, docs } = createDefaultWorkspace();
      set({ nodes, docs, activeFileId: null, openTabs: [], activeTabId: null, loaded: true });
      return;
    }

    if (result.status === 'aborted') {
      // 结构无法识别：同样冻结，绝不猜、绝不 seed 覆盖。
      persistenceBlocked = true;
      reportPersistenceFailure(
        FS_KEY,
        new Error(`migration aborted: ${result.reason}`),
        '脚本库结构无法识别：本次会话已暂停自动保存。请备份后联系支持。',
      );
      const { nodes, docs } = createDefaultWorkspace();
      set({ nodes, docs, activeFileId: null, openTabs: [], activeTabId: null, loaded: true });
      return;
    }

    if (result.status === 'migrated') {
      set({
        nodes: result.nodes,
        docs: result.docs,
        openTabs: result.openTabs,
        activeTabId: result.activeTabId,
        activeFileId: result.activeTabId,
        loaded: true,
      });
      if (!result.activeTabId) get().ensureDraft();
      syncProjection(get());
      return;
    }

    /* ── 2. already-v2 / fresh：读 v2 树与文档 ── */
    let tree: Partial<PersistedFS> | null = null;
    let loadedDocs: Document[] = [];
    try {
      tree = (await backend.get(FS_KEY)) as Partial<PersistedFS> | null;
      loadedDocs = await backend.getAllDocs();
    } catch (err) {
      persistenceBlocked = true;
      reportPersistenceFailure(FS_KEY, err, '脚本库读取失败：本次会话已暂停自动保存。');
      const { nodes, docs } = createDefaultWorkspace();
      set({ nodes, docs, activeFileId: null, openTabs: [], activeTabId: null, loaded: true });
      return;
    }

    if (tree && tree.nodes && typeof tree.nodes === 'object') {
      const docs: Record<DocId, Document> = {};
      for (const d of loadedDocs) {
        // 只认「节点还在」的文档。
        // 此前是全量灌入 —— 于是删掉的文件，正文还留在 IndexedDB 里，
        // 下次启动又被读回内存，「删除」在存储层根本不成立（只增不减）。
        // 这里按当前树过滤：孤儿文档不再复活（空间回收留到后续 GC）。
        if (d && typeof d.id === 'string' && tree.nodes[d.id]) docs[d.id] = d;
      }
      // 有节点没文档（异常/半写）：补空文档，保证编辑器一定能打开。
      let repaired = false;
      for (const [id, node] of Object.entries(tree.nodes)) {
        if (node.type === 'file' && !docs[id]) {
          docs[id] = createDocument(id, '', 'simple', 'recovered');
          repaired = true;
        }
      }
      const { openTabs, activeTabId } = sanitizeRestoredTabs(tree.nodes, tree);
      set({
        nodes: tree.nodes,
        docs,
        openTabs,
        activeTabId,
        activeFileId: activeTabId,
        loaded: true,
      });
      if (repaired) {
        dirtyDocs = new Map(Object.entries(docs));
        getDocsSaver().schedule();
      }
      if (!activeTabId) get().ensureDraft();
      syncProjection(get());
      return;
    }

    /* ── 3. 真·首启：种示例并落盘 ── */
    const { nodes, docs } = createDefaultWorkspace();
    const seedFileId = findFirstFileId(nodes);
    set({
      nodes,
      docs,
      openTabs: seedFileId ? [seedFileId] : [],
      activeTabId: seedFileId,
      activeFileId: seedFileId,
      loaded: true,
      autoRunOnce: true,
    });
    syncProjection(get());
    try {
      await backend.set(FS_KEY, persistPayload(get()));
      await backend.putDocs(Object.values(docs));
      await backend.set(MIGRATION_SCHEMA_KEY, { version: 2, at: Date.now() });
    } catch (err) {
      reportPersistenceFailure(FS_KEY, err);
    }
  },

  saveToStorage: () => {
    // 读取失败过的会话不写：落一次就是一整棵树的覆盖，代价不可逆。
    if (persistenceBlocked) return;
    getFsSaver(get).schedule();
  },
}));
