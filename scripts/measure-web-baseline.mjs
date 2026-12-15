#!/usr/bin/env node
/**
 * OmniMath Pro — Web 侧性能基线（冷启动 + 1000 笔迹缩放）
 *
 * 前置：npm run build（脚本只测 out/ 静态产物）
 * 运行：node scripts/measure-web-baseline.mjs [--runs 3] [--url http://127.0.0.1:4173]
 *
 * 指标定义（写进 docs/perf-baseline.md，后续阶段对照）：
 *   - 冷启动：新上下文、禁用缓存，从 goto 到 body 出现 >40 字符文本的时间；
 *   - 1000 笔迹缩放：把 1000 条 4 点笔迹写进 localStorage，进入白板后
 *     连续 60 帧每帧派发一次 wheel（zoom in），统计 rAF 帧间隔 avg / P95。
 *
 * 为什么用合成 wheel 而不是鼠标拖拽：缩放是白板最重的路径（全量重绘 +
 * 缓存重建），合成分发可以在 CI 里稳定复现，不依赖指针设备。
 */

import { chromium } from 'playwright';

const args = process.argv.slice(2);
function argValue(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index > -1 ? args[index + 1] : fallback;
}

const RUNS = Number(argValue('runs', 3));
const URL = argValue('url', 'http://127.0.0.1:4173');
const STORAGE_KEY = 'omnimath-whiteboard-v1';

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function p95(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
}

/** 1000 条 4 点笔迹（确定性伪随机，保证每次基线可复现）。 */
function buildBoard() {
  let seed = 20261215;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const strokes = [];
  for (let i = 0; i < 1000; i++) {
    const x = rand() * 1600;
    const y = rand() * 900;
    const points = [];
    for (let p = 0; p < 4; p++) {
      points.push({ x: Math.round(x + p * 12), y: Math.round(y + Math.sin(p) * 8), t: p * 8 });
    }
    strokes.push({
      id: `baseline-${i}`,
      points,
      color: i % 3 === 0 ? '#0ea5e9' : i % 3 === 1 ? '#111827' : '#f97316',
      width: 2,
      style: 'pen',
    });
  }
  return { strokes, background: 'dot' };
}

async function measureColdStart(browser) {
  const samples = [];
  for (let i = 0; i < RUNS; i++) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const t0 = Date.now();
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.body.innerText.trim().length > 40, undefined, {
      timeout: 60_000,
    });
    const readyMs = Date.now() - t0;
    const nav = await page.evaluate(() => {
      const entry = performance.getEntriesByType('navigation')[0];
      if (!entry) return null;
      return {
        ttfb: Math.round(entry.responseStart),
        domContentLoaded: Math.round(entry.domContentLoadedEventEnd),
        load: Math.round(entry.loadEventEnd),
      };
    });
    samples.push({ readyMs, nav });
    await context.close();
  }
  return { samples, medianReadyMs: median(samples.map((s) => s.readyMs)) };
}

async function measureWhiteboardZoom(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.addInitScript(
    ([key, board]) => {
      window.localStorage.setItem(key, JSON.stringify(board));
    },
    [STORAGE_KEY, buildBoard()],
  );

  await page.goto(`${URL}/?view=whiteboard`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('canvas').length > 0, undefined, {
    timeout: 60_000,
  });
  // 等引擎完成首帧（缓存构建 1000 条笔迹）再开始计时。
  await page.waitForTimeout(1200);

  const frameStats = await page.evaluate(async () => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const frames = [];

    await new Promise((resolve) => {
      let count = 0;
      let last = performance.now();
      const tick = (now) => {
        frames.push(now - last);
        last = now;
        count += 1;
        if (count > 60) {
          resolve();
          return;
        }
        canvas.dispatchEvent(
          new WheelEvent('wheel', {
            deltaY: -120,
            clientX: cx,
            clientY: cy,
            bubbles: true,
            cancelable: true,
          }),
        );
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    const stable = frames.slice(5); // 丢弃前 5 帧（首帧包含预热成本）
    const sum = stable.reduce((a, b) => a + b, 0);
    return {
      frameCount: stable.length,
      avg: sum / stable.length,
      p95: [...stable].sort((a, b) => a - b)[Math.min(stable.length - 1, Math.floor(stable.length * 0.95))],
      max: Math.max(...stable),
    };
  });

  await context.close();
  if (!frameStats) return null;
  return {
    frameCount: frameStats.frameCount,
    avgMs: Number(frameStats.avg.toFixed(2)),
    p95Ms: Number(frameStats.p95.toFixed(2)),
    maxMs: Number(frameStats.max.toFixed(2)),
  };
}

const browser = await chromium.launch(
  process.env.PW_CHROME_PATH ? { executablePath: process.env.PW_CHROME_PATH } : {},
);
try {
  const coldStart = await measureColdStart(browser);
  const zoom = await measureWhiteboardZoom(browser);
  const report = {
    generatedAt: new Date().toISOString(),
    url: URL,
    runs: RUNS,
    coldStart,
    whiteboardZoom1000Strokes: zoom,
  };
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
