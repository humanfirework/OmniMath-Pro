'use client';

/**
 * 助手对话流。助手消息无底色、靠左；用户消息靠右、浅底。
 * 工具调用折叠成一行摘要，细节（参数 / 返回）按需展开。
 */

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, ChevronDown, ChevronRight, NotebookPen, Wrench } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useAssistantStore } from '@/lib/assistant/store';
import type { Artifact, Thread, ThreadMessage, ToolCallView } from '@/lib/assistant/types';
import { Markdown } from './Markdown';

function ToolCard({ call }: { call: ToolCallView }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-md border omni-hairline text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left"
      >
        {call.ok ? (
          <Check className="size-3.5 shrink-0" style={{ color: 'var(--success)' }} />
        ) : (
          <AlertCircle className="omni-error size-3.5 shrink-0" />
        )}
        <Wrench className="omni-ink-muted size-3 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{call.summary ?? call.name}</span>
        <span className="omni-ink-muted hidden shrink-0 font-mono text-2xs sm:inline">{call.name}</span>
        {open ? <ChevronDown className="omni-ink-muted size-3.5 shrink-0" /> : <ChevronRight className="omni-ink-muted size-3.5 shrink-0" />}
      </button>
      {open && (
        <div className="space-y-2 border-t px-2 py-2 omni-hairline">
          <div>
            <div className="omni-ink-muted mb-1 text-2xs">参数</div>
            <pre className="omni-sunken max-h-40 overflow-auto rounded p-2 font-mono text-2xs whitespace-pre-wrap">
              {JSON.stringify(call.args, null, 2)}
            </pre>
          </div>
          {call.result && (
            <div>
              <div className="omni-ink-muted mb-1 text-2xs">返回</div>
              <pre className="omni-sunken max-h-40 overflow-auto rounded p-2 font-mono text-2xs whitespace-pre-wrap">
                {call.result}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function MessageBody({ message, onOpenNote }: { message: ThreadMessage; onOpenNote: (id: string) => void }) {
  const t = useT();
  const artifacts = useAssistantStore((s) => s.artifacts);
  const notes = (message.artifactIds ?? []).map((id) => artifacts[id]).filter((a): a is Artifact => Boolean(a));

  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="omni-muted-bg max-w-[86%] rounded-lg px-3 py-1.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words">
          {message.content}
        </div>
      </div>
    );
  }

  const streaming = message.status === 'streaming';
  const empty = !message.content && !(message.toolCalls?.length ?? 0);

  return (
    <div className="space-y-2">
      {message.toolCalls?.map((c) => (
        <ToolCard key={c.id} call={c} />
      ))}

      {message.content ? (
        <div className={`text-[13px] leading-[1.7] ${streaming ? 'omni-caret' : ''}`}>
          <Markdown text={message.content} />
        </div>
      ) : streaming && empty ? (
        <div className="omni-ink-muted flex items-center gap-2 text-xs">
          <span className="omni-caret" />
          {t('studio.waiting')}
        </div>
      ) : null}

      {notes.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-0.5">
          {notes.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => onOpenNote(a.id)}
              className="omni-btn omni-btn-outline gap-1.5"
            >
              <NotebookPen className="size-3.5" />
              <span className="max-w-[200px] truncate">{a.title}</span>
            </button>
          ))}
        </div>
      )}

      {message.status === 'error' && (
        <div className="omni-error flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs omni-hairline">
          <AlertCircle className="mt-px size-3.5 shrink-0" />
          <div className="min-w-0">
            {message.error === 'NO_API_KEY'
              ? t('studio.needModelConfig')
              : message.error === 'EMPTY_REPLY'
                ? t('studio.emptyReply')
                : message.error ?? ''}
          </div>
        </div>
      )}
    </div>
  );
}

export function Conversation({ thread, onOpenNote }: { thread: Thread | null; onOpenNote: (id: string) => void }) {
  const endRef = useRef<HTMLDivElement>(null);
  const last = thread?.messages[thread.messages.length - 1];

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [thread?.id, thread?.messages.length, last?.content, last?.status]);

  if (!thread) return null;

  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      {thread.messages.map((m) => (
        <MessageBody key={m.id} message={m} onOpenNote={onOpenNote} />
      ))}
      <div ref={endRef} />
    </div>
  );
}
