/**
 * OmniMath Pro — 运行结果 → 工作台状态的唯一映射
 *
 * 「编译 → 执行」由 `src/lib/model` 负责，它不碰任何 store。执行完的
 * `LineOutcome[]` 怎么落到界面状态（历史、变量、图形池），此前只存在于
 * EditorPanel 的一个回调里。经典工作台与新工作台都要做同一件事，
 * 所以收成一份：两边调它，行为就不会各自漂移。
 *
 * 这里不生成 id 以外的任何随机性、不弹 toast、不切标签 —— 那些是调用方的
 * 界面决定，不属于「结果落到状态」本身。
 */

import type { CompiledDocument } from '@/lib/model/compile';
import type { LineOutcome } from '@/lib/model/run';
import { DEFAULT_CARTESIAN_RANGE, DEFAULT_SURFACE_RANGE } from '@/lib/engine/types';
import type { Plot2DType } from '@/lib/plots/plot2d';
import { seriesColor } from '@/lib/theme/series';
import {
  useWorkbenchStore,
  type CalculationResult,
  type PlotConfig,
  type VariableEntry,
} from '@/lib/store/workbench';

export interface Run2DPlot {
  expression: string;
  xRange: [number, number];
  plotType: Plot2DType;
  color: string;
}

/** 本次运行产生的一条图形，带上它出自哪一行 —— 草稿栏据此把行和曲线对应起来。 */
export interface RunPlotRef {
  id: string;
  /** 源码行号（1-based）。 */
  line: number;
  color: string;
  plotType: 'cartesian' | 'polar' | 'parametric' | 'surface3d';
  visible: boolean;
}

export interface RunApplySummary {
  resultCount: number;
  plotAdded: boolean;
  surface3dAdded: boolean;
  matrixSeen: boolean;
  lastResult: CalculationResult | null;
  /** 本次运行产生的 2D 曲线（不含 3D 曲面），供独立结果面板使用。 */
  runPlots: Run2DPlot[];
  /** 本次运行产生的全部图形（含 3D 曲面）。 */
  plots: RunPlotRef[];
}

export interface ApplyRunOptions {
  /** 第 n 条曲线用什么颜色。缺省走 `seriesColor`；浅色主题可传 `seriesColorFor` 的结果。 */
  colorFor?: (index: number) => string;
  /**
   * 是否把每条结果写进运行历史。显式运行（回车 / 点运行）记；
   * 草稿栏那种边输入边算的实时运行不记 —— 否则敲十个字符就是十条历史。
   * 缺省 true。图形与变量不受此开关影响，始终更新。
   */
  recordHistory?: boolean;
}

/** 推断一个作用域值的展示类型（与 VariablesPanel 的分类一致）。 */
export function detectScopeType(v: unknown): VariableEntry['type'] {
  if (typeof v === 'number') return 'number';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'string') return 'string';
  if (typeof v === 'function') return 'function';
  if (Array.isArray(v)) return 'matrix';
  if (v && typeof v === 'object') {
    if ('re' in v && 'im' in v) return 'complex';
    // mathjs matrix or unit
    if ('valueOf' in v && typeof (v as { valueOf?: unknown }).valueOf === 'function') {
      const val = (v as { valueOf: () => unknown }).valueOf();
      if (Array.isArray(val)) return 'matrix';
      if (typeof val === 'number') return 'number';
    }
    if ('toJSON' in v && (v as { mathjs?: unknown }).mathjs === 'Unit') return 'unit';
  }
  return 'string';
}

/**
 * 把一次运行的结果写进工作台状态。
 *
 * 重跑必须**替换**上一批脚本图形，而不是层层叠加 —— 所以先 `clearScriptPlots`
 * 再逐条 `addPlot`；手动添加的图形（origin === 'manual'）不受影响。
 */
