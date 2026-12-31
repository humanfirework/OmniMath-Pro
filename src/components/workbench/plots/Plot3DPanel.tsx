'use client';

/**
 * OmniMath Pro — 3D Plot Panel (container)
 *
 * Composes:
 *   - A function input where the user types `z = f(x, y)` (e.g. `sin(x)*cos(y)`)
 *     and an "Add surface" button.
 *   - A collapsible controls panel (wireframe / axes / grid / auto-rotate /
 *     resolution / ranges / color mode / reset camera).
 *   - The Plot3DScene (loaded via next/dynamic with ssr:false to avoid
 *     SSR issues with three.js / WebGL).
 *   - A surface list with remove buttons.
 *   - An animated wireframe-cube empty state.
 *
 * Surfaces come from the workbench store (filtered to `plotType === 'surface3d'`),
 * so they persist across tab switches and reloads. New surfaces are added via
 * `addPlot({ plotType: 'surface3d', ... })`.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Box,
  Eye,
  EyeOff,
  Plus,
  RotateCcw,
  Settings2,
  Sparkles,
  X,
  ChevronDown,
  ChevronRight,
  Maximize2,
  AlertTriangle,
} from 'lucide-react';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { sampleSurface, trySampleSurface, heightColorGradient, parseSurfaceExpression, type Surface3DData } from '@/lib/plots/plot3d';
import { cn } from '@/lib/utils';
import { useScopeVersion } from '@/lib/hooks/useScopeVersion';
import { useAnimVersion } from '@/lib/hooks/useAnimVersion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Slider } from '@/components/ui/slider';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  ToggleGroup,
  ToggleGroupItem,
} from '@/components/ui/toggle-group';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { usePlot3DExport } from './Plot3DExport';
import { Plot3DScene, type SliceAxis } from './Plot3DScene';
import { FormulaRenderer } from '@/components/workbench/FormulaRenderer';
import { inputToLatex } from '@/lib/engine/latex';
import { toast } from 'sonner';
import { useT, tf } from '@/lib/i18n';
import { useSettingsStore } from '@/lib/store/settingsStore';

/* ----------------------- Scene import --------------------------------- */
/*
 * Plot3DScene 直接静态导入，不再用 next/dynamic({ ssr: false })：
 * 在 Next 16 里，嵌套的 ssr:false 动态组件若随父面板在同一帧首次挂载，
 * 会被 React 的 Offscreen 隐藏状态卡住（宿主 div 被内联
 * `display: none !important` 盖住，画布一直空白）。
 * Plot3DPanel 自身在 ToolStage / PreviewPanel 中已是按需加载；
 * Plot3DScene 内部对 WebGL 可用性做了挂载后探测，服务端渲染时只输出占位。
 */

/* ----------------------- Constants ----------------------------------- */

const PLOT_COLORS = [
  '#2dd4bf', // teal
  '#fbbf24', // amber
  '#fb7185', // rose
  '#34d399', // emerald
  '#a78bfa', // violet
  '#fb923c', // orange
];

const EXAMPLE_GROUPS = [
  {
    titleKey: 'plot3dGroupBasic' as const,
    items: [
      { expr: 'sin(x)*cos(y)', label: 'sin(x)·cos(y)', hintKey: 'plot3dExWave' as const },
      { expr: 'x^2 - y^2', label: 'x² − y²', hintKey: 'plot3dExSaddle' as const },
      { expr: 'x^2 + y^2', label: 'x² + y²', hintKey: 'plot3dExParaboloid' as const },
    ],
  },
  {
    titleKey: 'plot3dGroupImplicit' as const,
    items: [
      { expr: 'x + y + z = 1', label: 'x + y + z = 1', hintKey: 'plot3dExPlane' as const },
      { expr: 'x^2 + y^2 + z^2 = 9', label: 'x² + y² + z² = 9', hintKey: 'plot3dExSphere' as const },
      { expr: 'z^2 = x^2 + y^2', label: 'z² = x² + y²', hintKey: 'plot3dExCone' as const },
    ],
  },
  {
    titleKey: 'plot3dGroupAdvanced' as const,
    items: [
      { expr: 'exp(-(x^2+y^2)/4)', label: 'e^(−(x²+y²)/4)', hintKey: 'plot3dExGaussian' as const },
      { expr: 'sin(sqrt(x^2+y^2))', label: 'sin(√(x²+y²))', hintKey: 'plot3dExSombrero' as const },
      { expr: 'cos(x)*sin(y) + 0.1*x', label: 'cos(x)·sin(y)+0.1x', hintKey: 'plot3dExTiltedWave' as const },
    ],
  },
];

const DEFAULT_X: [number, number] = [-5, 5];
const DEFAULT_Y: [number, number] = [-5, 5];

/* ----------------------- Component ----------------------------------- */

