import { create } from 'zustand';
import type { InputMode, SurfaceMode } from '@/lib/engine/types';
import type { Locale } from '@/lib/i18n';
import { setLocale as setI18nLocale } from '@/lib/i18n';
import type { CurveSetData } from '@/lib/plots/curveTypes';
import { DEFAULT_SCRIPT } from '@/lib/editor/defaultScript';
import { useSettingsStore } from './settingsStore';

export interface CalculationResult {
  id: string;
  input: string;
  output: string;
  latex: string;
  timestamp: number;
  type: string;
  error?: string;
  variables?: Record<string, unknown>;
  isMatrix?: boolean;
  matrix?: number[][];
  plotExpression?: string;
  plotType?: 'cartesian' | 'polar' | 'parametric' | 'implicit2d' | 'surface3d';
  surfaceMode?: SurfaceMode;
  plotRange?: [number, number];
  steps?: string[];
}

export interface PlotConfig {
  id: string;
  expression: string;
  xRange: [number, number];
  yRange: [number, number];
  color: string;
  plotType: 'cartesian' | 'polar' | 'parametric' | 'implicit2d' | 'surface3d';
  /** 3D 曲面采样方式：显式 `z = f(x, y)` 或隐式 `F(x, y, z) = 0`。 */
  surfaceMode?: SurfaceMode;
  visible: boolean;
  width?: number;
  /** 极坐标 θ 范围的下限/上限覆盖表达式（可含变量，如 `t`、`2*pi`）。
   *  采样时对实时 scope 求值，供「θ 范围滑块」实时改变曲线（绽放动画）。
   *  未提供时回退到 Plot2DPanel 派生的默认范围。 */
  polarMinExpr?: string;
  polarMaxExpr?: string;
}

/** 2D 自由参数滑块配置（Desmos 式参数滑块的持久化状态）。 */
export interface PlotParamConfig {
  /** 当前值。 */
  value: number;
  /** 滑块范围下限。 */
  min: number;
  /** 滑块范围上限。 */
  max: number;
  /** 滑块步长。 */
  step: number;
  /** 播放动画模式（仅播放时生效）。 */
  playMode?: ParamPlayMode;
  /** 播放速度倍率（>0，1 = 默认）。 */
  speed?: number;
}

/** 滑块播放动画模式。 */
export type ParamPlayMode = 'bounce' | 'forward' | 'reverse' | 'once';

export interface VariableEntry {
  name: string;
  value: unknown;
  type: 'number' | 'matrix' | 'string' | 'function' | 'complex' | 'boolean' | 'unit';
  latex?: string;
}

export type SidePanelTab = 'history' | 'variables' | 'formulas' | 'linalg' | 'solver' | 'files' | 'stats';
export type PreviewTab = 'formula' | 'plot2d' | 'plot3d' | 'log' | 'pipeline' | 'ai';
export type Theme = 'dark' | 'light';
/** 视觉主题：墨青（默认专业） / 樱花（柔和粉色）。与明暗模式独立。 */
export type AccentTheme = 'ink' | 'sakura';
export type ViewMode =
  | 'workbench'
  | 'home'
  | 'pipeline'
  | 'whiteboard'
  | 'focus'
  | 'linalg'
  | 'solver'
  | 'stats'
  | 'control'
  | 'education';
export type ActivityBarPosition = 'left' | 'right';

interface WorkbenchState {
  // Editor
  editorContent: string;
  inputMode: InputMode;
  /** 输入界面：'code'（代码编辑器） | 'demos'（函数输入器）。
   *  提升到 store，供顶栏 TitleBar 与 EditorPanel 共享开关。
   *  内部仍保留 'demos' 枚举值，避免迁移旧版本已保存的数据。 */
  inputView: 'code' | 'demos';

