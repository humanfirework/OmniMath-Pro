'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Box,
  Calculator,
  Check,
  ChevronDown,
  ChevronRight,
  LineChart,
  NotebookPen,
  Wrench,
} from 'lucide-react';
import { useV2Store } from '@/lib/v2/store';
import type { Artifact, ArtifactKind, Thread, ThreadMessage, ToolCallView } from '@/lib/v2/types';
import { ARTIFACT_KIND_LABEL } from '@/lib/v2/tools';
import { Markdown } from './Markdown';

const KIND_ICON: Record<ArtifactKind, typeof Box> = {
  plot2d: LineChart,
  plot3d: Box,
  note: NotebookPen,
  calc: Calculator,
};

function ToolCard({ call }: { call: ToolCallView }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="v-surface-2 v-border overflow-hidden rounded-xl border text-[12.5px]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-[var(--v-bg)]"
      >
        {call.ok ? (
          <Check className="v-accent size-3.5 shrink-0" />
        ) : (
          <AlertCircle className="size-3.5 shrink-0" style={{ color: 'var(--v-accent)' }} />
        )}
        <Wrench className="v-faint size-3 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{call.summary ?? call.name}</span>
        <span className="v-faint hidden shrink-0 items-center gap-1 font-mono text-[11px] sm:flex">
          {call.name}
        </span>
        {open ? (
          <ChevronDown className="v-faint size-3.5 shrink-0" />
        ) : (
          <ChevronRight className="v-faint size-3.5 shrink-0" />
        )}
      </button>
      {open && (
        <div className="space-y-2 border-t px-3 py-2 text-[12px]" style={{ borderColor: 'var(--v-border)' }}>
          <div>
            <div className="v-faint mb-1 text-[11px]">参数</div>
            <pre className="v-code-bg max-h-40 overflow-auto rounded-md p-2 font-mono text-[11px] whitespace-pre-wrap">
              {JSON.stringify(call.args, null, 2)}
            </pre>
          </div>
          {call.result && (
            <div>
              <div className="v-faint mb-1 text-[11px]">返回</div>
              <pre className="v-code-bg max-h-40 overflow-auto rounded-md p-2 font-mono text-[11px] whitespace-pre-wrap">
                {call.result}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ArtifactChip({ artifact }: { artifact: Artifact }) {
  const openArtifact = useV2Store((s) => s.openArtifact);
  const Icon = KIND_ICON[artifact.kind];
  return (
    <button
      type="button"
      onClick={() => openArtifact(artifact.id)}
      className="v-surface v-border hover:v-surface-2 flex min-w-0 max-w-[280px] items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors"
    >
      <span className="v-accent-soft v-accent grid size-8 shrink-0 place-items-center rounded-lg">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[12.5px] font-medium">{artifact.title}</span>
        <span className="v-faint block text-[11px]">{ARTIFACT_KIND_LABEL[artifact.kind]} · 点击打开</span>
      </span>
    </button>
  );
}

function MessageBody({ message }: { message: ThreadMessage }) {
  const artifacts = useV2Store((s) => s.artifacts);
  const list = (message.artifactIds ?? [])
    .map((id) => artifacts[id])
    .filter((a): a is Artifact => Boolean(a));

  if (message.role === 'user') {
    return (
      <div className="v-rise flex justify-end">
        <div
          className="max-w-[86%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md px-4 py-2.5 text-[14px] leading-relaxed"
          style={{ background: 'var(--v-user-bubble)' }}
        >
          {message.content}
        </div>
      </div>
    );
  }

  const streaming = message.status === 'streaming';
  const empty = !message.content && !(message.toolCalls?.length ?? 0);

  return (
    <div className="v-rise space-y-3">
      {message.toolCalls?.map((c) => (
        <ToolCard key={c.id} call={c} />
      ))}

      {message.content ? (
        <div className={`text-[14px] leading-[1.7] ${streaming ? 'v-caret' : ''}`}>
          <Markdown text={message.content} />
        </div>
      ) : streaming && empty ? (
        <div className="v-faint flex items-center gap-2 text-[13px]">
          <span className="inline-flex gap-1">
            <span className="v-accent-bg size-1.5 animate-pulse rounded-full" style={{ opacity: 0.5 }} />
            <span
              className="v-accent-bg size-1.5 animate-pulse rounded-full"
              style={{ animationDelay: '150ms', opacity: 0.75 }}
            />
            <span className="v-accent-bg size-1.5 animate-pulse rounded-full" style={{ animationDelay: '300ms' }} />
          </span>
          正在思考…
        </div>
      ) : null}

      {list.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-0.5">
          {list.map((a) => (
            <ArtifactChip key={a.id} artifact={a} />
          ))}
        </div>
      )}

      {message.status === 'error' && (
        <div className="flex items-start gap-2 rounded-xl px-3 py-2 text-[12.5px]" style={{ background: 'var(--v-accent-soft)' }}>
          <AlertCircle className="v-accent mt-0.5 size-4 shrink-0" />
          <div className="v-muted min-w-0">
            {message.error === 'NO_API_KEY'
              ? '还没有配置 API Key。请点左下角「模型与 API Key」填入，或设置环境变量后刷新。'
              : message.error === 'EMPTY_REPLY'
                ? '模型没有返回内容，请重试或换一个模型。'
                : `请求失败：${message.error ?? '未知错误'}`}
          </div>
        </div>
      )}
    </div>
  );
}

export function Conversation({ thread }: { thread: Thread | null }) {
  const endRef = useRef<HTMLDivElement>(null);
  const last = thread?.messages[thread.messages.length - 1];

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [thread?.id, thread?.messages.length, last?.content, last?.status]);

  if (!thread) return null;

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5 px-6 py-8">
      {thread.messages.map((m) => (
        <MessageBody key={m.id} message={m} />
      ))}
      <div ref={endRef} />
    </div>
  );
}