export function Plot3DPanel() {
  const t = useT();
  const plots = useWorkbenchStore((s) => s.plots);
  const theme = useWorkbenchStore((s) => s.theme);
  const addPlot = useWorkbenchStore((s) => s.addPlot);
  const removePlot = useWorkbenchStore((s) => s.removePlot);
  const togglePlotVisibility = useWorkbenchStore((s) => s.togglePlotVisibility);

  /* --------------------- Local UI state ---------------------------- */
  const [exprInput, setExprInput] = useState('');
  const [xRange, setXRange] = useState<[number, number]>(DEFAULT_X);
  const [yRange, setYRange] = useState<[number, number]>(DEFAULT_Y);
  /**
   * 网格分辨率：默认跟随「设置 → 高级 → 3D 曲面网格分辨率」。
   *
   * 此前这里硬编码 `useState(60)`，并且采样时始终把本地值传给
   * `trySampleSurface`，导致那个设置项**完全无效**（改了没有任何反应）。
   * 现在：未手动调整时用设置值；用户拖动本面板滑块后以本次会话的
   * override 为准，两者互不覆盖。
   */
  const advancedResolution = useSettingsStore((s) => s.advancedPlot3dResolution);
  const [resolutionOverride, setResolutionOverride] = useState<number | null>(null);
  const resolution = resolutionOverride ?? advancedResolution;
  const [wireframe, setWireframe] = useState(false);
  const [showAxes, setShowAxes] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [autoRotate, setAutoRotate] = useState(false);
  const [colorMode, setColorMode] = useState<'height' | 'solid'>('height');
  // 默认 z 轴向上 —— 数学软件的惯例（MATLAB / GeoGebra / Mathematica 都是）。
  // 之前的 'y' 让「函数值」落在 three.js 的 Z 轴上，屏幕上朝斜后方，
  // 于是曲面第一眼是「躺着的一块皮」，高度方向看不出来。
  const [upAxis, setUpAxis] = useState<'y' | 'z'>('z');
  // 默认折叠高级设置面板，把最大空间留给 3D 画布（此前 4-5 行控件挤占了 ~35% 高度）
  const [showControls, setShowControls] = useState(false);
  /** 曲面之上叠加四边形网格线（数学软件经典外观）。 */
  const [showMeshLines, setShowMeshLines] = useState(true);
  /** Desmos 3D 风格外包围盒边框与外边缘刻度。 */
  const [showBox, setShowBox] = useState(true);
  /** 若用户手动调整了 X/Y 范围，立即重采样当前所有 3D 曲面（修复“改范围无效”）。 */
  const [domainCustomized, setDomainCustomized] = useState(false);
  /** 可选的手动 Z 轴裁剪范围（null = 自动智能裁剪）。 */
  const [zClipEnabled, setZClipEnabled] = useState(false);
  const [zClipRange, setZClipRange] = useState<[number, number]>([-5, 5]);
  /** 交互式切面演示（无 / X / Y / Z 切面及截平面位置）。 */
  const [sliceAxis, setSliceAxis] = useState<SliceAxis>('none');
  const [sliceValue, setSliceValue] = useState(0);
  /** 视角预设；null = 用户自由旋转，不强制相机。 */
  const [cameraPreset, setCameraPreset] = useState<'iso' | 'top' | 'front' | 'side' | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [expandOpen, setExpandOpen] = useState(false);

  /* --------------------- Live LaTeX preview of the input ----------- */
  // Convert the raw `z =` input to display LaTeX on every keystroke so the
  // user sees the normalized math form (e.g. `2x` → `2 x`, `sqrt(x^2+y^2)`
  // → `√(x²+y²)`) as they type. Empty input yields an empty string, which
  // the preview row replaces with a placeholder.
  const parsedInput = useMemo(
    () => (exprInput.trim() ? parseSurfaceExpression(exprInput) : null),
    [exprInput],
  );
  const exprLatex = useMemo(() => {
    if (!parsedInput) return '';
    if (parsedInput.kind === 'implicit') return inputToLatex(exprInput, 'simple');
    return inputToLatex(parsedInput.expr, 'simple');
  }, [exprInput, parsedInput]);
  const previewPrefix = parsedInput?.kind === 'implicit' ? '' : 'z = ';

  /* --------------------- Surfaces from store ----------------------- */
  // Filter for 3D-relevant plots only.
  const surface3dPlots = useMemo(
    () => plots.filter((p) => p.plotType === 'surface3d'),
    [plots],
  );

  // Sample them into Surface3DData. Re-sample only when expression / range /
  // resolution changes — NOT on every theme / wireframe / etc. toggle.
  // `scopeVersion` also re-samples when a slider / variable changes so
  // surfaces like `sin(a*x)*cos(y)` follow the Variables panel live.
  //
  // We keep both the sampled `data` and any `error` per plot so that a
  // sampling failure (compile error, invalid range, etc.) or a "compiles
  // but produces no geometry" result is surfaced to the user instead of
  // silently collapsing to an empty canvas (root cause of 3D not showing).
  const scopeVersion = useScopeVersion();

  /**
   * 参数播放动画期间让 3D 曲面也跟着动。
   *
   * 此前这里只订阅 `scopeVersion`，而动画面板每帧只 bump `animVersion`，
   * 于是 2D 在动、3D 静止 —— 同一份参数在两个视图里表现不一致。
   *
   * 但一次曲面采样是 N² 次求值（默认 60² = 3600），逐帧重算会把动画拖垮，
   * 所以这里把重采样节流到约 8fps：动画仍然跟得上，帧预算留得住。
   */
  const animVersion = useAnimVersion();
  const [animTick, setAnimTick] = useState(0);
  const lastAnimAtRef = useRef(0);
  useEffect(() => {
    const now = Date.now();
    if (now - lastAnimAtRef.current < 120) return;
    lastAnimAtRef.current = now;
    setAnimTick((v) => v + 1);
  }, [animVersion]);

  const sampledSurfaces = useMemo(() => {
    void scopeVersion;
    void animTick;
    const out: Array<{
      plotId: string;
      expression: string;
      data: Surface3DData | null;
      error: string | null;
    }> = [];
    for (let i = 0; i < surface3dPlots.length; i++) {
      const p = surface3dPlots[i];
      if (!p.visible) continue;
      // 用户在 3D 面板调整过 X/Y 范围时，所有可见曲面同步按新范围重采样
      const effectiveX = domainCustomized ? xRange : p.xRange;
      const effectiveY = domainCustomized ? yRange : p.yRange;
      const { data, error } = trySampleSurface(
        p.expression,
        effectiveX,
        effectiveY,
        resolution,
        p.color || PLOT_COLORS[i % PLOT_COLORS.length],
      );
      out.push({ plotId: p.id, expression: p.expression, data, error });
    }
    return out;
  }, [surface3dPlots, resolution, scopeVersion, animTick, domainCustomized, xRange, yRange]);

  // Valid meshes handed to Plot3DScene. Sampling failures are excluded so
  // the renderer never sees null geometry.
  const surfaces: Surface3DData[] = useMemo(
    () =>
      sampledSurfaces
        .map((s) => s.data)
        .filter((d): d is Surface3DData => d !== null),
    [sampledSurfaces],
  );

  // Human-readable error messages for display. Covers two failure modes:
  //   1. Sampling threw (`error !== null`) — show the thrown message.
  //   2. Sampling succeeded but produced 0 valid triangles
  //      (`data.validTriangleCount === 0`) — typically wrong variable
  //      names or an expression that is constant NaN over the domain.
  // This also catches surfaces that were valid when added but later
  // became invalid because a scope variable changed (scopeVersion bump).
  const surfaceErrors = useMemo(() => {
    const msgs: Array<{ plotId: string; expression: string; message: string }> = [];
    for (const s of sampledSurfaces) {
      if (s.error) {
        msgs.push({ plotId: s.plotId, expression: s.expression, message: s.error });
      } else if (s.data && s.data.validTriangleCount === 0) {
        msgs.push({
          plotId: s.plotId,
          expression: s.expression,
          message: t('plot3dErrNoGeometry'),
        });
      }
    }
    return msgs;
  }, [sampledSurfaces, t]);

  /* --------------------- Add surface ------------------------------- */
  const handleAddSurface = useCallback(() => {
    const expr = exprInput.trim();
    if (!expr) {
      toast.error(t('plot3dErrEmpty'));
      return;
    }
    const parsed = parseSurfaceExpression(expr);
    const plotExpr = parsed.kind === 'implicit' ? expr : parsed.expr;
    // Quick sanity check before adding — sample at low resolution.
    const { data: probe, error: probeError } = trySampleSurface(
      plotExpr,
      xRange,
      yRange,
      12,
      '#2dd4bf',
    );
    if (probeError) {
      // Surface the concrete error instead of a generic "无法求值".
      toast.error(tf('plot3dErrEval', { err: probeError }));
      return;
    }
    if (!probe || probe.validTriangleCount === 0) {
      toast.error(t('plot3dErrEvalVars'));
      return;
    }
    const colorIdx = surface3dPlots.length % PLOT_COLORS.length;
    addPlot({
      expression: plotExpr,
      xRange,
      yRange,
      color: PLOT_COLORS[colorIdx],
      plotType: 'surface3d',
      visible: true,
      // 手动添加：运行脚本时不会被 clearScriptPlots 清掉。
      origin: 'manual',
    });
    setExprInput('');
    toast.success(t('plot3dAdded'));
  }, [exprInput, xRange, yRange, surface3dPlots.length, addPlot, t]);

  const handleAddExample = useCallback(
    (expr: string) => {
      const parsed = parseSurfaceExpression(expr);
      const plotExpr = parsed.kind === 'implicit' ? expr : parsed.expr;
      const { data: probe, error: probeError } = trySampleSurface(
        plotExpr,
        xRange,
        yRange,
        12,
        '#2dd4bf',
      );
      if (probeError) {
        toast.error(tf('plot3dErrExampleEval', { err: probeError }));
        return;
      }
      if (!probe || probe.validTriangleCount === 0) {
        toast.error(t('plot3dErrExampleEvalVars'));
        return;
      }
      const colorIdx = surface3dPlots.length % PLOT_COLORS.length;
      addPlot({
        expression: plotExpr,
        xRange,
        yRange,
        color: PLOT_COLORS[colorIdx],
        plotType: 'surface3d',
        visible: true,
        origin: 'manual',
      });
      toast.success(t('plot3dExampleAdded'));
    },
    [xRange, yRange, surface3dPlots.length, addPlot, t],
  );

  /* --------------------- Reset camera ------------------------------ */
  const handleResetCamera = useCallback(() => {
    setResetSignal((n) => n + 1);
  }, []);

  /* --------------------- Export PNG -------------------------------- */
  const canvasWrapperRef = useRef<HTMLDivElement>(null);
  // T6: 命令式截图 ref — 由 Plot3DScene 内部 CaptureBridge 注册。
  // 主面板和展开对话框共用同一个 ref（二者不会同时挂载），所以导出
  // 按钮始终捕获当前可见的那个场景。
  const captureRef = useRef<(() => HTMLCanvasElement | null) | null>(null);
  const exportPNG = usePlot3DExport(canvasWrapperRef, captureRef);

  /* --------------------- Range change handlers --------------------- */
  // Clamp xMin < xMax at the onChange site and mark domain as customized
  // so existing surfaces immediately re-sample to the new viewing box.
  const setXMin = useCallback((v: number) => {
    setDomainCustomized(true);
    setXRange(([, mx]) => (v >= mx ? [v, v + 1] : [v, mx]));
  }, []);
  const setXMax = useCallback((v: number) => {
    setDomainCustomized(true);
    setXRange(([mn]) => (v <= mn ? [mn, mn + 1] : [mn, v]));
  }, []);
  const setYMin = useCallback((v: number) => {
    setDomainCustomized(true);
    setYRange(([, mx]) => (v >= mx ? [v, v + 1] : [v, mx]));
  }, []);
  const setYMax = useCallback((v: number) => {
    setDomainCustomized(true);
    setYRange(([mn]) => (v <= mn ? [mn, mn + 1] : [mn, v]));
  }, []);
  const setZMin = useCallback((v: number) => {
    setZClipEnabled(true);
    setZClipRange(([, mx]) => (v >= mx ? [v, v + 1] : [v, mx]));
  }, []);
  const setZMax = useCallback((v: number) => {
    setZClipEnabled(true);
    setZClipRange(([mn]) => (v <= mn ? [mn, mn + 1] : [mn, v]));
  }, []);

  /** 当前有效 Z 范围（供切面滑块与图例显示）。 */
  const activeZBounds = useMemo<[number, number]>(() => {
    if (zClipEnabled && zClipRange[1] > zClipRange[0]) return zClipRange;
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of surfaces) {
      if (s.validTriangleCount > 0) {
        const zr = s.zDisplayRange ?? s.zRange;
        lo = Math.min(lo, zr[0]);
        hi = Math.max(hi, zr[1]);
      }
    }
    if (!Number.isFinite(lo) || hi <= lo) return [-1, 1];
    return [lo, hi];
  }, [surfaces, zClipEnabled, zClipRange]);

  /** 当前切面滑块对应的范围。 */
  const sliceRange = useMemo<[number, number]>(() => {
    if (sliceAxis === 'x') return xRange;
    if (sliceAxis === 'y') return yRange;
    if (sliceAxis === 'z') return activeZBounds;
    return [-5, 5];
  }, [sliceAxis, xRange, yRange, activeZBounds]);

  /* --------------------- Render ------------------------------------ */
  return (
    <TooltipProvider delayDuration={250}>
      <div className="plot-3d-panel flex h-full min-h-0 flex-col bg-background">
        {/* ---------- Top bar: function input + add ---------- */}
        <div className="flex flex-col gap-1.5 border-b border-border/60 bg-background/60 px-2 py-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs text-muted-foreground">z =</span>
            <Input
              type="text"
              value={exprInput}
              onChange={(e) => setExprInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddSurface();
                }
              }}
              placeholder={t('plot3dInputPlaceholder')}
              className="h-8 min-w-0 flex-1 rounded border-border/60 bg-background/40 px-2 font-mono text-xs"
              aria-label={t('plot3dExprInputAria')}
            />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="sm"
                  className="h-8 gap-1.5 bg-primary/90 px-2.5 text-primary-foreground hover:bg-primary"
                  onClick={handleAddSurface}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span className="text-xs">{t('plot3dAdd')}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t('plot3dAddSurface')}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(
                    'h-8 w-8 text-muted-foreground hover:text-foreground',
                    showControls && 'bg-accent text-foreground',
                  )}
                  onClick={() => setShowControls((v) => !v)}
                  aria-label={t('plot3dToggleControlsAria')}
                  aria-expanded={showControls}
                >
                  <Settings2 className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {showControls ? t('plot3dCollapseControls') : t('plot3dExpandControls')}
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-foreground"
                  onClick={handleResetCamera}
                  aria-label={t('plot3dResetCameraAria')}
                >
                  <RotateCcw className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t('plot3dResetCameraView')}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-foreground"
                  onClick={exportPNG}
                  aria-label={t('plot3dExportPngAria')}
                >
                  <Box className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t('plot3dExportScene')}</TooltipContent>
            </Tooltip>
          </div>

          {/* ---------- Live LaTeX preview (only shown while typing) ---------- */}
          {exprLatex && (
            <div className="flex min-h-6 items-center gap-1.5 overflow-x-auto rounded-md border border-border/60 bg-background/40 px-2 py-0.5">
              <span className="shrink-0 font-mono text-xs text-muted-foreground">
                {previewPrefix ? 'z =' : t('plot3dPreview')}
              </span>
              <FormulaRenderer
                latex={`${previewPrefix}${exprLatex}`}
                displayMode={false}
                className="min-w-0 flex-1"
              />
            </div>
          )}

          {/* ---------- Collapsible controls panel ---------- */}
          {showControls && (
            <div className="glass mt-0.5 grid grid-cols-2 gap-x-3 gap-y-2 rounded-md border border-border/60 p-2.5 text-xs sm:grid-cols-3 lg:grid-cols-4">
              {/* Display toggles */}
              <ToggleRow label={t('plot3dWireframe')} checked={wireframe} onCheckedChange={setWireframe} />
              <ToggleRow label={t('plot3dAxes')} checked={showAxes} onCheckedChange={setShowAxes} />
              <ToggleRow label={t('plot3dGrid')} checked={showGrid} onCheckedChange={setShowGrid} />
              <ToggleRow label="包围盒" checked={showBox} onCheckedChange={setShowBox} />
              <ToggleRow label={t('plot3dAutoRotate')} checked={autoRotate} onCheckedChange={setAutoRotate} />

              {/* Resolution slider */}
              <div className="col-span-2 flex flex-col gap-1 sm:col-span-1">
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-muted-foreground">{t('plot3dResolution')}</Label>
                  <span className="font-mono text-xs tabular-nums text-foreground/80">{resolution}</span>
                </div>
                <Slider
                  value={[resolution]}
                  min={20}
                  max={200}
                  step={5}
                  onValueChange={(v) => setResolutionOverride(v[0])}
                  className="h-1.5"
                  aria-label={t('plot3dGridResolutionAria')}
                />
              </div>

              {/* Color mode */}
              <div className="col-span-2 flex items-center gap-1.5 sm:col-span-1">
                <Label className="shrink-0 text-xs text-muted-foreground">{t('plot3dColorScheme')}</Label>
                <ToggleGroup
                  type="single"
                  value={colorMode}
                  onValueChange={(v) => {
                    if (v === 'height' || v === 'solid') setColorMode(v);
                  }}
                  className="h-6"
                  size="sm"
                >
                  <ToggleGroupItem value="height" className="h-6 px-2 text-xs" aria-label={t('plot3dSchemeHeightAria')}>
                    {t('plot3dSchemeHeight')}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="solid" className="h-6 px-2 text-xs" aria-label={t('plot3dSchemeMonoAria')}>
                    {t('plot3dSchemeMono')}
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>

              {/* Up-axis mode */}
              <div className="col-span-2 flex items-center gap-1.5 sm:col-span-1">
                <Label className="shrink-0 text-xs text-muted-foreground">{t('plot3dUpAxis')}</Label>
                <ToggleGroup
                  type="single"
                  value={upAxis}
                  onValueChange={(v) => {
                    if (v === 'y' || v === 'z') setUpAxis(v);
                  }}
                  className="h-6"
                  size="sm"
                >
                  <ToggleGroupItem value="z" className="h-6 px-2 text-xs" aria-label={t('plot3dZUpAria')}>
                    {t('plot3dZUp')}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="y" className="h-6 px-2 text-xs" aria-label={t('plot3dYUpAria')}>
                    {t('plot3dYUp')}
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>

              {/* X / Y / Z Domain bounds */}
              <div className="col-span-2 flex items-center gap-1 sm:col-span-1">
                <Label className="text-xs text-muted-foreground">x</Label>
                <CompactNumberInput value={xRange[0]} onChange={setXMin} ariaLabel="x min" />
                <span className="text-muted-foreground/60">,</span>
                <CompactNumberInput value={xRange[1]} onChange={setXMax} ariaLabel="x max" />
              </div>

              <div className="col-span-2 flex items-center gap-1 sm:col-span-1">
                <Label className="text-xs text-muted-foreground">y</Label>
                <CompactNumberInput value={yRange[0]} onChange={setYMin} ariaLabel="y min" />
                <span className="text-muted-foreground/60">,</span>
                <CompactNumberInput value={yRange[1]} onChange={setYMax} ariaLabel="y max" />
              </div>

              <div className="col-span-2 flex items-center gap-1 sm:col-span-2">
                <Switch
                  checked={zClipEnabled}
                  onCheckedChange={(checked) => {
                    setZClipEnabled(checked);
                    if (checked) {
                      setZClipRange([Number(activeZBounds[0].toFixed(2)), Number(activeZBounds[1].toFixed(2))]);
                    }
                  }}
                  className="h-4 w-7 scale-90"
                  aria-label="Z 范围裁剪"
                  id="toggle-z-clip"
                />
                <Label htmlFor="toggle-z-clip" className="shrink-0 cursor-pointer text-xs text-muted-foreground">
                  z 裁剪
                </Label>
                <CompactNumberInput
                  value={zClipEnabled ? zClipRange[0] : activeZBounds[0]}
                  onChange={setZMin}
                  ariaLabel="z min"
                />
                <span className="text-muted-foreground/60">,</span>
                <CompactNumberInput
                  value={zClipEnabled ? zClipRange[1] : activeZBounds[1]}
                  onChange={setZMax}
                  ariaLabel="z max"
                />
              </div>

              {/* Cross-section slice control (teaching demo) */}
              <div className="col-span-2 flex flex-wrap items-center gap-2 border-t border-border/60 pt-2 sm:col-span-3 lg:col-span-4">
                <Label className="shrink-0 text-xs text-muted-foreground">切面</Label>
                <ToggleGroup
                  type="single"
                  value={sliceAxis}
                  onValueChange={(v) => {
                    if (v === 'none' || v === 'x' || v === 'y' || v === 'z') {
                      setSliceAxis(v);
                      if (v === 'x') setSliceValue((xRange[0] + xRange[1]) / 2);
                      else if (v === 'y') setSliceValue((yRange[0] + yRange[1]) / 2);
                      else if (v === 'z') setSliceValue((activeZBounds[0] + activeZBounds[1]) / 2);
                    }
                  }}
                  className="h-6"
                  size="sm"
                >
                  <ToggleGroupItem value="none" className="h-6 px-2 text-xs">关</ToggleGroupItem>
                  <ToggleGroupItem value="x" className="h-6 px-2 text-xs">x</ToggleGroupItem>
                  <ToggleGroupItem value="y" className="h-6 px-2 text-xs">y</ToggleGroupItem>
                  <ToggleGroupItem value="z" className="h-6 px-2 text-xs">z</ToggleGroupItem>
                </ToggleGroup>
                {sliceAxis !== 'none' && (
                  <div className="flex min-w-[160px] flex-1 items-center gap-2">
                    <Slider
                      value={[Math.max(sliceRange[0], Math.min(sliceRange[1], sliceValue))]}
                      min={sliceRange[0]}
                      max={sliceRange[1]}
                      step={Math.max(0.01, (sliceRange[1] - sliceRange[0]) / 200)}
                      onValueChange={(v) => setSliceValue(v[0])}
                      className="h-1.5 flex-1"
                      aria-label="切面位置"
                    />
                    <span className="w-16 shrink-0 text-right font-mono text-xs tabular-nums text-foreground/80">
                      {sliceAxis} = {sliceValue.toFixed(2)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Examples + Surface chips on a single compact strip */}
          <div className="flex flex-wrap items-center gap-1.5">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex shrink-0 items-center gap-1 rounded-md border border-border/60 bg-background/40 px-2 py-0.5 text-2xs text-foreground/80 transition-theme hover:border-primary/60"
                  aria-label={t('plot3dOpenExamplesAria')}
                >
                  <Sparkles className="h-3 w-3" />
                  {t('plot3dExamples')}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56">
                {EXAMPLE_GROUPS.map((group, gi) => (
                  <div key={group.titleKey}>
                    {gi > 0 && <DropdownMenuSeparator />}
                    <DropdownMenuLabel className="text-2xs uppercase tracking-wide text-muted-foreground">
                      {t(group.titleKey)}
                    </DropdownMenuLabel>
                    {group.items.map((ex) => (
                      <DropdownMenuItem
                        key={ex.expr}
                        onClick={() => handleAddExample(ex.expr)}
                        className="cursor-pointer font-mono text-xs"
                      >
                        <div className="flex flex-col gap-0.5">
                          <span>{ex.label}</span>
                          <span className="text-2xs text-muted-foreground">{t(ex.hintKey)}</span>
                        </div>
                      </DropdownMenuItem>
                    ))}
                  </div>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {surface3dPlots.map((p, i) => (
              <div
                key={p.id}
                className="group flex items-center gap-1.5 rounded-md border border-border/60 bg-background/40 px-1.5 py-0.5 transition-theme hover:border-border"
              >
                <span
                  className="inline-block h-2 w-2 shrink-0 rounded-full"
                  style={{
                    backgroundColor: p.color || PLOT_COLORS[i % PLOT_COLORS.length],
                  }}
                />
                <span className="max-w-[180px] truncate font-mono text-xs text-foreground/90">
                  {p.expression}
                </span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => togglePlotVisibility(p.id)}
                      className="text-muted-foreground transition-theme hover:text-foreground"
                      aria-label={p.visible ? t('plot3dHide') : t('plot3dShow')}
                    >
                      {p.visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    {p.visible ? t('plot3dHideSurface') : t('plot3dShowSurface')}
                  </TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => removePlot(p.id)}
                      className="text-muted-foreground transition-theme hover:text-rose-400"
                      aria-label={t('plot3dRemoveAria')}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{t('plot3dRemoveSurface')}</TooltipContent>
                </Tooltip>
              </div>
            ))}
          </div>
        </div>

        {/* ---------- 3D Canvas (or empty state) ---------- */}
        {/* min-h-[200px]: guarantee the WebGL canvas never collapses to a
            zero-height container when the controls panel crowds the flex
            column — a 0-size container prevents renderer init. */}
        <div
          ref={canvasWrapperRef}
          className="plot-canvas-wrapper relative min-h-[200px] flex-1"
          style={{
            background:
              theme === 'dark'
                ? 'radial-gradient(circle at 50% 50%, #34343a 0%, #2a2a2e 100%)'
                : 'radial-gradient(circle at 50% 50%, #ffffff 0%, #f4f4f5 100%)',
          }}
        >
          {surfaces.length === 0 ? (
            /* If every visible surface failed to sample, show the concrete
               errors instead of the generic empty state — otherwise the
               user sees a blank canvas with no clue why (root cause 1/2). */
            surfaceErrors.length > 0 ? (
              <SurfaceErrorState errors={surfaceErrors} />
            ) : (
              <EmptyState3D />
            )
          ) : expandOpen ? (
            /* Avoid double WebGL context while the expand dialog is open. */
            <div className="h-full w-full" />
          ) : (
            <Plot3DScene
              surfaces={surfaces}
              theme={theme}
              showAxes={showAxes}
              showGrid={showGrid}
              wireframe={wireframe}
              autoRotate={autoRotate}
              colorMode={colorMode}
              upAxis={upAxis}
              resetSignal={resetSignal}
              showMeshLines={showMeshLines}
              showBox={showBox}
              zBounds={zClipEnabled ? zClipRange : null}
              sliceAxis={sliceAxis}
              sliceValue={sliceValue}
              cameraPreset={cameraPreset}
              captureRef={captureRef}
            />
          )}

          {/* Expand button (top-right) */}
          {surfaces.length > 0 && (
            <button
              onClick={() => setExpandOpen(true)}
              className="absolute right-2 top-2 z-20 flex items-center gap-1.5 rounded-md border border-border/60 bg-background/80 px-2.5 py-1.5 text-xs text-primary backdrop-blur-sm transition-colors hover:bg-primary/10 hover:border-primary/40"
              aria-label={t('plot3dZoomInAria')}
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t('plot3dZoomIn')}</span>
            </button>
          )}

          {/* Error overlay (top-left) — some surfaces rendered but at least
              one failed (compile error, invalid range, or 0 triangles).
              Shown inline rather than as a toast so it persists while the
              broken surface stays in the list. Hidden while the expand
              dialog is open to avoid duplicating it there. */}
          {surfaces.length > 0 && surfaceErrors.length > 0 && !expandOpen && (
            <SurfaceErrorOverlay errors={surfaceErrors} />
          )}

          {/* 底部统一状态与视角栏（不再重叠挤压） */}
          {surfaces.length > 0 && !expandOpen && (
            <div className="pointer-events-none absolute inset-x-2 bottom-2 z-20 flex flex-wrap items-center justify-between gap-2">
              {/* 左侧：高度色标（或简洁提示） */}
              {colorMode === 'height' && activeZBounds[1] - activeZBounds[0] > 1e-12 ? (
                <div className="pointer-events-auto flex items-center gap-2 rounded-md border border-border/60 bg-background/80 px-2 py-1 backdrop-blur-sm">
                  <span className="font-mono text-2xs tabular-nums text-foreground/70">
                    {activeZBounds[0].toFixed(2)}
                  </span>
                  <span
                    className="h-1.5 w-20 rounded-full ring-1 ring-inset ring-black/20"
                    style={{ background: heightColorGradient() }}
                    aria-hidden
                  />
                  <span className="font-mono text-2xs tabular-nums text-foreground/70">
                    {activeZBounds[1].toFixed(2)}
                  </span>
                  <span className="text-2xs text-muted-foreground">z</span>
                </div>
              ) : (
                <div className="hidden select-none rounded-md border border-border/60 bg-background/70 px-2 py-1 text-2xs text-foreground/70 backdrop-blur-sm sm:flex sm:items-center sm:gap-1">
                  <Settings2 className="h-2.5 w-2.5" />
                  {t('plot3dControlsHint')}
                </div>
              )}

              {/* 右侧：视角预设 + 网格线 + 切面快捷切换 */}
              <div className="pointer-events-auto flex items-center gap-0.5 rounded-md border border-border/60 bg-background/85 p-0.5 backdrop-blur-sm">
                {([
                  ['iso', 'plot3dViewIso'],
                  ['top', 'plot3dViewTop'],
                  ['front', 'plot3dViewFront'],
                  ['side', 'plot3dViewSide'],
                ] as const).map(([preset, key]) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setCameraPreset(preset);
                      setResetSignal((v) => v + 1);
                    }}
                    className={cn(
                      'rounded px-1.5 py-0.5 text-2xs transition-colors',
                      cameraPreset === preset
                        ? 'bg-primary/15 text-primary'
                        : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                    )}
                  >
                    {t(key)}
                  </button>
                ))}
                <span className="mx-0.5 h-3 w-px bg-border/60" aria-hidden />
                <button
                  type="button"
                  onClick={() => setShowMeshLines((v) => !v)}
                  className={cn(
                    'rounded px-1.5 py-0.5 text-2xs transition-colors',
                    showMeshLines
                      ? 'bg-primary/15 text-primary'
                      : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                  )}
                  aria-pressed={showMeshLines}
                >
                  {t('plot3dMeshLines')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (sliceAxis === 'none') {
                      setSliceAxis('z');
                      setSliceValue((activeZBounds[0] + activeZBounds[1]) / 2);
                      setShowControls(true);
                    } else {
                      setSliceAxis('none');
                    }
                  }}
                  className={cn(
                    'rounded px-1.5 py-0.5 text-2xs transition-colors',
                    sliceAxis !== 'none'
                      ? 'bg-primary/15 text-primary'
                      : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                  )}
                  aria-pressed={sliceAxis !== 'none'}
                >
                  切面
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ---------- Expand dialog (full-screen 3D) ----------
          Rendered via Portal to <body> so that ancestor `transform`
          (from framer-motion) and `overflow-hidden` don't trap the
          `fixed inset-0` dialog inside the preview panel area. */}
      {expandOpen && typeof document !== 'undefined' && createPortal(
        (
          <div
            className="fixed inset-0 z-[200] flex flex-col bg-background/95 backdrop-blur-md"
            role="dialog"
            aria-modal="true"
            aria-label={t('plot3dExpandAria')}
          >
            <div className="flex items-center justify-between border-b border-border/60 bg-background/80 px-4 py-2.5 backdrop-blur">
              <div className="flex items-center gap-3">
                <h2 className="text-sm font-semibold text-foreground">{t('plot3dExpandTitle')}</h2>
                <span className="text-xs text-muted-foreground">
                  {tf('plot3dExpandSubtitle', { n: surfaces.length })}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={handleResetCamera}
                  className="grid place-items-center size-8 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  aria-label={t('plot3dResetCameraAria')}
                >
                  <RotateCcw className="size-4" />
                </button>
                <button
                  onClick={exportPNG}
                  className="flex items-center gap-1.5 h-8 px-2.5 rounded-md text-xs text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                >
                  <Box className="size-3.5" />
                  <span className="hidden sm:inline">{t('plot3dExportPng')}</span>
                </button>
                <div className="mx-1 h-5 w-px bg-border/60" />
                <button
                  onClick={() => setExpandOpen(false)}
                  className="grid place-items-center size-8 rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
                  aria-label={t('plot3dCloseAria')}
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>
            <div
              className="relative flex-1 min-h-0"
              style={{
                background:
                  theme === 'dark'
                    ? 'radial-gradient(circle at 50% 50%, #34343a 0%, #2a2a2e 100%)'
                    : 'radial-gradient(circle at 50% 50%, #ffffff 0%, #f4f4f5 100%)',
              }}
            >
              <Plot3DScene
                surfaces={surfaces}
                theme={theme}
                showAxes={showAxes}
                showGrid={showGrid}
                wireframe={wireframe}
                autoRotate={autoRotate}
                colorMode={colorMode}
                upAxis={upAxis}
                resetSignal={resetSignal}
                showMeshLines={showMeshLines}
                showBox={showBox}
                zBounds={zClipEnabled ? zClipRange : null}
                sliceAxis={sliceAxis}
                sliceValue={sliceValue}
                cameraPreset={cameraPreset}
                captureRef={captureRef}
              />
            </div>
          </div>
        ),
        document.body,
      )}
    </TooltipProvider>
  );
}

