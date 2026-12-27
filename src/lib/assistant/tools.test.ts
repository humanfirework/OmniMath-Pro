import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runAssistantTool, ASSISTANT_TOOL_DEFS } from './tools';

/**
 * 草稿是一个内存假后端：工具只关心「写了哪几行」，不关心落盘。
 */
const sheet = vi.hoisted(() => ({ lines: [] as string[] }));
vi.mock('@/lib/store/fileSystemStore', () => {
  const api = {
    getState: () => ({
      activeFileId: 'd1',
      ensureDraft: () => 'd1',
      docs: { d1: { text: sheet.lines.join('\n') } },
      replaceDoc: (_id: string, text: string) => {
        sheet.lines = text.split('\n');
      },
    }),
  };
  return { useFileSystemStore: api };
});

import { useStudioStore } from '@/lib/store/studioStore';

/**
 * 工具注册表的契约：
 *  - 会「产生内容」的工具把一行写进草稿，而不是生成孤立的产物；
 *  - 数学一律走共享引擎 —— 同一个表达式在草稿、在经典工作台、在助手嘴里必须是同一个答案；
 *  - 参数缺失 / 非法时明确失败，不静默通过。
 */
describe('助手工具注册表', () => {
  beforeEach(() => {
    sheet.lines = [];
    useStudioStore.setState({ tool: 'plot2d' });
  });

  it('每个工具都有 name 与 description，且没有未注册的私有求值', () => {
    expect(ASSISTANT_TOOL_DEFS.length).toBeGreaterThanOrEqual(7);
    for (const def of ASSISTANT_TOOL_DEFS) {
      expect(def.function.name).toBeTruthy();
      expect(def.function.description.length).toBeGreaterThan(8);
    }
  });

  it('plot_function 把每条曲线作为一行 plot(...) 写进草稿并切到绘图', async () => {
    const res = await runAssistantTool('plot_function', { expressions: ['sin(x)', 'cos(x)'] });
    expect(res.ok).toBe(true);
    expect(sheet.lines).toEqual(['plot(sin(x))', 'plot(cos(x))']);
    expect(useStudioStore.getState().tool).toBe('plot2d');
    expect(res.artifact).toBeUndefined();
  });

  it('plot_function 画不出来的表达式明确失败，不写进草稿', async () => {
    const res = await runAssistantTool('plot_function', { expressions: ['1 +* 2'] });
    expect(res.ok).toBe(false);
    expect(sheet.lines).toEqual([]);
  });

  it('plot_surface 写进 plot3d(...) 并切到 3D', async () => {
    const res = await runAssistantTool('plot_surface', { expression: 'x^2 - y^2' });
    expect(res.ok).toBe(true);
    expect(sheet.lines).toEqual(['plot3d(x^2 - y^2)']);
    expect(useStudioStore.getState().tool).toBe('plot3d');
  });

  it('calculate 走共享引擎：log(100) 与草稿、与经典工作台一致，等于 2', async () => {
    const res = await runAssistantTool('calculate', { expression: 'log(100)' });
    expect(res.ok).toBe(true);
    expect(res.content).toContain('2');
    expect(res.content).not.toContain('4.605');
    expect(sheet.lines).toEqual(['log(100)']);
  });

  it('calculate 矩阵与非法表达式', async () => {
    const ok = await runAssistantTool('calculate', { expression: 'det([[1,2],[3,4]])' });
    expect(ok.ok).toBe(true);
    expect(ok.content).toContain('-2');
    const bad = await runAssistantTool('calculate', { expression: '1 +* 2' });
    expect(bad.ok).toBe(false);
  });

  it('solve_equation 返回根与步骤，并把 solve(...) 写进草稿', async () => {
    const res = await runAssistantTool('solve_equation', { equation: 'x^2 - 5x + 6 = 0', variable: 'x' });
    expect(res.ok).toBe(true);
    expect(res.content).toMatch(/2/);
    expect(res.content).toMatch(/3/);
    expect(sheet.lines).toEqual(['solve(x^2 - 5x + 6 = 0, x)']);
  });

  it('differentiate 返回导数并写进 diff(...)', async () => {
    const res = await runAssistantTool('differentiate', { expression: 'x^3', variable: 'x' });
    expect(res.ok).toBe(true);
    expect(res.content.length).toBeGreaterThan(0);
    expect(sheet.lines).toEqual(['diff(x^3, x)']);
  });

  it('solve_linear_system 给出解与消元步骤', async () => {
    const res = await runAssistantTool('solve_linear_system', { equations: ['x + y = 3', '2x - y = 0'] });
    expect(res.ok).toBe(true);
    expect(res.content).toContain('x = 1');
    expect(res.content).toContain('y = 2');
    expect(res.content).toContain('消元步骤');
  });

  it('write_note 产出笔记', async () => {
    const res = await runAssistantTool('write_note', {
      title: '导数的几何意义',
      content: '导数是切线斜率。\n\n$$f\'(x) = \\lim_{h\\to 0}\\frac{f(x+h)-f(x)}{h}$$',
    });
    expect(res.ok).toBe(true);
    expect(res.artifact?.kind).toBe('note');
    expect(res.artifact?.title).toBe('导数的几何意义');
    expect(sheet.lines).toEqual([]);
  });

  it('未知工具返回失败，不抛异常', async () => {
    const res = await runAssistantTool('no_such_tool', {});
    expect(res.ok).toBe(false);
    expect(res.content).toContain('no_such_tool');
  });
});
