'use client';

/**
 * 状态栏：一句话说清「现在什么状态、草稿里有什么」。
 * 右侧是输入语法（Simple / Python / MATLAB）—— 它决定草稿每一行怎么被理解。
 */

import { useT, tf } from '@/lib/i18n';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { useStudioStore } from '@/lib/store/studioStore';
import type { InputMode } from '@/lib/engine/types';
import pkg from '@/../package.json';

// 版本号始终跟 package.json 走，不再写死数字（以前写死 0.1.4，升版本后界面会一直显示旧号）。
const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? pkg.version;

const MODES: { id: InputMode; label: string }[] = [
  { id: 'simple', label: 'Simple' },
  { id: 'python', label: 'Python' },
  { id: 'matlab', label: 'MATLAB' },
];

export function StudioStatusBar() {
  const t = useT();
  const runState = useStudioStore((s) => s.runState);
  const errorCount = useStudioStore((s) => s.errorCount);
  const lastRunMs = useStudioStore((s) => s.lastRunMs);
  const lineResults = useStudioStore((s) => s.lineResults);
  const plots = useWorkbenchStore((s) => s.plots.length);
  const variableCount = useWorkbenchStore((s) => Object.keys(s.variables).length);
  const inputMode = useWorkbenchStore((s) => s.inputMode);
  const setInputMode = useWorkbenchStore((s) => s.setInputMode);

  const lineCount = Object.keys(lineResults).length;
  const status =
    runState === 'running'
      ? t('studio.statusRunning')
      : errorCount > 0
        ? tf('studio.statusErrors', { n: errorCount })
        : t('studio.statusReady');

  return (
    <footer className="omni-pane flex h-7 shrink-0 items-center gap-3 border-t px-3 text-2xs omni-hairline select-none">
      <span className="flex items-center gap-1.5">
        <span
          className={`omni-dot omni-dot-${runState === 'running' ? 'running' : errorCount > 0 ? 'error' : 'idle'}`}
          aria-hidden="true"
        />
        <span className={errorCount > 0 ? 'omni-error' : undefined}>{status}</span>
      </span>
      <span className="omni-ink-muted">·</span>
      <span className="omni-ink-muted">{tf('studio.statusLines', { n: lineCount })}</span>
      <span className="omni-ink-muted">{tf('studio.statusPlots', { n: plots })}</span>
      <span className="omni-ink-muted">{tf('studio.statusVars', { n: variableCount })}</span>
      {lastRunMs > 0 && runState === 'idle' && (
        <>
          <span className="omni-ink-muted">·</span>
          <span className="omni-ink-muted">{tf('studio.statusMs', { ms: Math.max(1, Math.round(lastRunMs)) })}</span>
        </>
      )}

      <span className="flex-1" />

      <span className="omni-ink-muted">{t('studio.inputMode')}</span>
      <div className="omni-seg" role="radiogroup" aria-label={t('studio.inputMode')}>
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={m.id === inputMode}
            className="omni-seg-item omni-seg-item-sm"
            data-active={m.id === inputMode || undefined}
            onClick={() => setInputMode(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>
      <span className="omni-ink-muted font-mono">v{APP_VERSION}</span>
    </footer>
  );
}
