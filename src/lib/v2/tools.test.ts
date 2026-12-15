import { describe, expect, it } from 'vitest';
import { runV2Tool, V2_TOOL_DEFS } from './tools';

/**
 * 新壳工具注册表的契约测试：
 * 每个工具必须真的产出产物（而不是只回一句文本），并且参数缺失/非法时
 * 明确失败而不是静默通过。
 */

describe('V2 工具注册表', () => {
  it('注册表里的每个工具都有 name 与 description', () => {
    expect(V2_TOOL_DEFS.length).toBeGreaterThanOrEqual(5);
    for (const def of V2_TOOL_DEFS) {
      expect(def.function.name).toBeTruthy();
      expect(def.function.description.length).toBeGreaterThan(8);
    }
  });

  it('plot_function 创建 2D 产物，默认范围 [-10, 10]', async () => {
    const res = await runV2Tool('plot_function', { expressions: ['sin(x)', 'cos(x)'] });
    expect(res.ok).toBe(true);
    expect(res.artifact?.kind).toBe('plot2d');
    if (res.artifact?.kind === 'plot2d') {
      expect(res.artifact.expressions).toEqual(['sin(x)', 'cos(x)']);
      expect(res.artifact.xRange).toEqual([-10, 10]);
    }
    expect(res.content).toContain(res.artifact!.id);
  });

  it('plot_function 支持表达式字符串与自定义范围', async () => {
    const res = await runV2Tool('plot_function', { expressions: 'x^2', x_range: [0, 5] });
    expect(res.ok).toBe(true);
    if (res.artifact?.kind === 'plot2d') {
      expect(res.artifact.expressions).toEqual(['x^2']);
      expect(res.artifact.xRange).toEqual([0, 5]);
    }
  });

  it('plot_function 空表达式 → 失败且不产生产物', async () => {
    const res = await runV2Tool('plot_function', { expressions: [] });
    expect(res.ok).toBe(false);
    expect(res.artifact).toBeUndefined();
  });

  it('plot_surface 创建 3D 产物', async () => {
    const res = await runV2Tool('plot_surface', { expression: 'x^2 - y^2' });
    expect(res.ok).toBe(true);
    if (res.artifact?.kind === 'plot3d') {
      expect(res.artifact.expression).toBe('x^2 - y^2');
      expect(res.artifact.xRange).toEqual([-5, 5]);
      expect(res.artifact.yRange).toEqual([-5, 5]);
    }
  });

  it('calculate 真实求值并产出 calc 产物', async () => {
    const res = await runV2Tool('calculate', { expression: 'sqrt(2)' });
    expect(res.ok).toBe(true);
    expect(res.artifact?.kind).toBe('calc');
    if (res.artifact?.kind === 'calc') {
      expect(Number(res.artifact.result)).toBeCloseTo(Math.SQRT2, 6);
    }
  });

  it('calculate 非法表达式 → 失败而不是抛异常', async () => {
    const res = await runV2Tool('calculate', { expression: '1 +* 2' });
    expect(res.ok).toBe(false);
  });

  it('solve_equation 给出方程的根', async () => {
    const res = await runV2Tool('solve_equation', { equation: 'x^2 - 5x + 6 = 0', variable: 'x' });
    expect(res.ok).toBe(true);
    expect(res.artifact?.kind).toBe('calc');
    const text = res.artifact?.kind === 'calc' ? res.artifact.result : '';
    expect(text).toMatch(/2/);
    expect(text).toMatch(/3/);
  });

  it('write_note 创建 note 产物', async () => {
    const res = await runV2Tool('write_note', {
      title: '导数的几何意义',
      content: '导数是切线斜率。\n\n$$f\'(x) = \\lim_{h\\to 0}\\frac{f(x+h)-f(x)}{h}$$',
    });
    expect(res.ok).toBe(true);
    expect(res.artifact?.kind).toBe('note');
    expect(res.artifact?.title).toBe('导数的几何意义');
  });

  it('未知工具返回失败，不抛异常', async () => {
    const res = await runV2Tool('no_such_tool', {});
    expect(res.ok).toBe(false);
    expect(res.content).toContain('no_such_tool');
  });
});
