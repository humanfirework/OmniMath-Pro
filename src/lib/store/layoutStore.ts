// 布局状态管理 — 独立于 workbench store，避免主 store 膨胀
// 管理：预览面板位置（右侧 / 下方）、简单模式预览尺寸、
// 工作室壳（草稿栏 / 助手抽屉）的宽度。
// 持久化到 localStorage，键名 omnimath-layout-v1

import { create } from 'zustand';
import { createSaver, type Saver } from './persistence';

export type PreviewPosition = 'right' | 'bottom';
export type PreviewSize = 'compact' | 'large';

/** 草稿栏宽度约束（px）。 */
export const SHEET_WIDTH_DEFAULT = 340;
export const SHEET_WIDTH_MIN = 240;
export const SHEET_WIDTH_MAX = 680;
/** 助手抽屉宽度约束（px）。 */
export const ASSISTANT_WIDTH_DEFAULT = 380;
export const ASSISTANT_WIDTH_MIN = 300;
export const ASSISTANT_WIDTH_MAX = 720;

interface LayoutState {
  /** 预览面板相对编辑器的位置 */
  previewPosition: PreviewPosition;
  /** 简单模式公式预览尺寸（影响 min-height） */
  previewSize: PreviewSize;
  /** 工作室左侧草稿栏宽度（px）。 */
  sheetWidth: number;
  /** 工作室右侧助手抽屉宽度（px）。 */
  assistantWidth: number;

  setPreviewPosition: (p: PreviewPosition) => void;
  setPreviewSize: (s: PreviewSize) => void;
  togglePreviewPosition: () => void;
  setSheetWidth: (w: number) => void;
  setAssistantWidth: (w: number) => void;
  resetSheetWidth: () => void;
  resetAssistantWidth: () => void;

  saveToStorage: () => void;
  loadFromStorage: () => void;
  resetToDefaults: () => void;
}

export const LAYOUT_KEY = 'omnimath-layout-v1';

interface PersistedLayout {
  previewPosition: PreviewPosition;
  previewSize: PreviewSize;
  sheetWidth?: number;
  assistantWidth?: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Math.round(v)));
}

/** 懒建写入器（`create()` 内的 `get` 在模块求值时尚不可用）。 */
let layoutSaver: Saver | null = null;
function getLayoutSaver(get: () => LayoutState): Saver {
  if (!layoutSaver) {
    layoutSaver = createSaver({
      key: LAYOUT_KEY,
      debounceMs: 300,
      serialize: () => {
        const s = get();
        const payload: PersistedLayout = {
          previewPosition: s.previewPosition,
          previewSize: s.previewSize,
          sheetWidth: s.sheetWidth,
          assistantWidth: s.assistantWidth,
        };
        return JSON.stringify(payload);
      },
    });
  }
  return layoutSaver;
}

export const useLayoutStore = create<LayoutState>((set, get) => ({
  previewPosition: 'right',
  previewSize: 'compact',
  sheetWidth: SHEET_WIDTH_DEFAULT,
  assistantWidth: ASSISTANT_WIDTH_DEFAULT,

  setPreviewPosition: (p) => {
    set({ previewPosition: p });
    get().saveToStorage();
  },
  setPreviewSize: (s) => {
    set({ previewSize: s });
    get().saveToStorage();
  },
  togglePreviewPosition: () => {
    set((s) => ({ previewPosition: s.previewPosition === 'right' ? 'bottom' : 'right' }));
    get().saveToStorage();
  },
  setSheetWidth: (w) => {
    if (!Number.isFinite(w)) return;
    set({ sheetWidth: clamp(w, SHEET_WIDTH_MIN, SHEET_WIDTH_MAX) });
    get().saveToStorage();
  },
  setAssistantWidth: (w) => {
    if (!Number.isFinite(w)) return;
    set({ assistantWidth: clamp(w, ASSISTANT_WIDTH_MIN, ASSISTANT_WIDTH_MAX) });
    get().saveToStorage();
  },
  resetSheetWidth: () => {
    set({ sheetWidth: SHEET_WIDTH_DEFAULT });
    get().saveToStorage();
  },
  resetAssistantWidth: () => {
    set({ assistantWidth: ASSISTANT_WIDTH_DEFAULT });
    get().saveToStorage();
  },

  saveToStorage: () => {
    getLayoutSaver(get).schedule();
  },
  loadFromStorage: () => {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(LAYOUT_KEY);
      if (!raw) return;
      const data = JSON.parse(raw) as Partial<PersistedLayout>;
      if (data.previewPosition === 'right' || data.previewPosition === 'bottom') {
        set({ previewPosition: data.previewPosition });
      }
      if (data.previewSize === 'compact' || data.previewSize === 'large') {
        set({ previewSize: data.previewSize });
      }
      if (typeof data.sheetWidth === 'number' && Number.isFinite(data.sheetWidth)) {
        set({ sheetWidth: clamp(data.sheetWidth, SHEET_WIDTH_MIN, SHEET_WIDTH_MAX) });
      }
      if (typeof data.assistantWidth === 'number' && Number.isFinite(data.assistantWidth)) {
        set({ assistantWidth: clamp(data.assistantWidth, ASSISTANT_WIDTH_MIN, ASSISTANT_WIDTH_MAX) });
      }
    } catch {
      // ignore parse errors
    }
  },
  resetToDefaults: () => {
    set({
      previewPosition: 'right',
      previewSize: 'compact',
      sheetWidth: SHEET_WIDTH_DEFAULT,
      assistantWidth: ASSISTANT_WIDTH_DEFAULT,
    });
    get().saveToStorage();
  },
}));
