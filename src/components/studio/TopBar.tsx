'use client';

/**
 * 顶栏：品牌与文档 · 工具切换 · 右侧的几个开关。
 *
 * 没有菜单栏、没有竖条图标栏。工具是一排文字分段 —— 这是 GeoGebra /
 * Desmos 一类数学软件的惯例，用户一眼看到「现在在哪、还能去哪」。
 * 整条是窗口拖拽区（桌面壳无原生标题栏）。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, FilePlus2, MessageSquare, Moon, PanelLeftClose, PanelLeftOpen, Settings2, Sun } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { useFileSystemStore } from '@/lib/store/fileSystemStore';
import { useStudioStore, type ToolId } from '@/lib/store/studioStore';
import { WindowControls } from '@/components/ui/window-controls';

const PRIMARY_TOOLS: ToolId[] = ['plot2d', 'plot3d', 'solver', 'matrix', 'stats', 'whiteboard'];
const MORE_TOOLS: ToolId[] = ['control', 'pipeline', 'script'];

/** 品牌标：方框里一个尖 —— 「坐标系里的一次起伏」。 */
function BrandMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="shrink-0">
      <rect x="2.5" y="2.5" width="13" height="13" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5.5 12.5L9 5.5l3.5 7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function TopBar() {
  const t = useT();
  const tool = useStudioStore((s) => s.tool);
  const setTool = useStudioStore((s) => s.setTool);
  const sheetCollapsed = useStudioStore((s) => s.sheetCollapsed);
  const toggleSheet = useStudioStore((s) => s.toggleSheet);
  const assistantOpen = useStudioStore((s) => s.assistantOpen);
  const toggleAssistant = useStudioStore((s) => s.toggleAssistant);
  const setSettingsOpen = useStudioStore((s) => s.setSettingsOpen);

  const theme = useWorkbenchStore((s) => s.theme);
  const toggleTheme = useWorkbenchStore((s) => s.toggleTheme);

  const nodes = useFileSystemStore((s) => s.nodes);
  const activeFileId = useFileSystemStore((s) => s.activeFileId);
  const openFile = useFileSystemStore((s) => s.openFile);
  const createDocFromText = useFileSystemStore((s) => s.createDocFromText);

  const files = useMemo(
    () => Object.values(nodes).filter((n) => n.type === 'file').sort((a, b) => a.name.localeCompare(b.name)),
    [nodes],
  );
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setMoreOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [moreOpen]);

  const createSheet = () => {
    const id = createDocFromText(t('docUntitled'), '', 'simple', null);
    if (id) openFile(id);
  };

  return (
    <header
      data-tauri-drag-region
      className="omni-pane flex h-12 shrink-0 items-center gap-2 border-b px-3 omni-hairline select-none"
    >
      {/* 品牌 + 文档 */}
      <div className="flex min-w-0 items-center gap-2">
        <span className="omni-ink flex items-center gap-1.5 text-[13px] font-semibold tracking-tight">
          <BrandMark />
          OmniMath
        </span>
        <span className="omni-hairline mx-1 h-4 w-px border-l" />
        <div className="relative min-w-0">
          <select
            value={activeFileId ?? ''}
            onChange={(e) => e.target.value && openFile(e.target.value)}
            aria-label={t('docUntitled')}
            className="omni-input omni-sunken h-7 w-[180px] appearance-none pr-7 text-xs"
          >
            {files.length === 0 && <option value="">{t('studio.newSheet')}</option>}
            {files.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <ChevronDown className="omni-ink-muted pointer-events-none absolute right-2 top-1/2 size-3 -translate-y-1/2" />
        </div>
        <button type="button" className="omni-btn" onClick={createSheet} aria-label={t('studio.newSheet')} title={t('studio.newSheet')}>
          <FilePlus2 className="size-3.5" />
        </button>
      </div>

      {/* 工具 */}
      <div className="flex min-w-0 flex-1 justify-center">
        <nav className="omni-seg" aria-label="tools">
          <button
            type="button"
            className="omni-seg-item"
            aria-pressed={sheetCollapsed}
            onClick={toggleSheet}
            title={t('studio.toggleSheet')}
          >
            {sheetCollapsed ? <PanelLeftOpen className="size-3.5" /> : <PanelLeftClose className="size-3.5" />}
          </button>
          {PRIMARY_TOOLS.map((id) => (
            <button
              key={id}
              type="button"
              className="omni-seg-item"
              data-active={id === tool || undefined}
              onClick={() => setTool(id)}
            >
              {t(`studio.tools.${id}`)}
            </button>
          ))}
          <div className="relative" ref={moreRef}>
            <button
              type="button"
              className="omni-seg-item"
              data-active={MORE_TOOLS.includes(tool) || undefined}
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
            >
              {MORE_TOOLS.includes(tool) ? t(`studio.tools.${tool}`) : t('studio.tools.more')}
              <ChevronDown className="size-3" />
            </button>
            {moreOpen && (
              <div
                role="menu"
                className="omni-pane omni-rise absolute left-0 top-full z-30 mt-1 min-w-[140px] rounded-lg border p-1"
                style={{ boxShadow: 'var(--omni-shadow)' }}
              >
                {MORE_TOOLS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    role="menuitem"
                    className="omni-btn w-full justify-start"
                    data-active={id === tool || undefined}
                    onClick={() => {
                      setTool(id);
                      setMoreOpen(false);
                    }}
                  >
                    {t(`studio.tools.${id}`)}
                  </button>
                ))}
                {/* 旧三栏工作台收进「更多」，顶栏不再摆两个入口 */}
                <div className="my-1 h-px bg-border" role="separator" />
                <a
                  href="/classic/"
                  role="menuitem"
                  className="omni-btn w-full justify-start"
                  onClick={() => setMoreOpen(false)}
                >
                  {t('studio.classic')}
                </a>
              </div>
            )}
          </div>
        </nav>
      </div>

      {/* 右侧开关 */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="omni-btn"
          aria-pressed={assistantOpen}
          onClick={toggleAssistant}
          title={t('studio.assistant')}
        >
          <MessageSquare className="size-3.5" />
          <span className="hidden lg:inline">{t('studio.assistant')}</span>
        </button>
        <button
          type="button"
          className="omni-btn"
          onClick={toggleTheme}
          aria-label={t('studio.theme')}
          title={t('studio.theme')}
        >
          {theme === 'dark' ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
        </button>
        <button
          type="button"
          className="omni-btn"
          onClick={() => setSettingsOpen(true)}
          aria-label={t('studio.settings')}
          title={t('studio.settings')}
        >
          <Settings2 className="size-3.5" />
        </button>
        <WindowControls />
      </div>
    </header>
  );
}
