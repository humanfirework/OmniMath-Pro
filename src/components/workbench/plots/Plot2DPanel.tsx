'use client';

/**
 * OmniMath Pro — Plot 2D Panel (container)
 *
 * Composes PlotToolbar + Plot2DCanvas, wires the workbench store, owns the
 * view (xRange, yRange) state, and implements the export / copy-latex
 * handlers. Also exposes an imperative PNG export via a hidden canvas ref.
 *
 * View model:
 *   - `defaultView` is derived from the current plots (memoized). It is the
 *     "natural" view for the active set of plots: X is the latest plot's
 *     configured xRange, Y is the smart (P5/P95, outlier-clipped) range
 *     sampled over that X. For polar plots the Y range is a fixed `[-4, 4]`
 *     (no aspect-ratio enforcement — the canvas maps world→screen linearly).
 *   - `userView` is set when the user pans / zooms / edits the range inputs.
 *     When plots are added/removed, the override is cleared so the derived
 *     default takes over again — no useEffect cascade needed.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { Plot2DCanvas, type Plot2DCanvasProps } from './Plot2DCanvas';

import { PlotToolbar } from './PlotToolbar';
import { PlotExpandDialog } from './PlotExpandDialog';
import { ExportDialog } from './ExportDialog';
import { RegionZoom } from './RegionZoom';
import { ViewControls } from '@/components/workbench/controls/ViewControls';
import {
  Plot2DAdvancedPanel,
  type RangeMode,
  type AdvancedOverlays,
  type CompareMode,
} from './Plot2DAdvancedPanel';
import { FacetGrid } from './FacetGrid';
import { ParameterSliders } from './ParameterSliders';
import { PlotCurveEditor } from './PlotCurveEditor';
import { inputToLatex } from '@/lib/engine';
import { extractFreeParameters } from '@/lib/engine/variableScanner';
import {
  sampleCurve,
  DEFAULT_POLAR_THETA_RANGE,
  DEFAULT_PARAMETRIC_T_RANGE,
  DEFAULT_IMPLICIT_Y_RANGE,
  type Curve2DSpec,
} from '@/lib/plots/plot2d';
import { coordinatedYRange, smartYRange, type CoordinatedRangeResult } from '@/lib/plots/smartRange';
import { plotViewSignature } from '@/lib/plots/viewport';
import { finiteSamplesWithoutDuplicates } from '@/lib/plots/csvExport';
import { useScopeVersion } from '@/lib/hooks/useScopeVersion';
import { useCoarsePointer } from '@/hooks/use-coarse-pointer';
import { useSettingsStore } from '@/lib/store/settingsStore';
import { toast } from 'sonner';

/* ----------------------- Defaults ---------------------------- */

/** Default viewport matches a calculator-like "standard" window:
 *  x ∈ [-10, 10], y ∈ [-10, 10]. Wide ranges like [-100, 100] make
 *  periodic functions (sin, cos, tan) look like dense vertical lines. */
const DEFAULT_X: [number, number] = [-10, 10];
const DEFAULT_Y: [number, number] = [-10, 10];

/**
 * 高级叠加的空状态。当可见曲线全部是隐式曲线时使用：交点 / 切线 / 导数
 * 只对 y = f(x) 有意义，隐式行上残留的旧叠加会画在错误的位置。
 */
const EMPTY_OVERLAYS: AdvancedOverlays = {
  intersections: [],
  tangent: null,
  derivativeSamples: [],
  derivativeOrder: 1,
};

interface ViewBox {
  x: [number, number];
  y: [number, number];
}

/**
 * Build the default Curve2DSpec for a plot (before any user edits in the
 * curve editor): mode from `plotType`, expression from `expression`, and
 * the mode's default parameter range (θ: 0…2π, t: -10…10).
 */
