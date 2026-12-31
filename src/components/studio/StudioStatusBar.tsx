'use client';

/**
 * 底栏：不是 IDE 状态栏。
 *
 * 只有「有事要告诉你」时才出声——计算中、或有错误；
 * 平时这一栏是安静的，左边空着，右边只有输入语法与版本号。
 * （以前这里是「就绪 · n 行 · n 图 · n 变量 · n 毫秒」——像 VSCode，删。）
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
  const inputMode = useWorkbenchStore((s) => s.inputMode);
  const setInputMode = useWorkbenchStore((s) => s.setInputMode);

  const notice =
    runState === 'running'
      ? t('studio.statusRunning')
      : errorCount > 0
        ? tf('studio.statusErrors', { n: errorCount })
        : null;

  return (
    <footer className="omni-pane flex h-7 shrink-0 items-center gap-3 border-t px-3 text-2xs omni-hairline select-none">
      {notice && (
        <span className="flex items-center gap-1.5" role="status">
          <span
            className={`omni-dot omni-dot-${runState === 'running' ? 'running' : 'error'}`}
            aria-hidden="true"
          />
          <span className={errorCount > 0 ? 'omni-error' : undefined}>{notice}</span>
        </span>
      )}
      <span className="flex-1" />
      <div
        className="omni-seg"
        role="radiogroup"
        aria-label={t('studio.inputMode')}
        title={t('studio.inputMode')}
      >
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
      <button
        type="button"
        className="omni-btn h-5 min-w-0 px-1.5 font-mono text-2xs"
        title="查看版本更新内容"
        aria-label={`v${APP_VERSION} · 查看更新内容`}
        onClick={() => window.dispatchEvent(new Event('omnimath:whats-new'))}
      >
        v{APP_VERSION}
      </button>
    </footer>
  );
}