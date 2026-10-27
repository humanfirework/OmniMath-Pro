'use client';

/**
 * OmniMath Pro — Editor Panel (Script Editor)
 *
 * Layout:
 *  - Top toolbar (h-9): label + 3-segment mode switcher (Simple/Python/MATLAB)
 *    + line/var count + Reset / Clear / Run buttons.
 *  - Editor area: line-number gutter (synced scroll) + textarea (mono font).
 *  - Bottom info bar (h-6): shortcut hints + Ln/Col indicator.
 *
 * Keyboard:
 *  - Enter = run (no shift)
 *  - Shift+Enter = newline
 *  - Tab = indent 2 spaces
 *  - Ctrl+/ = comment line
 *
 * On Run:
 *  - Iterate lines, call evaluateExpression(line, inputMode)
 *  - addResult / setCurrentResult / setVariable for each
 *  - addPlot if plot type
 *  - Switch preview tab appropriately (plot → plot2d, polar → plot2d,
 *    surface3d → plot3d, matrix → formula)
 *  - Show a brief "calculating" pulse on the Run button
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Play,
  Eraser,
  Trash2,
  FileCode2,
  Loader2,
  Settings2,
  Sigma,
  X,
  PanelTop,
} from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useWorkbenchStore, STORAGE_KEY } from '@/lib/store/workbench';
import { useFileSystemStore } from '@/lib/store/fileSystemStore';
import { flushAllPersisted } from '@/lib/store/persistence';
import { useSettingsStore } from '@/lib/store/settingsStore';
import {
  getScope,
  resetScope,
  inputToLatex,
  type InputMode,
} from '@/lib/engine';
import { compileDocument } from '@/lib/model/compile';
import { runCompiled } from '@/lib/model/run';
import { DEFAULT_CARTESIAN_RANGE } from '@/lib/engine/types';
import { t, tf, useLocale } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import type { CalculationResult, PlotConfig } from '@/lib/store/workbench';
import { useRunResultsStore } from '@/lib/store/runResultsStore';
import { sampleFunction, type Plot2DType } from '@/lib/plots/plot2d';
import { CodeEditor } from '@/components/workbench/layout/CodeEditor';
import { SymbolPalette } from '@/components/workbench/SymbolPalette';
import { FormulaRenderer } from '@/components/workbench/FormulaRenderer';
import { DemosPanel } from '@/components/workbench/plots/DemosPanel';

const DEFAULT_SCRIPT = `# OmniMath Pro — 演示脚本
# 按 Enter 运行，Shift+Enter 换行；用 --- 分隔独立计算块
# 自动识别坐标系：r = f(θ) 是极坐标，含 x 的表达式是直角坐标

# ── 曼陀罗 Logo 花环（极坐标玫瑰曲线双层叠加）──
# r = A|cos(nθ)|^(1/s) + B|cos(n(θ−π/(2n)))|^(1/s)
r = 2.4*abs(cos(4*theta))^(0.5) + 1.4*abs(cos(4*(theta - pi/8)))^(0.5)

# ── 直角坐标（自动识别为 y = f(x)）──
sin(x) * cos(x)

# ── 符号积分与方程求解 ──
integrate(x^2 * e^x, x)
solve(x^2 - 5*x + 6, x)

# ── 矩阵运算 ──
A = [2, 1; 1, 3]
det(A)
inv(A)

---

# 新的计算块（上方变量已重置）
# ── 3D 曲面绘图 ──
plot3d(sin(x)*cos(y))

# ── 心形线（极坐标）：r = 2(1 + cosθ) ──
r = 2*(1 + cos(theta))`;

const MODES: Array<{ id: InputMode; labelKey: 'editorModeSimple' | 'editorModePython' | 'editorModeMatlab' }> = [
  { id: 'simple', labelKey: 'editorModeSimple' },
  { id: 'python', labelKey: 'editorModePython' },
  { id: 'matlab', labelKey: 'editorModeMatlab' },
];

const MODE_DESCRIPTION: Record<InputMode, string> = {
  simple: '简单模式：宽松语法，自动 2x → 2*x，含 x 自动绘图。',
  python: 'Python 风格：np.sin、math.log 等模块前缀将被剥离。',
  matlab: 'MATLAB 风格：A\\b 求解线性方程组，A\' 转置。',
};

/**
 * i18n keys added by the multi-tab feature, pending merge into
 * src/lib/i18n/index.ts (that file is owned by a separate change).
 * t() falls back to the key string at runtime; the cast only satisfies
 * the TranslationDict type constraint until the keys are merged.
 */