function defaultSpecForPlot(p: {
  expression: string;
  plotType: 'cartesian' | 'polar' | 'parametric' | 'implicit2d' | 'surface3d';
  polarMinExpr?: string;
  polarMaxExpr?: string;
}): Curve2DSpec {
  // surface3d 不应出现在 2D 面板，兜底为 cartesian；implicit2d 保留完整的
  // `lhs = rhs` 等式，由隐式采样器（marching squares）解析。
  const mode: Curve2DSpec['mode'] =
    p.plotType === 'polar' || p.plotType === 'parametric' || p.plotType === 'implicit2d'
      ? p.plotType
      : 'cartesian';
  const spec: Curve2DSpec = {
    mode,
    exprX: p.expression,
    exprY: '',
    paramRange:
      mode === 'polar'
        ? [...DEFAULT_POLAR_THETA_RANGE]
        : [...DEFAULT_PARAMETRIC_T_RANGE],
  };
  // 极坐标：把 PlotConfig 携带的 θ 范围覆盖表达式接到 spec，
  // 使「θ 范围滑块」（如变量 t）能实时改变曲线。
  if (mode === 'polar') {
    if (p.polarMinExpr) spec.paramMinExpr = p.polarMinExpr;
    if (p.polarMaxExpr) spec.paramMaxExpr = p.polarMaxExpr;
  }
  return spec;
}

/**
 * 极坐标曲线的自适应方形视口范围 [-r, r]。
 *
 * 采样极坐标曲线（θ 全范围，含变量表达式端点），取所有采样点半径 |r| 的
 * P98 上限（排除异常尖峰值），并加 10% 内边距，得到能完整容纳曲线又不
 * 过度放大的方形范围。相比旧固定的 [-4,4]，可自动适配大半径花朵；对变量
 * 驱动的 θ 范围（如 theta / t）变化也会实时反映。
 *
 * 采样退化（空曲线 / 全 NaN）时回退到 [-4,4]。
 */
function polarViewRange(spec: Curve2DSpec): [number, number] {
  const samples = sampleCurve(spec, [-10, 10], 400);
  const radii: number[] = [];
  for (const s of samples) {
    if (Number.isFinite(s.x) && Number.isFinite(s.y)) {
      radii.push(Math.hypot(s.x, s.y));
    }
  }
  if (radii.length === 0) return [-4, 4];
  radii.sort((a, b) => a - b);
  const r = radii[Math.min(radii.length - 1, Math.floor(radii.length * 0.98))] * 1.1;
  return [-r, r];
}

/**
 * Auto-derive a sensible Y range from the current plots sampled over the
 * given X view range, using the smart coordinated range algorithm.
 *
 * Unlike the legacy `autoYRange` (which took raw min/max and let e^x
 * crush sin x), this uses P5/P95 quantiles and outlier detection so
 * exponential curves don't dominate the shared Y axis.
 *
 * Returns the coordinated result including `outliers` (curve labels that
 * were clipped).
 */
function deriveSmartY(
  plots: ReturnType<typeof useWorkbenchStore.getState>['plots'],
  xRange: [number, number],
  curveSpecs: Record<string, Curve2DSpec>,
): CoordinatedRangeResult {
  if (plots.length === 0) {
    return { range: DEFAULT_Y, outliers: [] };
  }
  const sampled = plots.map((p) => {
    const spec = curveSpecs[p.id] ?? defaultSpecForPlot(p);
    // 隐式曲线需要两个轴的范围；自适应 Y 派生阶段先按标准 Y 窗口
    // [-10, 10] 采样，再从其可见点集计算量化范围。
    const samples = sampleCurve(
      spec,
      xRange,
      300,
      spec.mode === 'implicit2d' ? DEFAULT_IMPLICIT_Y_RANGE : undefined,
    );
    return { samples, label: p.expression };
  });
  return coordinatedYRange(sampled, {
    lowerQuantile: 0.05,
    upperQuantile: 0.95,
    includeZero: true,
    padding: 0.1,
  });
}

/* =================================================================== */
/*  Component                                                          */
/* =================================================================== */

