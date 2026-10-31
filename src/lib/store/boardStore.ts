'use client';

import { create } from 'zustand';
import { EMPTY_DOC, type BoardBackground, type BoardDoc, type BoardObject, type BoardView } from '@/lib/board/types';
import { readLegacyBoard } from '@/lib/board/migrate';

/**
 * 白板 store —— 唯一真源。
 *
 * 之前所有状态都在 `WhiteboardCanvas` 里：`useState(strokes)`、两份 undo/redo
 * 数组、`localStorage` 手写读写。后果是三重的：
 *   · 组件一卸载（切到别的视图）状态就没了，只能靠序列化整包塞回 localStorage；
 *   · 除了画布自己，没有任何模块能读到「板子上有什么」，所以白板送不到脚本/绘图；
 *   · 撤销栈存的是整个笔迹数组的快照，大板子一页上万点，压 50 层就是几十 MB。
 *
 * 这里把它挪到 store：对象数组是唯一真相，撤销栈只记「变更前后的对象列表」
 * （对象按约定不可变，浅拷贝足够），选择态与视口也在此。
 */

const STORAGE_KEY = 'omnimath-board-v2';
const HISTORY_LIMIT = 50;

interface Patch {
  before: BoardObject[];
  after: BoardObject[];
  label: string;
}

export interface BoardState {
  doc: BoardDoc;
  /** 选中对象 id。P2 只用于高亮，P3 起支持拖动与改属性。 */
  selection: string[];
  undo: Patch[];
  redo: Patch[];
  hydrated: boolean;
  /** 迁移时被跳过的坏对象数（如实告知，不静默吞掉）。 */
  skippedOnLoad: number;
  /** 落盘失败原因（配额/序列化）。null 表示正常。 */
  persistError: string | null;

  hydrate: () => void;
  setView: (view: BoardView) => void;
  setBackground: (background: BoardDoc['background']) => void;

  addObject: (obj: BoardObject, label?: string) => void;
  addObjects: (objs: BoardObject[], label?: string) => void;
  /** 整表替换（绘制完成 / 擦除结算 / 导入）。一次动作一条撤销。 */
  replaceAll: (objs: BoardObject[], label?: string) => void;
  updateObjects: (ids: string[], patch: Partial<BoardObject>, label?: string) => void;
  removeObjects: (ids: string[], label?: string) => void;
  clear: () => void;
  setSelection: (ids: string[]) => void;

  undoStep: () => void;
  redoStep: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
}

function cloneObjects(list: BoardObject[]): BoardObject[] {
  // 对象按约定不可变（更新时总是造新对象），这里只需浅拷贝数组本身。
  return list.slice();
}

function loadInitial(): { doc: BoardDoc; skipped: number } {
  if (typeof window === 'undefined') return { doc: { ...EMPTY_DOC }, skipped: 0 };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BoardDoc>;
      if (parsed && parsed.version === 2 && Array.isArray(parsed.objects)) {
        return {
          doc: {
            version: 2,
            objects: parsed.objects,
            view: parsed.view ?? { k: 1, x: 0, y: 0 },
            background: parsed.background ?? 'dot',
          },
          skipped: 0,
        };
      }
    }
  } catch {
    // 落到下面走旧数据迁移
  }
  const legacy = readLegacyBoard();
  return { doc: legacy.doc, skipped: legacy.skipped };
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;