/* ------------------------------------------------------------------ */
/*  Sub-components                                                    */
/* ------------------------------------------------------------------ */

function ToggleRow({
  label,
  checked,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Switch
        checked={checked}
        onCheckedChange={onCheckedChange}
        className="h-4 w-7 scale-90"
        aria-label={label}
        id={`toggle-${label}`}
      />
      <Label
        htmlFor={`toggle-${label}`}
        className="cursor-pointer text-xs text-muted-foreground"
      >
        {label}
      </Label>
    </div>
  );
}

function CompactNumberInput({
  value,
  onChange,
  ariaLabel,
}: {
  value: number;
  onChange: (v: number) => void;
  ariaLabel: string;
}) {
  return (
    <Input
      type="number"
      step="any"
      aria-label={ariaLabel}
      value={Number.isFinite(value) ? Number(value.toFixed(2)) : 0}
      onChange={(e) => {
        const v = parseFloat(e.target.value);
        if (Number.isFinite(v)) onChange(v);
      }}
      className="h-6 w-14 rounded border-border/60 bg-background/40 px-1.5 font-mono text-xs tabular-nums"
    />
  );
}

/* ------------------------------------------------------------------ */
/*  Surface sampling errors                                           */
/* ------------------------------------------------------------------ */

interface SurfaceError {
  plotId: string;
  expression: string;
  message: string;
}

