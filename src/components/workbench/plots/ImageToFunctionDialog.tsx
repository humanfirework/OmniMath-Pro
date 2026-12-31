'use client';

/**
 * ImageToFunctionDialog — 函数拟合实验室（视觉/数据 → f(x) 的一等入口）。
 *
 * 两个数据源，同一套拟合引擎（functionFit：多项式/正弦/指数/幂/对数，
 * AICc 排序，输出 LaTeX + mathjs 表达式与 R² / 最大误差）：
 *   1. 图片拟合：导入图片 → vision worker 骨架化提取 → 标定数据坐标 → 拟合；
 *   2. 数据拟合：粘贴 (x, y) 数据对（Excel/CSV 直接复制）→ 回归 → 散点+拟合线预览。
 * 两种模式都可以一键「发送到工作台」：写入 f(x)=… 脚本并切到工作台绘图。
 *
 * 桌面 / Web 共用，风格与 CurveSetCorrection 一致（硬编码中文，与其他面板相同）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { FormulaRenderer, sanitizeLatexInput } from '@/components/workbench/FormulaRenderer';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { useStudioStore } from '@/lib/store/studioStore';
import { useFileSystemStore } from '@/lib/store/fileSystemStore';
import { visionWorkerClient } from '@/lib/vision/visionWorkerClient';
import {
  bezierPathToPoints,
  calibratePoint,
  evalModel,
  fitFunctions,
  type Calibration,
  type FuncFitModel,
  type FuncFitResult,
} from '@/lib/vision/functionFit';
import type { CurveSet } from '@/lib/vision/types';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  FileImage,
  FunctionSquare,
  ImagePlus,
  Loader2,
  SendToBack,
  Table2,
  TriangleAlert,
} from 'lucide-react';

/** 长边上限：过大图片先降采样再进视觉管线。 */
const MAX_EDGE = 1200;
/** 最多展示的曲线条数。 */
const MAX_CURVES = 6;

type Stage = 'empty' | 'loading' | 'ready' | 'error';

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

