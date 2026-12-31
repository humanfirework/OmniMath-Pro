'use client';

/**
 * OmniMath Pro — Whiteboard Canvas
 *
 * Full-screen SVG sketch surface with:
 *   - Pen / eraser tools
 *   - Color picker (preset palette)
 *   - Stroke width selector
 *   - Pressure-like width (based on pointer velocity)
 *   - Basic shape recognition (circle / rectangle / triangle / line)
 *   - Undo / redo / clear / export PNG
 *   - Background switching (dot grid / line grid / blank / ruled)
 *
 * Robustness notes:
 *   - Strokes are persisted to localStorage so they survive viewMode switches.
 *   - Pointer capture is wrapped in try/catch (some browsers throw on invalid id).
 *   - Math.min/max over points uses reduce (not spread) to avoid stack overflow.
 *   - Undo/redo never mutates state inside a setState updater (avoids StrictMode double-invoke).
 *   - Export uses try/finally to guarantee URL.revokeObjectURL even on drawImage failure.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBoardStore } from '@/lib/store/boardStore';
import { legacyToObjects, objectToLegacy } from '@/lib/board/adapter';
import { hitTest, translateObject } from '@/lib/board/hitTest';
import { motion } from 'framer-motion';
import { InkCanvas, type InkCanvasHandle } from './InkCanvas';
import { PenDock } from './PenDock';
import { useCoarsePointer } from '@/hooks/use-coarse-pointer';
import { PEN_COLORS, PEN_ERASER_SIZES, PEN_WIDTHS } from '@/lib/ink/presets';
import type { InkStroke, InkView } from '@/lib/ink/types';
import { fitBestCurve, pixelsToMathPoints, type CurveFitResult } from '@/lib/whiteboard/curveFit';
import { useFileSystemStore } from '@/lib/store/fileSystemStore';
import { useStudioStore } from '@/lib/store/studioStore';
import {
  Pencil,
  Eraser,
  Undo2,
  Redo2,
  Trash2,
  Download,
  PencilRuler,
  Shapes,
  Wand2,
  X,
  Grid3x3,
  Minus,
  CircleDot,
  Square,
  Grid2x2,
  Triangle,
  Circle,
  Crosshair,
  ZoomIn,
  ZoomOut,
  Maximize2,
  MousePointer2,
  Lasso,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { t, useLocale } from '@/lib/i18n';

type Tool = 'pen' | 'eraser' | 'select' | 'lasso';
type Background = 'dot' | 'grid' | 'ruled' | 'blank';
type ShapeId = 'line' | 'rect' | 'triangle' | 'circle' | 'axes';

interface Point {
  x: number;
  y: number;
  t?: number;
  /** 该点处的笔迹宽度（由书写速度推导的压感），自由笔迹按逐点宽度渲染。 */
  w?: number;
}

interface Stroke {
  id: string;
  points: Point[];
  color: string;
  width: number;
  /** 笔迹只有这两种；`select` 是工具，不是笔迹属性。 */
  style: 'pen' | 'eraser';
  recognized?: 'circle' | 'rectangle' | 'triangle' | 'line' | null;
  /** 像素画笔画：每个 point 是一个被吸附到网格的像素格（渲染为实心方块）。 */
  pixel?: boolean;
  /** 图形工具笔画：用起始点/结束点渲染直线/矩形/三角/圆/坐标轴。 */
  shape?: ShapeId;
}

/** 像素画网格单元尺寸（px）。 */
const PIXEL_CELL = 28;

const STORAGE_KEY = 'omnimath-whiteboard-v1';

const BACKGROUNDS: { id: Background; icon: typeof Grid3x3; label: string }[] = [
  { id: 'dot', icon: CircleDot, label: '点阵' },
  { id: 'grid', icon: Grid3x3, label: '方格' },
  { id: 'ruled', icon: Minus, label: '横线' },
  { id: 'blank', icon: Square, label: '空白' },
];

const SHAPES: { id: ShapeId; icon: typeof Minus; label: string }[] = [
  { id: 'line', icon: Minus, label: '直线' },
  { id: 'rect', icon: Square, label: '矩形' },
  { id: 'triangle', icon: Triangle, label: '三角' },
  { id: 'circle', icon: Circle, label: '圆' },
  { id: 'axes', icon: Crosshair, label: '坐标' },
];

