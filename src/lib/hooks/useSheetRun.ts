'use client';

/**
 * 草稿栏的运行器：文本变了 → 编译 → 执行 → 落到工作台状态 → 按行回填结果。
 *
 * 走的是与经典工作台完全相同的管线（compileDocument → runCompiled →
 * applyRunToWorkbench），所以同一行在两边算出来必然一致。
 *
 * 实时运行不写运行历史（recordHistory: false）—— 敲十个字符不该变成十条
 * 历史；显式运行（Ctrl+Enter / 点「运行」）才记。
 */

import { useCallback, useEffect, useRef } from 'react';
import { compileDocument } from '@/lib/model/compile';
import { runCompiled } from '@/lib/model/run';
import { applyRunToWorkbench, type RunPlotRef } from '@/lib/run/applyRun';
import { seriesColorFor } from '@/lib/theme/series';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { useFileSystemStore } from '@/lib/store/fileSystemStore';
import { useStudioStore } from '@/lib/store/studioStore';
import type { EvalResult } from '@/lib/engine/types';

/** 停止输入多久后重算。够短到「像实时」，够长到不打断连续输入法。 */
export const SHEET_RUN_DEBOUNCE_MS = 220;

let runToken = 0;

/**
 * 把一次运行的结果整理成「按行」的视图，并恢复用户在上一次运行里对
 * 曲线做过的显隐选择（重跑会整批重建图形，id 全变，只能按行号对应）。
 */
function toLineView(outcomes: Awaited<ReturnType<typeof runCompiled>>['outcomes'], plots: RunPlotRef[]) {
  const results: Record<number, EvalResult> = {};
  const linePlots: Record<number, RunPlotRef[]> = {};
  for (const o of outcomes) {
    const line = o.line.span.startLine;
    const intent = o.line.classification.intent;
    // 注释 / 空行 / 参数指令没有「结果」可显示。
    if (intent === 'comment' || intent === 'param' || intent === 'section') continue;
    results[line] = o.result;
  }
  for (const p of plots) (linePlots[p.line] ??= []).push(p);
  return { results, linePlots };
}

export interface SheetRunOptions {
  recordHistory?: boolean;
}

export function useSheetRun() {
  const docId = useFileSystemStore((s) => s.activeFileId);
  const fsLoaded = useFileSystemStore((s) => s.loaded);
  const text = useWorkbenchStore((s) => s.editorContent);
  const inputMode = useWorkbenchStore((s) => s.inputMode);
  const theme = useWorkbenchStore((s) => s.theme);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const run = useCallback(
    async (opts: SheetRunOptions = {}) => {
      if (!docId) return;
      const token = ++runToken;
      const started = performance.now();
      useStudioStore.getState().setRunState('running');
      try {
        const compiled = compileDocument(text, { docId, mode: inputMode });
        const { outcomes } = await runCompiled(compiled, { mode: inputMode });
        if (token !== runToken) return; // 已被更新的一次运行取代
        const prev = useStudioStore.getState().linePlots;
        const summary = applyRunToWorkbench(compiled, outcomes, {
          recordHistory: opts.recordHistory === true,
          colorFor: (i) => seriesColorFor(theme, i),
        });
        // 草稿里只产出了 3D 曲面（例如输入 x+y+z=1）而当前停在 2D 时，
        // 自动切到 3D 舞台，否则用户会觉得「输入了却没显示」；反过来同理。
        const studio = useStudioStore.getState();
        if (summary.surface3dAdded && !summary.plotAdded && studio.tool === 'plot2d') {
          studio.setTool('plot3d');
        } else if (summary.plotAdded && !summary.surface3dAdded && studio.tool === 'plot3d') {
          studio.setTool('plot2d');
        }
        const view = toLineView(outcomes, summary.plots);
        // 恢复显隐：同一行、同一序号的曲线沿用上一次的用户选择。
        for (const [line, list] of Object.entries(view.linePlots)) {
          list.forEach((p, i) => {
            const before = prev[Number(line)]?.[i];
            if (before && before.visible === false) {
              useWorkbenchStore.getState().togglePlotVisibility(p.id);
              p.visible = false;
            }
          });
        }
        useStudioStore.getState().applyLineOutcome(view.results, view.linePlots, performance.now() - started);
      } catch (err) {
        if (token !== runToken) return;
        useStudioStore.getState().setRunState('idle');
        if (typeof console !== 'undefined') console.warn('[OmniMath] sheet run failed:', err);
      }
    },
    [docId, text, inputMode, theme],
  );

  // 文本 / 语言 / 主题变化后防抖重算。
  useEffect(() => {
    if (!fsLoaded || !docId) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void run();
    }, SHEET_RUN_DEBOUNCE_MS);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [fsLoaded, docId, text, inputMode, theme, run]);

  // 卸载时让在途的运行作废。
  useEffect(() => () => { runToken++; }, []);

  /** 立即运行并记入历史。 */
  const runNow = useCallback(() => void run({ recordHistory: true }), [run]);
  return { runNow };
}