export function applyRunToWorkbench(
  compiled: CompiledDocument,
  outcomes: LineOutcome[],
  opts: ApplyRunOptions = {},
): RunApplySummary {
  const store = useWorkbenchStore.getState();

  // 分节符（---）会重置作用域；变量面板必须同步清空，
  // 否则会继续显示已经不在 scope 里的变量。
  if (compiled.lines.some((l) => l.classification.intent === 'section')) {
    store.clearVariables();
  }
  store.clearScriptPlots();
  // 整页没有任何可执行行（例如「清空草稿」）时把变量也一起清掉 ——
  // 否则变量面板会挂着上一次的残留，草稿明明是空的。
  if (outcomes.length === 0) store.clearVariables();

  let lastResult: CalculationResult | null = null;
  let plotAdded = false;
  let surface3dAdded = false;
  let matrixSeen = false;
  const runPlots: Run2DPlot[] = [];
  const plots: RunPlotRef[] = [];
  const colorFor = opts.colorFor ?? seriesColor;
  const recordHistory = opts.recordHistory !== false;
  let plotColorIdx = 0;

  for (const outcome of outcomes) {
    const result = outcome.result;
    const line = outcome.line.raw.trim();
    const latex = result.latex || (result.success ? '' : '');
    const calcResult: CalculationResult = {
      id: `r-${Date.now()}-${outcome.line.index}-${Math.random().toString(36).slice(2, 6)}`,
      input: line,
      line: outcome.line.span.startLine,
      // 用**编译时**的 docId，不是 await 之后再从 store 读：结果写入跑在
      // await 之后，期间用户可能切走文档，那时再读会把 B 跳到 A 的行号。
      docId: compiled.docId === 'scratch' ? undefined : compiled.docId,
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
      steps: result.steps,
      // 可信度必须穿过这条边界，否则引擎判定的「数值 / 已复核 / 不足 1 位可信」
      // 全部丢在 store 之外。
      provenance: result.provenance,
    };
    if (recordHistory) {
      store.addResult(calcResult);
      lastResult = calcResult;
    }

    if (result.isMatrix) matrixSeen = true;

    // If assignment, capture the variable from scope
    if (result.type === 'assignment' && result.variables) {
      for (const [k, v] of Object.entries(result.variables)) {
        store.setVariable(k, { name: k, value: v, type: detectScopeType(v) });
      }
    }

    // If plot, add to plots array
    if (result.plotExpression && result.plotType) {
      const color = colorFor(plotColorIdx);
      plotColorIdx++;
      // 2D 曲线的 yRange ±50 只是「纵向不裁剪」的占位；但 3D 曲面的 xRange / yRange
      // 就是采样定义域 —— 用 ±50 去采 sin(x)·cos(y)，曲面会被压成贴着坐标轴的一条细带。
      // 曲面改用对称默认域 [-5, 5]，显式写法 plot3d(expr, a, b) 仍沿用 a..b。
      const isSurface = result.plotType === 'surface3d';
      const surfaceDomain: [number, number] = result.plotRange ?? DEFAULT_SURFACE_RANGE;
      const newPlot: Omit<PlotConfig, 'id'> = {
        expression: result.plotExpression,
        xRange: isSurface ? surfaceDomain : (result.plotRange ?? DEFAULT_CARTESIAN_RANGE),
        yRange: isSurface ? surfaceDomain : [-50, 50],
        color,
        plotType: result.plotType,
        visible: true,
        // 脚本产物：下次运行会被整批替换，不与手动添加的图形混在一起。
        origin: 'script',
      };
      store.addPlot(newPlot);
      // addPlot 把新图追加在末尾；立刻读回它的 id，调用方才能做可见性切换等操作。
      const added = useWorkbenchStore.getState().plots.at(-1);
      if (added) {
        plots.push({ id: added.id, line: outcome.line.span.startLine, color, plotType: result.plotType, visible: true });
      }
      if (result.plotType !== 'surface3d') {
        runPlots.push({
          expression: result.plotExpression,
          xRange: result.plotRange ?? DEFAULT_CARTESIAN_RANGE,
          plotType: result.plotType as Plot2DType,
          color,
        });
      }
      if (result.plotType === 'surface3d') surface3dAdded = true;
      else plotAdded = true;
    }
  }

  return { resultCount: outcomes.length, plotAdded, surface3dAdded, matrixSeen, lastResult, runPlots, plots };
}
