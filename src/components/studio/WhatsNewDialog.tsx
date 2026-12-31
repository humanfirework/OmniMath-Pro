'use client';

/**
 * 「更新内容」弹窗。
 *
 * 每次版本号变化后首次进入工作台自动弹出一次（已读版本记在 localStorage），
 * 后续可从底栏版本号随时重新打开，查看当前版本与往期更新。
 */

import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Sparkles, X } from 'lucide-react';
import pkg from '@/../package.json';
import { CHANGELOG, getEntryForVersion, type ChangelogEntry } from '@/lib/changelog';

interface WhatsNewDialogProps {
  open: boolean;
  onClose: () => void;
}

export function WhatsNewDialog({ open, onClose }: WhatsNewDialogProps) {
  const [showHistory, setShowHistory] = useState(false);
  const version = process.env.NEXT_PUBLIC_APP_VERSION ?? pkg.version;
  const current: ChangelogEntry =
    getEntryForVersion(version) ?? CHANGELOG[0] ?? {
      version,
      date: '',
      title: '更新内容',
      highlights: [],
    };
  const history = CHANGELOG.filter((e) => e.version !== current.version);

  useEffect(() => {
    if (!open) return;
    setShowHistory(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-center p-4"
      style={{ background: 'rgba(20, 18, 14, 0.42)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="更新内容"
    >
      <div
        className="omni-pane omni-whatsnew w-full max-w-[500px] rounded-xl border overflow-hidden"
        style={{ boxShadow: 'var(--omni-shadow), 0 18px 50px rgba(20, 16, 8, 0.28)' }}
      >
        <div className="omni-whatsnew-head">
          <div className="omni-whatsnew-badge">
            <Sparkles className="size-4" />
            <span>更新内容</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="omni-btn"
            aria-label="关闭"
            title="关闭"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="omni-whatsnew-body">
          <div className="flex items-baseline gap-2">
            <span className="font-mono text-xs font-semibold" style={{ color: 'var(--primary)' }}>
              v{current.version}
            </span>
            {current.date ? <span className="omni-ink-muted text-2xs">{current.date}</span> : null}
          </div>
          <h2 className="mt-1 text-[17px] font-semibold leading-snug">{current.title}</h2>
          <ul className="omni-whatsnew-list">
            {current.highlights.map((item, i) => (
              <li key={i}>
                <span className="omni-whatsnew-dot" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          {history.length > 0 && (
            <div className="mt-4 border-t omni-hairline pt-3">
              <button
                type="button"
                className="omni-btn w-full justify-start px-0 text-xs"
                aria-expanded={showHistory}
                onClick={() => setShowHistory((v) => !v)}
              >
                {showHistory ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                往期更新（{history.length}）
              </button>
              {showHistory && (
                <div className="mt-2 max-h-48 space-y-2 overflow-y-auto pr-1">
                  {history.map((entry) => (
                    <div key={entry.version} className="rounded-lg border omni-hairline px-3 py-2">
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono text-xs font-semibold">v{entry.version}</span>
                        <span className="omni-ink-muted text-2xs">{entry.date}</span>
                      </div>
                      <div className="mt-0.5 text-xs font-medium">{entry.title}</div>
                      <ul className="mt-1 space-y-0.5">
                        {entry.highlights.slice(0, 3).map((h, i) => (
                          <li key={i} className="omni-ink-muted text-2xs leading-relaxed">
                            · {h}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="omni-whatsnew-foot">
          <span className="omni-ink-muted text-2xs">当前版本 v{version}</span>
          <button type="button" onClick={onClose} className="omni-btn omni-btn-primary">
            知道了
          </button>
        </div>
      </div>
    </div>
  );
}