export const useBoardStore = create<BoardState>()((set, get) => ({
  doc: { ...EMPTY_DOC },
  selection: [],
  undo: [],
  redo: [],
  hydrated: false,
  skippedOnLoad: 0,
  persistError: null,

  hydrate: () => {
    if (get().hydrated) return;
    const { doc, skipped } = loadInitial();
    set({ doc, skippedOnLoad: skipped, hydrated: true });
  },

  setView: (view) => set((s) => ({ doc: { ...s.doc, view } })),

  setBackground: (background) => {
    const before = get().doc.objects;
    set((s) => ({
      doc: { ...s.doc, background },
      undo: pushPatch(s.undo, { before: cloneObjects(before), after: cloneObjects(before), label: '背景' }),
      redo: [],
    }));
    schedulePersist();
  },

  addObject: (obj, label = '绘制') => get().addObjects([obj], label),

  addObjects: (objs, label = '绘制') => {
    if (objs.length === 0) return;
    const before = get().doc.objects;
    const after = [...before, ...objs];
    set((s) => ({
      doc: { ...s.doc, objects: after },
      undo: pushPatch(s.undo, { before: cloneObjects(before), after: cloneObjects(after), label }),
      redo: [],
    }));
    schedulePersist();
  },

  replaceAll: (objs, label = '绘制') => {
    const before = get().doc.objects;
    if (before === objs) return;
    set((s) => ({
      doc: { ...s.doc, objects: objs },
      undo: pushPatch(s.undo, { before: cloneObjects(before), after: cloneObjects(objs), label }),
      redo: [],
    }));
    schedulePersist();
  },

  updateObjects: (ids, patch, label = '修改') => {
    const before = get().doc.objects;
    const idSet = new Set(ids);
    let changed = false;
    const after = before.map((obj) => {
      if (!idSet.has(obj.id)) return obj;
      changed = true;
      return { ...obj, ...patch } as BoardObject;
    });
    if (!changed) return;
    set((s) => ({
      doc: { ...s.doc, objects: after },
      undo: pushPatch(s.undo, { before: cloneObjects(before), after: cloneObjects(after), label }),
      redo: [],
    }));
    schedulePersist();
  },

  removeObjects: (ids, label = '删除') => {
    if (ids.length === 0) return;
    const before = get().doc.objects;
    const idSet = new Set(ids);
    const after = before.filter((o) => !idSet.has(o.id));
    if (after.length === before.length) return;
    set((s) => ({
      doc: { ...s.doc, objects: after },
      selection: s.selection.filter((id) => !idSet.has(id)),
      undo: pushPatch(s.undo, { before: cloneObjects(before), after: cloneObjects(after), label }),
      redo: [],
    }));
    schedulePersist();
  },

  clear: () => {
    const before = get().doc.objects;
    if (before.length === 0) return;
    set((s) => ({
      doc: { ...s.doc, objects: [] },
      selection: [],
      undo: pushPatch(s.undo, { before: cloneObjects(before), after: [], label: '清空' }),
      redo: [],
    }));
    schedulePersist();
  },

  setSelection: (ids) => set({ selection: ids }),

  undoStep: () => {
    const { undo } = get();
    const patch = undo[undo.length - 1];
    if (!patch) return;
    set((s) => ({
      doc: { ...s.doc, objects: cloneObjects(patch.before) },
      undo: s.undo.slice(0, -1),
      redo: [...s.redo, patch],
    }));
    schedulePersist();
  },

  redoStep: () => {
    const { redo } = get();
    const patch = redo[redo.length - 1];
    if (!patch) return;
    set((s) => ({
      doc: { ...s.doc, objects: cloneObjects(patch.after) },
      undo: [...s.undo, patch],
      redo: s.redo.slice(0, -1),
    }));
    schedulePersist();
  },

  canUndo: () => get().undo.length > 0,
  canRedo: () => get().redo.length > 0,
}));

function pushPatch(stack: Patch[], patch: Patch): Patch[] {
  const next = [...stack, patch];
  return next.length > HISTORY_LIMIT ? next.slice(next.length - HISTORY_LIMIT) : next;
}

/** 300ms 合并写入：连续绘制时不必每笔都序列化整张板。 */
function schedulePersist() {
  if (typeof window === 'undefined') return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const { doc } = useBoardStore.getState();
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...doc, view: { k: 1, x: 0, y: 0 } }));
      useBoardStore.setState({ persistError: null });
    } catch (err) {
      // 配额满时不再静默吞：把原因留在 store 上，状态栏可见。
      useBoardStore.setState({ persistError: (err as Error)?.message ?? '保存失败' });
    }
  }, 300);
}

export { STORAGE_KEY as BOARD_STORAGE_KEY };
