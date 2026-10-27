import { describe, it, expect } from 'vitest';
import {
  panelBounds,
  panelFileName,
  panelToAnimatedSvg,
  panelToManimScene,
} from './manimExport';
import type { RunResultPanel } from '@/lib/store/runResultsStore';

function plotPanel(): RunResultPanel {
  return {
    id: 'p1',
    title: 'sin 曲线',
    kind: 'plot',
    curves: [
      {
        id: 'c1',
        label: 'sin',
        color: '#a78bfa',
        width: 2,
        points: Array.from({ length: 50 }, (_, i) => [i / 5, Math.sin(i / 5)] as [number, number]),
      },
      { id: 'c2', label: 'hidden', color: '#fff', width: 1, points: [[0, 0], [1, 1]], visible: false },
    ],
    createdAt: 0,
  };
}

function animPanel(): RunResultPanel {
  return {
    id: 'p2',
    title: '动画',
    kind: 'animation',
    curves: [],
    animation: {
      fps: 24,
      frames: [
        Array.from({ length: 60 }, (_, i) => [i / 6, Math.sin(i / 6)] as [number, number]),
        Array.from({ length: 60 }, (_, i) => [i / 6, Math.cos(i / 6)] as [number, number]),
      ],
    },
    createdAt: 0,
  };
}

describe('manimExport', () => {
  it('panelBounds 计算包围盒并留边距', () => {
    const b = panelBounds(plotPanel());
    expect(b.xMin).toBeLessThan(0);
    expect(b.xMax).toBeGreaterThan(9.8);
    expect(b.yMax).toBeGreaterThan(1);
  });

  it('panelBounds 空数据回退到默认范围', () => {
    const b = panelBounds({ id: 'e', title: '空', kind: 'plot', curves: [], createdAt: 0 });
    expect(b.xMin).toBe(-5);
    expect(b.xMax).toBe(5);
  });

  it('manim 脚本包含 Axes / VMobject / 隐藏曲线被排除', () => {
    const py = panelToManimScene(plotPanel());
    expect(py).toContain('class OmniMathScene(Scene):');
    expect(py).toContain('Axes(');
    expect(py).toContain('#a78bfa');
    expect(py).not.toContain('"hidden"');
    expect(py).toContain('manim -pqh');
  });

  it('manim 动画脚本生成 Transform 循环', () => {
    const py = panelToManimScene(animPanel());
    expect(py).toContain('Transform(trace, nxt)');
    expect(py).toContain('frames = [');
  });

  it('SVG 静态导出包含路径与坐标轴', () => {
    const svg = panelToAnimatedSvg(plotPanel());
    expect(svg).toContain('<svg xmlns');
    expect(svg).toContain('stroke="#a78bfa"');
    expect(svg).toContain('sin');
  });

  it('SVG 动画导出包含 SMIL animate 且每帧点数一致', () => {
    const svg = panelToAnimatedSvg(animPanel());
    expect(svg).toContain('<animate attributeName="d"');
    // 两帧 d 值以分号分隔
    const values = /values="([^"]+)"/.exec(svg)?.[1] ?? '';
    expect(values.split(';').length).toBe(2);
  });

  it('panelFileName 清洗非法字符', () => {
    expect(panelFileName({ id: 'x', title: 'a/b\\c:d', kind: 'plot', curves: [], createdAt: 0 })).toBe('a_b_c_d');
  });
});
