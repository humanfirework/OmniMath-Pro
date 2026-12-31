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

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import pkg from '@/../package.json';
import { SEEN_VERSION_KEY } from '@/lib/changelog';
import { useWorkbenchBoot } from '@/lib/hooks/useWorkbenchBoot';
import { useSheetRun } from '@/lib/hooks/useSheetRun';
import { useStudioStore } from '@/lib/store/studioStore';
import {
  useLayoutStore,
  SHEET_WIDTH_MIN,
  SHEET_WIDTH_MAX,
} from '@/lib/store/layoutStore';
import { SheetPanel } from './SheetPanel';
import { ToolStage } from './ToolStage';
import { TopBar } from './TopBar';
import { StudioStatusBar } from './StudioStatusBar';
import { AssistantDrawer } from './AssistantDrawer';
import { AssistantSettingsDialog } from './SettingsDialog';
import { DragHandle } from './DragHandle';
import { WhatsNewDialog } from './WhatsNewDialog';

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
  const sheetWidth = useLayoutStore((s) => s.sheetWidth);
  const setSheetWidth = useLayoutStore((s) => s.setSheetWidth);
  const resetSheetWidth = useLayoutStore((s) => s.resetSheetWidth);

  // 版本更新弹窗：启动画面结束后，若本机记录的已读版本 != 当前版本就弹一次。
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  useEffect(() => {
    if (hidden) return;
    try {
      if (localStorage.getItem(SEEN_VERSION_KEY) !== pkg.version) {
        const timer = window.setTimeout(() => setWhatsNewOpen(true), 600);
        return () => window.clearTimeout(timer);
      }
    } catch {
      /* localStorage 不可用时不弹 */
    }
  }, [hidden]);
  useEffect(() => {
    const onOpen = () => setWhatsNewOpen(true);
    window.addEventListener('omnimath:whats-new', onOpen);
    return () => window.removeEventListener('omnimath:whats-new', onOpen);
  }, []);
  const closeWhatsNew = () => {
    setWhatsNewOpen(false);
    try {
      localStorage.setItem(SEEN_VERSION_KEY, pkg.version);
    } catch {
      /* ignore */
    }
  };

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
            <>
              {/* 草稿栏宽度可拖拽（240–680px），双击手柄恢复默认 340px */}
              <aside
                className="omni-pane shrink-0 border-r omni-hairline max-md:hidden"
                style={{ width: sheetWidth }}
                aria-label="sheet"
              >
                <SheetPanel runNow={runNow} />
              </aside>
              <DragHandle
                side="right"
                width={sheetWidth}
                min={SHEET_WIDTH_MIN}
                max={SHEET_WIDTH_MAX}
                onResize={setSheetWidth}
                onReset={resetSheetWidth}
                label="调整草稿栏宽度"
              />
            </>
          )}
          <ToolStage />
        </main>
        <StudioStatusBar />
      </div>
      {assistantOpen && <AssistantDrawer />}
      <AssistantSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <WhatsNewDialog open={!hidden && whatsNewOpen} onClose={closeWhatsNew} />
      <Suspense fallback={null}>
        <RunResultsHost />
      </Suspense>
    </div>
  );
}
