'use client';

/**
 * 助手抽屉 —— 可选的侧栏，不是主舞台。
 *
 * 打开才出现；没配置模型时只在对话里说明一句，不弹窗、不打断。
 * 它做的「实事」都落在草稿里（画图、解方程、求导、计算），
 * 抽屉本身只承载解释与笔记。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, History, MessageSquare, Plus, Settings2, Trash2, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { hasAPIKey, loadAIConfig, type AIMessage } from '@/lib/ai-client';
import { useAssistantStore } from '@/lib/assistant/store';
import { runAgentTurn } from '@/lib/assistant/agent';
import { deriveTitle, uid, type Artifact, type ThreadMessage } from '@/lib/assistant/types';
import { useStudioStore } from '@/lib/store/studioStore';
import { useFileSystemStore } from '@/lib/store/fileSystemStore';
import { useWorkbenchStore } from '@/lib/store/workbench';
import {
  useLayoutStore,
  ASSISTANT_WIDTH_MIN,
  ASSISTANT_WIDTH_MAX,
} from '@/lib/store/layoutStore';
import { Conversation } from './Conversation';
import { Composer } from './Composer';
import { Markdown } from './Markdown';
import { DragHandle } from './DragHandle';

const EXAMPLE_KEYS = ['studio.examplePlot', 'studio.exampleSolve', 'studio.exampleNote', 'studio.exampleExplain'] as const;

export function AssistantDrawer() {
  const t = useT();
  const hydrate = useAssistantStore((s) => s.hydrate);
  const threads = useAssistantStore((s) => s.threads);
  const artifacts = useAssistantStore((s) => s.artifacts);
  const activeThreadId = useAssistantStore((s) => s.activeThreadId);
  const thread = threads.find((x) => x.id === activeThreadId) ?? null;
  const setAssistantOpen = useStudioStore((s) => s.setAssistantOpen);
  const setSettingsOpen = useStudioStore((s) => s.setSettingsOpen);
  const assistantWidth = useLayoutStore((s) => s.assistantWidth);
  const setAssistantWidth = useLayoutStore((s) => s.setAssistantWidth);
  const resetAssistantWidth = useLayoutStore((s) => s.resetAssistantWidth);

  const [busy, setBusy] = useState(false);
  const [noteId, setNoteId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  // 助手深度嵌入：空对话时也让用户看到它已经连着哪份文件，而不是盲聊。
  const activeFileName = useFileSystemStore((s) =>
    s.activeFileId ? (s.nodes[s.activeFileId]?.name ?? null) : null,
  );
  const draftLines = useWorkbenchStore((s) => s.editorContent.split('\n').length);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // 切换会话 / 关闭再开时回到对话，不要停在上一篇笔记里。
  useEffect(() => {
    setNoteId(null);
    setHistoryOpen(false);
  }, [activeThreadId]);

  const handleSend = useCallback(
    async (text: string) => {
      const st = useAssistantStore.getState();
      let threadId = st.activeThreadId;
      if (!threadId) threadId = st.newThread();
      const current = useAssistantStore.getState().threads.find((x) => x.id === threadId);
      if (!current) return;

      if (current.messages.length === 0 && current.title === t('studio.newChat')) {
        st.renameThread(threadId, deriveTitle(text));
      }

      const userMsg: ThreadMessage = { id: uid('m'), role: 'user', content: text, ts: Date.now(), status: 'done' };
      useAssistantStore.getState().appendMessage(threadId, userMsg);

      const assistantId = uid('m');
      useAssistantStore.getState().appendMessage(threadId, {
        id: assistantId,
        role: 'assistant',
        content: '',
        ts: Date.now(),
        status: 'streaming',
      });

      if (!hasAPIKey()) {
        useAssistantStore.getState().updateMessage(threadId, assistantId, { status: 'error', error: 'NO_API_KEY' });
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
    },
    [t],
  );

  const note: Artifact | undefined = noteId ? artifacts[noteId] : undefined;
  const model = typeof window !== 'undefined' ? loadAIConfig().model : '';
  const hasMessages = (thread?.messages.length ?? 0) > 0;

  return (
    <>
      <DragHandle
        side="left"
        width={assistantWidth}
        min={ASSISTANT_WIDTH_MIN}
        max={ASSISTANT_WIDTH_MAX}
        onResize={setAssistantWidth}
        onReset={resetAssistantWidth}
        label="调整助手抽屉宽度"
      />
      <aside
        className="omni-drawer relative flex h-full shrink-0 flex-col max-md:w-full"
        style={{ width: assistantWidth }}
        aria-label={t('studio.assistant')}
      >
      <header className="flex h-10 shrink-0 items-center gap-1 border-b px-2 omni-hairline">
        {note ? (
          <>
            <button type="button" className="omni-btn" onClick={() => setNoteId(null)}>
              {t('studio.noteBack')}
            </button>
            <span className="flex-1" />
            <button type="button" className="omni-btn" onClick={() => setAssistantOpen(false)} aria-label={t('studio.close')}>
              <X className="size-3.5" />
            </button>
          </>
        ) : (
          <>
            <MessageSquare className="omni-ink-muted ml-1 size-3.5" />
            <span className="text-sm font-semibold">{t('studio.assistant')}</span>
            {model && <span className="omni-ink-muted truncate font-mono text-2xs">{model}</span>}
            <span className="flex-1" />
            <button
              type="button"
              className="omni-btn"
              onClick={() => setHistoryOpen((v) => !v)}
              aria-label="历史对话"
              title={`历史对话（${threads.length}）`}
              aria-expanded={historyOpen}
              aria-pressed={historyOpen}
            >
              <History className="size-3.5" />
            </button>
            <button
              type="button"
              className="omni-btn"
              onClick={() => useAssistantStore.getState().newThread()}
              aria-label={t('studio.newChat')}
              title={t('studio.newChat')}
            >
              <Plus className="size-3.5" />
            </button>
            <button type="button" className="omni-btn" onClick={() => setSettingsOpen(true)} aria-label={t('studio.settings')}>
              <Settings2 className="size-3.5" />
            </button>
            <button type="button" className="omni-btn" onClick={() => setAssistantOpen(false)} aria-label={t('studio.close')}>
              <X className="size-3.5" />
            </button>
          </>
        )}
      </header>

      {historyOpen && (
        <div
          className="omni-pane omni-rise absolute top-11 right-2 left-2 z-30 max-h-72 overflow-y-auto rounded-lg border p-1"
          style={{ boxShadow: 'var(--omni-shadow)' }}
          role="menu"
          aria-label="历史对话"
        >
          {threads.length === 0 ? (
            <p className="omni-ink-muted px-2 py-3 text-xs">还没有历史对话。</p>
          ) : (
            threads.map((th) => (
              <div
                key={th.id}
                className="omni-thread-item group flex items-center gap-1 rounded-md hover:bg-accent"
                data-active={th.id === activeThreadId || undefined}
              >
                <button
                  type="button"
                  role="menuitem"
                  className="min-w-0 flex-1 px-2 py-1.5 text-left"
                  onClick={() => {
                    useAssistantStore.getState().selectThread(th.id);
                    setHistoryOpen(false);
                  }}
                >
                  <span className="block truncate text-xs font-medium">{th.title}</span>
                  <span className="omni-ink-muted block text-2xs">
                    {th.messages.length} 条消息
                    {th.id === activeThreadId ? ' · 当前' : ''}
                  </span>
                </button>
                <button
                  type="button"
                  className="omni-btn mr-1 opacity-60 hover:opacity-100"
                  aria-label={`删除对话 ${th.title}`}
                  title="删除对话"
                  onClick={(e) => {
                    e.stopPropagation();
                    useAssistantStore.getState().deleteThread(th.id);
                  }}
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {note ? (
          <div className="px-4 py-4">
            <h3 className="mb-3 text-[15px] font-semibold">{note.title}</h3>
            <Markdown text={note.markdown} className="text-[13px]" />
          </div>
        ) : hasMessages ? (
          <Conversation thread={thread} onOpenNote={setNoteId} />
        ) : (
          <div className="flex flex-col gap-3 px-5 py-8">
            {activeFileName ? (
              <div
                className="flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-2xs omni-ink-muted"
                title="助手每轮都会读取当前草稿、文件列表与行级结果"
              >
                <FileText className="size-3.5 shrink-0" />
                <span className="truncate">
                  已连接当前草稿：<span className="omni-ink font-medium">{activeFileName}</span> · {draftLines} 行
                </span>
              </div>
            ) : null}
            <p className="omni-ink-muted text-[13px] leading-relaxed">{t('studio.assistantHint')}</p>
            <div className="flex flex-col items-start gap-1">
              {EXAMPLE_KEYS.map((k) => (
                <button key={k} type="button" className="omni-link" onClick={() => void handleSend(t(k))}>
                  {t(k)}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {!note && <Composer busy={busy} onSend={(text) => void handleSend(text)} onStop={() => abortRef.current?.abort()} />}
      </aside>
    </>
  );
}