  // ── 函数输入器状态（持久化，切换视图 / 刷新后不丢失）──────────────
  /** 函数输入器当前草稿表达式。 */
  demosExpr: string;
  /** 函数输入器显式添加的变量名（如 t），用于 θ/t 范围表达式。 */
  demosExtraVars: string[];
  /** 通过函数输入器添加的曲线 id（用于「清空」与左侧图像列表识别）。 */
  demosPlotIds: string[];
  cursorPosition: number;

  // Results & history
  results: CalculationResult[];
  currentResult: CalculationResult | null;

  // Variables & plots
  variables: Record<string, VariableEntry>;
  plots: PlotConfig[];
  /** 来自蓝图视觉节点的曲线集（叠加到 2D 画布）。 */
  curveSets: CurveSetData[];
  /** 2D 绘图自由参数的滑块状态（按参数名持久化；参数从表达式中消失后
   *  仍保留其值，重新出现时直接恢复）。 */
  plotParams: Record<string, PlotParamConfig>;

  // UI
  theme: Theme;
  accentTheme: AccentTheme;
  locale: Locale;
  activeSidePanel: SidePanelTab;
  sidePanelCollapsed: boolean;
  previewVisible: boolean;
  activePreviewTab: PreviewTab;
  viewMode: ViewMode;
  /** 供「首次启动引导 / 一键示例」从工作台切换到蓝图时异步加载的模板 id。
   *  由 OnboardingOverlay 写入，NodePipeline 挂载后消费并清空（瞬态，不持久化）。 */
  pendingPipelineTemplate: string | null;
  commandPaletteOpen: boolean;
  globalCalcOpen: boolean;
  activityBarPosition: ActivityBarPosition;
  activityBarLocked: boolean;
  activityBarAutoHide: boolean;
  activityBarHidden: boolean;
  editorVisible: boolean;

  /** 首次引导的「动手练习」模式：为 true 时，PracticeGuide 浮层出现，
   *  引导用户输入代码并点击「运行」。瞬态，不持久化。 */
  onboardingPractice: boolean;

  // Actions
  setEditorContent: (content: string) => void;
  setInputMode: (mode: InputMode) => void;
  setInputView: (view: 'code' | 'demos') => void;
  setDemosExpr: (v: string) => void;
  addDemosExtraVar: (name: string) => void;
  removeDemosExtraVar: (name: string) => void;
  addDemosPlotId: (id: string) => void;
  removeDemosPlotId: (id: string) => void;
  clearDemosPlotIds: () => void;
  setCursorPosition: (pos: number) => void;

  addResult: (result: CalculationResult) => void;
  setCurrentResult: (result: CalculationResult | null) => void;
  removeResult: (id: string) => void;
  clearHistory: () => void;

  setVariable: (name: string, entry: VariableEntry) => void;
  setVariables: (vars: Record<string, VariableEntry>) => void;
  removeVariable: (name: string) => void;
  clearVariables: () => void;

  addPlot: (plot: Omit<PlotConfig, 'id'>) => void;
  removePlot: (id: string) => void;
  togglePlotVisibility: (id: string) => void;
  clearPlots: () => void;
  updatePlot: (id: string, patch: Partial<PlotConfig>) => void;
  addCurveSet: (cs: Omit<CurveSetData, 'id'>) => void;
  updateCurveSet: (id: string, patch: Partial<CurveSetData>) => void;
  removeCurveSet: (id: string) => void;
  clearCurveSets: () => void;
  /** 合并写入某个 2D 自由参数的滑块配置（value/min/max/step 可部分更新）。
   *  传入 patch === undefined 时清除该参数的持久化记录（下次出现时用默认）。 */
  setPlotParam: (name: string, patch: Partial<PlotParamConfig> | undefined) => void;

  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  setAccentTheme: (theme: AccentTheme) => void;
  setLocale: (locale: Locale) => void;
  setActiveSidePanel: (tab: SidePanelTab) => void;
  toggleSidePanel: () => void;
  setPreviewVisible: (v: boolean) => void;
  setActivePreviewTab: (tab: PreviewTab) => void;
  setViewMode: (mode: ViewMode) => void;
  setPendingPipelineTemplate: (id: string | null) => void;
  setCommandPaletteOpen: (v: boolean) => void;
  setGlobalCalcOpen: (v: boolean) => void;
  setActivityBarPosition: (p: ActivityBarPosition) => void;
  toggleActivityBarLock: () => void;
  setActivityBarAutoHide: (v: boolean) => void;
  toggleActivityBarHidden: () => void;
  setEditorVisible: (v: boolean) => void;
  setOnboardingPractice: (v: boolean) => void;

