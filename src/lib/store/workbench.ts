import { create } from 'zustand';
import type { InputMode, ResultProvenance } from '@/lib/engine/types';
import type { Locale } from '@/lib/i18n';
import { setLocale as setI18nLocale } from '@/lib/i18n';
import type { CurveSetData } from '@/components/workbench/plots/Plot2DCanvas';
import { deleteScopeVar, resetScope, syncScope, math } from '@/lib/engine/mathInstance';
import { useSettingsStore } from './settingsStore';
import { createSaver, type Saver } from './persistence';
import { runThemeChange } from '@/lib/theme/transition';

export interface CalculationResult {
  id: string;
  input: string;
  /** 源码行号（1-based）。运行结果按行锚定，点击可回到脚本对应位置。 */
  line?: number;
  /**
   * 这条结果出自哪个文档。
   *
   * 没有它，`line` 就是个孤立的数字：切换文件后点旧日志，会把**当前**文档
   * 跳到同一个行号（越界则夹到末行），看起来像「点了却跳到不相干的地方」。
   */
  docId?: string;
  output: string;
  latex: string;
  timestamp: number;
  type: string;
  error?: string;
  variables?: Record<string, unknown>;
  isMatrix?: boolean;
  matrix?: number[][];
  plotExpression?: string;
  plotType?: 'cartesian' | 'polar' | 'parametric' | 'surface3d';
  plotRange?: [number, number];
  steps?: string[];
  /**
   * 结果可信度（三态 + 误差界 + 有效位数 + 独立复核）。
   * 引擎一直在产出它（§15/§16.5/§22），但**此前从未穿过这条边界**，
   * 于是「0 位可信」与「12 位可信」在界面上完全同形。
   * 可选：缺省表示该路径没有可信度信息，界面不显示徽章（而不是显示一个假的「精确」）。
   */
  provenance?: ResultProvenance;
}

export interface PlotConfig {
  id: string;
  expression: string;
  xRange: [number, number];
  yRange: [number, number];
  color: string;
  plotType: 'cartesian' | 'polar' | 'parametric' | 'surface3d';
  visible: boolean;
  width?: number;
  /**
   * 图形来源。
   *
   * `'script'`（默认）= 脚本运行产生；再次运行时整批替换，避免「按两次
   * Enter 出来四条曲线」。`'manual'` = 用户在面板里手动添加（如 3D 曲面
   * 工作区的「添加曲面」）、`'quick'` = 快绘面板添加 —— 两者在运行脚本时保留。
   * 缺省（老数据没有该字段）按 script 处理。
   */
  origin?: 'script' | 'manual' | 'quick';
  /**
   * 图形身份（来自 `figureIdOf(docId, 语句, 序号)`）。
   * 用于把「绘图区的这条曲线」与「源码的那一行」对应起来：样式偏好存
   * figureId，写回脚本时按 figureId 找到 sourceSpan。
   */
  figureId?: string;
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
export type ViewMode =
  | 'workbench'
  | 'home'
  | 'pipeline'
  | 'whiteboard'
  | 'focus'
  | 'linalg'
  | 'solver'
  | 'stats'
  | 'control';
export type ActivityBarPosition = 'left' | 'right';

interface WorkbenchState {
  // Editor
  /**
   * 当前文档正文的**只读投影**（唯一写入口在 fileSystemStore.updateDocText）。
   * 不落盘：落盘就又是一份真源。
   */
  editorContent: string;
  inputMode: InputMode;
  /** 输入界面：'code'（代码编辑器） | 'demos'（Desmos 式直接输入）。
   *  提升到 store，供顶栏 TitleBar 与 EditorPanel 共享开关。 */
  inputView: 'code' | 'demos';

  // ── Demos 面板状态（持久化，切换视图 / 刷新后不丢失）──────────────
  /** Demos 输入框当前草稿表达式。 */
  demosExpr: string;
  /** Demos 显式添加的变量名（如 t），用于 θ/t 范围表达式。 */
  demosExtraVars: string[];
  /** 通过 Demos 面板添加的曲线 id（用于「清空」与左侧图像列表识别）。 */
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

  /** 瞬态标记（不持久化）。原供已归档的「动手练习」浮层使用，
   *  现仅作为兼容字段保留，等待随 store 版本化迁移一并清理。 */
  onboardingPractice: boolean;

  /**
   * 待跳转的源码位置（瞬态，不持久化）。
   *
   * 日志/诊断点击后写这里，CodeEditor 消费并清空 —— 这样「编辑器此刻没挂载」
   * 也不会丢掉跳转意图（挂载后第一次 effect 就会消费）。
   */
  pendingGoto: { line: number; col: number; docId?: string; token: number } | null;
  jumpToLine: (line: number, col?: number, docId?: string) => void;

