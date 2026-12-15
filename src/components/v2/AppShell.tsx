'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { hasAPIKey, loadAIConfig, type AIMessage } from '@/lib/ai-client';
import { useV2Store } from '@/lib/v2/store';
import { runAgentTurn } from '@/lib/v2/agent';
import { deriveTitle, uid, type ThreadMessage } from '@/lib/v2/types';
import { ThreadList } from './ThreadList';
import { Conversation } from './Conversation';
import { Composer } from './Composer';
import { ArtifactCanvas } from './ArtifactCanvas';
import { SettingsDialog } from './SettingsDialog';

const SUGGESTIONS = [
  '画 y = sin(x) 以及它的导数，并在同一张图里对比',
  '解方程 x^3 - 6x^2 + 11x - 6 = 0，并写出步骤',
  '画出 z = x^2 - y^2 的三维曲面',
  '用笔记整理：导数的几何意义，配一个例子',
];

const THEME_KEY = 'omnimath-v2-theme';

function Welcome({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="mx-auto flex max-w-[760px] flex-col items-center px-6 pt-[14vh] text-center">
      <h1 className="v-serif mb-3 text-[34px] font-medium leading-tight tracking-tight">
        今天想弄懂什么数学？
      </h1>
      <p className="v-muted mb-8 max-w-[520px] text-[14px]">
        直接说出你的问题。我可以画 2D / 3D 图像、解方程、精确计算，并把结果整理成笔记。
      </p>
      <div className="grid w-full max-w-[620px] gap-2 sm:grid-cols-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => onPick(s)}
            className="v-surface v-border v-shadow hover:v-surface-2 v-text rounded-xl border px-4 py-3 text-left text-[13px] leading-relaxed transition-colors"
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

export function AppShell() {
  const hydrate = useV2Store((s) => s.hydrate);
  const hydrated = useV2Store((s) => s.hydrated);
  const threads = useV2Store((s) => s.threads);
  const activeThreadId = useV2Store((s) => s.activeThreadId);
  const thread = threads.find((t) => t.id === activeThreadId) ?? null;

  const [busy, setBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dark, setDark] = useState(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // 主题：初始化 + 切换（作用在 <html> 的 dark 类上，与旧壳共用 theme-boot 约定）
  useEffect(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'light') document.documentElement.classList.remove('dark');
      if (saved === 'dark') document.documentElement.classList.add('dark');
      setDark(document.documentElement.classList.contains('dark'));
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    // 首次进入时未配置 Key，给出低干扰的提示（不打断）
    if (hydrated && !hasAPIKey()) {
      const t = setTimeout(() => setSettingsOpen(true), 600);
      return () => clearTimeout(t);
    }
  }, [hydrated]);

  const toggleTheme = useCallback(() => {
    const isDark = document.documentElement.classList.contains('dark');
    const next = !isDark;
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem(THEME_KEY, next ? 'dark' : 'light');
    } catch {
      /* ignore */
    }
    setDark(next);
  }, []);

  const handleSend = useCallback(async (text: string) => {
    const st = useV2Store.getState();
    let threadId = st.activeThreadId;
    if (!threadId) threadId = st.newThread();
    const current = useV2Store.getState().threads.find((t) => t.id === threadId);
    if (!current) return;

    if (current.messages.length === 0 && current.title === '新会话') {
      st.renameThread(threadId, deriveTitle(text));
    }

    const userMsg: ThreadMessage = {
      id: uid('m'),
      role: 'user',
      content: text,
      ts: Date.now(),
      status: 'done',
    };
    useV2Store.getState().appendMessage(threadId, userMsg);

    const assistantId = uid('m');
    useV2Store.getState().appendMessage(threadId, {
      id: assistantId,
      role: 'assistant',
      content: '',
      ts: Date.now(),
      status: 'streaming',
    });

    if (!hasAPIKey()) {
      useV2Store.getState().updateMessage(threadId, assistantId, {
        status: 'error',
        error: 'NO_API_KEY',
      });
      setSettingsOpen(true);
      return;
    }

    const history: AIMessage[] = [...current.messages, userMsg]
      .filter((m) => m.content.trim() && !(m.role === 'assistant' && m.status === 'error'))
      .map((m) => ({ role: m.role, content: m.content }));

    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    try {
      await runAgentTurn({ threadId, assistantId, history, signal: controller.signal });
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  }, []);

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const model = typeof window !== 'undefined' ? loadAIConfig().model : '';
  const hasMessages = (thread?.messages.length ?? 0) > 0;

  return (
    <div className="app-v2 flex h-screen w-full overflow-hidden">
      <ThreadList onOpenSettings={() => setSettingsOpen(true)} />

      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b v-border px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <h1 className="v-serif min-w-0 truncate text-[15px] font-medium">
              {thread?.title ?? '新会话'}
            </h1>
            {model && (
              <span className="v-faint hidden rounded-full border v-border px-2 py-0.5 font-mono text-[11px] sm:inline">
                {model}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            className="v-icon-btn grid size-8 place-items-center rounded-lg"
            aria-label={dark ? '切换到浅色' : '切换到深色'}
            title={dark ? '浅色模式' : '深色模式'}
          >
            {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
        </header>

        <section className="min-h-0 flex-1 overflow-y-auto">
          {hydrated && thread && hasMessages ? (
            <Conversation thread={thread} />
          ) : (
            <Welcome onPick={(text) => void handleSend(text)} />
          )}
        </section>

        <Composer busy={busy} onSend={(text) => void handleSend(text)} onStop={handleStop} />
      </main>

      <ArtifactCanvas />

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