/** 数字输入的最小通用校验。 */
function num(v: string, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function ImageToFunctionDialog({ open, onOpenChange }: Props) {
  const createDocFromText = useFileSystemStore((s) => s.createDocFromText);
  const setViewMode = useWorkbenchStore((s) => s.setViewMode);

  const [stage, setStage] = useState<Stage>('empty');
  const [errMsg, setErrMsg] = useState('');
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [curveSet, setCurveSet] = useState<CurveSet | null>(null);
  const [cal, setCal] = useState<Calibration>({ xMin: 0, xMax: 10, yMin: 0, yMax: 10 });
  const [selModel, setSelModel] = useState<number[]>([]);
  const [showFit, setShowFit] = useState<boolean[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const reset = useCallback(() => {
    setStage('empty');
    setErrMsg('');
    setImage(null);
    setCurveSet(null);
    setSelModel([]);
    setShowFit([]);
  }, []);

  // 关闭对话框即释放内存（大图 ImageData / 曲线点集）。
  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  /* ── 1. 图片导入 + 视觉提取 ─────────────────────────────── */

  const handleFile = useCallback(async (file: File) => {
    setStage('loading');
    setErrMsg('');
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('图片解码失败'));
        img.src = url;
      });
      const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
      const w = Math.max(2, Math.round(img.width * scale));
      const h = Math.max(2, Math.round(img.height * scale));
      const cvs = document.createElement('canvas');
      cvs.width = w;
      cvs.height = h;
      const ctx = cvs.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('无法创建画布上下文');
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);

      // 骨架化：把笔画收成单像素中心线，最适合 y=f(x) 拟合。
      const cs = await visionWorkerClient.imageToCurves(
        { data: imageData.data, width: w, height: h },
        { skeletonize: true, levels: 4, maxCurves: MAX_CURVES },
      );
      setImage(img);
      setCurveSet(cs);
      const nCurves = cs.curves?.length ?? 0;
      if (nCurves === 0) {
        setStage('error');
        setErrMsg('未能从图片中提取出曲线。试试线条更清晰、背景更干净的图片。');
        return;
      }
      setSelModel(new Array(nCurves).fill(0));
      setShowFit(new Array(nCurves).fill(true));
      setStage('ready');
      URL.revokeObjectURL(url);
    } catch (e) {
      setStage('error');
      setErrMsg((e as Error).message || '图片处理失败');
    }
  }, []);

  /* ── 2. 标定 + 拟合（纯内存，随参数即时重算） ────────────── */

  const fits = useMemo<FuncFitResult[]>(() => {
    if (!curveSet) return [];
    const { width, height } = curveSet;
    return (curveSet.curves ?? []).map((path) => {
      const raw = bezierPathToPoints(path).map((p) => calibratePoint(p.x, p.y, width, height, cal));
      return fitFunctions(raw, { maxPolyDeg: 5 });
    });
  }, [curveSet, cal]);

  /* ── 2b. 数据拟合模式（粘贴数据 → 回归） ──────────────────── */

  type SourceMode = 'image' | 'data';
  const [mode, setMode] = useState<SourceMode>('image');
  const [dataText, setDataText] = useState('');
  const [dataModelIdx, setDataModelIdx] = useState(0);
  const dataCanvasRef = useRef<HTMLCanvasElement | null>(null);

  /** 解析粘贴数据：每行取前两个数为 (x, y)；只有一列时按 x=0,1,2… 处理。 */
  const parseDataPairs = useCallback((raw: string): Array<[number, number]> => {
    const pts: Array<[number, number]> = [];
    for (const line of raw.split(/\r?\n/)) {
      const nums = line
        .split(/[,;\s\t]+/)
        .filter(Boolean)
        .map(parseFloat)
        .filter(Number.isFinite);
      if (nums.length >= 2) pts.push([nums[0], nums[1]]);
      else if (nums.length === 1) pts.push([pts.length, nums[0]]);
    }
    return pts;
  }, []);

  const dataPts = useMemo(() => parseDataPairs(dataText), [dataText, parseDataPairs]);
  const dataFit = useMemo<FuncFitResult | null>(
    () => (dataPts.length >= 4 ? fitFunctions(dataPts, { maxPolyDeg: 5 }) : null),
    [dataPts],
  );
  const dataModel =
    dataFit && dataFit.models.length > 0
      ? dataFit.models[Math.min(dataModelIdx, dataFit.models.length - 1)]
      : null;

  /** 示例数据：y = 0.5x² − x + 1 加小幅噪声（确定性，便于一键体验）。 */
  const loadSampleData = useCallback(() => {
    setDataText(
      [
        '0, 1.1', '0.5, 0.75', '1, 0.65', '1.5, 0.5', '2, 0.85', '2.5, 1.75',
        '3, 2.4', '3.5, 3.5', '4, 5.1', '4.5, 6.7', '5, 8.6', '5.5, 10.5', '6, 13.1',
      ].join('\n'),
    );
    setDataModelIdx(0);
  }, []);

  // 数据模式预览：散点 + 选中模型曲线。
  useEffect(() => {
    if (mode !== 'data') return;
    const cvs = dataCanvasRef.current;
    if (!cvs) return;
    const ctx = cvs.getContext('2d');
    if (!ctx) return;
    const W = cvs.width;
    const H = cvs.height;
    const dark = document.documentElement.classList.contains('dark');
    ctx.fillStyle = dark ? '#111613' : '#f6f8f7';
    ctx.fillRect(0, 0, W, H);
    if (dataPts.length === 0) return;
    const pad = 36;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const [x, y] of dataPts) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    if (x1 === x0) { x0 -= 1; x1 += 1; }
    if (y1 === y0) { y0 -= 1; y1 += 1; }
    const mx = (x1 - x0) * 0.08;
    const my = (y1 - y0) * 0.08;
    x0 -= mx; x1 += mx; y0 -= my; y1 += my;
    const X = (x: number) => pad + ((x - x0) / (x1 - x0)) * (W - pad * 2);
    const Y = (y: number) => H - pad - ((y - y0) / (y1 - y0)) * (H - pad * 2);
    ctx.strokeStyle = dark ? 'rgba(127,127,127,0.22)' : 'rgba(0,0,0,0.08)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      ctx.beginPath();
      ctx.moveTo(X(x0 + ((x1 - x0) * i) / 4), Y(y0));
      ctx.lineTo(X(x0 + ((x1 - x0) * i) / 4), Y(y1));
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(X(x0), Y(y0 + ((y1 - y0) * i) / 4));
      ctx.lineTo(X(x1), Y(y0 + ((y1 - y0) * i) / 4));
      ctx.stroke();
    }
    ctx.fillStyle = dark ? '#38bdf8' : '#0284c7';
    for (const [x, y] of dataPts) {
      ctx.beginPath();
      ctx.arc(X(x), Y(y), 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (dataModel) {
      ctx.beginPath();
      let pen = false;
      const N = 300;
      for (let i = 0; i <= N; i++) {
        const x = x0 + ((x1 - x0) * i) / N;
        const y = evalModel(dataModel, x);
        if (!Number.isFinite(y)) {
          pen = false;
          continue;
        }
        if (!pen) {
          ctx.moveTo(X(x), Y(y));
          pen = true;
        } else ctx.lineTo(X(x), Y(y));
      }
      ctx.strokeStyle = dark ? '#fbbf24' : '#d97706';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }, [mode, dataPts, dataModel]);

  /** 数据模式发送到工作台（绘图范围取数据 x 极值）。 */
  const sendDataToWorkbench = useCallback(
    (model: FuncFitModel) => {
      const xs = dataPts.map((p) => p[0]);
      const lo = Number(Math.min(...xs).toPrecision(4));
      const hi = Number(Math.max(...xs).toPrecision(4));
      const script = [
        `# 由「函数拟合·数据」生成 · ${model.labelZh} · R²=${model.r2.toFixed(4)}`,
        `f1(x) = ${model.js}`,
        `plot(f1, x, ${lo}, ${hi})`,
      ].join('\n');
      // 新建一个文档，而不是覆盖用户正在写的脚本。
      createDocFromText('数据拟合.omni', script);
      setViewMode('workbench');
      useStudioStore.getState().setTool('plot2d');
      onOpenChange(false);
      toast.success('拟合结果已发送到工作台');
    },
    [dataPts, createDocFromText, setViewMode, onOpenChange],
  );

  /* ── 3. 预览绘制 ────────────────────────────────────────── */

  useEffect(() => {
    const cvs = canvasRef.current;
    if (!cvs) return;
    const ctx = cvs.getContext('2d');
    if (!ctx) return;
    const W = cvs.width;
    const H = cvs.height;
    ctx.clearRect(0, 0, W, H);
    const dark = document.documentElement.classList.contains('dark');
    ctx.fillStyle = dark ? '#111613' : '#f6f8f7';
    ctx.fillRect(0, 0, W, H);

    if (image) {
      // contain 适配
      const s = Math.min(W / image.width, H / image.height);
      const dw = image.width * s;
      const dh = image.height * s;
      const dx = (W - dw) / 2;
      const dy = (H - dh) / 2;
      ctx.globalAlpha = 0.55;
      ctx.drawImage(image, dx, dy, dw, dh);
      ctx.globalAlpha = 1;
    }

    if (!curveSet) return;
    const { width, height } = curveSet;
    // 像素 → 画布（contain 后的偏移）
    const s = image ? Math.min(W / width, H / height) : Math.min(W / width, H / height);
    const dx = (W - width * s) / 2;
    const dy = (H - height * s) / 2;
    // 数据坐标 → 画布
    const X = (x: number) => dx + ((x - cal.xMin) / (cal.xMax - cal.xMin || 1)) * width * s;
    const Y = (y: number) => dy + ((cal.yMax - y) / (cal.yMax - cal.yMin || 1)) * height * s;

    fits.forEach((fit, ci) => {
      const path = curveSet.curves[ci];
      if (!path) return;
      // 原始提取线（青色细线）
      ctx.beginPath();
      let started = false;
      for (const seg of path.segments ?? []) {
        const p = seg.p0;
        if (!started) {
          ctx.moveTo(dx + p.x * s, dy + p.y * s);
          started = true;
        }
        ctx.lineTo(dx + seg.p1.x * s, dy + seg.p1.y * s);
      }
      ctx.strokeStyle = dark ? '#38bdf8' : '#0284c7';
      ctx.lineWidth = 1;
      ctx.stroke();

      // 拟合曲线（琥珀色粗线）
      if (showFit[ci] && fit.models.length > 0) {
        const model = fit.models[Math.min(selModel[ci] ?? 0, fit.models.length - 1)];
        ctx.beginPath();
        let pen = false;
        const N = 240;
        for (let i = 0; i <= N; i++) {
          const x = cal.xMin + ((cal.xMax - cal.xMin) * i) / N;
          const y = evalModel(model, x);
          if (!Number.isFinite(y)) {
            pen = false;
            continue;
          }
          const px = X(x);
          const py = Y(y);
          if (!pen) {
            ctx.moveTo(px, py);
            pen = true;
          } else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = dark ? '#fbbf24' : '#d97706';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    });
  }, [image, curveSet, fits, cal, selModel, showFit, stage]);

  /* ── 4. 动作 ────────────────────────────────────────────── */

  const copyLatex = (model: FuncFitModel) => {
    const full = `f(x) = ${model.latex}`;
    navigator.clipboard
      .writeText(full)
      .then(() => toast.success('已复制 LaTeX'))
      .catch(() => toast.error('复制失败'));
  };

  const sendToWorkbench = (ci: number, model: FuncFitModel) => {
    const script = [
      `# 由「图片转函数」生成 · ${model.labelZh} · R²=${model.r2.toFixed(4)}`,
      `f${ci + 1}(x) = ${model.js}`,
      `plot(f${ci + 1}, x, ${cal.xMin}, ${cal.xMax})`,
    ].join('\n');
    createDocFromText('图片转函数.omni', script);
    setViewMode('workbench');
    useStudioStore.getState().setTool('plot2d');
    onOpenChange(false);
    toast.success(`曲线 ${ci + 1} 已发送到工作台`);
  };

  /* ── 渲染 ──────────────────────────────────────────────── */

  const calField = (key: keyof Calibration, label: string) => (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Input
        type="number"
        step="any"
        className="h-7 px-2 text-xs"
        value={cal[key]}
        onChange={(e) =>
          setCal((c) => {
            const next = { ...c, [key]: num(e.target.value, c[key]) };
            if (next.xMax <= next.xMin) next.xMax = next.xMin + 1;
            if (next.yMax <= next.yMin) next.yMax = next.yMin + 1;
            return next;
          })
        }
      />
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <FunctionSquare className="size-4 text-primary" />
            函数拟合
          </DialogTitle>
          <DialogDescription>
            从图片反求或粘贴数据回归，自动拟合 y=f(x) 表达式，可一键送入工作台绘图。
          </DialogDescription>
        </DialogHeader>

        {/* 数据源切换 */}
        <div className="flex gap-1 rounded-lg border border-border/60 bg-muted/30 p-0.5">
          {(
            [
              ['image', '图片拟合', ImagePlus],
              ['data', '数据拟合', Table2],
            ] as const
          ).map(([m, labelText, Icon]) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={cn(
                'flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors',
                mode === m
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon className="size-3.5" />
              {labelText}
            </button>
          ))}
        </div>

        {mode === 'image' && stage === 'empty' && (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) void handleFile(f);
            }}
            className="flex h-56 w-full flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-border/60 bg-muted/20 transition-colors hover:border-primary/50 hover:bg-primary/5"
          >
            <ImagePlus className="size-8 text-muted-foreground" />
            <span className="text-base font-medium text-foreground/80">点击或拖入图片</span>
            <span className="text-xs text-muted-foreground">
              支持含坐标曲线的照片 / 截图，线条越清晰拟合越准
            </span>
          </button>
        )}

        {mode === 'image' && stage === 'loading' && (
          <div className="flex h-56 w-full flex-col items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="size-6 animate-spin text-primary" />
            <span className="text-xs">正在提取曲线骨架…</span>
          </div>
        )}

        {mode === 'image' && stage === 'error' && (
          <div className="flex h-56 w-full flex-col items-center justify-center gap-3">
            <TriangleAlert className="size-8 text-amber-500" />
            <span className="max-w-sm text-center text-xs text-muted-foreground">{errMsg}</span>
            <Button size="sm" variant="outline" onClick={() => reset()}>
              换一张图片
            </Button>
          </div>
        )}

        {mode === 'image' && stage === 'ready' && curveSet && (
          <div className="grid max-h-[64vh] grid-cols-[1.15fr_1fr] gap-4">
            {/* 左：预览 */}
            <div className="flex min-w-0 flex-col gap-2">
              <canvas
                ref={canvasRef}
                width={520}
                height={380}
                className="w-full rounded-lg border border-border/60"
              />
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-0.5 w-4 bg-sky-500" /> 提取曲线
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-0.5 w-4 bg-amber-500" /> 拟合结果
                </span>
                <button
                  type="button"
                  className="ml-auto text-primary hover:underline"
                  onClick={() => reset()}
                >
                  换一张图片
                </button>
              </div>
              <div className="grid grid-cols-4 gap-2 rounded-lg border border-border/60 p-2">
                {calField('xMin', 'x 最小')}
                {calField('xMax', 'x 最大')}
                {calField('yMin', 'y 最小')}
                {calField('yMax', 'y 最大')}
              </div>
            </div>

            {/* 右：逐曲线拟合结果 */}
            <ScrollArea className="min-h-0">
              <div className="space-y-2 pr-2">
                {fits.map((fit, ci) => {
                  const model =
                    fit.models.length > 0
                      ? fit.models[Math.min(selModel[ci] ?? 0, fit.models.length - 1)]
                      : null;
                  return (
                    <div
                      key={ci}
                      className="rounded-xl border border-border/60 bg-card/40 p-3"
                    >
                      <div className="mb-1.5 flex items-center gap-2">
                        <FileImage className="size-3.5 text-muted-foreground" />
                        <span className="text-xs font-semibold">曲线 {ci + 1}</span>
                        {model && (
                          <span className="ml-auto font-mono text-2xs text-muted-foreground">
                            R²={model.r2.toFixed(4)} · 最大误差 {model.maxAbsErr.toPrecision(3)}
                          </span>
                        )}
                      </div>

                      {fit.notes.map((note, i) => (
                        <p key={i} className="mb-1.5 text-xs leading-relaxed text-amber-600 dark:text-amber-400">
                          {note}
                        </p>
                      ))}

                      {fit.models.length === 0 ? (
                        <p className="text-xs text-muted-foreground">该曲线无法拟合为函数。</p>
                      ) : (
                        <>
                          <div className="mb-2 flex flex-wrap gap-1">
                            {fit.models.slice(0, 3).map((m, mi) => {
                              const active = mi === Math.min(selModel[ci] ?? 0, fit.models.length - 1);
                              return (
                                <button
                                  key={`${m.kind}-${mi}`}
                                  type="button"
                                  onClick={() =>
                                    setSelModel((arr) => {
                                      const next = arr.slice();
                                      next[ci] = mi;
                                      return next;
                                    })
                                  }
                                  className={`rounded-md border px-1.5 py-0.5 text-xs transition-colors ${
                                    active
                                      ? 'border-primary/50 bg-primary/10 text-primary'
                                      : 'border-border bg-muted/30 text-muted-foreground hover:text-foreground'
                                  }`}
                                >
                                  {m.labelZh}
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() =>
                                setShowFit((arr) => {
                                  const next = arr.slice();
                                  next[ci] = !next[ci];
                                  return next;
                                })
                              }
                              className="ml-auto rounded-md border border-border px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground"
                            >
                              {showFit[ci] ? '隐藏拟合线' : '显示拟合线'}
                            </button>
                          </div>
                          {model && (
                            <div className="rounded-lg bg-muted/30 px-2.5 py-2">
                              <FormulaRenderer
                                latex={sanitizeLatexInput(`f_{${ci + 1}}(x) = ${model.latex}`)}
                              />
                            </div>
                          )}
                          <div className="mt-2 flex gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 flex-1 gap-1 text-xs"
                              onClick={() => model && copyLatex(model)}
                            >
                              复制 LaTeX
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              className="h-7 flex-1 gap-1 text-xs"
                              disabled={!model}
                              onClick={() => model && sendToWorkbench(ci, model)}
                            >
                              <SendToBack className="size-3" />
                              发送到工作台
                            </Button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </ScrollArea>
          </div>
        )}

        {mode === 'data' && (
          <div className="grid max-h-[64vh] grid-cols-[1.15fr_1fr] gap-4">
            {/* 左：预览 + 数据输入 */}
            <div className="flex min-w-0 flex-col gap-2">
              <canvas
                ref={dataCanvasRef}
                width={520}
                height={300}
                className="w-full rounded-lg border border-border/60"
              />
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block size-2 rounded-full bg-sky-500" /> 数据点
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-0.5 w-4 bg-amber-500" /> 拟合曲线
                </span>
                <button
                  type="button"
                  className="ml-auto text-primary hover:underline"
                  onClick={loadSampleData}
                >
                  载入示例数据
                </button>
              </div>
              <textarea
                value={dataText}
                onChange={(e) => {
                  setDataText(e.target.value);
                  setDataModelIdx(0);
                }}
                rows={6}
                spellCheck={false}
                placeholder={'每行一个数据点：x, y（可从 Excel/CSV 直接复制）\n例如：\n0, 1.2\n1, 3.4\n2, 2.9\n只有一列数字时按 x = 0,1,2… 处理'}
                className="w-full rounded-lg border border-border/60 bg-background/60 p-2 font-mono text-xs outline-none focus:border-primary/50"
              />
            </div>

            {/* 右：拟合结果 */}
            <ScrollArea className="min-h-0">
              <div className="space-y-2 pr-2">
                {dataPts.length < 4 ? (
                  <p className="rounded-xl border border-dashed border-border/60 p-4 text-sm leading-relaxed text-muted-foreground">
                    在左侧粘贴至少 4 个数据点，将自动在 多项式 / 正弦 / 指数 / 幂 / 对数
                    中按 AICc 挑选最优模型，并给出 R² 与最大误差。
                  </p>
                ) : dataFit && dataModel ? (
                  <div className="rounded-xl border border-border/60 bg-card/40 p-3">
                    <div className="mb-1.5 flex items-center gap-2">
                      <Table2 className="size-3.5 text-muted-foreground" />
                      <span className="text-xs font-semibold">数据拟合（{dataPts.length} 点）</span>
                      <span className="ml-auto font-mono text-2xs text-muted-foreground">
                        R²={dataModel.r2.toFixed(4)} · 最大误差 {dataModel.maxAbsErr.toPrecision(3)}
                      </span>
                    </div>
                    {dataFit.notes.map((note, i) => (
                      <p
                        key={i}
                        className="mb-1.5 text-xs leading-relaxed text-amber-600 dark:text-amber-400"
                      >
                        {note}
                      </p>
                    ))}
                    <div className="mb-2 flex flex-wrap gap-1">
                      {dataFit.models.slice(0, 3).map((m, mi) => {
                        const active = mi === Math.min(dataModelIdx, dataFit.models.length - 1);
                        return (
                          <button
                            key={`${m.kind}-${mi}`}
                            type="button"
                            onClick={() => setDataModelIdx(mi)}
                            className={`rounded-md border px-1.5 py-0.5 text-xs transition-colors ${
                              active
                                ? 'border-primary/50 bg-primary/10 text-primary'
                                : 'border-border bg-muted/30 text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            {m.labelZh}
                          </button>
                        );
                      })}
                    </div>
                    <div className="rounded-lg bg-muted/30 px-2.5 py-2">
                      <FormulaRenderer
                        latex={sanitizeLatexInput(`f(x) = ${dataModel.latex}`)}
                      />
                    </div>
                    <div className="mt-2 flex gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 flex-1 gap-1 text-xs"
                        onClick={() => copyLatex(dataModel)}
                      >
                        复制 LaTeX
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 flex-1 gap-1 text-xs"
                        onClick={() => sendDataToWorkbench(dataModel)}
                      >
                        <SendToBack className="size-3" />
                        发送到工作台
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    拟合失败：数据点分布可能不适合任何候选模型。
                  </p>
                )}
              </div>
            </ScrollArea>
          </div>
        )}

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFile(f);
            e.target.value = '';
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