const tPending = (key: string): string => t(key as Parameters<typeof t>[0]);

export function EditorPanel() {
  useLocale();
  const editorContent = useWorkbenchStore((s) => s.editorContent);
  const setEditorContent = useWorkbenchStore((s) => s.setEditorContent);
  const inputMode = useWorkbenchStore((s) => s.inputMode);
  const setInputMode = useWorkbenchStore((s) => s.setInputMode);
  const inputView = useWorkbenchStore((s) => s.inputView);
  const addResult = useWorkbenchStore((s) => s.addResult);
  const setCurrentResult = useWorkbenchStore((s) => s.setCurrentResult);
  const setVariable = useWorkbenchStore((s) => s.setVariable);
  const addPlot = useWorkbenchStore((s) => s.addPlot);
  const clearHistory = useWorkbenchStore((s) => s.clearHistory);
  const clearVariables = useWorkbenchStore((s) => s.clearVariables);
  const clearPlots = useWorkbenchStore((s) => s.clearPlots);
  const clearScriptPlots = useWorkbenchStore((s) => s.clearScriptPlots);
  const setActivePreviewTab = useWorkbenchStore((s) => s.setActivePreviewTab);
  const setActiveSidePanel = useWorkbenchStore((s) => s.setActiveSidePanel);
  const variables = useWorkbenchStore((s) => s.variables);

  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [isRunning, setIsRunning] = useState(false);
  const [previewLine, setPreviewLine] = useState(1);
  // 输入界面：'code'（代码编辑器） | 'demos'（Desmos 式直接输入）。
  // 状态已提升到 workbench store，供顶栏 TitleBar 与 EditorPanel 共享。
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const defaultScriptSetRef = useRef(false);
  const editorContainerRef = useRef<HTMLDivElement | null>(null);

  /* ─── Editor font size from settings store ───────────────────── */
  const editorFontSize = useSettingsStore((s) => s.editorFontSize);
  const setEditorFontSize = useSettingsStore((s) => s.setEditorFontSize);
  const symbolPaletteOpen = useSettingsStore((s) => s.symbolPaletteOpen);
  const setSymbolPaletteOpen = useSettingsStore((s) => s.setSymbolPaletteOpen);

  /* ─── Ctrl/Cmd + wheel zoom ───────────────────────────────────── */
  useEffect(() => {
    const el = editorContainerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const next = editorFontSize + (e.deltaY > 0 ? -1 : 1);
      setEditorFontSize(next);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [editorFontSize, setEditorFontSize]);

  // Initialize default script only on the very first app launch (no persisted
  // storage). Once storage exists, an empty editor is intentional — do not
  // restore the default script, even if this component remounts (e.g. after
  // switching from the pipeline view).
  useEffect(() => {
    if (!defaultScriptSetRef.current && typeof window !== 'undefined') {
      defaultScriptSetRef.current = true;
      const hasStorage = localStorage.getItem(STORAGE_KEY) !== null;
      if (!editorContent && !hasStorage) {
        setEditorContent(DEFAULT_SCRIPT);
      }
    }
  }, [editorContent, setEditorContent]);

  /* ─── File system integration ──────────────────────────────────── */
  // Load the file system on mount (async, IndexedDB).
  const activeFileId = useFileSystemStore((s) => s.activeFileId);
  const loadFromStorage = useFileSystemStore((s) => s.loadFromStorage);
  const fsLoaded = useFileSystemStore((s) => s.loaded);
  // Multi-tab state.
  const openTabs = useFileSystemStore((s) => s.openTabs);
  const fsNodes = useFileSystemStore((s) => s.nodes);
  const openFile = useFileSystemStore((s) => s.openFile);
  const closeTab = useFileSystemStore((s) => s.closeTab);

  useEffect(() => {
    if (!fsLoaded) void loadFromStorage();
  }, [fsLoaded, loadFromStorage]);

  // When the active file changes, load its content into the editor.
  // We use a ref to skip the auto-save effect during programmatic loads
  // so we don't immediately write back the same content.
  const skipNextSaveRef = useRef(false);
  // Tracks the file we actually loaded, so we can detect it being deleted
  // (activeFileId → null) vs. simply launching with no file open.
  const loadedFileIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeFileId) {
      // The previously-open file was deleted (or its folder was) — the
      // store nulled activeFileId. Reset the editor to a safe empty state
      // instead of leaving stale content that looks like it still belongs
      // to the deleted file. On a fresh launch with no active file
      // (loadedFileIdRef still null), keep the persisted draft as-is.
      if (loadedFileIdRef.current !== null) {
        loadedFileIdRef.current = null;
        skipNextSaveRef.current = false;
        setEditorContent('');
      }
      return;
    }
    const file = useFileSystemStore.getState().nodes[activeFileId];
    if (!file || file.type !== 'file') {
      // Dangling reference (e.g. corrupted persisted state) — clear it so
      // the auto-save below can't target a non-existent node.
      loadedFileIdRef.current = null;
      useFileSystemStore.getState().setActiveFile(null);
      setEditorContent('');
      return;
    }
    if (loadedFileIdRef.current !== activeFileId) {
      loadedFileIdRef.current = activeFileId;
      if (file.content !== undefined) {
        skipNextSaveRef.current = true;
        setEditorContent(file.content);
        if (file.language) setInputMode(file.language);
      }
    }
  }, [activeFileId, setEditorContent, setInputMode]);

  // Flush pending edits on unmount (e.g. switching to the pipeline view):
  // the debounced auto-save below would otherwise drop the last <500ms of
  // keystrokes, and the stale file content would overwrite the editor on
  // remount.
  const latestEditRef = useRef({ activeFileId, editorContent });
  useEffect(() => {
    latestEditRef.current = { activeFileId, editorContent };
  }, [activeFileId, editorContent]);
  useEffect(() => {
    return () => {
      const { activeFileId: id, editorContent: content } = latestEditRef.current;
      if (id) useFileSystemStore.getState().updateFileContent(id, content);
    };
  }, []);

  // 关窗 / 切后台时，编辑器缓冲区里那不到 500ms 的键入必须先进文件节点，
  // 再让各 store 落盘。顺序反过来的话，落下去的就是上一版内容，而 React 的
  // unmount 清理在 pagehide 时并不执行，这一屏字只能靠这里的同步通道救回来。
  useEffect(() => {
    const flushEditsAndPersist = () => {
      const { activeFileId: id, editorContent: content } = latestEditRef.current;
      if (id && useFileSystemStore.getState().nodes[id]?.type === 'file') {
        useFileSystemStore.getState().updateFileContent(id, content);
      }
      flushAllPersisted();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushEditsAndPersist();
    };
    window.addEventListener('pagehide', flushEditsAndPersist);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushEditsAndPersist);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // M3 — 接收 set_editor_content 指令：mode=replace 覆写 / mode=append 追加。
  useEffect(() => {
    const handler = (e: Event) => {
      const d = (e as CustomEvent<{ content?: unknown; mode?: unknown }>).detail;
      if (!d || typeof d.content !== 'string') return;
      const mode = d.mode === 'append' ? 'append' : 'replace';
      if (mode === 'append') {
        setEditorContent(
          editorContent.trim() ? `${editorContent.trimEnd()}\n${d.content}` : d.content,
        );
      } else {
        setEditorContent(d.content);
      }
    };
    window.addEventListener('omnimath:editor-content', handler);
    return () => window.removeEventListener('omnimath:editor-content', handler);
  }, [editorContent, setEditorContent]);

  // When editor content changes AND there's an active file, auto-save to
  // the file system store (debounced). Skip if this change was triggered
  // by loading the active file (skipNextSaveRef).
  useEffect(() => {
    if (!activeFileId) return;
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    const timer = setTimeout(() => {
      useFileSystemStore.getState().updateFileContent(activeFileId, editorContent);
    }, 500);
    return () => clearTimeout(timer);
  }, [editorContent, activeFileId]);

  /* ─── Tab bar interactions ─────────────────────────────────────── */
  // Flush pending debounced edits for the currently-open file. Mirrors
  // flushActiveFileEdits() in FilesPanel: switching/closing a tab within
  // the 500ms auto-save window would otherwise drop the last keystrokes.
  const flushCurrentEdits = useCallback(() => {
    const { activeFileId: id, editorContent: content } = latestEditRef.current;
    if (id && useFileSystemStore.getState().nodes[id]?.type === 'file') {
      useFileSystemStore.getState().updateFileContent(id, content);
    }
  }, []);

  const handleTabSelect = useCallback(
    (tabId: string) => {
      if (tabId === activeFileId) return;
      flushCurrentEdits();
      openFile(tabId);
    },
    [activeFileId, flushCurrentEdits, openFile],
  );

  const handleTabClose = useCallback(
    (tabId: string, e?: React.MouseEvent) => {
      e?.stopPropagation();
      // Only the active tab can hold unflushed editor edits.
      if (tabId === activeFileId) flushCurrentEdits();
      closeTab(tabId);
    },
    [activeFileId, flushCurrentEdits, closeTab],
  );

  const lineCount = useMemo(() => editorContent.split('\n').length, [editorContent]);
  const varCount = Object.keys(variables).length;

  /* ─── Live preview LaTeX (simple mode only) ───────────────────── */
  const previewLatex = useMemo(() => {
    if (inputMode !== 'simple') return '';
    const lines = editorContent.split('\n');
    const line = lines[previewLine - 1];
    if (!line) return '';
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) return '';
    return inputToLatex(line, 'simple');
  }, [previewLine, editorContent, inputMode]);

  /* ─── Run script ───────────────────────────────────────────────── */
  const runScriptTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // P2-1: target='independent' 时，把绘图结果额外送入「独立运行结果面板」
  //（可拖拽/缩放/多开的 MATLAB figure 风格浮窗），而非仅预览面板。
  const runScript = useCallback((target: 'preview' | 'independent' = 'preview') => {
    if (isRunning) return;
    setIsRunning(true);
    // Defer to allow UI to show running state.
    clearTimeout(runScriptTimerRef.current);
    runScriptTimerRef.current = setTimeout(async () => {
      try {
        // ── 编译 → 执行 ─────────────────────────────────────────────
        // 行号、注释、分节、逐行诊断统一由模型层处理（src/lib/model），
        // 这里只负责把 RunOutput 映射成 UI 状态。这样「哪一行失败、
        // 为什么失败」不再依赖这段循环里的临时判断。
        const compiled = compileDocument(editorContent, {
          docId: activeFileId ?? 'scratch',
          mode: inputMode,
        });
        const { outcomes, diagnostics } = await runCompiled(compiled, { mode: inputMode });

        // 分节符（---）会重置作用域；变量面板必须同步清空，
        // 否则会继续显示已经不在 scope 里的变量。
        if (compiled.lines.some((l) => l.classification.intent === 'section')) {
          clearVariables();
        }

        /**
         * 重跑必须**替换**上一批脚本图形，而不是层层叠加。
         * 此前这里只有 addPlot，全流程没有 clearPlots，于是按两次 Enter
         * 就有两条曲线、三次六条 —— 这是「越画越乱」的结构性来源。
         * 手动添加的图形（origin === 'manual'）不受影响。
         */
        clearScriptPlots();

        let lastResult: CalculationResult | null = null;
        let plotAdded = false;
        let surface3dAdded = false;
        let matrixSeen = false;
        let resultCount = 0;
        // 收集本次运行的 2D 绘图（供 target='independent' 时送入独立面板）。
        const runPlots: Array<{ expression: string; xRange: [number, number]; plotType: Plot2DType; color: string }> = [];
        const PLOT_COLORS = ['#2dd4bf', '#fbbf24', '#fb7185', '#34d399', '#a78bfa', '#fb923c'];
        let plotColorIdx = 0;

        for (const outcome of outcomes) {
          const result = outcome.result;
          const line = outcome.line.raw.trim();
          const latex = result.latex || (result.success ? '' : '');
          const calcResult = {
            id: `r-${Date.now()}-${outcome.line.index}-${Math.random().toString(36).slice(2, 6)}`,
            input: line,
            line: outcome.line.span.startLine,
            output: result.result,
            latex,
            timestamp: Date.now(),
            type: result.type,
            error: result.error,
            isMatrix: result.isMatrix,
            matrix: result.matrix,
            plotExpression: result.plotExpression,
            plotType: result.plotType,
            plotRange: result.plotRange,
            // 可信度必须穿过这条边界，否则引擎判定的「数值 / 已复核 / 不足 1 位可信」
            // 全部丢在 store 之外，界面上 0 位可信与 12 位可信同形。
            provenance: result.provenance,
          };
          addResult(calcResult);
          lastResult = calcResult;
          resultCount++;

          if (result.isMatrix) matrixSeen = true;

          // If assignment, capture the variable from scope
          if (result.type === 'assignment' && result.variables) {
            for (const [k, v] of Object.entries(result.variables)) {
              const vType = detectType(v);
              setVariable(k, { name: k, value: v, type: vType });
            }
          }

          // If plot, add to plots array
          if (result.plotExpression && result.plotType) {
            const color = PLOT_COLORS[plotColorIdx % PLOT_COLORS.length];
            plotColorIdx++;
            const newPlot: Omit<PlotConfig, 'id'> = {
              expression: result.plotExpression,
              xRange: result.plotRange ?? DEFAULT_CARTESIAN_RANGE,
              yRange: [-50, 50],
              color,
              plotType: result.plotType,
              visible: true,
              // 脚本产物：下次运行会被整批替换，不与手动添加的图形混在一起。
              origin: 'script',
            };
            addPlot(newPlot);
            // 收集 2D 绘图供独立面板使用（3D 曲面暂不入独立面板）。
            if (result.plotType !== 'surface3d') {
              runPlots.push({
                expression: result.plotExpression,
                xRange: result.plotRange ?? DEFAULT_CARTESIAN_RANGE,
                plotType: result.plotType,
                color,
              });
            }
            if (result.plotType === 'surface3d') surface3dAdded = true;
            else plotAdded = true;
          }
        }

        if (lastResult) setCurrentResult(lastResult);

        // ── 自动切换预览标签 ──────────────────────────────────────────
        // 优先级：3D 图 > 2D 图 > 多结果(日志) > 矩阵(公式) > 单结果(公式)
        if (surface3dAdded) {
          setActivePreviewTab('plot3d');
        } else if (plotAdded) {
          setActivePreviewTab('plot2d');
        } else if (resultCount > 1) {
          // 多行结果时切换到日志，让用户看到所有步骤
          setActivePreviewTab('log');
        } else if (matrixSeen) {
          setActivePreviewTab('formula');
        }

        // ── P2-1: 运行到独立面板 ─────────────────────────────────────
        // 把本次 2D 绘图采样成点集，归一化为 RunCurve 送入独立结果面板。
        if (target === 'independent' && runPlots.length > 0) {
          const add = useRunResultsStore.getState().addRunResult;
          for (const p of runPlots) {
            const samples = sampleFunction(p.expression, p.xRange, p.plotType)
              .filter((s) => Number.isFinite(s.x) && Number.isFinite(s.y))
              .map((s) => [s.x, s.y] as [number, number]);
            if (samples.length === 0) continue;
            add({
              title: p.expression,
              kind: 'plot',
              curves: [{
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                label: p.expression,
                color: p.color,
                width: 2,
                points: samples,
              }],
            });
          }
          // 提示用户结果在哪查看：浮窗右上角可拖拽/缩放，「关闭全部」可清空。
          toast.success('结果已送入独立浮窗', { description: '可拖拽/缩放，右上角关闭全部；如需结构化查看，请前往「流水线 / 蓝图」', duration: 3200 });
        }

        /**
         * 运行结果必须说出口：成功了几条、失败在哪一行。
         * 之前无论成败都只报「运行完成 · N 个结果」，一次全失败的运行
         * 看起来和成功一模一样。
         */
        if (diagnostics.length > 0) {
          const first = diagnostics[0];
          toast.warning(tf('diagSummary', { n: diagnostics.length }), {
            description: tf(first.messageKey, {
              ...first.params,
              line: first.span.startLine,
            }),
            duration: 5000,
          });
        } else {
          toast.success(`运行完成 · ${resultCount} 个结果`, { duration: 1200 });
        }
      } catch (err) {
        toast.error('运行出错', { description: (err as Error).message });
      } finally {
        setIsRunning(false);
      }
    }, 80);
  }, [
    editorContent,
    inputMode,
    isRunning,
    activeFileId,
    addResult,
    setCurrentResult,
    setVariable,
    clearVariables,
    addPlot,
    clearScriptPlots,
    setActivePreviewTab,
  ]);

  // 首屏即有内容：全新会话由 fileSystemStore 种下示例脚本并置一次性标志，
  // 这里跑一次，让第一屏就有图和带可信度陈述的结果 —— 而不是「没有打开的文件」
  // 加三句教用户怎么找文件的说明。
  // 只限全新会话：老用户每次启动都被自动跑一遍脚本是骚扰（写历史、建变量、弹图），
  // 所以 `autoRunOnce` 刻意不落盘。
  // 注意标志在定时器真正触发时才消费：若在依赖抖动（runScript 身份变化）时先消费，
  // 清定时器 → 重排 → 第二次拿到 false，自动运行就**静默消失**了。
  useEffect(() => {
    if (!fsLoaded || !activeFileId || !editorContent) return;
    if (!useFileSystemStore.getState().autoRunOnce) return;
    const id = setTimeout(() => {
      if (useFileSystemStore.getState().consumeAutoRun()) runScript('preview');
    }, 0);
    return () => clearTimeout(id);
  }, [fsLoaded, activeFileId, editorContent, runScript]);

  // Clean up timers on unmount.
  useEffect(() => {
    return () => {
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
      if (runScriptTimerRef.current) clearTimeout(runScriptTimerRef.current);
    };
  }, []);

  /* ─── Global run-all event from command palette ───────────────── */
  useEffect(() => {
    const handler = () => runScript();
    window.addEventListener('omnimath:run-all', handler);
    return () => window.removeEventListener('omnimath:run-all', handler);
  }, [runScript]);

  /* ─── Reset scope ──────────────────────────────────────────────── */
  const handleReset = useCallback(() => {
    try {
      resetScope();
      clearHistory();
      clearVariables();
      clearPlots();
      setEditorContent(DEFAULT_SCRIPT);
      toast.success(t('commonReset'));
    } catch (err) {
      toast.error('重置出错', { description: (err as Error).message });
    }
  }, [clearHistory, clearVariables, clearPlots, setEditorContent]);

  const handleClear = useCallback(() => {
    setEditorContent('');
  }, [setEditorContent]);

  /* ─── Render ───────────────────────────────────────────────────── */
  return (
    <div className="flex flex-col h-full bg-background/60">
      {/* Toolbar */}
      <div className="shrink-0 h-9 flex items-center justify-between px-2.5 gap-2 border-b border-border/60 bg-background/40">
        {/* Left: label + mode switch */}
        <div className="flex items-center gap-2 min-w-0">
          {/* 代码 / Demos 输入界面切换已上移到顶栏 TitleBar，此处不再重复，避免工具栏拥挤 */}
          <div className="flex items-center gap-1.5">
            <FileCode2 className="size-3.5 text-primary" />
            <span className="text-[11.5px] font-semibold tracking-tight hidden sm:inline">
              {t('editorTitle')}
            </span>
          </div>
          {/* Mode switcher —— 仅在代码编辑器模式下显示；
              Demos 模式下隐藏 简单/Python/MATLAB，界面更简洁。 */}
          {inputView === 'code' && (
            <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-muted/60 border border-border/60">
              {MODES.map((m) => (
                <Tooltip key={m.id}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => setInputMode(m.id)}
                      className={cn(
                        'h-5 px-2 text-[10.5px] rounded transition-all font-medium',
                        inputMode === m.id
                          ? 'bg-primary/15 text-primary shadow-sm'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {t(m.labelKey)}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="max-w-[200px]">
                    {MODE_DESCRIPTION[m.id]}
                  </TooltipContent>
                </Tooltip>
              ))}
            </div>
          )}
        </div>

        {/* Center: stats */}
        <div className="hidden md:flex items-center gap-2 text-[10.5px] text-muted-foreground font-mono">
          <span>{lineCount} {t('editorLines')}</span>
          <span className="text-border">|</span>
          <span>{varCount} {t('editorVars')}</span>
        </div>

        {/* Right: actions —— 仅代码编辑器模式显示；
            Demos 模式使用 DemosPanel 自己的「绘图/清空」按钮，
            隐藏符号面板/重置/清空/运行等代码编辑专属按键，避免困惑。 */}
        {inputView === 'code' && (
        <div className="flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => setSymbolPaletteOpen(!symbolPaletteOpen)}
                aria-label={t('symbolPaletteToggle')}
                className={cn(
                  'grid place-items-center size-7 rounded-md transition-colors',
                  symbolPaletteOpen
                    ? 'bg-primary/15 text-primary'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <Sigma className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t('symbolPaletteToggle')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={handleReset}
                aria-label={t('editorReset')}
                className="grid place-items-center size-7 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
              >
                <Eraser className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t('editorReset')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={handleClear}
                aria-label={t('editorClear')}
                className="grid place-items-center size-7 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
              >
                <Trash2 className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t('editorClear')}</TooltipContent>
          </Tooltip>
          {/* P2-1: 显式「运行到独立面板」按钮 —— 把绘图送入可拖拽浮窗 */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => runScript('independent')}
                disabled={isRunning}
                aria-label={t('editorRunToPanel')}
                className={cn(
                  'flex items-center gap-1.5 h-7 px-2.5 ml-1 rounded-md text-[11.5px] font-medium transition-all',
                  'text-primary border border-primary/30 hover:bg-primary/10',
                )}
              >
                <PanelTop className="size-3.5" />
                <span className="hidden sm:inline">{t('editorRunToPanel')}</span>
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t('editorRunToPanelHint')}</TooltipContent>
          </Tooltip>
          <motion.button
            type="button"
            onClick={() => runScript()}
            disabled={isRunning}
            whileTap={{ scale: 0.95 }}
            whileHover={{ scale: 1.02 }}
            className={cn(
              'relative flex items-center gap-1.5 h-7 px-3 ml-1 rounded-md text-[11.5px] font-medium',
              'text-primary-foreground transition-all',
              'bg-gradient-to-r from-primary to-primary/80',
            )}
            style={{
              boxShadow: isRunning
                ? '0 0 0 2px oklch(0.7 0.15 165 / 30%), 0 0 16px oklch(0.7 0.15 165 / 40%)'
                : '0 0 0 1px oklch(0.7 0.15 165 / 25%), 0 4px 12px oklch(0.7 0.15 165 / 18%)',
            }}
            aria-label={t('editorRun')}
          >
            <AnimatePresence mode="wait" initial={false}>
              {isRunning ? (
                <motion.span
                  key="running"
                  initial={{ opacity: 0, scale: 0.5 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.5 }}
                >
                  <Loader2 className="size-3.5 animate-spin" />
                </motion.span>
              ) : (
                <motion.span
                  key="play"
                  initial={{ opacity: 0, scale: 0.5 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.5 }}
                >
                  <Play className="size-3.5" fill="currentColor" />
                </motion.span>
              )}
            </AnimatePresence>
            <span>{t('editorRun')}</span>
          </motion.button>
        </div>
        )}
      </div>

      {/* Demos 模式：直接输入数学表达式，隐藏代码编辑器专属 UI */}
      {inputView === 'demos' ? (
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <DemosPanel />
        </div>
      ) : (
        <>
      {/* Tab bar */}
      {openTabs.length > 0 && (
        <div
          role="tablist"
          className="shrink-0 flex items-stretch overflow-x-auto border-b border-border/60 bg-muted/20"
        >
          {openTabs.map((tabId) => {
            const node = fsNodes[tabId];
            if (!node) return null;
            const isActive = tabId === activeFileId;
            // Only the active tab can be dirty: edits live in the editor
            // and are flushed to the node on switch/close, so non-active
            // tabs are always saved.
            const isDirty = isActive && (node.content ?? '') !== editorContent;
            return (
              <div
                key={tabId}
                role="tab"
                aria-selected={isActive}
                title={node.name}
                onClick={() => handleTabSelect(tabId)}
                onAuxClick={(e) => {
                  // Middle-click closes the tab (VSCode-style).
                  if (e.button !== 1) return;
                  e.preventDefault();
                  handleTabClose(tabId);
                }}
                className={cn(
                  'group flex items-center gap-1.5 h-7 pl-2.5 pr-1 shrink-0 cursor-pointer select-none',
                  'border-r border-border/40 text-[11px] font-mono transition-colors',
                  isActive
                    ? 'bg-background text-foreground shadow-[inset_0_2px_0_0_var(--primary)]'
                    : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground',
                )}
              >
                <span className="truncate max-w-36">{node.name}</span>
                {isDirty && (
                  <span className="size-1.5 shrink-0 rounded-full bg-primary" />
                )}
                <button
                  type="button"
                  aria-label={tPending('editorTabClose')}
                  onClick={(e) => handleTabClose(tabId, e)}
                  className="grid size-4 shrink-0 place-items-center rounded opacity-0 group-hover:opacity-100 hover:bg-accent hover:text-foreground transition-opacity"
                >
                  <X className="size-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {fsLoaded && openTabs.length === 0 ? (
        /* Empty state — no open tabs */
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="grid place-items-center size-12 rounded-2xl bg-primary/10 text-primary">
            <FileCode2 className="size-6" />
          </div>
          <div className="space-y-1">
            <p className="text-[13px] font-semibold text-foreground">
              {tPending('editorTabsEmptyTitle')}
            </p>
            <p className="text-[11.5px] text-muted-foreground/80 max-w-[300px] leading-relaxed">
              {tPending('editorTabsEmptyHint')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveSidePanel('files')}
            className="mt-1 flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-[12px] font-medium text-primary-foreground bg-gradient-to-r from-primary to-primary/80 hover:brightness-110 transition-all"
          >
            <PanelTop className="size-3.5" />
            {tPending('editorTabsEmptyOpenAction')}
          </button>
        </div>
      ) : (
        <>
          {/* Live preview bar (simple mode only) */}
          {inputMode === 'simple' && (
            <div className="shrink-0 min-h-10 max-h-48 flex items-start gap-2 px-2.5 py-2 border-b border-border/60 bg-muted/30 border-l-2 border-l-primary/60 overflow-x-auto overflow-y-auto">
              <span className="text-[12px] font-medium text-muted-foreground shrink-0 mt-0.5">
                {t('editorLivePreview')}:
              </span>
              {previewLatex ? (
                <FormulaRenderer
                  latex={previewLatex}
                  displayMode
                  className="min-w-0 flex-1 text-[13px]"
                />
              ) : (
                <span className="text-[12px] text-muted-foreground/70 mt-0.5">
                  {t('editorLivePreviewHint')}
                </span>
              )}
            </div>
          )}

          {/* Editor area */}
          <div ref={editorContainerRef} className="flex-1 min-h-0 flex overflow-hidden">
            <CodeEditor
              value={editorContent}
              onChange={setEditorContent}
              onRun={runScript}
              onCursorChange={(line, col) => {
                setCursor({ line, col });
                // Debounced preview update.
                if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
                previewTimerRef.current = setTimeout(() => setPreviewLine(line), 200);
              }}
              language={inputMode}
              placeholder={t('editorPlaceholder')}
              fontSize={editorFontSize}
            />
          </div>
        </>
      )}

      {/* Symbol palette (collapsible) */}
      <SymbolPalette />

      {/* Bottom info bar */}
      <div className="shrink-0 h-6 flex items-center justify-between px-2.5 text-[10.5px] text-muted-foreground border-t border-border/60 bg-background/40">
        <div className="flex items-center gap-3 font-mono">
          <span>↵ {t('editorEnterToEval')}</span>
          <span className="hidden sm:inline">⇧↵ {t('editorShiftEnterNewLine')}</span>
          <span className="hidden md:inline">⌘/ {t('editorCtrlSlashComment')}</span>
        </div>
        <div className="flex items-center gap-2 font-mono">
          <Settings2 className="size-3" />
          <span>{t('editorLn')} {cursor.line}, {t('editorCol')} {cursor.col}</span>
        </div>
      </div>
        </>
      )}
    </div>
  );
}

/* ─── Helpers ──────────────────────────────────────────────────── */
function detectType(v: unknown): 'number' | 'matrix' | 'string' | 'boolean' | 'complex' | 'function' | 'unit' {
  if (typeof v === 'number') return 'number';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'string') return 'string';
  if (typeof v === 'function') return 'function';
  if (Array.isArray(v)) return 'matrix';
  if (v && typeof v === 'object') {
    if ('re' in v && 'im' in v) return 'complex';
    // mathjs matrix or unit
    if ('valueOf' in v && typeof (v as any).valueOf === 'function') {
      const val = (v as any).valueOf();
      if (Array.isArray(val)) return 'matrix';
      if (typeof val === 'number') return 'number';
    }
    if ('toJSON' in v && (v as any).mathjs === 'Unit') return 'unit';
  }
  return 'string';
}
