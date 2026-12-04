'use client';

/**
 * OmniMath Pro — Preview Panel (Right panel — live visualization)
 *
 * Top tab bar (h-9, glass): 公式 / 2D绘图 / 3D绘图 / 日志 /
 * conditionally 流水线 / AI. Active tab = teal underline + teal text.
 *
 * Tab content:
 *  - formula: current result rendering. Input box (KaTeX, glass card)
 *    + Output box (KaTeX, larger, glow-card-teal). Matrix → bmatrix.
 *    Error → red-tinted box. Empty state: animated ✨.
 *  - plot2d: <Plot2DPanel />
 *  - plot3d: <Plot3DPanel /> (dynamically imported, ssr:false)
 *  - log: recent results list (Jupyter cells)
 *  - pipeline: <NodePipeline /> (Task 6 — placeholder)
 *  - ai: <AIPanel /> (placeholder)
 *
 * Copy result button (top-right)
 */

import dynamic from 'next/dynamic';
import { Fragment, memo, useCallback, useEffect, useRef, type ReactNode } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  FileText,
  BarChart3,
  Box,
  Clock,
  Workflow,
  Sparkles,
  Copy,
  Check,
  ArrowRight,
  AlertCircle,
  PanelRight,
  PanelBottom,
  Columns2,
  Rows2,
  Maximize2,
  Minimize2,
  Download,
  FileCode,
  type LucideIcon,
} from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { FormulaRenderer } from '@/components/workbench/FormulaRenderer';
import { AIPanel } from '@/components/workbench/panels/AIPanel';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { useLayoutStore } from '@/lib/store/layoutStore';
import { useAIContextStore } from '@/lib/store/aiContextStore';
import { t, useLocale } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { saveTextToFile } from '@/lib/nativeExport';
import { resultToMarkdown, resultToLatex } from '@/lib/exportMarkdown';
import { useState } from 'react';
import type { PreviewTab, CalculationResult } from '@/lib/store/workbench';

// Plot2DPanel 依赖 mathjs；只有切到「绘图」标签或真的运行绘图时才需要它。
const Plot2DPanel = dynamic(
  () => import('@/components/workbench/plots/Plot2DPanel').then((m) => m.Plot2DPanel),
  {
    ssr: false,
    loading: () => (
      <div className="h-full w-full grid place-items-center">
        <div className="size-4 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
      </div>
    ),
  },
);

// Plot3DPanel uses three.js — must NOT load on the server.
const Plot3DPanel = dynamic(
  () => import('@/components/workbench/plots/Plot3DPanel').then((m) => m.Plot3DPanel),
  {
    ssr: false,
    loading: () => (
      <div className="h-full w-full grid place-items-center bg-background/40">
        <div className="text-[12px] text-muted-foreground animate-pulse">
          {t('preview3DLoading')}
        </div>
      </div>
    ),
  },
);

interface TabDef {
  id: PreviewTab;
  labelKey:
    | 'previewFormula'
    | 'previewPlot'
    | 'preview3D'
    | 'previewLog'
    | 'tabPipeline'
    | 'tabAI';
  icon: typeof FileText;
  always?: boolean;
  /**
   * 分组 id —— 仅用于 tab bar 的视觉分组，组与组之间插入一条
   * 1px 竖向分隔线。和 ActivityBar 分组逻辑一致：
   *
   *   data   数据组    公式 / 日志        — 查看计算结果
   *   viz    可视化组  2D / 3D            — 图形展示
   *   tools  工具组    流水线 / AI        — 编排与辅助
   *
   * 分组只是视觉提示，不影响点击行为；用户仍可在组间自由切换。
   */
  group: 'data' | 'viz' | 'tools';
}

