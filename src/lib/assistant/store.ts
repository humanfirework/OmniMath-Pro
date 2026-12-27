'use client';

import { create } from 'zustand';
import { t } from '@/lib/i18n';
import { createSaver } from '@/lib/store/persistence';
import type { Artifact, Thread, ThreadMessage } from './types';
import { uid } from './types';

/**
 * 助手的状态：会话 + 消息 + 笔记。
 *
 * 落盘走 lib/store/persistence 的 createSaver：防抖、连续变更有最长等待、
 * 页面隐藏 / 关闭时强制写入、写失败必须上报 —— 与工作台其它 store 同一套纪律。
 * 存储键沿用早期的 `omnimath-v2`，用户已有的会话不丢。
 */

export const ASSISTANT_STORAGE_KEY = 'omnimath-v2';

interface Snapshot {
  threads: Thread[];
  artifacts: Record<string, Artifact>;
  activeThreadId: string | null;
}

export interface AssistantState extends Snapshot {
  hydrated: boolean;

  hydrate: () => void;
  newThread: () => string;
  selectThread: (id: string) => void;
  deleteThread: (id: string) => void;
  renameThread: (id: string, title: string) => void;

  appendMessage: (threadId: string, msg: ThreadMessage) => void;
  updateMessage: (threadId: string, messageId: string, patch: Partial<ThreadMessage>) => void;

  addArtifact: (artifact: Artifact) => void;
}

function load(): Snapshot {
  const empty: Snapshot = { threads: [], artifacts: {}, activeThreadId: null };
  if (typeof window === 'undefined') return empty;
  try {
    const raw = window.localStorage.getItem(ASSISTANT_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<Snapshot>;
    if (!parsed || !Array.isArray(parsed.threads)) return empty;
    return {
      threads: parsed.threads,
      artifacts: parsed.artifacts && typeof parsed.artifacts === 'object' ? parsed.artifacts : {},
      activeThreadId: parsed.activeThreadId ?? null,
    };
  } catch {
    return empty;
  }
}

const saver = createSaver({
  key: ASSISTANT_STORAGE_KEY,
  serialize: () => {
    const { threads, artifacts, activeThreadId } = useAssistantStore.getState();
    return JSON.stringify({ threads, artifacts, activeThreadId });
  },
  debounceMs: 200,
});

function scheduleSave() {
  if (typeof window !== 'undefined') saver.schedule();
}

export const useAssistantStore = create<AssistantState>()((set, get) => ({
  threads: [],
  artifacts: {},
  activeThreadId: null,
  hydrated: false,

  hydrate: () => {
    if (get().hydrated) return;
    const snap = load();
    set({ ...snap, hydrated: true });
  },

  newThread: () => {
    const id = uid('th');
    const now = Date.now();
    const thread: Thread = { id, title: t('studio.newChat'), messages: [], createdAt: now, updatedAt: now };
    set((s) => ({ threads: [thread, ...s.threads], activeThreadId: id }));
    scheduleSave();
    return id;
  },

  selectThread: (id) => {
    if (!get().threads.some((t) => t.id === id)) return;
    set({ activeThreadId: id });
    scheduleSave();
  },

  deleteThread: (id) => {
    set((s) => {
      const removed = s.threads.find((t) => t.id === id);
      const threads = s.threads.filter((t) => t.id !== id);
      // 只清理不再被其它会话引用的笔记
      const stillReferenced = new Set<string>();
      for (const t of threads) {
        for (const m of t.messages) for (const a of m.artifactIds ?? []) stillReferenced.add(a);
      }
      const artifacts = { ...s.artifacts };
      for (const m of removed?.messages ?? []) {
        for (const a of m.artifactIds ?? []) {
          if (!stillReferenced.has(a)) delete artifacts[a];
        }
      }
      const activeThreadId =
        s.activeThreadId === id ? (threads[0]?.id ?? null) : s.activeThreadId;
      return { threads, artifacts, activeThreadId };
    });
    scheduleSave();
  },

  renameThread: (id, title) => {
    const clean = title.trim();
    if (!clean) return;
    set((s) => ({
      threads: s.threads.map((t) => (t.id === id ? { ...t, title: clean } : t)),
    }));
    scheduleSave();
  },

  appendMessage: (threadId, msg) => {
    set((s) => ({
      threads: s.threads.map((t) =>
        t.id === threadId
          ? { ...t, messages: [...t.messages, msg], updatedAt: Date.now() }
          : t,
      ),
    }));
    scheduleSave();
  },

  updateMessage: (threadId, messageId, patch) => {
    set((s) => ({
      threads: s.threads.map((t) =>
        t.id === threadId
          ? {
              ...t,
              updatedAt: Date.now(),
              messages: t.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m)),
            }
          : t,
      ),
    }));
    scheduleSave();
  },

  addArtifact: (artifact) => {
    set((s) => ({ artifacts: { ...s.artifacts, [artifact.id]: artifact } }));
    scheduleSave();
  },
}));
