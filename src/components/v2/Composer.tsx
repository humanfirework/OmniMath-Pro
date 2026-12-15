'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Square } from 'lucide-react';

export function Composer({
  busy,
  onSend,
  onStop,
}: {
  busy: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const [value, setValue] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    const next = Math.min(220, el.scrollHeight);
    el.style.height = `${Math.max(24, next)}px`;
  }, [value]);

  const submit = () => {
    const text = value.trim();
    if (!text || busy) return;
    setValue('');
    onSend(text);
  };

  return (
    <div className="mx-auto w-full max-w-[760px] px-6 pb-5">
      <div
        className="v-surface v-border v-shadow flex items-end gap-2 rounded-[18px] border px-3.5 py-2.5 transition-colors focus-within:border-[var(--v-accent-border)]"
      >
        <textarea
          ref={ref}
          value={value}
          rows={1}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder="问一个数学问题，或者让我画图、解方程、写笔记…"
          className="v-text min-h-[24px] w-full resize-none bg-transparent text-[14px] leading-6 placeholder:text-[var(--v-faint)]"
          aria-label="输入消息"
        />
        {busy ? (
          <button
            type="button"
            onClick={onStop}
            className="v-surface-2 v-border v-muted v-hover-text grid size-8 shrink-0 place-items-center rounded-full border"
            aria-label="停止生成"
            title="停止生成"
          >
            <Square className="size-3.5 fill-current" />
          </button>
        ) : (
          <button
            type="button"
            onClick={submit}
            disabled={!value.trim()}
            className="v-accent-bg grid size-8 shrink-0 place-items-center rounded-full transition-opacity disabled:opacity-30"
            aria-label="发送"
            title="发送 (Enter)"
          >
            <ArrowUp className="size-4" />
          </button>
        )}
      </div>
      <p className="v-faint mt-2 text-center text-[11px]">
        Enter 发送 · Shift+Enter 换行 · 结果可能有误，请自行核对关键数值
      </p>
    </div>
  );
}
