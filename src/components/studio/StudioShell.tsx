'use client';

/**
 * OmniMath 工作台（`/`）。
 *
 *      ┌ 顶栏：品牌 · 文档 · 工具切换 · 开关 ─────────────────────┐
 *      ├ 草稿栏 ┬ 工具舞台（2D / 3D / 求解 / 矩阵 / 统计 / …） ──┤
 *      └ 状态栏 ──────────────────────────────────────────────────┘
 *                                         助手抽屉（可选，右侧）
 *
 * 草稿是唯一的输入口：一行一条，输入即算、含 x 即画。舞台上的每个面板
 * 都是经典工作台的成熟组件；它们与草稿共享同一份文档与图形池。
 */

import { lazy, Suspense, useEffect, useRef } from 'react';
import { useWorkbenchBoot } from '@/lib/hooks/useWorkbenchBoot';
import { useSheetRun } from '@/lib/hooks/useSheetRun';
import { useStudioStore } from '@/lib/store/studioStore';
import { SheetPanel } from './SheetPanel';
import { ToolStage } from './ToolStage';
import { TopBar } from './TopBar';
import { StudioStatusBar } from './StudioStatusBar';
import { AssistantDrawer } from './AssistantDrawer';
import { AssistantSettingsDialog } from './SettingsDialog';

const RunResultsHost = lazy(() =>
  import('@/components/workbench/runresults/RunResultsHost').then((m) => ({ default: m.RunResultsHost })),
);

export function StudioShell({ hidden = false }: { hidden?: boolean }) {
  // 恢复持久化状态、主题、语言、高级设置、持久化失败报警。
  useWorkbenchBoot();
  // 草稿 → 编译 → 执行 → 工作台状态。
  const { runNow } = useSheetRun();

  const sheetCollapsed = useStudioStore((s) => s.sheetCollapsed);
  const assistantOpen = useStudioStore((s) => s.assistantOpen);
  const settingsOpen = useStudioStore((s) => s.settingsOpen);
  const setSettingsOpen = useStudioStore((s) => s.setSettingsOpen);

  // 全局快捷键。用 ref 拿最新的 runNow，监听只装一次。
  const runNowRef = useRef(runNow);
  runNowRef.current = runNow;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        runNowRef.current();
      } else if (e.key === '\\') {
        e.preventDefault();
        useStudioStore.getState().toggleAssistant();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div
      className="omni flex h-screen w-full overflow-hidden"
      style={hidden ? { visibility: 'hidden' } : undefined}
      aria-hidden={hidden || undefined}
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TopBar />
        <main className="flex min-h-0 min-w-0 flex-1">
          {!sheetCollapsed && (
            // 窗口很窄（<768px）时草稿栏让位给舞台：否则 340px 只给主区留 264px，
            // 统计 / 求解这类工作台就没法看了。宽屏下依旧固定 340px。
            <aside
              className="omni-pane w-[340px] shrink-0 border-r omni-hairline max-md:hidden"
              aria-label="sheet"
            >
              <SheetPanel runNow={runNow} />
            </aside>
          )}
          <ToolStage />
        </main>
        <StudioStatusBar />
      </div>
      {assistantOpen && <AssistantDrawer />}
      <AssistantSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <Suspense fallback={null}>
        <RunResultsHost />
      </Suspense>
    </div>
  );
}
