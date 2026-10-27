/**
 * 持久化回归：曲线的「来源」不能丢。
 *
 * 背景：`sanitizePlot` 从 localStorage 重建 `PlotConfig` 时漏掉了 `origin`，
 * 于是刷新一次之后，用户手动添加的 3D 曲面（origin: 'manual'）变回
 * undefined，下一次运行脚本时被 `clearScriptPlots` 当成脚本产物清掉。
 * 这条测试锁住「重建必须保留 origin / figureId」。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useWorkbenchStore, STORAGE_KEY, type PlotConfig } from './workbench';

function plot(overrides: Partial<PlotConfig>): PlotConfig {
  return {
    id: 'p1',
    expression: 'sin(x)',
    xRange: [-10, 10],
    yRange: [-5, 5],
    color: '#2dd4bf',
    plotType: 'cartesian',
    visible: true,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  useWorkbenchStore.setState({ plots: [] });
});

describe('loadFromStorage — 曲线来源', () => {
  it('保留 origin 与 figureId', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        plots: [
          plot({ id: 'manual-1', origin: 'manual', expression: 'x^2+y^2' }),
          plot({ id: 'quick-1', origin: 'quick', expression: 'r = 2' }),
          plot({ id: 'script-1', origin: 'script', figureId: 'doc:fabc1234' }),
        ],
      }),
    );

    useWorkbenchStore.getState().loadFromStorage();
    const plots = useWorkbenchStore.getState().plots;
    expect(plots).toHaveLength(3);
    expect(plots[0].origin).toBe('manual');
    expect(plots[1].origin).toBe('quick');
    expect(plots[2].origin).toBe('script');
    expect(plots[2].figureId).toBe('doc:fabc1234');
  });

  it('老数据没有 origin 时保持 undefined（等价于 script）', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ plots: [plot({ id: 'legacy' })] }));
    useWorkbenchStore.getState().loadFromStorage();
    expect(useWorkbenchStore.getState().plots[0].origin).toBeUndefined();
  });

  it('非法 origin 被丢弃而不是原样带入', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ plots: [plot({ id: 'bad', origin: 'hacked' as never })] }),
    );
    useWorkbenchStore.getState().loadFromStorage();
    expect(useWorkbenchStore.getState().plots[0].origin).toBeUndefined();
  });
});

describe('clearScriptPlots — 只清脚本产物', () => {
  it('manual / quick 保留，script 与 legacy 清掉', () => {
    useWorkbenchStore.setState({
      plots: [
        plot({ id: 'manual-1', origin: 'manual' }),
        plot({ id: 'quick-1', origin: 'quick' }),
        plot({ id: 'script-1', origin: 'script' }),
        plot({ id: 'legacy' }),
      ],
    });

    useWorkbenchStore.getState().clearScriptPlots();

    const ids = useWorkbenchStore.getState().plots.map((p) => p.id);
    expect(ids).toEqual(['manual-1', 'quick-1']);
  });

  it('重复调用是幂等的', () => {
    useWorkbenchStore.setState({ plots: [plot({ id: 'manual-1', origin: 'manual' })] });
    useWorkbenchStore.getState().clearScriptPlots();
    useWorkbenchStore.getState().clearScriptPlots();
    expect(useWorkbenchStore.getState().plots).toHaveLength(1);
  });
});

describe('落盘内容', () => {
  it('plots 里的 origin 会被写回 localStorage', () => {
    vi.useFakeTimers();
    try {
      useWorkbenchStore.setState({ plots: [plot({ id: 'm', origin: 'manual' })] });
      useWorkbenchStore.getState().saveToStorage();
      vi.advanceTimersByTime(500);
      const raw = localStorage.getItem(STORAGE_KEY);
      expect(raw).toBeTruthy();
      const parsed = JSON.parse(raw!) as { plots: PlotConfig[] };
      expect(parsed.plots[0].origin).toBe('manual');
    } finally {
      vi.useRealTimers();
    }
  });
});