  // Persistence
  saveToStorage: () => void;
  loadFromStorage: () => void;
}

export const STORAGE_KEY = 'omnimath-pro-v2';

/** 合法的 side-panel tab 值（用于旧 localStorage 数据校验）。
 *  注意：activityBarOrder 已迁移到 settingsStore，此处仅保留 activeSidePanel 的校验。 */
const VALID_SIDE_PANELS: SidePanelTab[] = [
  'history', 'variables', 'formulas', 'files', 'stats', 'linalg', 'solver',
];

/** Validate a plot config from localStorage — rejects malformed entries
 *  that would crash downstream sampling (xRange/yRange must be finite
 *  2-tuples, expression must be a non-empty string). */
function sanitizePlot(p: unknown): PlotConfig | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  const expr = o.expression;
  const xRange = o.xRange;
  const yRange = o.yRange;
  if (typeof expr !== 'string' || !expr.trim()) return null;
  if (
    !Array.isArray(xRange) || xRange.length !== 2 ||
    !Number.isFinite(xRange[0]) || !Number.isFinite(xRange[1]) ||
    !Array.isArray(yRange) || yRange.length !== 2 ||
    !Number.isFinite(yRange[0]) || !Number.isFinite(yRange[1])
  ) {
    return null;
  }
  return {
    id: typeof o.id === 'string' ? o.id : `plot-${Math.random().toString(36).slice(2, 7)}`,
    expression: expr,
    xRange: [xRange[0], xRange[1]] as [number, number],
    yRange: [yRange[0], yRange[1]] as [number, number],
    color: typeof o.color === 'string' ? o.color : '#2dd4bf',
    plotType: (o.plotType === 'cartesian' || o.plotType === 'polar' ||
      o.plotType === 'parametric' || o.plotType === 'implicit2d' ||
      o.plotType === 'surface3d')
      ? o.plotType : 'cartesian',
    surfaceMode: o.surfaceMode === 'implicit' || o.surfaceMode === 'explicit'
      ? o.surfaceMode
      // 旧数据没有 surfaceMode：含 `=` 且不是 `z = ...` 的 3D 曲面视为隐式。
      : o.plotType === 'surface3d' && expr.includes('=') && !/^\s*z\s*=/i.test(expr)
        ? 'implicit'
        : undefined,
    visible: typeof o.visible === 'boolean' ? o.visible : true,
    width: typeof o.width === 'number' ? o.width : 2,
    polarMinExpr: typeof o.polarMinExpr === 'string' && o.polarMinExpr.trim() ? o.polarMinExpr : undefined,
    polarMaxExpr: typeof o.polarMaxExpr === 'string' && o.polarMaxExpr.trim() ? o.polarMaxExpr : undefined,
  };
}

/** 校验并恢复 localStorage 中的 plotParams：四项数值必须有限、
 *  min < max、step > 0，否则丢弃该条目（损坏数据不应让滑块崩溃）。 */
function sanitizePlotParams(raw: unknown): Record<string, PlotParamConfig> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, PlotParamConfig> = {};
  for (const [name, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!name || !v || typeof v !== 'object') continue;
    const o = v as Record<string, unknown>;
    const value = o.value;
    const min = o.min;
    const max = o.max;
    const step = o.step;
    if (
      typeof value === 'number' && Number.isFinite(value) &&
      typeof min === 'number' && Number.isFinite(min) &&
      typeof max === 'number' && Number.isFinite(max) &&
      typeof step === 'number' && Number.isFinite(step) &&
      min < max && step > 0
    ) {
      out[name] = { value, min, max, step };
    }
  }
  return out;
}