/**
 * Full-canvas replacement shown when every visible surface failed to
 * sample (so there is nothing to render). Lists each broken expression
 * with its concrete error message instead of a blank canvas.
 */
function SurfaceErrorState({ errors }: { errors: SurfaceError[] }) {
  const t = useT();
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="flex items-center gap-2 text-rose-500">
        <AlertTriangle className="h-5 w-5" />
        <span className="text-sm font-medium">{t('plot3dSampleFailed')}</span>
      </div>
      <div className="flex w-full max-w-md flex-col gap-1.5">
        {errors.map((e) => (
          <div
            key={e.plotId}
            className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-left"
          >
            <div className="truncate font-mono text-xs text-rose-600 dark:text-rose-400">
              {e.expression}
            </div>
            <div className="mt-0.5 break-words text-xs text-foreground/70">
              {e.message}
            </div>
          </div>
        ))}
      </div>
      <p className="max-w-xs text-xs text-muted-foreground">
        {t('plot3dSampleFailedHint')}
      </p>
    </div>
  );
}

/**
 * Compact overlay shown when at least one surface failed but others are
 * still rendering. Pinned to the top-left so it doesn't collide with the
 * expand button (top-right).
 */
function SurfaceErrorOverlay({ errors }: { errors: SurfaceError[] }) {
  const t = useT();
  return (
    <div className="absolute left-2 top-2 z-20 flex max-w-xs flex-col gap-1 rounded-md border border-rose-500/50 bg-background/90 p-1.5 text-left shadow-lg backdrop-blur-sm">
      <div className="flex items-center gap-1.5 text-xs font-medium text-rose-500">
        <AlertTriangle className="h-3 w-3" />
        <span>{tf('plot3dSurfacesFailed', { n: errors.length })}</span>
      </div>
      {errors.map((e) => (
        <div key={e.plotId} className="min-w-0">
          <div className="truncate font-mono text-2xs text-rose-600 dark:text-rose-400">
            {e.expression}
          </div>
          <div className="break-words text-2xs text-foreground/70">
            {e.message}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Empty state — animated wireframe cube                             */
/* ------------------------------------------------------------------ */

function EmptyState3D() {
  const t = useT();
  return (
    <div className="grid-bg absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
      {/* 静态线框立方体：放在那儿就好，不转也不飘（常驻动画只会显得吵） */}
      <div
        className="relative h-32 w-32"
        style={{ perspective: '600px' }}
        aria-hidden
      >
        <div
          className="absolute inset-0"
          style={{
            transformStyle: 'preserve-3d',
            transform: 'rotateX(-20deg) rotateY(30deg)',
          }}
        >
          {/* Cube faces as borders */}
          <CubeFace position="front" />
          <CubeFace position="back" />
          <CubeFace position="left" />
          <CubeFace position="right" />
          <CubeFace position="top" />
          <CubeFace position="bottom" />
        </div>
      </div>

      <div className="flex flex-col items-center gap-1.5">
        <p className="text-sm font-medium text-foreground/90">
          {t('plot3dWorkspaceTitle')}
        </p>
        <p className="max-w-xs text-xs text-muted-foreground">
          {t('plot3dWorkspaceHintPre')}{' '}
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-2xs">z = f(x, y)</code>{' '}
          {t('plot3dWorkspaceHintPost')}
        </p>
        <p className="mt-1 max-w-xs text-xs text-muted-foreground/80">
          {t('plot3dWorkspaceSupported')}
        </p>
      </div>
    </div>
  );
}

interface CubeFaceProps {
  position: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
}

function CubeFace({ position }: CubeFaceProps) {
  // 50% size cube centered on parent
  const transform: Record<CubeFaceProps['position'], string> = {
    front: 'translateZ(64px)',
    back: 'rotateY(180deg) translateZ(64px)',
    left: 'rotateY(-90deg) translateZ(64px)',
    right: 'rotateY(90deg) translateZ(64px)',
    top: 'rotateX(90deg) translateZ(64px)',
    bottom: 'rotateX(-90deg) translateZ(64px)',
  };
  return (
    <div
      className="absolute inset-0 rounded-sm border"
      style={{
        transform: transform[position],
        borderColor: 'var(--primary, #2dd4bf80)',
        backgroundColor: 'var(--primary-bg-soft, rgba(45, 212, 191, 0.05))',
        boxShadow: '0 0 12px var(--primary-shadow, rgba(45, 212, 191, 0.15)) inset',
      }}
    />
  );
}