const TABS: TabDef[] = [
  // ── 数据组 ──────────────────────────────────────
  { id: 'formula', labelKey: 'previewFormula', icon: FileText, always: true, group: 'data' },
  { id: 'log', labelKey: 'previewLog', icon: Clock, always: true, group: 'data' },
  // ── 可视化组 ───────────────────────────────────
  { id: 'plot2d', labelKey: 'previewPlot', icon: BarChart3, always: true, group: 'viz' },
  { id: 'plot3d', labelKey: 'preview3D', icon: Box, always: true, group: 'viz' },
  // ── 工具组 ─────────────────────────────────────
  { id: 'pipeline', labelKey: 'tabPipeline', icon: Workflow, group: 'tools' },
  { id: 'ai', labelKey: 'tabAI', icon: Sparkles, group: 'tools' },
];

export function PreviewPanel() {
  useLocale();
  const activeTab = useWorkbenchStore((s) => s.activePreviewTab);
  const inputView = useWorkbenchStore((s) => s.inputView);
  const plots = useWorkbenchStore((s) => s.plots);
  // 函数输入器只关心图：隐藏公式/日志/流水线/AI，并强制渲染 2D 或 3D 绘图。
  // 这里不改写 store 里的 activeTab，切回代码模式时用户原来的标签会恢复。
  const functionMode = inputView === 'demos';
  const has2dPlots = plots.some((p) => p.visible && p.plotType !== 'surface3d');
  const has3dPlots = plots.some((p) => p.visible && p.plotType === 'surface3d');
  // 刷新后如果保存的标签与当前图元不匹配（例如只有 3D 曲面但停在 2D），
  // 自动落到有内容的标签，避免用户看到空白预览。
  const preferredFunctionTab: PreviewTab =
    activeTab === 'plot3d'
      ? has3dPlots || !has2dPlots
        ? 'plot3d'
        : 'plot2d'
      : has2dPlots || !has3dPlots
        ? 'plot2d'
        : 'plot3d';
  const effectiveTab: PreviewTab = functionMode ? preferredFunctionTab : activeTab;
  const visibleTabs = functionMode
    ? TABS.filter((tab) => tab.id === 'plot2d' || tab.id === 'plot3d')
    : TABS;
  const setActiveTab = useWorkbenchStore((s) => s.setActivePreviewTab);
  const currentResult = useWorkbenchStore((s) => s.currentResult);
  const results = useWorkbenchStore((s) => s.results);
  const setEditorContent = useWorkbenchStore((s) => s.setEditorContent);
  const viewMode = useWorkbenchStore((s) => s.viewMode);

  // 布局状态
  const previewPosition = useLayoutStore((s) => s.previewPosition);
  const setPreviewPosition = useLayoutStore((s) => s.setPreviewPosition);
  const previewSize = useLayoutStore((s) => s.previewSize);
  const setPreviewSize = useLayoutStore((s) => s.setPreviewSize);

  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Three.js is expensive: do not create a WebGL context until the user
  // actually opens the 3D tab. Once visited it stays mounted (hidden) so
  // switching back is instant and we never churn WebGL contexts.
  const [visited3d, setVisited3d] = useState(effectiveTab === 'plot3d');
  useEffect(() => {
    if (effectiveTab === 'plot3d') setVisited3d(true);
  }, [effectiveTab]);

  // 预览面板较窄时（平板竖屏 / 小窗口左右分栏）只显示图标，
  // 避免「流水线 / AI」被挤出可视区；宽度恢复后自动带回文字。
  const tabBarRef = useRef<HTMLDivElement>(null);
  const [compactTabs, setCompactTabs] = useState(false);
  useEffect(() => {
    const el = tabBarRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? el.clientWidth;
      setCompactTabs(width < 430);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handleCopy = useCallback(async () => {
    if (!currentResult) return;
    try {
      await navigator.clipboard.writeText(currentResult.output);
      setCopied(true);
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1400);
    } catch {
      /* ignore */
    }
  }, [currentResult]);

  return (
    <div className="flex flex-col h-full bg-card/30">
      {/* Tab bar */}
      <div ref={tabBarRef} className="shrink-0 h-9 flex items-center justify-between px-1.5 border-b border-border/60 bg-background/40">
        <div className="flex items-center h-full overflow-x-auto scrollbar-none">
          {visibleTabs.map((tab, idx) => {
            const Icon = tab.icon;
            const isActive = effectiveTab === tab.id;
            return (
              <Fragment key={tab.id}>
                {/* 组间分隔线：当当前 tab 的 group 与上一个不同时插入。
                    用 1px 竖线把"数据/可视化/工具"三组分开，让 tab bar
                    不再是 6 个无差别的图标横排，而是一眼能看出语义分区。 */}
                {idx > 0 && tab.group !== visibleTabs[idx - 1].group && (
                  <div
                    aria-hidden
                    className="w-px h-3.5 bg-border/50 mx-0.5 shrink-0"
                  />
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  title={compactTabs ? t(tab.labelKey) : undefined}
                  aria-label={compactTabs ? t(tab.labelKey) : undefined}
                  className={cn(
                    'relative h-full flex items-center gap-1.5 text-[11.5px] font-medium transition-colors shrink-0',
                    compactTabs ? 'px-2' : 'px-2.5',
                    isActive
                      ? 'text-primary'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="size-3.5" />
                  {!compactTabs && <span className="whitespace-nowrap">{t(tab.labelKey)}</span>}
                  {isActive && (
                    <motion.span
                      layoutId="preview-tab-indicator"
                      className="absolute left-1.5 right-1.5 bottom-0 h-[2px] bg-primary rounded-t-full"
                      style={{ boxShadow: '0 0 8px oklch(0.7 0.15 165 / 60%)' }}
                      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                    />
                  )}
                </button>
              </Fragment>
            );
          })}
        </div>
        <div className="flex items-center gap-0.5 mr-1">
          {/* 布局切换 */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="grid place-items-center size-6 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                aria-label={t('layoutSwitch')}
              >
                {previewPosition === 'right' ? (
                  <Columns2 className="size-3.5" />
                ) : (
                  <Rows2 className="size-3.5" />
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                {t('layoutSwitch')}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => setPreviewPosition('right')}
                className="gap-2 cursor-pointer"
              >
                <PanelRight className="size-3.5" />
                <span className="text-xs">{t('layoutRight')}</span>
                {previewPosition === 'right' && (
                  <Check className="size-3 text-primary ml-auto" />
                )}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setPreviewPosition('bottom')}
                className="gap-2 cursor-pointer"
              >
                <PanelBottom className="size-3.5" />
                <span className="text-xs">{t('layoutBottom')}</span>
                {previewPosition === 'bottom' && (
                  <Check className="size-3 text-primary ml-auto" />
                )}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                {t('layoutSize')}
              </DropdownMenuLabel>
              <DropdownMenuItem
                onClick={() => setPreviewSize('compact')}
                className="gap-2 cursor-pointer"
              >
                <Minimize2 className="size-3.5" />
                <span className="text-xs">{t('layoutCompact')}</span>
                {previewSize === 'compact' && (
                  <Check className="size-3 text-primary ml-auto" />
                )}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setPreviewSize('large')}
                className="gap-2 cursor-pointer"
              >
                <Maximize2 className="size-3.5" />
                <span className="text-xs">{t('layoutLarge')}</span>
                {previewSize === 'large' && (
                  <Check className="size-3 text-primary ml-auto" />
                )}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {currentResult && !currentResult.error && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="grid place-items-center size-6 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                  aria-label={t('previewCopy')}
                >
                  {copied ? (
                    <Check className="size-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t('previewCopy')}</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 relative overflow-hidden">
        {/* 首次进入 3D 才挂载；之后用 display:none 隐藏而非卸载，避免切 tab
            导致 WebGLRenderer 被销毁、再切回时重新创建上下文（切 16 次后
            浏览器会因 WebGL 上下文数量上限而黑屏）。frameloop="demand" 让
            隐藏期间 GPU 不消耗资源，切回时由 ResizeObserver 自动恢复尺寸。 */}
        <div
          className="absolute inset-0"
          style={{ display: effectiveTab === 'plot3d' ? 'block' : 'none' }}
          aria-hidden={effectiveTab !== 'plot3d'}
        >
          <ErrorBoundary>
            {visited3d && <Plot3DPanel />}
          </ErrorBoundary>
        </div>

        {/* 其余 tab 走 AnimatePresence 过渡（plot3d 不在此渲染，避免重复挂载） */}
        <AnimatePresence mode="wait" initial={false}>
          {effectiveTab !== 'plot3d' && (
            <motion.div
              key={effectiveTab}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="absolute inset-0"
            >
              {effectiveTab === 'formula' && (
                <FormulaView results={results} previewSize={previewSize} />
              )}
              {effectiveTab === 'plot2d' && (
                <ErrorBoundary>
                  <Plot2DPanel />
                </ErrorBoundary>
              )}
              {effectiveTab === 'log' && (
                <LogView results={results} onPick={setEditorContent} />
              )}
              {effectiveTab === 'pipeline' && <PipelinePlaceholder />}
              {effectiveTab === 'ai' && <AIPanel />}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ─── Formula view ────────────────────────────────────────────── */
/** 预览区统一的空状态：品牌图标 + 标题 + 说明 + 可选快捷提示。 */
function PreviewEmptyState({
  icon: Icon,
  title,
  desc,
  children,
}: {
  icon: LucideIcon;
  title: string;
  desc?: string;
  children?: ReactNode;
}) {
  return (
    <div className="relative flex h-full flex-col items-center justify-center overflow-hidden px-8 py-12 text-center">
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 size-[320px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/5 blur-3xl"
      />
      <div className="relative mb-4">
        <span
          aria-hidden
          className="absolute -inset-3 rounded-[22px] border border-dashed border-primary/15"
        />
        <div className="relative grid size-14 place-items-center rounded-2xl border border-primary/25 bg-primary/10 text-primary shadow-lg shadow-primary/10">
          <Icon className="size-6" />
        </div>
      </div>
      <p className="text-[13px] font-medium text-foreground/85">{title}</p>
      {desc && (
        <p className="mt-1 max-w-[280px] text-[11.5px] leading-relaxed text-muted-foreground">
          {desc}
        </p>
      )}
      {children}
    </div>
  );
}

const FormulaView = memo(function FormulaView({
  results,
  previewSize,
}: {
  results: ReturnType<typeof useWorkbenchStore.getState>['results'];
  previewSize: 'compact' | 'large';
}) {
  // 导出单个计算结果为 LaTeX / Markdown
  const handleExportResult = useCallback(
    async (result: CalculationResult, format: 'latex' | 'md') => {
      const stamp = `omnimath-result-${Date.now()}`;
      if (format === 'latex') {
        await saveTextToFile(resultToLatex(result), {
          defaultName: stamp,
          extensions: ['tex'],
        });
      } else {
        await saveTextToFile(resultToMarkdown(result), {
          defaultName: stamp,
          extensions: ['md'],
        });
      }
    },
    [],
  );

  // 端到端闭环：把当前结果交给 AI 解释。切到 AI 标签并把
  // 一句包含上下文的提示词排进队列（由 AIPanel 消费并自动发送）。
  const handleAIExplain = useCallback((result: CalculationResult) => {
    useWorkbenchStore.getState().setActivePreviewTab('ai');
    const prompt = `请用中文解释这个计算结果：\n输入：\`${result.input}\`\n输出：\`${result.output}\`\n请你不仅陈述结果，还要说明它的数学含义、推导依据和常见易错点。`;
    // 排队而不是直接派发事件：AI 标签刚切过去时面板可能还没挂载。
    useAIContextStore.getState().queuePrompt(prompt);
  }, []);

  if (results.length === 0) {
    return (
      <PreviewEmptyState
        icon={Sparkles}
        title={t('previewEmpty')}
        desc={t('previewEmptyHint')}
      >
        <div className="mt-5 flex flex-wrap items-center justify-center gap-1.5">
          <kbd className="rounded-md border border-border/70 bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            Ctrl
          </kbd>
          <span className="text-[10px] text-muted-foreground/50">+</span>
          <kbd className="rounded-md border border-border/70 bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            Enter
          </kbd>
          <span aria-hidden className="mx-1 h-3 w-px bg-border/70" />
          <code className="rounded-md border border-border/60 bg-muted/40 px-2 py-1 font-mono text-[10.5px] text-primary/85">
            plot(sin(x))
          </code>
        </div>
        {/* 结果卡片骨架：让新手一眼知道运行后会出现什么 */}
        <div
          aria-hidden
          className="mt-6 w-full max-w-[250px] rounded-xl border border-dashed border-border/60 bg-card/30 p-3 text-left"
        >
          <div className="flex items-center justify-between">
            <span className="text-[9px] font-medium uppercase tracking-[0.16em] text-muted-foreground/60">
              {t('previewResult')}
            </span>
            <span className="flex items-center gap-1">
              <span className="size-1 rounded-full bg-muted-foreground/25" />
              <span className="size-1 rounded-full bg-muted-foreground/20" />
              <span className="size-1 rounded-full bg-muted-foreground/15" />
            </span>
          </div>
          <div className="mt-2.5 space-y-1.5">
            <div className="h-2 w-3/4 rounded-full bg-muted/60" />
            <div className="h-2 w-1/2 rounded-full bg-muted/40" />
          </div>
        </div>
      </PreviewEmptyState>
    );
  }

  // `addResult` prepends new results to the front of the array, so
  // `results` is in REVERSE execution order (last line first). To display
  // them in the order the user wrote them (top = first line), we reverse.
  const ordered = [...results].reverse();
  // The newest result sits at `results[0]` (array front). Show its badge
  // on the last rendered row (which is the newest after reversing).
  const newestId = results[0]?.id;

  return (
    <ScrollArea className="h-full">
      <div className="p-4 space-y-4">
        {ordered.map((result) => {
          const isCurrent = result.id === newestId;
          return (
            <div key={result.id} className="space-y-2">
              {/* Input */}
              <div className="rounded-lg border border-border/60 bg-muted/30 p-3">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground/80 mb-1.5 flex items-center gap-1.5">
                  <span className="size-1.5 rounded-full bg-amber-500/80" />
                  {t('previewInput')}
                </div>
                <div className="font-mono text-[12.5px] text-primary/90 break-all">
                  {result.input}
                </div>
              </div>

              {/* Output */}
              {result.error ? (
                <div className="rounded-lg border border-destructive/40 bg-destructive/8 p-3">
                  <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-destructive mb-1.5">
                    <AlertCircle className="size-3" />
                    {t('previewError')}
                  </div>
                  <div className="font-mono text-[12px] text-destructive break-all">
                    {result.error}
                  </div>
                </div>
              ) : (
                <div className={cn(
                  'rounded-lg border p-4 grid place-items-center text-center result-output',
                  isCurrent
                    ? 'border-primary/30 bg-primary/5 glow-card-teal'
                    : 'border-border/60 bg-card/40',
                  previewSize === 'large' ? 'min-h-[180px]' : 'min-h-[100px]',
                )}>
                  <div className="w-full">
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground/80 mb-2 flex items-center justify-center gap-1.5">
                      <span className={cn(
                        'size-1.5 rounded-full',
                        isCurrent ? 'bg-emerald-500/80' : 'bg-muted-foreground/60',
                      )} />
                      {t('previewResult')}
                    </div>
                    {result.latex ? (
                      <FormulaRenderer
                        latex={result.latex}
                        displayMode
                        showCopy
                        showExport
                        collapsible
                        scrollbarOnHover
                        className="text-[15px]"
                      />
                    ) : (
                      <code className="font-mono text-[14px] text-foreground break-all">
                        {result.output}
                      </code>
                    )}
                    {/* Type badge + export */}
                    <div className="mt-3 flex items-center justify-center gap-2 text-[10px] text-muted-foreground">
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-border/60 bg-muted/40 font-mono uppercase tracking-wide">
                        {result.type}
                      </span>
                      {result.isMatrix && result.matrix && (
                        <span className="font-mono">
                          {result.matrix.length}×{result.matrix[0]?.length ?? 0}
                        </span>
                      )}
                      <div className="ml-auto flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleAIExplain(result)}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-primary hover:bg-primary/10 transition-colors"
                          aria-label="AI 解释结果"
                        >
                          <Sparkles className="size-3" />
                          AI 解释
                        </button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                              aria-label={t('exportResult')}
                            >
                              <Download className="size-3" />
                              {t('exportResult')}
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-44">
                            <DropdownMenuLabel className="text-xs text-muted-foreground">
                              {t('exportResultHint')}
                            </DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onClick={() => handleExportResult(result, 'latex')}
                              className="gap-2 cursor-pointer"
                            >
                              <FileText className="size-3.5 text-primary" />
                              <span className="text-xs">{t('exportResultLatex')}</span>
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => handleExportResult(result, 'md')}
                              className="gap-2 cursor-pointer"
                            >
                              <FileCode className="size-3.5 text-primary" />
                              <span className="text-xs">{t('exportResultMarkdown')}</span>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </ScrollArea>
  );
});

/* ─── Log view ────────────────────────────────────────────────── */
const LogView = memo(function LogView({
  results,
  onPick,
}: {
  results: ReturnType<typeof useWorkbenchStore.getState>['results'];
  onPick: (input: string) => void;
}) {
  if (results.length === 0) {
    return (
      <PreviewEmptyState
        icon={Clock}
        title={t('previewNoHistory')}
        desc={t('previewLogEmptyHint')}
      />
    );
  }
  return (
    <ScrollArea className="h-full">
      <div className="p-3 space-y-2">
        {/* reverse → show in the order the user wrote the lines (top = first) */}
        {[...results].reverse().map((r, i) => (
          <motion.div
            key={r.id}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, delay: Math.min(i * 0.015, 0.18) }}
            onClick={() => onPick(r.input)}
            className="rounded-md border border-border/60 bg-card/60 hover:border-primary/40 hover:bg-accent/30 p-2.5 cursor-pointer interactive-card"
          >
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground mb-1">
              <span className="font-mono">[{i + 1}]</span>
              <span className="text-[10px] uppercase tracking-wider">{r.type}</span>
              <span className="ml-auto font-mono text-[10px]">
                {new Date(r.timestamp).toLocaleTimeString()}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <code className="font-mono text-[12px] text-primary/90 truncate flex-1">
                {r.input}
              </code>
              <ArrowRight className="size-3 text-muted-foreground shrink-0" />
              <code
                className={cn(
                  'font-mono text-[12px] truncate flex-1',
                  r.error ? 'text-destructive' : 'text-foreground/85',
                )}
              >
                {r.error ?? r.output}
              </code>
            </div>
          </motion.div>
        ))}
      </div>
    </ScrollArea>
  );
});

/* ─── Pipeline placeholder ─────────────────────────────────────── */
function PipelinePlaceholder() {
  const setViewMode = useWorkbenchStore((s) => s.setViewMode);
  return (
    <div className="h-full flex flex-col items-center justify-center text-center px-8 py-12">
      <div className="grid place-items-center size-14 rounded-2xl bg-primary/8 border border-primary/20 mb-3">
        <Workflow className="size-6 text-primary/70" />
      </div>
      <p className="text-[13px] font-medium text-foreground/80 mb-1">
        {t('pipelineTitle')}
      </p>
      <p className="text-[11.5px] text-muted-foreground max-w-xs mb-4">
        {t('pipelineEmptyHint')}
      </p>
      <Button
        variant="outline"
        size="sm"
        className="h-7 text-[11.5px] gap-1.5"
        onClick={() => setViewMode('pipeline')}
      >
        <Workflow className="size-3.5" />
        {t('pipelineEnterView')}
      </Button>
    </div>
  );
}