function sanitizeCurveSet(raw: unknown): CurveSetData | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const curves = Array.isArray(o.curves) ? o.curves : null;
  const width = typeof o.width === 'number' ? o.width : 0;
  const height = typeof o.height === 'number' ? o.height : 0;
  const id = typeof o.id === 'string' ? o.id : undefined;
  const color = typeof o.color === 'string' ? o.color : undefined;
  const strokeWidth = typeof o.strokeWidth === 'number' ? o.strokeWidth : undefined;
  const flipX = typeof o.flipX === 'boolean' ? o.flipX : undefined;
  const flipY = typeof o.flipY === 'boolean' ? o.flipY : undefined;
  const frames = Array.isArray(o.frames) && o.frames.length > 0 ? (o.frames as unknown[]) : undefined;
  const fps = typeof o.fps === 'number' && Number.isFinite(o.fps) ? o.fps : undefined;
  const candidates = Array.isArray(o.candidates) ? (o.candidates as unknown[]) : undefined;
  const originalPolylines = Array.isArray(o.originalPolylines)
    ? (o.originalPolylines as unknown[])
    : undefined;
  const presetId = typeof o.presetId === 'string' ? o.presetId : undefined;
  if (!curves || width <= 0 || height <= 0) return null;
  return { id, curves, width, height, color, strokeWidth, flipX, flipY, frames, fps, candidates, originalPolylines, presetId } as CurveSetData;
}