export function Plot2DPanel() {
  const allPlots = useWorkbenchStore((s) => s.plots);
  const curveSets = useWorkbenchStore((s) => s.curveSets);
  // ── 过滤掉 3D 曲面图 ──────────────────────────────────────────
  // surface3d 类型的图应在 Plot3DPanel 中渲染。之前没有过滤，导致
  // plot3d(sin(x)*cos(y)) 被当作 2D cartesian 图采样，而 sin(x)*cos(y)
  // 中的 y 变量未定义，采样失败，3D 图也无法正确跳转到 3D 面板。
  const plots = useMemo(
    () => allPlots.filter((p) => p.plotType !== 'surface3d'),
    [allPlots],
  );
  const theme = useWorkbenchStore((s) => s.theme);
  const removePlot = useWorkbenchStore((s) => s.removePlot);
  const togglePlotVisibility = useWorkbenchStore((s) => s.togglePlotVisibility);
  const setEditorContent = useWorkbenchStore((s) => s.setEditorContent);
  // Demos 模式下变量独立成栏显示在 DemosPanel（左侧），绘图面板不再重复
  // 显示参数滑块，避免与右侧预览里的滑块重复、视觉冗余。
  const inputView = useWorkbenchStore((s) => s.inputView);
  // 自由参数滑块面板的折叠态持久化在 settingsStore；工具栏徽标和
  // ParameterSliders 共用这一份状态。
  const variables = useWorkbenchStore((s) => s.variables);
  const slidersCollapsed = useSettingsStore((s) => s.slidersCollapsed);
  const setSlidersCollapsed = useSettingsStore((s) => s.setSlidersCollapsed);
  // 触屏设备才显示右下角浮动缩放按钮：桌面工具栏已经有同一组操作，
  // 两套按钮同时出现既重复又遮挡画布。
  const coarsePointer = useCoarsePointer();

  // userView === null means "use the derived default".
  // We store a stable signature of the current curve set (sorted ids + the
  // latest curve's xRange) alongside the view. When the set changes — even
  // if the count stays the same (delete one curve, add another) — the
  // signature no longer matches and the derived default takes over.
  const [userView, setUserView] = useState<{ view: ViewBox; signature: string } | null>(null);
  const viewSignature = useMemo(() => plotViewSignature(plots), [plots]);

  // Range mode: 'free' (default, quantile-based adaptive w/ outlier
  // clipping) or 'manual' (user-set Y).
  const [rangeMode, setRangeMode] = useState<RangeMode>('free');

  // Compare mode: 'overlay' (default for multi-plot) draws all curves on a
  // single shared-Y axis — same coordinate system, Desmos style.
  // 'facet' renders each curve in its own mini-plot with an independent Y
  // axis so functions with wildly different magnitudes (x², sin x, eˣ) can
  // be compared clearly. Kept as a toggle in the advanced panel.
  // Single-plot mode always falls back to 'overlay' since facetting one curve
  // is pointless.
  const [userCompareMode, setUserCompareMode] = useState<CompareMode>('overlay');
  const compareMode: CompareMode = plots.length > 1 ? userCompareMode : 'overlay';

  // Advanced-feature overlays (intersections / tangent / derivative)
  // computed by the Plot2DAdvancedPanel.
  const [overlays, setOverlays] = useState<AdvancedOverlays>({
    intersections: [],
    tangent: null,
    derivativeSamples: [],
    derivativeOrder: 1,
  });

  // Task 8.E: show/hide in-canvas legend. Default true.
  const [showLegend, setShowLegend] = useState(true);

  // Per-curve spec edits from the PlotCurveEditor (mode / expressions /
  // parameter range). Keyed by plot id; entries without an edit fall back
  // to the default derived from the PlotConfig.
  const [specEdits, setSpecEdits] = useState<Record<string, Curve2DSpec>>({});
  const curveSpecs = useMemo<Record<string, Curve2DSpec>>(() => {
    const out: Record<string, Curve2DSpec> = {};
    for (const p of plots) {
      out[p.id] = specEdits[p.id] ?? defaultSpecForPlot(p);
    }
    return out;
  }, [plots, specEdits]);
  const handleSpecChange = useCallback((id: string, spec: Curve2DSpec) => {
    setSpecEdits((prev) => ({ ...prev, [id]: spec }));
  }, []);

  // `scopeVersion` re-derives when a slider / variable changes the curves.
  const scopeVersion = useScopeVersion();

  // 工具栏参数徽标用的自由参数数量。与 ParameterSliders 的发现逻辑保持
  // 一致（仅可见 2D 表达式、排除已定义变量），scopeVersion 变化时刷新。
  const freeParamCount = useMemo(() => {
    void scopeVersion;
    const exprs = plots
      .filter((p) => p.visible && p.plotType !== 'surface3d')
      .map((p) => p.expression);
    return extractFreeParameters(exprs, Object.keys(variables)).length;
  }, [plots, variables, scopeVersion]);

  // If the curve set signature has changed since the user set their view,
  // drop the override so the derived default takes over.
  const effectiveUserView =
    userView && userView.signature === viewSignature ? userView.view : null;

  // The X range used both as the effective viewport X and as the sampling
  // range for `smartY`. It tracks the user's current X (pan / zoom) so the
  // smart Y range is recomputed over whatever is actually visible, instead
  // of always sampling the curve's original configured xRange. Computed
  // BEFORE `smartY` / `defaultView` to avoid a circular dependency:
  // `defaultView.y` depends on `smartY`, so `smartY` cannot depend on
  // `defaultView.x`. The result is referentially stable (a reference taken
  // straight from `userView.view.x` or the store's `xRange`) so adding it
  // to the `smartY` memo deps does not cause spurious re-computation.
  const latestPlot = plots[plots.length - 1];
  const sampleX: [number, number] =
    effectiveUserView?.x ?? ((latestPlot?.xRange ?? DEFAULT_X) as [number, number]);

  // Derived adaptive Y range from the current set of plots (memoized).
  // This is the single "free" behaviour: quantile-based with outlier
  // clipping, union of all ordinary curves so everything stays visible.
  // Sampled over `sampleX` (the current visible X range), so zooming X
  // re-derives Y and adapts to whatever is on screen instead of using the
  // stale curve-config xRange.
  const smartY = useMemo<CoordinatedRangeResult>(() => {
    void scopeVersion;
    if (plots.length === 0) {
      return { range: DEFAULT_Y, outliers: [] };
    }
    const hasPolar = plots.some((p) => curveSpecs[p.id]?.mode === 'polar');
    if (hasPolar) {
      // 极坐标：自适应方形视口，半径 = 所有极坐标曲线采样点 |r| 的 P98 上限。
      // 相比固定 [-4,4]，能自动容纳大半径花朵（如曼陀罗 A+B 叠加可达 ~5），
      // 且对 θ 范围（如变量 theta / t）变化实时重算，不再截断曲线。
      let r = 4;
      for (const p of plots) {
        const spec = curveSpecs[p.id];
        if (spec?.mode === 'polar') {
          const [lo, hi] = polarViewRange(spec);
          r = Math.max(r, hi);
        }
      }
      return { range: [-r, r], outliers: [] };
    }
    return deriveSmartY(plots, sampleX, curveSpecs);
  }, [plots, scopeVersion, curveSpecs, sampleX]);

  // The default view always uses the adaptive free range. The X is `sampleX`
  // (the latest plot's configured xRange until the user pans/zooms, then
  // their current X) so a fresh load shows the natural domain.
  const defaultView = useMemo<ViewBox>(() => {
    if (plots.length === 0) return { x: DEFAULT_X, y: DEFAULT_Y };
    return { x: sampleX, y: smartY.range };
  }, [sampleX, smartY]);

  // X is always the sampled / current X (symmetric with how pan & zoom write
  // `userView`).
  const effectiveX = sampleX;
  // 'manual' mode respects the user-set Y. In 'free' mode the adaptive smart
  // range is used — BUT once the user has interacted (`effectiveUserView`
  // exists) we must respect their Y too, otherwise the canvas sync effect
  // bounces Y back to the smart range on every pan/zoom (rebound bug). Only
  // the very first render, or after a reset (which clears `userView`), falls
  // back to `defaultView.y`. X and Y are now symmetric.
  const effectiveY = effectiveUserView ? effectiveUserView.y : defaultView.y;

  // Per-plot independent Y ranges for facet mode. Each curve gets its own
  // smartYRange (P5/P95 quantile based) so x², sin x, eˣ each get a
  // sensibly-scaled mini-plot instead of being crushed onto a shared axis.
  // NOTE: must be declared after `effectiveX` since it depends on it
  // (Temporal Dead Zone — referencing a `const` before its declaration
  // throws ReferenceError at runtime).
  const facetYRanges = useMemo<[number, number][]>(() => {
    void scopeVersion;
    if (compareMode !== 'facet') return [];
    return plots.map((p) => {
      const spec = curveSpecs[p.id] ?? defaultSpecForPlot(p);
      if (spec.mode === 'polar') return polarViewRange(spec);
      const samples = sampleCurve(
        spec,
        effectiveX,
        300,
        spec.mode === 'implicit2d' ? DEFAULT_IMPLICIT_Y_RANGE : undefined,
      );
      return smartYRange(samples, {
        lowerQuantile: 0.05,
        upperQuantile: 0.95,
        includeZero: true,
        padding: 0.1,
      });
    });
     
  }, [plots, effectiveX, compareMode, scopeVersion, curveSpecs]);

  /* ----------------------- View controls ---------------------------- */
  // All view mutations write to `userView` so the derived default is preserved
  // until the user actually pans / zooms.
  const handleZoomIn = useCallback(() => {
    setUserView((prev) => {
      const baseX = prev?.view.x ?? defaultView.x;
      const baseY = prev?.view.y ?? defaultView.y;
      return { view: { x: zoomAroundCenter(baseX, 1 / 1.3), y: zoomAroundCenter(baseY, 1 / 1.3) }, signature: viewSignature };
    });
  }, [defaultView, viewSignature]);
  const handleZoomOut = useCallback(() => {
    setUserView((prev) => {
      const baseX = prev?.view.x ?? defaultView.x;
      const baseY = prev?.view.y ?? defaultView.y;
      return { view: { x: zoomAroundCenter(baseX, 1.3), y: zoomAroundCenter(baseY, 1.3) }, signature: viewSignature };
    });
  }, [defaultView, viewSignature]);
  const handleReset = useCallback(() => {
    setUserView(null);
    setRangeMode('free');
  }, []);

  // 切换到「手动」Y 范围时锁定当前视图，避免 effectiveUserView 为 null 时
  // 访问 .y 崩溃；同时让手动模式立即拥有具体的 Y 范围。
  const handleRangeModeChange = useCallback(
    (mode: RangeMode) => {
      setRangeMode(mode);
      if (mode === 'manual') {
        setUserView((prev) => ({
          view: prev?.view ?? { x: effectiveX, y: defaultView.y },
          signature: viewSignature,
        }));
      }
    },
    [effectiveX, defaultView, viewSignature],
  );

  const handleRangeChange = useCallback(
    (which: 'x' | 'y', index: 0 | 1, value: number) => {
      // Manually editing the Y range switches to 'manual' mode so the
      // user's value is respected instead of being overwritten by the
      // adaptive free range.
      if (which === 'y') setRangeMode('manual');
      setUserView((prev) => {
        const baseX = prev?.view.x ?? defaultView.x;
        const baseY = prev?.view.y ?? defaultView.y;
        if (which === 'x') {
          const next: [number, number] = [baseX[0], baseX[1]];
          next[index] = value;
          if (next[1] <= next[0]) next[1] = next[0] + 1;
          return { view: { x: next, y: baseY }, signature: viewSignature };
        }
        const next: [number, number] = [baseY[0], baseY[1]];
        next[index] = value;
        if (next[1] <= next[0]) next[1] = next[0] + 1;
        return { view: { x: baseX, y: next }, signature: viewSignature };
      });
    },
    [defaultView, viewSignature],
  );

  /* ----------------------- Insert example --------------------------- */
  const handleInsertExample = useCallback(
    (expr: string) => {
      setEditorContent(expr);
    },
    [setEditorContent],
  );

  /* ----------------------- Expand dialog ---------------------------- */
  const [expandOpen, setExpandOpen] = useState(false);

  /* ----------------------- Export dialog ---------------------------- */
  const [exportOpen, setExportOpen] = useState(false);

  /* ----------------------- Export handlers -------------------------- */
  const canvasWrapperRef = useRef<HTMLDivElement>(null);

  // CSV 导出用的曲线数据：对每条可见曲线按当前视窗采样。
  const exportSeries = useMemo(() => {
    void scopeVersion;
    if (plots.length === 0) return [];
    return plots
      .filter((p) => p.visible)
      .map((p) => {
        const spec = curveSpecs[p.id] ?? defaultSpecForPlot(p);
        const isImplicit = spec.mode === 'implicit2d';
        const samples = sampleCurve(
          spec,
          effectiveX,
          800,
          isImplicit ? effectiveY : undefined,
        );
        // 隐式采样以「两段点 + NaN 断点」输出；导出时去掉断点行，并折叠
        // 相邻重复点（相邻线段共享的端点），避免空列 / 重复行。
        const rows = isImplicit ? finiteSamplesWithoutDuplicates(samples) : samples;
        return {
          name: p.expression || `plot-${p.id}`,
          x: rows.map((s) => s.x),
          y: rows.map((s) => s.y),
        };
      });
  }, [plots, curveSpecs, effectiveX, effectiveY, scopeVersion]);

  const handleExportPNG = useCallback(() => {
    // 打开导出对话框（统一走 Tauri 原生保存对话框 + DPI 选项）
    setExportOpen(true);
  }, []);

  const handleCopyLatex = useCallback(() => {
    if (plots.length === 0) {
      toast.error('暂无图像');
      return;
    }
    const lines = plots.map((p) => {
      try {
        const latex = inputToLatex(p.expression, 'simple');
        const prefix =
          p.plotType === 'polar' ? 'r = ' :
          p.plotType === 'parametric' ? '(t) = ' :
          'y = ';
        return `${prefix}${latex}`;
      } catch {
        return `y = ${p.expression}`;
      }
    });
    const text = lines.join('\n');
    navigator.clipboard
      .writeText(text)
      .then(() => toast.success('已复制 LaTeX 表达式'))
      .catch(() => toast.error('复制失败'));
  }, [plots]);

  /* ----------------------- Canvas callbacks ------------------------- */
  const handleViewChange = useCallback((x: [number, number], y: [number, number]) => {
    setUserView({ view: { x, y }, signature: viewSignature });
  }, [viewSignature]);

  const handleResetView = useCallback(() => {
    handleReset();
  }, [handleReset]);

  /* ----------------------- 关键点显隐 ----------------------------- */
  // 极点/极值/零点等标记点默认关闭（学术风格更干净），用户可在
  // 高级面板中手动开启。
  const [showMarkers, setShowMarkers] = useState(false);

  // 高级叠加（交点/切线/导数）只对非隐式曲线有意义。若当前可见曲线全部
  // 是隐式曲线（或没有可分析曲线），丢弃可能残留的旧叠加，避免在隐式
  // 曲线上画出误导性的标记。笛卡尔 / 极坐标行为保持不变。
  const overlaysForCanvas = useMemo<AdvancedOverlays>(() => {
    const hasAnalyzable = plots.some(
      (p) => p.visible && p.plotType !== 'implicit2d' && p.plotType !== 'surface3d',
    );
    return hasAnalyzable ? overlays : EMPTY_OVERLAYS;
  }, [plots, overlays]);

  /* ----------------------- Memoize props ---------------------------- */
  const canvasProps: Plot2DCanvasProps = useMemo(
    () => ({
      plots,
      theme,
      xRange: effectiveX,
      yRange: effectiveY,
      onViewChange: handleViewChange,
      onResetView: handleResetView,
      onInsertExample: handleInsertExample,
      showGrid: true,
      showMarkers,
      showLegend,
      overlays: overlaysForCanvas,
      curveSpecs,
      curveSets,
    }),
    [plots, theme, effectiveX, effectiveY, handleViewChange, handleResetView, handleInsertExample, showLegend, showMarkers, overlaysForCanvas, curveSpecs, curveSets],
  );

  /* ----------------------- Render ----------------------------------- */
  return (
    <div className="plot-2d-panel flex h-full min-h-0 flex-col bg-background">
      <PlotToolbar
        plots={plots}
        xRange={effectiveX}
        yRange={effectiveY}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onReset={handleReset}
        onRangeChange={handleRangeChange}
        onToggleVisibility={togglePlotVisibility}
        onRemovePlot={removePlot}
        onExportPNG={handleExportPNG}
        onCopyLatex={handleCopyLatex}
        onExpand={() => setExpandOpen(true)}
        showLegend={showLegend}
        onToggleLegend={() => setShowLegend((v) => !v)}
        freeParamCount={freeParamCount}
        slidersCollapsed={slidersCollapsed}
        onToggleSliders={() => setSlidersCollapsed(!slidersCollapsed)}
      />
      {inputView !== 'demos' && (
        <ParameterSliders
          plots={plots.filter(p => p.plotType !== 'surface3d')}
          className="parameter-sliders-container"
        />
      )}
      <PlotCurveEditor plots={plots} specs={curveSpecs} onSpecChange={handleSpecChange} />
      <Plot2DAdvancedPanel
        plots={plots}
        xRange={effectiveX}
        yRange={effectiveY}
        outliers={smartY.outliers}
        rangeMode={rangeMode}
        onRangeModeChange={handleRangeModeChange}
        compareMode={compareMode}
        onCompareModeChange={setUserCompareMode}
        onOverlaysChange={setOverlays}
        showMarkers={showMarkers}
        onShowMarkersChange={setShowMarkers}
      />
      <div ref={canvasWrapperRef} className="plot-canvas-wrapper relative min-h-[240px] flex-1">
        {compareMode === 'facet' && plots.length > 1 ? (
          <FacetGrid
            plots={plots}
            xRange={effectiveX}
            facetYRanges={facetYRanges}
            theme={theme}
            curveSpecs={curveSpecs}
          />
        ) : (
          <>
            <Plot2DCanvas {...canvasProps} />
            {/* 「人工修正曲线」已从 2D 绘图移除 —— 该能力属于蓝图视觉节点
                （图像转曲线 / 视频转曲线），不应出现在普通 2D 绘图面板中。 */}
            <RegionZoom
              wrapperRef={canvasWrapperRef}
              xRange={effectiveX}
              yRange={effectiveY}
              onViewChange={handleViewChange}
            />
            {coarsePointer && (
              <ViewControls
                onZoomIn={handleZoomIn}
                onZoomOut={handleZoomOut}
                onReset={handleReset}
                onCenter={handleReset}
                compact
              />
            )}
          </>
        )}
      </div>
      <PlotExpandDialog open={expandOpen} onClose={() => setExpandOpen(false)} curveSpecs={curveSpecs} />

      <ExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        canvasRef={canvasWrapperRef}
        defaultName={`omnimath-plot-${Date.now()}`}
        title="导出 2D 图像"
        description="选择格式与分辨率后导出 PNG / SVG / CSV"
        seriesData={exportSeries}
      />
    </div>
  );
}

/* ----------------------- Helpers ------------------------------ */

function zoomAroundCenter(range: [number, number], factor: number): [number, number] {
  const c = (range[0] + range[1]) / 2;
  const half = ((range[1] - range[0]) / 2) * factor;
  if (half < 1e-9) return [c - 1e-9, c + 1e-9];
  return [c - half, c + half];
}