  // Actions
  // 正文写入统一走 useFileSystemStore（updateDocText / replaceDoc / insertTextAtCursor）。
  // 这里刻意不再提供 setEditorContent —— 多一个写入口就又变回两份真源。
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
  /** 只清掉脚本产生的图形，保留手动添加的（见 PlotConfig.origin）。 */
  clearScriptPlots: () => void;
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

/**
 * 落盘内容 —— 单一真源。
 * 原先这段结构嵌在 saveToStorage 的 setTimeout 回调里，导致「写什么」和
 * 「什么时候写」分不开，也就没法给持久化统一加 flush/失败上报。
 * 注意：`curveSets` 携带图像提取的全量贝塞尔点，是体积的主要来源
 * （实测：6 组 × 60 条 × 1500 点 → 序列化 19 MB / 106 ms），
 * 对它设预算属于产品决策，见 docs/专业化体检与改进路线.md §20。
 */
function persistPayload(s: WorkbenchState) {
  return {
    // 注意：`editorContent` **不在这里**。
    // 正文唯一真源是 IndexedDB `docs[docId].text`（见 fileSystemStore），
    // 这里的 editorContent 只是「当前文档」的只读投影，落盘即回到双真源。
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
  };
}

/**
 * 懒建的写入器。saveToStorage 被每个 action 调用，而此时 create() 的
 * `get` 还没进入作用域，所以第一次用到才建。
 */
let workbenchSaver: Saver | null = null;
function getWorkbenchSaver(get: () => WorkbenchState): Saver {
  if (!workbenchSaver) {
    workbenchSaver = createSaver({
      key: STORAGE_KEY,
      serialize: () => JSON.stringify(persistPayload(get())),
    });
  }
  return workbenchSaver;
}

/** 合法的 side-panel tab 值（用于旧 localStorage 数据校验）。
 *  注意：activityBarOrder 已迁移到 settingsStore，此处仅保留 activeSidePanel 的校验。 */
const VALID_SIDE_PANELS: SidePanelTab[] = [
  'history', 'variables', 'formulas', 'files', 'stats', 'linalg', 'solver',
];

/**
 * 从持久化数据重建一条曲线配置。
 *
 * 注意 `origin` 与 `figureId` 必须显式带出来：这两个字段是「重跑替换」
 * 与「写回脚本」的判据。此前它们被这个重建函数悄悄丢掉，于是刷新一次
 * 之后 manual 曲线变回 undefined、被 `clearScriptPlots` 当成脚本产物清掉。
 */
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
  const origin =
    o.origin === 'manual' || o.origin === 'quick' || o.origin === 'script'
      ? o.origin
      : undefined;
  return {
    id: typeof o.id === 'string' ? o.id : `plot-${Math.random().toString(36).slice(2, 7)}`,
    expression: expr,
    xRange: [xRange[0], xRange[1]] as [number, number],
    yRange: [yRange[0], yRange[1]] as [number, number],
    color: typeof o.color === 'string' ? o.color : '#2dd4bf',
    plotType: (o.plotType === 'cartesian' || o.plotType === 'polar' ||
      o.plotType === 'parametric' || o.plotType === 'surface3d')
      ? o.plotType : 'cartesian',
    visible: typeof o.visible === 'boolean' ? o.visible : true,
    width: typeof o.width === 'number' ? o.width : 2,
    origin,
    figureId: typeof o.figureId === 'string' && o.figureId ? o.figureId : undefined,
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
    const VALID_LOCALES = ['zh-CN', 'en'] as const;
    // 必须与 ViewMode 联合类型逐一对应：漏掉一个，用户停在那个视图后关闭
    // 应用，重开就会被静默重置回 workbench（'home' 此前就是这样丢的）。
    const VALID_VIEW_MODES = ['workbench', 'home', 'pipeline', 'whiteboard', 'focus', 'linalg', 'solver', 'stats', 'control'] as const;
    const VALID_AB_POSITIONS = ['left', 'right'] as const;
    const VALID_PREVIEW_TABS = ['formula', 'plot2d', 'plot3d', 'log', 'pipeline', 'ai'] as const;

    const demosExtraVars = Array.isArray(data.demosExtraVars)
      ? data.demosExtraVars.filter((v): v is string => typeof v === 'string')
      : [];
    const demosPlotIds = Array.isArray(data.demosPlotIds)
      ? data.demosPlotIds.filter((v): v is string => typeof v === 'string')
      : [];

    return {
      // 正文不从这里恢复：它属于 fileSystemStore 的 docs，由 openDoc 投影过来。
      // 老 key 里的 editorContent 已由迁移器救回成文档。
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
      locale: VALID_LOCALES.includes(data.locale) ? data.locale : 'zh-CN',
      activeSidePanel: VALID_SIDE_PANELS.includes(data.activeSidePanel) ? data.activeSidePanel : 'files',
      sidePanelCollapsed: typeof data.sidePanelCollapsed === 'boolean' ? data.sidePanelCollapsed : false,
      previewVisible: typeof data.previewVisible === 'boolean' ? data.previewVisible : true,
      editorVisible: typeof data.editorVisible === 'boolean' ? data.editorVisible : true,
      activePreviewTab: VALID_PREVIEW_TABS.includes(data.activePreviewTab) ? data.activePreviewTab : 'formula',
      viewMode: VALID_VIEW_MODES.includes(data.viewMode) ? data.viewMode : 'workbench',
      activityBarPosition: VALID_AB_POSITIONS.includes(data.activityBarPosition) ? data.activityBarPosition : 'left',
      activityBarLocked: typeof data.activityBarLocked === 'boolean' ? data.activityBarLocked : false,
      activityBarAutoHide: typeof data.activityBarAutoHide === 'boolean' ? data.activityBarAutoHide : false,
      activityBarHidden: typeof data.activityBarHidden === 'boolean' ? data.activityBarHidden : false,
    };
  } catch {
    return {};
  }
}

/**
 * Revive a JSON-deserialized variable value back into something mathjs
 * understands. mathjs classes (Matrix / Complex / Unit / ...) carry a
 * `mathjs` class tag produced by their `toJSON()` and are restored via
 * `math.reviver`. User-defined functions cannot survive JSON (the
 * evaluator stores them as the placeholder string `'<function>'`) and
 * are skipped — the user re-defines them by re-running the script.
 */
function reviveStoredValue(value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string' && value === '<function>') return undefined;
  if (typeof value === 'object' && 'mathjs' in (value as Record<string, unknown>)) {
    try {
      return (math.reviver as (key: string, v: unknown) => unknown)('', value);
    } catch {
      return undefined;
    }
  }
  return value;
}

export const useWorkbenchStore = create<WorkbenchState>((set, get) => ({
  editorContent: '',
  inputMode: 'simple',
  inputView: 'code',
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
  locale: 'zh-CN',
  activeSidePanel: 'files',
  sidePanelCollapsed: false,
  previewVisible: true,
  activePreviewTab: 'formula',
  viewMode: 'workbench',
  pendingPipelineTemplate: null,
  commandPaletteOpen: false,
  globalCalcOpen: false,
  activityBarPosition: 'left',
  activityBarLocked: false,
  activityBarAutoHide: false,
  activityBarHidden: false,
  editorVisible: true,
  onboardingPractice: false,
  pendingGoto: null,
  jumpToLine: (line, col = 1, docId) => {
    if (!Number.isFinite(line) || line < 1) return;
    set({ pendingGoto: { line: Math.floor(line), col, docId, token: Date.now() } });
  },

  // 正文写入统一走 useFileSystemStore（updateDocText / replaceDoc / ...）。
  // 这里不再暴露 setEditorContent：多一个写入口就又变回双真源。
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
    deleteScopeVar(name);
    get().saveToStorage();
  },
  clearVariables: () => {
    set({ variables: {} });
    resetScope();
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
  /**
   * 只清掉「脚本产生」的图形，保留手动添加的。
   *
   * 这是「重跑叠加」的结构性修复：每次运行先清空上一批结果，本次运行再
   * 重新添加，从而一次运行 = 一组图形，而不是无限追加。
   */
  clearScriptPlots: () => {
    // 保留用户手工添加的（manual / quick），只清脚本产物与 legacy 无标记项。
    set((s) => ({
      plots: s.plots.filter((p) => p.origin === 'manual' || p.origin === 'quick'),
    }));
    get().saveToStorage();
  },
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
  toggleTheme: () => {
    // 通过 View Transitions 圆形渐变揭示切换日/夜；不支持的浏览器自动降级为颜色过渡。
    const next = get().theme === 'dark' ? 'light' : 'dark';
    runThemeChange(() => get().setTheme(next));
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
    getWorkbenchSaver(get).schedule();
  },
  loadFromStorage: () => {
    const initial = loadInitial();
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
      }
      // 同步 i18n 模块语言，避免「存储里是英文、t() 却仍是中文」的部分切换。
      if (initial.locale) setI18nLocale(initial.locale);
      // Back-fill the engine scope with the restored variables so plots,
      // the console and blueprint nodes can use them immediately after a
      // page reload (previously the panel showed them but mathjs could
      // not evaluate them until re-assigned).
      if (initial.variables || initial.plotParams) {
        const revived: Record<string, unknown> = {};
        // 先放 2D 自由参数的滑块值（低优先级）……
        if (initial.plotParams) {
          for (const [name, p] of Object.entries(initial.plotParams)) {
            revived[name] = p.value;
          }
        }
        // ……再放用户变量（高优先级，同名时覆盖参数 —— 已定义变量
        // 本就不会出现在自由参数列表中）。
        if (initial.variables) {
          for (const [name, entry] of Object.entries(initial.variables)) {
            const v = reviveStoredValue((entry as VariableEntry).value);
            if (v !== undefined) revived[name] = v;
          }
        }
        syncScope(revived);
      }
    }
  },
}));

// 暴露到 window 以便 Playwright/e2e/截图脚本直接调用 store actions
if (typeof window !== 'undefined') {
  (window as unknown as { __WB_STORE__?: typeof useWorkbenchStore }).__WB_STORE__ = useWorkbenchStore;
}
