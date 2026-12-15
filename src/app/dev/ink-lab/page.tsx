'use client';

/**
 * OmniMath — 墨迹引擎基准页（开发用）
 *
 * 目的：把「快」变成可重复测量的数字，而不是感觉。
 *  - 生成 2k / 20k / 50k 点的单条笔画，测「状态提交 → 两帧完成」的耗时；
 *  - 连续 90 帧缩放，测最坏情况下的重绘帧率；
 *  - 所有数字都来自真实 Canvas 管线，不使用 mock。
 *
 * 访问：/dev/ink-lab
 */

import { useCallback, useRef, useState } from 'react';
import { InkCanvas, type InkCanvasHandle } from '@/components/workbench/whiteboard/InkCanvas';
import type { InkStroke, InkView } from '@/lib/ink/types';

interface Metrics {
  count: number;
  genMs: number;
  loadMs: number;
  zoomFps: number;
  minFrame: number;
  maxFrame: number;
}

const EMPTY_METRICS: Metrics = {
  count: 0,
  genMs: 0,
  loadMs: 0,
  zoomFps: 0,
  minFrame: 0,
  maxFrame: 0,
};

function makeStroke(count: number): InkStroke {
  const points = new Array(count);
  const w = 4;
  for (let i = 0; i < count; i++) {
    const t = count <= 1 ? 0 : i / (count - 1);
    points[i] = {
      x: 60 + t * 1240 + Math.sin(i * 0.013) * 26,
      y: 320 + Math.sin(t * Math.PI * 8) * 150 + Math.cos(t * Math.PI * 3) * 36,
      t: i * 4,
      w,
    };
  }
  return {
    id: `bench-${count}-${Date.now()}`,
    points,
    color: '#0ea5e9',
    width: w,
    style: 'pen',
    recognized: null,
  };
}

function fmt(v: number, digits = 1): string {
  return Number.isFinite(v) ? v.toFixed(digits) : '—';
}

export default function InkLabPage() {
  const inkRef = useRef<InkCanvasHandle>(null);
  const [strokes, setStrokes] = useState<InkStroke[]>([]);
  const [metrics, setMetrics] = useState<Metrics>(EMPTY_METRICS);
  const [view, setView] = useState<InkView>({ k: 1, x: 0, y: 0 });
  const [busy, setBusy] = useState(false);

  const load = useCallback((count: number) => {
    setBusy(true);
    const t0 = performance.now();
    const stroke = makeStroke(count);
    const tGen = performance.now();
    setStrokes([stroke]);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const t1 = performance.now();
        setMetrics((m) => ({
          ...m,
          count,
          genMs: tGen - t0,
          loadMs: t1 - t0,
        }));
        setBusy(false);
      });
    });
  }, []);

  const clear = useCallback(() => {
    setStrokes([]);
    setMetrics(EMPTY_METRICS);
    inkRef.current?.setView({ k: 1, x: 0, y: 0 });
  }, []);

  const runZoomBench = useCallback(() => {
    if (busy) return;
    setBusy(true);
    const frames: number[] = [];
    let last = performance.now();
    let n = 0;

    const tick = () => {
      const now = performance.now();
      frames.push(now - last);
      last = now;
      inkRef.current?.zoomAt(1.002);
      n++;
      if (n < 90) {
        requestAnimationFrame(tick);
      } else {
        const samples = frames.slice(2).sort((a, b) => a - b);
        const avg = samples.reduce((a, b) => a + b, 0) / Math.max(1, samples.length);
        setMetrics((m) => ({
          ...m,
          zoomFps: 1000 / Math.max(0.001, avg),
          minFrame: samples[0] ?? 0,
          maxFrame: samples[samples.length - 1] ?? 0,
        }));
        // 回到 100%，避免下次测量从放大状态开始。
        inkRef.current?.setView({ k: 1, x: 0, y: 0 });
        setBusy(false);
      }
    };
    requestAnimationFrame(tick);
  }, [busy]);

  return (
    <main className="h-screen w-screen overflow-hidden bg-background text-foreground flex flex-col">
      <header className="shrink-0 border-b border-border/60 px-4 py-3 flex flex-wrap items-center gap-2">
        <div className="mr-2">
          <h1 className="text-sm font-semibold">Ink Engine Lab</h1>
          <p className="text-2xs text-muted-foreground">
            Canvas 墨迹管线基准 · 结果打印在下方，不做任何 mock
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => load(2000)}
          className="h-8 rounded-md border border-border/60 px-3 text-xs hover:bg-accent/60 disabled:opacity-40"
        >
          生成 2k 点
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => load(20000)}
          className="h-8 rounded-md border border-border/60 px-3 text-xs hover:bg-accent/60 disabled:opacity-40"
        >
          生成 20k 点
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => load(50000)}
          className="h-8 rounded-md border border-border/60 px-3 text-xs hover:bg-accent/60 disabled:opacity-40"
        >
          生成 50k 点
        </button>
        <button
          type="button"
          disabled={busy || strokes.length === 0}
          onClick={runZoomBench}
          className="h-8 rounded-md border border-border/60 px-3 text-xs hover:bg-accent/60 disabled:opacity-40"
        >
          连续缩放 90 帧
        </button>
        <button
          type="button"
          disabled={busy && strokes.length === 0}
          onClick={clear}
          className="h-8 rounded-md border border-border/60 px-3 text-xs text-muted-foreground hover:bg-accent/60"
        >
          清空
        </button>
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">
          缩放 {Math.round(view.k * 100)}%
        </span>
      </header>

      <section className="flex-1 min-h-0 relative">
        <InkCanvas
          ref={inkRef}
          className="absolute inset-0"
          strokes={strokes}
          tool="pen"
          shapeTool={null}
          color="#0ea5e9"
          width={4}
          eraserSize={24}
          pixelMode={false}
          background="dot"
          selectedIds={[]}
          onStrokeEnd={() => false}
          onEraseEnd={() => false}
          onSelect={() => undefined}
          onMoveEnd={() => undefined}
          onViewChange={setView}
          hitTest={() => null}
        />
      </section>

      <footer className="shrink-0 border-t border-border/60 px-4 py-2 text-xs tabular-nums flex flex-wrap gap-x-6 gap-y-1 text-muted-foreground">
        <span>
          点数 <b className="text-foreground">{metrics.count.toLocaleString()}</b>
        </span>
        <span>
          生成 <b className="text-foreground">{fmt(metrics.genMs)} ms</b>
        </span>
        <span>
          提交→两帧 <b className="text-foreground">{fmt(metrics.loadMs)} ms</b>
        </span>
        <span>
          缩放帧率 <b className="text-foreground">{fmt(metrics.zoomFps)} fps</b>
        </span>
        <span>
          最短帧 <b className="text-foreground">{fmt(metrics.minFrame)} ms</b>
        </span>
        <span>
          最长帧 <b className="text-foreground">{fmt(metrics.maxFrame)} ms</b>
        </span>
      </footer>
    </main>
  );
}
