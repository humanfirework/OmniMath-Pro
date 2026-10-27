/**
 * 2D 重采样次数基线（§19.4 的仪器：数「次数」而不是数毫秒）。
 *
 * 为什么数次数：内核单次成本已实测低于帧预算（§19.2），所以卡顿只可能来自
 * 「同一件事被算了多次」。次数与机器快慢无关 —— 这里 1 次就是 1 次，因此这种
 * 断言可证伪、能当验收线；而浏览器帧时测量会被后台标签页的 1Hz 定时器节流污染
 * （§19.1），不可靠。
 *
 * 一个实现事实（本轮查证）：主绘制路径走的是 **`sampleCurve`**，不是
 * `sampleFunction` —— `Plot2DPanel` 给每条曲线都建了 `curveSpecs`
 * （`Plot2DPanel.tsx:220` `out[p.id] = specEdits[p.id] ?? defaultSpecForPlot(p)`），
 * 而 `Plot2DCanvas` 的采样分支是「有 spec 就用 spec」。所以按 sampleFunction 计数
 * 会量到 0 次，得到假结论。
 *
 * 锁住两条不变量：
 *   1. 隐藏的曲线不进入任何一次采样（canvas 与自适应 Y 都不牵连它）；
 *   2. 隐藏的曲线不影响自适应 Y —— 关掉大振幅曲线后视口应当立刻收紧。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { Plot2DPanel } from '../Plot2DPanel';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { sampleCurve, type Curve2DSpec } from '@/lib/plots/plot2d';
import { bumpScopeVersion } from '@/lib/engine/mathInstance';

vi.mock('@/lib/plots/plot2d', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/plots/plot2d')>();
  return { ...mod, sampleCurve: vi.fn(mod.sampleCurve) };
});

const sampled = vi.mocked(sampleCurve);

type PlotIn = ReturnType<typeof useWorkbenchStore.getState>['plots'][number];

function plot(expression: string, visible: boolean): PlotIn {
  return {
    expression,
    plotType: 'cartesian',
    xRange: [-10, 10],
    yRange: [-2, 2],
    color: '#22d3ee',
    visible,
  } as PlotIn;
}

function renderPanelWith(plots: PlotIn[]) {
  act(() => {
    const s = useWorkbenchStore.getState();
    s.clearPlots();
    for (const p of plots) s.addPlot(p);
  });
  sampled.mockClear();
  let container: HTMLElement;
  let unmount: () => void;
  act(() => {
    const r = render(<Plot2DPanel />);
    container = r.container;
    unmount = r.unmount;
  });
  // 用例之间必须真卸载：面板读的是同一个全局 store，留着上一个实例会让它
  // 跟着下一次 setState 重渲染，读到的就不是本用例的画面了。
  return { container: container!, unmount: unmount! };
}

/** 本轮所有采样调用涉及的表达式（去重、排序）。笛卡尔曲线的表达式在 `exprX`。 */
function sampledExpressions(): string[] {
  const exprs = sampled.mock.calls.map((c) => (c[0] as Curve2DSpec)?.exprX ?? '');
  return [...new Set(exprs.filter(Boolean))].sort();
}

beforeEach(() => {
  global.ResizeObserver = vi.fn(function () {
    return { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() };
  }) as unknown as typeof ResizeObserver;
  global.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
    setTimeout(() => cb(Date.now()), 0);
    return 0;
  }) as unknown as typeof requestAnimationFrame;
  global.cancelAnimationFrame = vi.fn() as unknown as typeof cancelAnimationFrame;

  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false, media: query, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    })),
  });
  Element.prototype.getBoundingClientRect = vi.fn(() => ({
    x: 0, y: 0, width: 800, height: 600, top: 0, right: 800, bottom: 600, left: 0,
    toJSON: () => ({}),
  })) as unknown as typeof Element.prototype.getBoundingClientRect;

  const ctx: Record<string, unknown> = {};
  for (const name of ['save', 'restore', 'scale', 'translate', 'clearRect', 'fillRect',
    'beginPath', 'moveTo', 'lineTo', 'bezierCurveTo', 'quadraticCurveTo', 'closePath',
    'stroke', 'fill', 'setLineDash', 'arc', 'rect', 'setTransform', 'transform',
    'drawImage', 'clip', 'fillText', 'strokeText', 'ellipse', 'roundRect', 'putImageData']) {
    ctx[name] = vi.fn();
  }
  ctx.getImageData = vi.fn(() => ({ data: new Uint8ClampedArray(100), width: 5, height: 5 }));
  ctx.measureText = vi.fn(() => ({ width: 10 }));
  ctx.createLinearGradient = vi.fn(() => ({ addColorStop: vi.fn() }));
  ctx.getTransform = vi.fn(() => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }));
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ctx) as unknown as typeof HTMLCanvasElement.prototype.getContext;

  useWorkbenchStore.setState({
    plots: [], curveSets: [], viewMode: 'workbench', activePreviewTab: 'plot2d',
    editorVisible: true, previewVisible: true,
  });
});