function loadInitial(): Partial<WorkbenchState> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);

    // 枚举值白名单校验 — 防止损坏/旧版本 localStorage 值导致功能异常
    const VALID_INPUT_MODES = ['simple', 'python', 'matlab'] as const;
    const VALID_THEMES = ['dark', 'light'] as const;
    const VALID_ACCENTS = ['ink', 'sakura'] as const;
    const VALID_LOCALES = ['zh-CN', 'en'] as const;
    const VALID_VIEW_MODES = ['workbench', 'home', 'pipeline', 'whiteboard', 'focus', 'linalg', 'solver', 'stats', 'control', 'education'] as const;
    const VALID_AB_POSITIONS = ['left', 'right'] as const;
    const VALID_PREVIEW_TABS = ['formula', 'plot2d', 'plot3d', 'log', 'pipeline', 'ai'] as const;

    const demosExtraVars = Array.isArray(data.demosExtraVars)
      ? data.demosExtraVars.filter((v): v is string => typeof v === 'string')
      : [];
    const demosPlotIds = Array.isArray(data.demosPlotIds)
      ? data.demosPlotIds.filter((v): v is string => typeof v === 'string')
      : [];

    return {
      editorContent: typeof data.editorContent === 'string' ? data.editorContent : '',
      inputMode: VALID_INPUT_MODES.includes(data.inputMode) ? data.inputMode : 'simple',
      inputView: data.inputView === 'demos' ? 'demos' : 'code',
      demosExpr: typeof data.demosExpr === 'string' ? data.demosExpr : '',
      demosExtraVars,
      demosPlotIds,
      results: Array.isArray(data.results) ? data.results : [],
      variables: data.variables && typeof data.variables === 'object' ? data.variables : {},
      plots: Array.isArray(data.plots)
        ? data.plots.map(sanitizePlot).filter((p: PlotConfig | null): p is PlotConfig => p !== null)
        : [],
      curveSets: Array.isArray(data.curveSets)
        ? data.curveSets.map(sanitizeCurveSet).filter((x: CurveSetData | null): x is CurveSetData => x !== null)
        : [],
      plotParams: sanitizePlotParams(data.plotParams),
      theme: VALID_THEMES.includes(data.theme) ? data.theme : 'dark',
      accentTheme: VALID_ACCENTS.includes(data.accentTheme) ? data.accentTheme : 'ink',
      locale: VALID_LOCALES.includes(data.locale) ? data.locale : 'zh-CN',
      activeSidePanel: VALID_SIDE_PANELS.includes(data.activeSidePanel) ? data.activeSidePanel : 'files',
      sidePanelCollapsed: typeof data.sidePanelCollapsed === 'boolean' ? data.sidePanelCollapsed : false,
      previewVisible: typeof data.previewVisible === 'boolean' ? data.previewVisible : true,
      editorVisible: typeof data.editorVisible === 'boolean' ? data.editorVisible : true,
      activePreviewTab: VALID_PREVIEW_TABS.includes(data.activePreviewTab) ? data.activePreviewTab : 'formula',
      viewMode: VALID_VIEW_MODES.includes(data.viewMode) ? data.viewMode : 'home',
      activityBarPosition: VALID_AB_POSITIONS.includes(data.activityBarPosition) ? data.activityBarPosition : 'left',
      activityBarLocked: typeof data.activityBarLocked === 'boolean' ? data.activityBarLocked : false,
      activityBarAutoHide: typeof data.activityBarAutoHide === 'boolean' ? data.activityBarAutoHide : false,
      activityBarHidden: typeof data.activityBarHidden === 'boolean' ? data.activityBarHidden : false,
    };
  } catch {
    return {};
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * mathjs 运行时约 1.4 MB，而首屏（Studio 首页）完全用不到它。store 里只有三处
 * 需要碰引擎作用域（恢复变量、删除变量、清空变量），统一改为按需加载，避免
 * 把 mathjs 拖进首屏 chunk。
 */
type MathEngineModule = typeof import('@/lib/engine/mathInstance');
let enginePromise: Promise<MathEngineModule> | null = null;

function loadEngine(): Promise<MathEngineModule> {
  enginePromise ??= import('@/lib/engine/mathInstance');
  return enginePromise;
}

/**
 * Revive a JSON-deserialized variable value back into something mathjs
 * understands. mathjs classes (Matrix / Complex / Unit / ...) carry a
 * `mathjs` class tag produced by their `toJSON()` and are restored via
 * `math.reviver`. User-defined functions cannot survive JSON (the
 * evaluator stores them as the placeholder string `'<function>'`) and
 * are skipped — the user re-defines them by re-running the script.
 */
function reviveStoredValue(
  reviver: (key: string, value: unknown) => unknown,
  value: unknown,
): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string' && value === '<function>') return undefined;
  if (typeof value === 'object' && 'mathjs' in (value as Record<string, unknown>)) {
    try {
      return reviver('', value);
    } catch {
      return undefined;
    }
  }
  return value;
}

