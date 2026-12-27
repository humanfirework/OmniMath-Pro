'use client';

import { useRef } from 'react';
import { ArrowUp, Square } from 'lucide-react';
import { useT } from '@/lib/i18n';

export function Composer({
  busy,
  onSend,
  onStop,
}: {
  busy: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const t = useT();
  const ref = useRef<HTMLTextAreaElement>(null);

  /** 非受控：高度直接跟 DOM 走，不因每次按键触发一层 React 渲染。 */
  const autosize = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.max(24, Math.min(200, el.scrollHeight))}px`;
  };

  const submit = () => {
    const text = (ref.current?.value ?? '').trim();
    if (!text || busy) return;
    if (ref.current) ref.current.value = '';
    autosize(ref.current);
    onSend(text);
  };

  return (
    <div className="px-3 pb-3 pt-2">
      <div className="omni-sunken flex items-end gap-2 rounded-lg border px-2.5 py-1.5 omni-hairline">
        <textarea
          ref={ref}
          rows={1}
          autoFocus
          onChange={(e) => autosize(e.currentTarget)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={t('studio.askPlaceholder')}
          className="omni-ink max-h-[200px] min-h-6 w-full resize-none bg-transparent text-[13px] leading-5 placeholder:opacity-60 focus:outline-none"
          aria-label={t('studio.askPlaceholder')}
        />
        {busy ? (
          <button type="button" onClick={onStop} className="omni-btn omni-btn-outline shrink-0" aria-label={t('studio.stop')} title={t('studio.stop')}>
            <Square className="size-3 fill-current" />
          </button>
        ) : (
          <button type="button" onClick={submit} className="omni-btn omni-btn-primary shrink-0" aria-label={t('studio.send')} title={`${t('studio.send')} (Enter)`}>
            <ArrowUp className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