// 本仓没有全局 setup 文件，testing-library 不会自动卸载；不清就留下一个
// 仍订阅 store 的面板实例，下一个用例的采样次数会被它污染成「看起来翻倍」。
afterEach(() => cleanup());

describe('隐藏的曲线不参与重采样', () => {
  it('6 条曲线里显示 3 条：被采样到的表达式恰好是可见的那 3 条', () => {
    const plots = [
      plot('sin(x)', true), plot('cos(x)', true), plot('tan(x)', true),
      plot('x^3', false), plot('exp(x)', false), plot('log(x)', false),
    ];
    renderPanelWith(plots);

    expect(sampledExpressions()).toEqual(['cos(x)', 'sin(x)', 'tan(x)']);
  });

  it('一次 scope 变更后：仍然只重采样可见曲线', () => {
    renderPanelWith([plot('sin(x)', true), plot('cos(x)', true), plot('x^3', false)]);

    sampled.mockClear();
    act(() => {
      bumpScopeVersion();
    });
    // 确实发生了重采样（否则本用例只是空转），且涉及面没扩散到隐藏曲线。
    expect(sampled.mock.calls.length).toBeGreaterThan(0);
    expect(sampledExpressions()).toEqual(['cos(x)', 'sin(x)']);

    /**
     * 一次 scope 变更的最少重算遍数 = 3：
     *   1. 自适应 Y（每条 300 点）
     *   2. 画布低质量预览（`Plot2DCanvas.tsx:547-565` 的质量握手：scope 一变
     *      就立刻降采样，保证拖动跟手）
     *   3. 画布恢复全精度（按上一帧耗时 80/120/200 ms 后重算）
     * 2 条可见曲线 → 至多 6 次。本轮之前实测是 11 次：导出用的 800 点 pass
     * 在每次变更都白算、已关闭的放大对话框也在采样、隐藏曲线也被牵连。
     * 再往上涨就说明有人把「只在需要时才算」的东西挪回了渲染作用域。
     */
    expect(sampled.mock.calls.length).toBeLessThanOrEqual(2 * 3);
  });
});

describe('隐藏的曲线不影响自适应 Y', () => {
  /** 从面板底部的读数里取出 y 区间上界。 */
  function readYUpper(container: HTMLElement): number {
    const m = container.textContent?.match(/y ∈ \[-?([\d.]+),\s*(-?[\d.]+)\]/);
    expect(m, `没在面板里找到 y ∈ 读数：${container.textContent?.slice(0, 300)}`).toBeTruthy();
    return Math.abs(Number(m![2]));
  }

  it('大振幅曲线隐藏后，视口立刻收紧到可见曲线', () => {
    const a = renderPanelWith([plot('sin(x)', true), plot('1e6*sin(x)', false)]);
    const hiddenUpper = readYUpper(a.container);
    a.unmount();

    const b = renderPanelWith([plot('sin(x)', true), plot('1e6*sin(x)', true)]);
    const shownUpper = readYUpper(b.container);
    b.unmount();

    // 隐藏时视口仍是 O(1)；参与自适应时被撑到 ~1e6。
    expect(hiddenUpper).toBeLessThan(10);
    expect(shownUpper).toBeGreaterThan(1e4);
  });
});