export const useWorkbenchStore = create<WorkbenchState>((set, get) => ({
  editorContent: '',
  inputMode: 'simple',
  // 新用户默认进入函数输入器；已保存过 'code' 的老用户仍保留自己的选择。
  inputView: 'demos',
  demosExpr: '',
  demosExtraVars: [],
  demosPlotIds: [],
  cursorPosition: 0,

  results: [],
  currentResult: null,

  variables: {},
  plots: [],
  curveSets: [],
  plotParams: {},

  theme: 'dark',
  accentTheme: 'ink',
  locale: 'zh-CN',
  activeSidePanel: 'files',
  sidePanelCollapsed: true,
  previewVisible: true,
  activePreviewTab: 'formula',
  // 新用户先看到 Studio 首页（今天想做什么），而不是直接掉进代码编辑器。
  viewMode: 'home',
  pendingPipelineTemplate: null,
  commandPaletteOpen: false,
  globalCalcOpen: false,
  activityBarPosition: 'left',
  activityBarLocked: false,
  activityBarAutoHide: false,
  activityBarHidden: false,
  editorVisible: true,
  onboardingPractice: false,

  // 任何“往编辑器里写内容”的动作（打开文件、历史回填、公式示例、AI 插入）
  // 都意味着用户要回到代码编辑器。之前默认入口改成函数输入器后，这些入口
  // 只改了 editorContent，界面却还停在函数输入器，看起来像“代码编辑器失效”。
  setEditorContent: (content) => {
    set({ editorContent: content, inputView: 'code' });
    get().saveToStorage();
  },
  setInputMode: (mode) => { set({ inputMode: mode }); get().saveToStorage(); },
  setInputView: (view) => { set({ inputView: view }); get().saveToStorage(); },
  setDemosExpr: (v) => { set({ demosExpr: v }); get().saveToStorage(); },
  addDemosExtraVar: (name) => {
    set((s) => (s.demosExtraVars.includes(name) ? s : { demosExtraVars: [...s.demosExtraVars, name] }));
    get().saveToStorage();
  },
  removeDemosExtraVar: (name) => {
    set((s) => ({ demosExtraVars: s.demosExtraVars.filter((n) => n !== name) }));
    get().saveToStorage();
  },
  addDemosPlotId: (id) => {
    set((s) => (s.demosPlotIds.includes(id) ? s : { demosPlotIds: [...s.demosPlotIds, id] }));
    get().saveToStorage();
  },
  removeDemosPlotId: (id) => {
    set((s) => ({ demosPlotIds: s.demosPlotIds.filter((x) => x !== id) }));
    get().saveToStorage();
  },
  clearDemosPlotIds: () => { set({ demosPlotIds: [] }); get().saveToStorage(); },
  setCursorPosition: (pos) => set({ cursorPosition: pos }),

  addResult: (result) => {
    // 历史记录上限取自 settingsStore 的 advancedHistoryLimit（默认 200）。
    // 用 getState() 在 action 调用时即时读取，无需订阅；若读取失败则兜底 200。
    let limit = 200;
    try {
      const v = useSettingsStore.getState().advancedHistoryLimit;
      if (typeof v === 'number' && Number.isFinite(v)) limit = v;
    } catch {
      // settingsStore 尚未初始化时忽略，沿用兜底值
    }
    set((s) => ({ results: [result, ...s.results].slice(0, limit), currentResult: result }));
    get().saveToStorage();
  },
  setCurrentResult: (result) => set({ currentResult: result }),
  removeResult: (id) => {
    set((s) => ({
      results: s.results.filter((r) => r.id !== id),
      currentResult: s.currentResult?.id === id ? null : s.currentResult,
    }));
    get().saveToStorage();
  },
  clearHistory: () => { set({ results: [], currentResult: null }); get().saveToStorage(); },

  setVariable: (name, entry) => {
    set((s) => ({ variables: { ...s.variables, [name]: entry } }));
    get().saveToStorage();
  },
  setVariables: (vars) => { set({ variables: vars }); get().saveToStorage(); },
  removeVariable: (name) => {
    set((s) => {
      const next = { ...s.variables };
      delete next[name];
      return { variables: next };
    });
    // Keep the engine scope in sync — otherwise deleted variables keep
    // evaluating in plots / console until the next page reload.
    void loadEngine().then((m) => m.deleteScopeVar(name)).catch(() => {});
    get().saveToStorage();
  },
  clearVariables: () => {
    set({ variables: {} });
    void loadEngine().then((m) => m.resetScope()).catch(() => {});
    get().saveToStorage();
  },

  addPlot: (plot) => {
    const id = `plot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({ plots: [...s.plots, { ...plot, id }] }));
    get().saveToStorage();
  },
  removePlot: (id) => {
    set((s) => ({ plots: s.plots.filter((p) => p.id !== id) }));
    get().saveToStorage();
  },
  togglePlotVisibility: (id) => {
    set((s) => ({
      plots: s.plots.map((p) => (p.id === id ? { ...p, visible: !p.visible } : p)),
    }));
    get().saveToStorage();
  },
  clearPlots: () => { set({ plots: [] }); get().saveToStorage(); },
  updatePlot: (id, patch) => {
    set((s) => ({
      plots: s.plots.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
    get().saveToStorage();
  },
  addCurveSet: (cs) => {
    const id = 'cs_' + Math.random().toString(36).slice(2, 10);
    set((s) => ({ curveSets: [...s.curveSets, { ...(cs as CurveSetData), id }] }));
    get().saveToStorage();
  },
  updateCurveSet: (id, patch) => {
    set((s) => ({
      curveSets: s.curveSets.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
    get().saveToStorage();
  },
  removeCurveSet: (id) => {
    set((s) => ({ curveSets: s.curveSets.filter((c) => c.id !== id) }));
    get().saveToStorage();
  },
  clearCurveSets: () => {
    set({ curveSets: [] });
    get().saveToStorage();
  },
  setPlotParam: (name, patch) => {
    set((s) => {
      if (patch === undefined) {
        // Task 9.C: 清除该参数的持久化 patch，下次出现时走默认值路径。
        if (!(name in s.plotParams)) return s;
        const next = { ...s.plotParams };
        delete next[name];
        return { plotParams: next };
      }
      // 未出现过的参数先给一份默认配置，再套用 patch。
      const prev: PlotParamConfig = s.plotParams[name] ?? {
        value: 1,
        min: -9,
        max: 11,
        step: 0.1,
      };
      return {
        plotParams: {
          ...s.plotParams,
          [name]: { ...prev, ...patch },
        },
      };
    });
    get().saveToStorage();
  },

  setTheme: (theme) => {
    set({ theme });
    if (typeof document !== 'undefined') {
      if (theme === 'dark') document.documentElement.classList.add('dark');
      else document.documentElement.classList.remove('dark');
    }
    get().saveToStorage();
  },
  toggleTheme: () => get().setTheme(get().theme === 'dark' ? 'light' : 'dark'),
  setAccentTheme: (accentTheme) => {
    set({ accentTheme });
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-accent', accentTheme);
    }
    get().saveToStorage();
  },
  setLocale: (locale) => { set({ locale }); setI18nLocale(locale); get().saveToStorage(); },
  setActiveSidePanel: (tab) => { set({ activeSidePanel: tab, sidePanelCollapsed: false }); get().saveToStorage(); },
  toggleSidePanel: () => { set((s) => ({ sidePanelCollapsed: !s.sidePanelCollapsed })); get().saveToStorage(); },
  setPreviewVisible: (v) => { set({ previewVisible: v }); get().saveToStorage(); },
  setActivePreviewTab: (tab) => { set({ activePreviewTab: tab }); get().saveToStorage(); },
  setViewMode: (mode) => { set({ viewMode: mode }); get().saveToStorage(); },
  setPendingPipelineTemplate: (id) => set({ pendingPipelineTemplate: id }),
  setCommandPaletteOpen: (v) => set({ commandPaletteOpen: v }),
  setGlobalCalcOpen: (v) => set({ globalCalcOpen: v }),
  setActivityBarPosition: (p) => { set({ activityBarPosition: p }); get().saveToStorage(); },
  toggleActivityBarLock: () => { set((s) => ({ activityBarLocked: !s.activityBarLocked })); get().saveToStorage(); },
  setActivityBarAutoHide: (v) => { set({ activityBarAutoHide: v }); get().saveToStorage(); },
  toggleActivityBarHidden: () => { set((s) => ({ activityBarHidden: !s.activityBarHidden })); get().saveToStorage(); },
  setEditorVisible: (v) => { set({ editorVisible: v }); get().saveToStorage(); },
  setOnboardingPractice: (v) => set({ onboardingPractice: v }),

  saveToStorage: () => {
    if (typeof window === 'undefined') return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const s = get();
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            editorContent: s.editorContent,
            inputMode: s.inputMode,
            inputView: s.inputView,
            demosExpr: s.demosExpr,
            demosExtraVars: s.demosExtraVars,
            demosPlotIds: s.demosPlotIds,
            results: s.results,
            variables: s.variables,
            plots: s.plots,
            curveSets: s.curveSets,
            plotParams: s.plotParams,
            theme: s.theme,
            accentTheme: s.accentTheme,
            locale: s.locale,
            activeSidePanel: s.activeSidePanel,
            sidePanelCollapsed: s.sidePanelCollapsed,
            previewVisible: s.previewVisible,
            editorVisible: s.editorVisible,
            activePreviewTab: s.activePreviewTab,
            viewMode: s.viewMode,
            activityBarPosition: s.activityBarPosition,
            activityBarLocked: s.activityBarLocked,
            activityBarAutoHide: s.activityBarAutoHide,
            activityBarHidden: s.activityBarHidden,
          }),
        );
      } catch {
        // ignore quota errors
      }
    }, 400);
  },
  loadFromStorage: () => {
    const initial = loadInitial();
    // 首次启动（没有任何持久化记录）时，由 store 写入示例脚本。
    // 不能放在 EditorPanel 里判断：编辑器是按需加载的，等它挂载时自动保存
    // 可能已经把空内容写进 localStorage，首次启动会变成空白编辑器。
    if (typeof window !== 'undefined' && localStorage.getItem(STORAGE_KEY) === null) {
      set({ editorContent: DEFAULT_SCRIPT });
    }
    if (Object.keys(initial).length > 0) {
      set(initial);
      // 主动同步主题类 — light 时移除 dark 类，避免 layout.tsx 硬编码的 dark
      // 类残留造成 light 用户首次加载看到 dark 闪烁。
      if (typeof document !== 'undefined') {
        if (initial.theme === 'dark') {
          document.documentElement.classList.add('dark');
        } else {
          document.documentElement.classList.remove('dark');
        }
        document.documentElement.setAttribute(
          'data-accent',
          initial.accentTheme ?? 'ink',
        );
      }
      // 同步 i18n 模块语言，避免「存储里是英文、t() 却仍是中文」的部分切换。
      if (initial.locale) setI18nLocale(initial.locale);
      // Back-fill the engine scope with the restored variables so plots,
      // the console and blueprint nodes can use them immediately after a
      // page reload (previously the panel showed them but mathjs could
      // not evaluate them until re-assigned).
      //
      // 只有「确实有东西要恢复」时才动态加载 mathjs：空对象也是 truthy，
      // 之前首屏会因此白白下载整个引擎。
      const hasStoredVariables =
        !!initial.variables && Object.keys(initial.variables).length > 0;
      const hasStoredPlotParams =
        !!initial.plotParams && Object.keys(initial.plotParams).length > 0;
      if (hasStoredVariables || hasStoredPlotParams) {
        const storedVariables = initial.variables;
        const storedPlotParams = initial.plotParams;
        void loadEngine()
          .then(({ math, syncScope }) => {
            const revived: Record<string, unknown> = {};
            // 先放 2D 自由参数的滑块值（低优先级）……
            if (storedPlotParams) {
              for (const [name, p] of Object.entries(storedPlotParams)) {
                revived[name] = p.value;
              }
            }
            // ……再放用户变量（高优先级，同名时覆盖参数 —— 已定义变量
            // 本就不会出现在自由参数列表中）。
            if (storedVariables) {
              for (const [name, entry] of Object.entries(storedVariables)) {
                const v = reviveStoredValue(math.reviver, (entry as VariableEntry).value);
                if (v !== undefined) revived[name] = v;
              }
            }
            syncScope(revived);
          })
          .catch(() => {
            // 引擎加载失败时保留面板里的变量显示，至少不阻塞启动。
          });
      }
    }
  },
}));

// 暴露到 window 以便 Playwright/e2e/截图脚本直接调用 store actions
if (typeof window !== 'undefined') {
  (window as unknown as { __WB_STORE__?: typeof useWorkbenchStore }).__WB_STORE__ = useWorkbenchStore;
}