/** 生成唯一笔画 id。 */
function makeId(): string {
  return `s-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * 简化版 Bresenham 直线插值：返回 (x0,y0) 到 (x1,y1) 之间覆盖的整数格坐标。
 * 用于像素画快速拖动时补全中间遗漏的格子，避免「断触」产生断格。
 */
function bresenhamCells(x0: number, y0: number, x1: number, y1: number): { x: number; y: number }[] {
  const cells: { x: number; y: number }[] = [];
  let x = x0;
  let y = y0;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  // 限制最大步数，防止异常输入导致死循环。
  const maxSteps = (dx + dy + 2) * 2;
  let steps = 0;
  for (;;) {
    cells.push({ x, y });
    if (x === x1 && y === y1) break;
    if (++steps > maxSteps) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
  }
  return cells;
}

/** Reduce-based min/max — safe for very large arrays (no stack overflow). */
function minMax(values: number[]): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
}

/**
 * 判断一点是否落在橡皮「扫过区域」半径 r 内。
 * 同时检查橡皮的每个点以及相邻点之间的线段（橡皮移动快、事件稀疏时，
 * 相邻橡皮点之间可能隔很远，若只查点会漏掉中间细线，导致「擦不干净」）。
 */
function pointHit(p: Point, eraser: Stroke, r: number): boolean {
  const pts = eraser.points;
  for (let i = 0; i < pts.length; i++) {
    if (Math.hypot(pts[i].x - p.x, pts[i].y - p.y) <= r) return true;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    if (pointToSegmentDist(p, pts[i], pts[i + 1]) <= r) return true;
  }
  return false;
}

/**
 * 应用橡皮效果：
 *  - 像素画笔画 → 擦除被橡皮覆盖的像素格。
 *  - 已识别/图形（rect/circle/triangle 等整体线条）→ 整体擦除（防止拆散标准形）。
 *  - 自由笔迹 → 沿橡皮路径切断，实现「部分擦除」。
 *
 * 返回 { next, changed }：changed 表示是否真的删除了内容。
 * 早期实现仅靠「笔画数量是否变化」判断，导致只擦掉笔画末端时
 * （仍为一段、数量不变）不提交，出现「擦不掉」的 bug，现改为按点数比较。
 */
function applyEraser(strokes: Stroke[], eraser: Stroke): { next: Stroke[]; changed: boolean } {
  const r = eraser.width / 2;
  const result: Stroke[] = [];
  let changed = false;
  for (const s of strokes) {
    if (s.style === 'eraser' || s.points.length === 0) continue;
    // 像素画：移除被覆盖的格子。
    if (s.pixel) {
      const kept = s.points.filter((p) => !pointHit({ x: p.x + PIXEL_CELL / 2, y: p.y + PIXEL_CELL / 2 }, eraser, r));
      if (kept.length !== s.points.length) changed = true;
      if (kept.length) result.push({ ...s, points: kept });
      continue;
    }
    // 标准形 / 图形工具：整体擦除。
    if (s.recognized || s.shape) {
      if (s.points.some((p) => pointHit(p, eraser, r))) {
        changed = true;
      } else {
        result.push(s);
      }
      continue;
    }
    // 自由笔迹：切断成若干不相交片段。
    const pts = s.points;
    const segments: Point[][] = [];
    let seg: Point[] = [];
    let removed = 0;
    for (const p of pts) {
      if (pointHit(p, eraser, r)) {
        removed++;
        if (seg.length) {
          segments.push(seg);
          seg = [];
        }
      } else {
        seg.push(p);
      }
    }
    if (seg.length) segments.push(seg);
    if (removed > 0) changed = true;
    for (const pseg of segments) {
      if (pseg.length === 0) continue;
      result.push({ ...s, id: makeId(), points: pseg });
    }
  }
  return { next: result, changed };
}

/** Heuristic shape recognition. */
function recognizeShape(points: Point[]): Stroke['recognized'] {
  if (points.length < 4) {
    return points.length === 2 ? 'line' : null;
  }
  const [x0, x1] = minMax(points.map((p) => p.x));
  const [y0, y1] = minMax(points.map((p) => p.y));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 4 && h < 4) return null;

  const start = points[0];
  const end = points[points.length - 1];
  // 闭合判定：同时用「首尾距离 / 外接框对角」与「首尾距离 / 总周长」两个比例，
  // 任一满足即视为闭合。原先只用 closingDist < max(w,h)*0.25，对手抖画的圆
  // 过严，导致"画圆识别成线"。放宽后圆/椭圆/闭合多边形都能被正确识别。
  const diag = Math.hypot(w, h) || 1;
  const scale = Math.max(w, h) || 1;
  const closingDist = Math.hypot(end.x - start.x, end.y - start.y);
  let perimeter = 0;
  for (let i = 1; i < points.length; i++) {
    perimeter += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  const isClosed =
    closingDist < scale * 0.45 ||
    (perimeter > 0 && closingDist / perimeter < 0.12) ||
    closingDist < diag * 0.3;
  if (!isClosed) {
    return 'line';
  }

  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const rx = w / 2;
  const ry = h / 2;
  if (rx < 2 || ry < 2) return 'line';

  // 离心率（椭圆接近圆则判圆）：ecc = |rx - ry| / max(rx, ry)。
  const ecc = Math.abs(rx - ry) / Math.max(rx, ry, 1e-6);

  let rectErr = 0;
  let circErr = 0;
  let triErr = 0;
  for (const p of points) {
    const dx = Math.max(x0 - p.x, 0, p.x - x1);
    const dy = Math.max(y0 - p.y, 0, p.y - y1);
    rectErr += Math.hypot(dx, dy);
    const nx = (p.x - cx) / rx;
    const ny = (p.y - cy) / ry;
    circErr += Math.abs(Math.hypot(nx, ny) - 1);
    // Triangle fit: distance to the triangle (cx,y0)-(x1,y1)-(x0,y1)
    triErr += pointToTriangleDist(p, { x: cx, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 });
  }
  rectErr /= points.length;
  circErr /= points.length;
  triErr /= points.length;

  // 圆：误差最小 + 离心率不高（椭圆也倾向判圆，避免手画不圆被误判为线/矩形）。
  if (circErr < rectErr && circErr < triErr && circErr < 0.22 && ecc < 0.55) return 'circle';
  if (rectErr < circErr && rectErr < triErr && rectErr < 12) return 'rectangle';
  if (triErr < circErr && triErr < rectErr && triErr < 14) return 'triangle';
  return null;
}

function pointToTriangleDist(p: Point, a: Point, b: Point, c: Point): number {
  // minimum distance from p to any of the 3 edges
  const d1 = pointToSegmentDist(p, a, b);
  const d2 = pointToSegmentDist(p, b, c);
  const d3 = pointToSegmentDist(p, c, a);
  return Math.min(d1, d2, d3);
}

function pointToSegmentDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function WhiteboardCanvas() {
  useLocale();
  const coarse = useCoarsePointer();
  // 数据源换成 boardStore（唯一真源）。
  // 渲染层仍然吃旧的 Stroke（通过 adapter 投影），所以像素级行为不变；
  // 但「板子上有什么」现在对其它模块可见，撤销栈也不再是整包快照数组。
  const hydrate = useBoardStore((s) => s.hydrate);
  const docObjects = useBoardStore((s) => s.doc.objects);
  const docBackground = useBoardStore((s) => s.doc.background);
  const setDocBackground = useBoardStore((s) => s.setBackground);
  const replaceAllObjects = useBoardStore((s) => s.replaceAll);
  const undoStep = useBoardStore((s) => s.undoStep);
  const redoStep = useBoardStore((s) => s.redoStep);
  const undoCount = useBoardStore((s) => s.undo.length);
  const redoCount = useBoardStore((s) => s.redo.length);
  const skippedOnLoad = useBoardStore((s) => s.skippedOnLoad);
  const persistError = useBoardStore((s) => s.persistError);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // 键盘：Delete 删选中、Ctrl/Cmd+Z 撤销、Ctrl+Shift+Z 重做。
  // 白板此前完全没有快捷键 —— 画错了只能去点工具栏按钮。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing =
        el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
      if (typing) return;
      const st = useBoardStore.getState();
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (st.selection.length === 0) return;
        e.preventDefault();
        st.removeObjects(st.selection);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.redoStep();
        else st.undoStep();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const selectionIds = useBoardStore((s) => s.selection);
  const setSelection = useBoardStore((s) => s.setSelection);

  // 对象不可变：用 WeakMap 缓存旧渲染视图，避免每次 doc 变化都重建全部包装对象。
  // 引擎据此按引用判断「哪条笔画真的变了」，只重建变化的那一条 Path2D。
  const legacyCache = useRef(new WeakMap<object, Stroke>());
  const strokes = useMemo(() => {
    const out: Stroke[] = [];
    for (const obj of docObjects) {
      if (obj.hidden) continue;
      let legacy = legacyCache.current.get(obj);
      if (!legacy) {
        const projected = objectToLegacy(obj);
        if (!projected) continue;
        legacy = projected as Stroke;
        legacyCache.current.set(obj, legacy);
      }
      out.push(legacy);
    }
    return out;
  }, [docObjects]);

  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState<string>(PEN_COLORS[0]);
  const [width, setWidth] = useState<number>(PEN_WIDTHS[1]);
  const [recognize, setRecognize] = useState<boolean>(false);
  // 像素画模式：开启后把笔迹吸附到固定网格，绘制像素点。
  const [pixelMode, setPixelMode] = useState<boolean>(false);
  // 橡皮擦尺寸（直径），独立于笔宽，可调。
  const [eraserSize, setEraserSize] = useState<number>(PEN_ERASER_SIZES[1]);
  // 图形工具：直线/矩形/三角/圆/坐标轴（null 表示自由绘制）。
  const [shapeTool, setShapeTool] = useState<ShapeId | null>(null);
  // 背景现在存在 doc 里（跟着板子走），这里只是起个别名，调用点不用改。
  const background = docBackground;
  const setBackground = setDocBackground;
  // 智能拟合结果卡片：手绘曲线 → 多项式函数 → 一键送到 2D 绘图
  const [fitResult, setFitResult] = useState<(CurveFitResult & { strokeId: string }) | null>(null);
  const [fitHint, setFitHint] = useState<string | null>(null);

  const inkRef = useRef<InkCanvasHandle>(null);
  const strokesRef = useRef(strokes); // mirror for use in callbacks without re-creating them
  strokesRef.current = strokes;
  // 视口镜像：真正权威的视口在 InkEngine 里；这里只用于工具栏显示百分比。
  const [view, setView] = useState<InkView>({ k: 1, x: 0, y: 0 });

  // 落盘交给 boardStore（300ms 合并写入 + 配额失败可见），组件不再自己写 localStorage。

  /**
   * 提交一次「动作」：把新的对象表写进 store —— 撤销由 store 记一条 patch。
   * 所有会改变板面内容的操作（绘制完成 / 擦除结算 / 清空）都经由它。
   */
  const commitStrokes = useCallback(
    (next: Stroke[]) => {
      replaceAllObjects(legacyToObjects(next));
    },
    [replaceAllObjects],
  );

  /** 引擎回调：一笔画完。返回是否已提交。 */
  const handleStrokeEnd = useCallback(
    (stroke: InkStroke): boolean => {
      // 新笔画产生后，上一次的拟合结果/提示已过期
      setFitResult(null);
      setFitHint(null);
      // 图形工具：起点与终点过于接近视为误触，忽略。
      if (stroke.shape) {
        const a = stroke.points[0];
        const b = stroke.points[stroke.points.length - 1];
        if (stroke.points.length < 2 || Math.hypot(b.x - a.x, b.y - a.y) <= 2) return false;
        commitStrokes([...strokesRef.current, { ...stroke, points: [...stroke.points] }]);
        return true;
      }
      if (recognize && stroke.points.length >= 2 && !stroke.pixel) {
        stroke.recognized = recognizeShape(stroke.points);
      }
      commitStrokes([...strokesRef.current, { ...stroke, points: [...stroke.points] }]);
      return true;
    },
    [recognize, commitStrokes],
  );

  /** 引擎回调：橡皮路径结算。返回是否真的删掉了内容。 */
  const handleEraseEnd = useCallback(
    (stroke: InkStroke): boolean => {
      const { next, changed } = applyEraser(strokesRef.current, stroke);
      if (!changed) return false;
      commitStrokes(next);
      return true;
    },
    [commitStrokes],
  );

  const handleSelect = useCallback(
    (ids: string[]) => {
      setSelection(ids);
    },
    [setSelection],
  );

  const handleMoveEnd = useCallback((dx: number, dy: number, ids: string[]) => {
    if ((dx === 0 && dy === 0) || ids.length === 0) return;
    const st = useBoardStore.getState();
    const sel = new Set(ids);
    st.replaceAll(
      st.doc.objects.map((o) => (sel.has(o.id) ? translateObject(o, dx, dy) : o)),
      '移动',
    );
  }, []);

  const handleViewChange = useCallback((next: InkView) => {
    setView(next);
  }, []);

  const handleHitTest = useCallback((point: { x: number; y: number }, k: number): string | null => {
    const st = useBoardStore.getState();
    return hitTest(st.doc.objects, point, 6, k)?.id ?? null;
  }, []);

  // 工具切换直接下发给引擎：不依赖 React effect 的时序，
  // 点完工具立刻落笔也不会用成上一个工具。
  const selectTool = useCallback((next: Tool) => {
    setShapeTool(null);
    setTool(next);
    inkRef.current?.setStyle({ tool: next, shapeTool: null });
  }, []);

  const selectShape = useCallback((next: ShapeId | null) => {
    setShapeTool(next);
    setTool('pen');
    inkRef.current?.setStyle({ tool: 'pen', shapeTool: next });
  }, []);

  // 快照式撤销：从撤销栈顶恢复，同时把当前状态压入重做栈（不嵌套 setState）。
  const handleUndo = useCallback(() => {
    undoStep();
  }, [undoStep]);

  const handleRedo = useCallback(() => {
    redoStep();
  }, [redoStep]);

  const handleClear = useCallback(() => {
    if (strokesRef.current.length === 0) return;
    setFitResult(null);
    setFitHint(null);
    commitStrokes([]);
  }, [commitStrokes]);

  const zoomAt = useCallback((factor: number, clientX?: number, clientY?: number) => {
    inkRef.current?.zoomAt(factor, clientX, clientY);
  }, []);

  const handleZoomReset = useCallback(() => {
    setView({ k: 1, x: 0, y: 0 });
    inkRef.current?.setView({ k: 1, x: 0, y: 0 });
  }, []);

  const handleExport = useCallback(async () => {
    const blob = await inkRef.current?.exportPNG(2);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const dl = document.createElement('a');
    dl.href = url;
    dl.download = `omnimath-whiteboard-${Date.now()}.png`;
    dl.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  /** 智能拟合：把选中的（或最近一条）自由手绘曲线拟合成 y = f(x)。 */
  const handleSmartFit = useCallback(() => {
    const free = strokesRef.current.filter(
      (s) => s.style === 'pen' && !s.pixel && !s.shape && s.points.length >= 6,
    );
    const sel = new Set(selectionIds);
    const target = free.filter((s) => sel.has(s.id)).at(-1) ?? free.at(-1);
    if (!target) {
      setFitResult(null);
      setFitHint('先在画布上画一段从左到右的曲线（或选中一条笔迹），再点「智能拟合」。');
      return;
    }
    const mathPts = pixelsToMathPoints(target.points).filter(
      (p) => Number.isFinite(p.x) && Number.isFinite(p.y),
    );
    const fit = fitBestCurve(mathPts);
    if (!fit || fit.r2 < 0.8) {
      setFitResult(null);
      setFitHint('这条笔迹不太像函数曲线（竖线、圆圈或涂鸦）；画一段平滑曲线再试试。');
      return;
    }
    setFitHint(null);
    setFitResult({ ...fit, strokeId: target.id });
    setSelection([target.id]);
  }, [selectionIds, setSelection]);

  /** 把拟合结果作为 plot(...) 追加到当前草稿并切到 2D 绘图。 */
  const handleUseFit = useCallback(() => {
    if (!fitResult) return;
    const fs = useFileSystemStore.getState();
    const id = fs.activeFileId ?? fs.ensureDraft();
    const cur = fs.docs[id]?.text ?? '';
    const line = `plot(${fitResult.expression})`;
    const next = cur.trim() ? `${cur.replace(/\s+$/, '')}\n${line}` : line;
    fs.replaceDoc(id, next);
    if (typeof window !== 'undefined') {
      useStudioStore.getState().setTool('plot2d');
    }
    setFitResult(null);
  }, [fitResult]);

  const empty = strokes.length === 0;

  const toolBtn = useMemo(
    () => ({
      pen: tool === 'pen',
      eraser: tool === 'eraser',
    }),
    [tool],
  );

  return (
    <div className="flex flex-col h-full bg-background">
      {/* Toolbar */}
      <div
        className={cn(
          'shrink-0 flex items-center gap-1 px-3 py-2 border-b border-border/60 bg-card/40 backdrop-blur-sm',
          coarse ? 'flex-nowrap overflow-x-auto [&>*]:shrink-0' : 'flex-wrap',
        )}
      >
        <div className="flex items-center gap-1 mr-2">
          <PencilRuler className="size-4 text-primary mr-1" />
          <span className="text-sm font-medium text-foreground/80">
            {t('abWhiteboard')}
          </span>
          <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1 text-2xs font-semibold leading-4 text-amber-600 dark:text-amber-400">
            BETA
          </span>
        </div>
        <div className="w-px h-5 bg-border/60" />
        {/* Tool toggle */}
        <button
          type="button"
          onClick={() => selectTool('select')}
          className={cn(
            'grid place-items-center size-7 rounded-md transition-colors',
            tool === 'select'
              ? 'bg-primary/15 text-primary'
              : 'text-muted-foreground hover:text-foreground hover:bg-accent/60',
          )}
          aria-label="选择"
          title="选择 / 拖动（点中图形后可拖动，Delete 删除）"
        >
          <MousePointer2 className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => selectTool('lasso')}
          className={cn(
            'grid place-items-center size-7 rounded-md transition-colors',
            tool === 'lasso'
              ? 'bg-primary/15 text-foreground'
              : 'text-muted-foreground hover:text-foreground hover:bg-accent/60',
          )}
          aria-label="套圈"
          title="套圈选择（圈住多个对象后可一起拖动或删除）"
        >
          <Lasso className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => selectTool('pen')}
          className={cn(
            'grid place-items-center size-7 rounded-md transition-colors',
            toolBtn.pen && !shapeTool
              ? 'bg-primary/15 text-primary'
              : 'text-muted-foreground hover:text-foreground hover:bg-accent/60',
          )}
          aria-label="pen"
        >
          <Pencil className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => selectTool('eraser')}
          className={cn(
            'grid place-items-center size-7 rounded-md transition-colors',
            toolBtn.eraser && !shapeTool
              ? 'bg-primary/15 text-primary'
              : 'text-muted-foreground hover:text-foreground hover:bg-accent/60',
          )}
          aria-label="eraser"
        >
          <Eraser className="size-3.5" />
        </button>

        <div className="w-px h-5 bg-border/60" />

        {/* Shape tools */}
        <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-muted/40 border border-border/60">
          {SHAPES.map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => selectShape(shapeTool === id ? null : id)}
              className={cn(
                'grid place-items-center size-6 rounded transition-colors',
                shapeTool === id
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:text-foreground hover:bg-accent/60',
              )}
              aria-label={`shape ${label}`}
              title={label}
            >
              <Icon className="size-3.5" />
            </button>
          ))}
        </div>

        <div className="w-px h-5 bg-border/60" />

        {/* Pixel art mode toggle */}
        <button
          type="button"
          onClick={() => {
            const next = !pixelMode;
            setPixelMode(next);
            selectShape(null);
            selectTool('pen');
            inkRef.current?.setStyle({ pixelMode: next });
          }}
          className={cn(
            'inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs transition-colors',
            pixelMode
              ? 'bg-primary/15 text-primary'
              : 'text-muted-foreground hover:bg-accent/60',
          )}
          aria-label="pixel mode"
          title={t('abPixelMode')}
        >
          <Grid2x2 className="size-3.5" />
          {pixelMode ? '像素开' : '像素'}
        </button>

        <div className="w-px h-5 bg-border/60" />

        {/* Color picker */}
        <div className="flex items-center gap-1">
          {PEN_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => {
                setColor(c);
                inkRef.current?.setStyle({ color: c });
              }}
              className={cn(
                'size-5 rounded-full border transition-all',
                color === c
                  ? 'ring-2 ring-primary ring-offset-1 ring-offset-background border-transparent scale-110'
                  : 'border-border/60 hover:scale-110',
              )}
              style={{ backgroundColor: c }}
              aria-label={`color ${c}`}
            />
          ))}
        </div>

        <div className="w-px h-5 bg-border/60" />

        {/* Width / Eraser size */}
        {tool === 'eraser' && !shapeTool ? (
          <div className="flex items-center gap-1">
            {PEN_ERASER_SIZES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setEraserSize(s);
                  inkRef.current?.setStyle({ eraserSize: s });
                }}
                className={cn(
                  'grid place-items-center size-7 rounded-md transition-colors',
                  eraserSize === s
                    ? 'bg-primary/15 text-primary'
                    : 'text-muted-foreground hover:bg-accent/60',
                )}
                aria-label={`eraser size ${s}`}
                title={`${s}px`}
              >
                {/* 圆点直径封顶 18px，避免 48/80 号的圆点溢出 28px 按钮 */}
                <span
                  className="rounded-full bg-current"
                  style={{
                    width: Math.min(s * 0.5, 18),
                    height: Math.min(s * 0.5, 18),
                  }}
                />
              </button>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-1">
            {PEN_WIDTHS.map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => {
                  setWidth(w);
                  inkRef.current?.setStyle({ width: w });
                }}
                className={cn(
                  'grid place-items-center size-7 rounded-md transition-colors',
                  width === w
                    ? 'bg-primary/15 text-primary'
                    : 'text-muted-foreground hover:bg-accent/60',
                )}
                aria-label={`width ${w}`}
              >
                <span
                  className="rounded-full bg-current"
                  style={{ width: w + 1, height: w + 1 }}
                />
              </button>
            ))}
          </div>
        )}

        <div className="w-px h-5 bg-border/60" />

        {/* Shape recognition toggle */}
        <button
          type="button"
          onClick={() => setRecognize((r) => !r)}
          className={cn(
            'inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs transition-colors',
            recognize
              ? 'bg-primary/15 text-primary'
              : 'text-muted-foreground hover:bg-accent/60',
          )}
          aria-label="shape recognition"
        >
          <Shapes className="size-3.5" />
          {recognize ? '识别开' : '识别关'}
        </button>

        {/* 智能拟合：手绘曲线 → 函数表达式 → 送到 2D 绘图 */}
        <button
          type="button"
          onClick={handleSmartFit}
          disabled={empty}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs border border-primary/25 bg-primary/10 hover:bg-primary/15 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          style={{ color: 'var(--primary)' }}
          aria-label="智能拟合"
          title="把手绘曲线拟合成 y = f(x)，并可一键画到 2D 坐标系"
        >
          <Wand2 className="size-3.5" />
          智能拟合
        </button>

        <div className="w-px h-5 bg-border/60" />

        {/* Background switcher */}
        <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-muted/40 border border-border/60">
          {BACKGROUNDS.map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setBackground(id);
                inkRef.current?.setStyle({ background: id });
              }}
              className={cn(
                'grid place-items-center size-6 rounded transition-colors',
                background === id
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:text-foreground hover:bg-accent/60',
              )}
              aria-label={`background ${label}`}
              title={label}
            >
              <Icon className="size-3.5" />
            </button>
          ))}
        </div>

        <div className="flex-1" />

        {/* Zoom controls */}
        <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-muted/40 border border-border/60">
          <button
            type="button"
            onClick={() => zoomAt(1 / 1.2)}
            className="grid place-items-center size-6 rounded text-muted-foreground hover:text-foreground hover:bg-accent/60"
            aria-label="zoom out"
            title={`缩小 (当前 ${Math.round(view.k * 100)}%)`}
          >
            <ZoomOut className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={handleZoomReset}
            className="min-w-11 h-6 px-1 rounded text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent/60 tabular-nums"
            aria-label="reset zoom"
            title="重置缩放 (100%)"
          >
            {Math.round(view.k * 100)}%
          </button>
          <button
            type="button"
            onClick={() => zoomAt(1.2)}
            className="grid place-items-center size-6 rounded text-muted-foreground hover:text-foreground hover:bg-accent/60"
            aria-label="zoom in"
            title="放大"
          >
            <ZoomIn className="size-3.5" />
          </button>
        </div>

        {/* Actions */}
        <button
          type="button"
          onClick={handleUndo}
          disabled={undoCount === 0}
          className="grid place-items-center size-7 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent/60 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          aria-label="undo"
        >
          <Undo2 className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={handleRedo}
          disabled={redoCount === 0}
          className="grid place-items-center size-7 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent/60 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          aria-label="redo"
        >
          <Redo2 className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={handleClear}
          disabled={empty}
          className="grid place-items-center size-7 rounded-md text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          aria-label="clear"
        >
          <Trash2 className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={handleExport}
          disabled={empty}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs bg-primary/10 text-primary hover:bg-primary/15 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          aria-label="export"
        >
          <Download className="size-3.5" />
          PNG
        </button>
      </div>

      {/* Canvas */}
      <div className="flex-1 min-h-0 relative overflow-hidden">
        <InkCanvas
          ref={inkRef}
          className="absolute inset-0"
          strokes={strokes}
          tool={tool}
          shapeTool={shapeTool}
          color={color}
          width={width}
          eraserSize={eraserSize}
          pixelMode={pixelMode}
          background={background}
          selectedIds={selectionIds}
          onStrokeEnd={handleStrokeEnd}
          onEraseEnd={handleEraseEnd}
          onSelect={handleSelect}
          onMoveEnd={handleMoveEnd}
          onViewChange={handleViewChange}
          hitTest={handleHitTest}
        />

        {/* 智能拟合结果 / 提示 */}
        {fitResult && (
          <div
            className="absolute left-3 bottom-3 z-20 w-[min(380px,calc(100%-24px))] rounded-xl border border-primary/30 bg-background/95 p-3 shadow-xl backdrop-blur"
            role="status"
          >
            <div className="flex items-center gap-1.5 mb-1">
              <Wand2 className="size-3.5" style={{ color: 'var(--primary)' }} />
              <span className="text-sm font-semibold text-foreground">曲线拟合</span>
              <span className="rounded bg-primary/10 px-1.5 py-0.5 text-2xs" style={{ color: 'var(--primary)' }}>
                {fitResult.degree === 1 ? '直线' : fitResult.degree === 2 ? '二次函数' : '三次函数'}
              </span>
              <span className="ml-auto font-mono text-2xs text-muted-foreground">
                R² {fitResult.r2.toFixed(3)}
              </span>
              <button
                type="button"
                onClick={() => setFitResult(null)}
                className="grid place-items-center size-5 rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label="关闭拟合结果"
              >
                <X className="size-3" />
              </button>
            </div>
            <code className="block rounded-md bg-muted/50 px-2 py-1.5 font-mono text-xs text-foreground break-all">
              y = {fitResult.expression.replace(/\*/g, '·')}
            </code>
            <p className="mt-1 text-2xs text-muted-foreground">
              坐标已自动换算到 [-5, 5]，点右侧按钮可直接画到 2D 坐标系。
            </p>
            <div className="mt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setFitResult(null)}
                className="h-7 px-2.5 rounded-md text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                关闭
              </button>
              <button
                type="button"
                onClick={handleUseFit}
                className="inline-flex items-center gap-1 h-7 px-3 rounded-md text-xs font-medium bg-primary hover:bg-primary/90"
                style={{ color: 'var(--primary-foreground)' }}
              >
                在 2D 绘图
              </button>
            </div>
          </div>
        )}
        {fitHint && (
          <div
            className="absolute left-3 bottom-3 z-20 flex items-center gap-2 max-w-[min(380px,calc(100%-24px))] rounded-lg border border-amber-500/40 bg-background/95 px-3 py-2 text-xs text-foreground shadow-lg"
            role="status"
          >
            <span className="min-w-0">{fitHint}</span>
            <button
              type="button"
              onClick={() => setFitHint(null)}
              className="grid place-items-center size-5 shrink-0 rounded text-muted-foreground hover:bg-accent"
              aria-label="关闭提示"
            >
              <X className="size-3" />
            </button>
          </div>
        )}

        {coarse && (
          <PenDock
            tool={tool}
            onTool={selectTool}
            color={color}
            onColor={(c) => {
              setColor(c);
              inkRef.current?.setStyle({ color: c });
            }}
            width={width}
            onWidth={(w) => {
              setWidth(w);
              inkRef.current?.setStyle({ width: w });
            }}
            eraserSize={eraserSize}
            onEraserSize={(s) => {
              setEraserSize(s);
              inkRef.current?.setStyle({ eraserSize: s });
            }}
            shapeTool={shapeTool}
            onShapeTool={selectShape}
            pixelMode={pixelMode}
            onPixelMode={(next) => {
              setPixelMode(next);
              selectShape(null);
              selectTool('pen');
              inkRef.current?.setStyle({ pixelMode: next });
            }}
            onUndo={handleUndo}
            onRedo={handleRedo}
            canUndo={undoCount > 0}
            canRedo={redoCount > 0}
            onClear={handleClear}
            onExport={handleExport}
          />
        )}

        {/* Empty state hint */}
        {empty && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="absolute inset-0 grid place-items-center pointer-events-none"
          >
            <div className="text-center px-6">
              <div className="grid place-items-center size-14 mx-auto rounded-2xl bg-primary/8 border border-primary/20 mb-3">
                <PencilRuler className="size-6 text-primary/70" />
              </div>
              <p className="text-base font-medium text-foreground/70 mb-1">
                {t('abWhiteboard')}
              </p>
              <p className="text-sm text-muted-foreground max-w-xs">
                在画布上自由绘制 — 圆、矩形、三角形和直线会被自动识别；手绘曲线可用「智能拟合」变成函数并画到 2D 坐标系
              </p>
            </div>
          </motion.div>
        )}
      </div>

      {/* Status bar */}
      <div className="shrink-0 flex items-center justify-between gap-3 border-t border-border/60 bg-surface-1 px-3 py-1 text-xs text-muted-foreground">
        <span className="truncate">
          {strokes.length} 个对象 ·{' '}
          {tool === 'pen' ? '钢笔' : tool === 'eraser' ? '橡皮' : tool === 'lasso' ? '套圈' : '选择'}
          {selectionIds.length > 0 ? ` · 已选 ${selectionIds.length}` : ''} · 识别{' '}
          {recognize ? '开' : '关'} · 背景 {BACKGROUNDS.find((b) => b.id === background)?.label}
        </span>
        {skippedOnLoad > 0 && (
          <span className="shrink-0 text-amber" title="旧版数据里有无法解析的笔迹，已跳过">
            迁移跳过 {skippedOnLoad} 个
          </span>
        )}
        {persistError && (
          <span className="shrink-0 text-rose" title={persistError}>
            保存失败
          </span>
        )}
        <span className="shrink-0">撤销 {undoCount} / 重做 {redoCount}</span>
      </div>
    </div>
  );
}
