'use client';

/**
 * OmniMath 工作台 — 界面状态与行级结果。
 *
 * 这里只放「这个壳自己的」状态：当前工具、草稿栏开合、每一行的求值结果。
 * 文档正文、图形池、变量、主题、语言一律在既有的 store 里（fileSystemStore /
 * workbenchStore），两个工作台共享同一份，这里不复制、也不另开 localStorage。
 */

import { create } from 'zustand';
import type { EvalResult } from '@/lib/engine/types';
import type { RunPlotRef } from '@/lib/run/applyRun';

export type ToolId =
  | 'plot2d'
  | 'plot3d'
  | 'solver'
  | 'matrix'
  | 'stats'
  | 'whiteboard'
  | 'control'
  | 'pipeline'
  | 'script';

export type RunState = 'idle' | 'running';

export interface StudioState {
  tool: ToolId;
  /** 访问过的工具保持挂载（display 切换），避免 WebGL 上下文与画布状态反复重建。 */
  visitedTools: Partial<Record<ToolId, true>>;
  sheetCollapsed: boolean;
  assistantOpen: boolean;
  settingsOpen: boolean;

  runState: RunState;
  /** 第 N 行（1-based）的求值结果。 */
  lineResults: Record<number, EvalResult>;
  /** 第 N 行产生的图形（颜色、id、可见性），供行首色点与画布对应。 */
  linePlots: Record<number, RunPlotRef[]>;
  errorCount: number;
  /** 最近一次运行经过的毫秒数（状态栏显示用）。 */
  lastRunMs: number;

  setTool: (tool: ToolId) => void;
  toggleSheet: () => void;
  setAssistantOpen: (open: boolean) => void;
  toggleAssistant: () => void;
  setSettingsOpen: (open: boolean) => void;
  setRunState: (state: RunState) => void;
  /** 一次运行结束后整体替换行级结果。 */
  applyLineOutcome: (results: Record<number, EvalResult>, plots: Record<number, RunPlotRef[]>, ms: number) => void;
  clearLineOutcome: () => void;
}

export const useStudioStore = create<StudioState>()((set) => ({
  tool: 'plot2d',
  visitedTools: { plot2d: true },
  sheetCollapsed: false,
  assistantOpen: false,
  settingsOpen: false,

  runState: 'idle',
  lineResults: {},
  linePlots: {},
  errorCount: 0,
  lastRunMs: 0,

  setTool: (tool) =>
    set((s) => ({ tool, visitedTools: s.visitedTools[tool] ? s.visitedTools : { ...s.visitedTools, [tool]: true } })),
  toggleSheet: () => set((s) => ({ sheetCollapsed: !s.sheetCollapsed })),
  setAssistantOpen: (open) => set({ assistantOpen: open }),
  toggleAssistant: () => set((s) => ({ assistantOpen: !s.assistantOpen })),
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  setRunState: (runState) => set({ runState }),

  applyLineOutcome: (results, plots, ms) => {
    let errorCount = 0;
    for (const r of Object.values(results)) if (!r.success) errorCount++;
    set({ lineResults: results, linePlots: plots, errorCount, lastRunMs: ms, runState: 'idle' });
  },
  clearLineOutcome: () => set({ lineResults: {}, linePlots: {}, errorCount: 0 }),
}));
