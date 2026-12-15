'use client';

import { useEffect, useRef } from 'react';
import { all, create } from 'mathjs';
import { seriesColor } from '@/lib/theme/series';
import type { Plot2DArtifact } from '@/lib/v2/types';
import { useThemeTick } from '../useThemeTick';

const math = create(all, {});
const SAMPLES = 700;

function niceStep(span: number, target = 7): number {
  const raw = span / target;
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return step * mag;
}

function fmt(v: number): string {
  if (Math.abs(v) < 1e-12) return '0';
  const abs = Math.abs(v);
  if (abs >= 1e5 || abs < 1e-3) return v.toExponential(1);
  return Number(v.toFixed(6)).toString();
}

interface Curve {
  expr: string;
  xs: number[];
  ys: number[];
}

function sample(expressions: string[], xRange: [number, number]): Curve[] {
  const [x0, x1] = xRange;
  const out: Curve[] = [];
  for (const expr of expressions) {
    let compiled: { evaluate: (scope: Record<string, unknown>) => unknown };
    try {
      compiled = math.compile(expr) as unknown as { evaluate: (s: Record<string, unknown>) => unknown };
    } catch {
      out.push({ expr, xs: [], ys: [] });
      continue;
    }
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < SAMPLES; i++) {
      const x = x0 + ((x1 - x0) * i) / (SAMPLES - 1);
      xs.push(x);
      let y: number;
      try {
        const v = compiled.evaluate({ x }) as unknown;
        y = typeof v === 'number' ? v : Number(v);
      } catch {
        y = NaN;
      }
      ys.push(Number.isFinite(y) ? y : NaN);
    }
    out.push({ expr, xs, ys });
  }
  return out;
}

function computeYRange(curves: Curve[]): [number, number] {
  const vals: number[] = [];
  for (const c of curves) for (const y of c.ys) if (Number.isFinite(y)) vals.push(y);
  if (vals.length === 0) return [-1, 1];
  vals.sort((a, b) => a - b);
  // 分位数裁剪：避免 tan(x) / 1/x 的渐近线把整个坐标系压扁
  const lo = vals[Math.floor(vals.length * 0.02)];
  const hi = vals[Math.floor(vals.length * 0.98)];
  let min = lo;
  let max = hi;
  if (!(max > min)) {
    min -= 1;
    max += 1;
  }
  const pad = (max - min) * 0.12;
  return [min - pad, max + pad];
}

export function Plot2DView({ artifact }: { artifact: Plot2DArtifact }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const themeTick = useThemeTick();

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const draw = () => {
      const rect = wrap.getBoundingClientRect();
      const w = Math.max(200, Math.floor(rect.width));
      const h = Math.max(160, Math.floor(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const css = getComputedStyle(wrap);
      const cText = css.getPropertyValue('--v-text').trim() || '#23211c';
      const cMuted = css.getPropertyValue('--v-muted').trim() || '#6e685c';
      const cFaint = css.getPropertyValue('--v-faint').trim() || '#9a9384';
      const cBorder = css.getPropertyValue('--v-border').trim() || '#e7e2d6';
      const cBg = css.getPropertyValue('--v-surface').trim() || '#ffffff';

      ctx.fillStyle = cBg;
      ctx.fillRect(0, 0, w, h);

      const curves = sample(artifact.expressions, artifact.xRange);
      const [xmin, xmax] = artifact.xRange;
      const [ymin, ymax] = artifact.yRange ?? computeYRange(curves);

      const padL = 34, padR = 14, padT = 16, padB = 26;
      const plotW = w - padL - padR;
      const plotH = h - padT - padB;
      const X = (x: number) => padL + ((x - xmin) / (xmax - xmin)) * plotW;
      const Y = (y: number) => padT + plotH - ((y - ymin) / (ymax - ymin)) * plotH;

      // 网格
      const sx = niceStep(xmax - xmin);
      const sy = niceStep(ymax - ymin);
      ctx.lineWidth = 1;
      ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
      ctx.textBaseline = 'middle';

      ctx.strokeStyle = cBorder;
      ctx.fillStyle = cFaint;
      ctx.textAlign = 'center';
      for (let v = Math.ceil(xmin / sx) * sx; v <= xmax + sx * 1e-6; v += sx) {
        const px = Math.round(X(v)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(px, padT);
        ctx.lineTo(px, padT + plotH);
        ctx.stroke();
        ctx.fillText(fmt(v), px, padT + plotH + 13);
      }
      ctx.textAlign = 'right';
      for (let v = Math.ceil(ymin / sy) * sy; v <= ymax + sy * 1e-6; v += sy) {
        const py = Math.round(Y(v)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(padL, py);
        ctx.lineTo(padL + plotW, py);
        ctx.stroke();
        ctx.fillText(fmt(v), padL - 6, py);
      }

      // 坐标轴（若 0 在范围内）
      ctx.strokeStyle = cMuted;
      ctx.lineWidth = 1.25;
      if (ymin <= 0 && ymax >= 0) {
        const y0 = Math.round(Y(0)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(padL, y0);
        ctx.lineTo(padL + plotW, y0);
        ctx.stroke();
      }
      if (xmin <= 0 && xmax >= 0) {
        const x0 = Math.round(X(0)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x0, padT);
        ctx.lineTo(x0, padT + plotH);
        ctx.stroke();
      }

      // 曲线
      ctx.save();
      ctx.beginPath();
      ctx.rect(padL, padT, plotW, plotH);
      ctx.clip();
      curves.forEach((c, idx) => {
        if (c.xs.length === 0) return;
        ctx.strokeStyle = seriesColor(idx);
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        let pen = false;
        for (let i = 0; i < c.xs.length; i++) {
          const y = c.ys[i];
          const px = X(c.xs[i]);
          const py = Y(y);
          // 超出范围太多（渐近线跳跃）就断线，避免一条竖线贯穿画面
          if (!Number.isFinite(y) || py < padT - plotH || py > padT + plotH * 2) {
            pen = false;
            continue;
          }
          if (!pen) {
            ctx.moveTo(px, py);
            pen = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
        ctx.stroke();
      });
      ctx.restore();

      // 边框
      ctx.strokeStyle = cBorder;
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, plotW - 1, plotH - 1);

      // 图例（多曲线时）
      if (curves.length > 1) {
        ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        let ly = padT + 12;
        curves.forEach((c, idx) => {
          const label = c.expr.length > 26 ? `${c.expr.slice(0, 26)}…` : c.expr;
          const tw = ctx.measureText(label).width;
          const lx = padL + plotW - tw - 34;
          ctx.fillStyle = cBg;
          ctx.globalAlpha = 0.82;
          ctx.fillRect(lx - 8, ly - 8, tw + 12, 16);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = seriesColor(idx);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(lx - 4, ly);
          ctx.lineTo(lx + 8, ly);
          ctx.stroke();
          ctx.fillStyle = cMuted;
          ctx.fillText(label, lx + 14, ly);
          ly += 18;
        });
      }

      // 轴标签
      ctx.fillStyle = cText;
      ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText('x', w - 8, h - 4);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('y', 6, 4);
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [artifact.expressions, artifact.xRange, artifact.yRange, themeTick]);

  return (
    <div ref={wrapRef} className="h-full w-full">
      <canvas ref={canvasRef} className="block" />
    </div>
  );
}
