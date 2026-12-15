'use client';

import { create } from 'zustand';
import type { Artifact, Thread, ThreadMessage } from './types';
import { uid } from './types';

/**
 * 新壳的状态：会话 + 消息 + 产物。
 *
 * 持久化到 localStorage（键 omnimath-v2），200ms 合并写。
 * 存的是「可重建的参数」而不是采样数据，所以体积可控。
 */

export const V2_STORAGE_KEY = 'omnimath-v2';

interface Snapshot {
  threads: Thread[];
  artifacts: Record<string, Artifact>;
  activeThreadId: string | null;
}

export interface V2State extends Snapshot {
  openArtifactId: string | null;
  hydrated: boolean;

  hydrate: () => void;
  newThread: () => string;
  selectThread: (id: string) => void;
  deleteThread: (id: string) => void;
  renameThread: (id: string, title: string) => void;

  appendMessage: (threadId: string, msg: ThreadMessage) => void;
  updateMessage: (threadId: string, messageId: string, patch: Partial<ThreadMessage>) => void;

  addArtifact: (artifact: Artifact) => void;
  openArtifact: (id: string | null) => void;
}

function load(): Snapshot {
  const empty: Snapshot = { threads: [], artifacts: {}, activeThreadId: null };
  if (typeof window === 'undefined') return empty;
  try {
    const raw = window.localStorage.getItem(V2_STORAGE_KEY);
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

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSave() {
  if (typeof window === 'undefined') return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const { threads, artifacts, activeThreadId } = useV2Store.getState();
    try {
      window.localStorage.setItem(
        V2_STORAGE_KEY,
        JSON.stringify({ threads, artifacts, activeThreadId }),
      );
    } catch {
      /* 配额满时不影响当前会话；下次裁剪后重试 */
    }
  }, 200);
}

export const useV2Store = create<V2State>()((set, get) => ({
  threads: [],
  artifacts: {},
  activeThreadId: null,
  openArtifactId: null,
  hydrated: false,

  hydrate: () => {
    if (get().hydrated) return;
    const snap = load();
    set({ ...snap, hydrated: true });
  },

  newThread: () => {
    const id = uid('th');
    const now = Date.now();
    const thread: Thread = { id, title: '新会话', messages: [], createdAt: now, updatedAt: now };
    set((s) => ({
      threads: [thread, ...s.threads],
      activeThreadId: id,
      openArtifactId: null,
    }));
    scheduleSave();
    return id;
  },

  selectThread: (id) => {
    if (!get().threads.some((t) => t.id === id)) return;
    set({ activeThreadId: id, openArtifactId: null });
    scheduleSave();
  },

  deleteThread: (id) => {
    set((s) => {
      const removed = s.threads.find((t) => t.id === id);
      const threads = s.threads.filter((t) => t.id !== id);
      // 只清理不再被其它会话引用的产物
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
      return {
        threads,
        artifacts,
        activeThreadId,
        openArtifactId: s.openArtifactId && artifacts[s.openArtifactId] ? s.openArtifactId : null,
      };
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

  openArtifact: (id) => set({ openArtifactId: id }),
}));
