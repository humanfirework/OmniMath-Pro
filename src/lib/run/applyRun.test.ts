import { beforeEach, describe, expect, it } from 'vitest';
import { applyRunToWorkbench, detectScopeType } from './applyRun';
import type { CompiledDocument } from '@/lib/model/compile';
import type { LineOutcome } from '@/lib/model/run';
import type { EvalResult } from '@/lib/engine/types';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { seriesColor } from '@/lib/theme/series';
import { compileDocument } from '@/lib/model/compile';

function outcome(
  compiled: CompiledDocument,
  index: number,
  result: Partial<EvalResult> & Pick<EvalResult, 'success' | 'result' | 'latex' | 'type'>,
): LineOutcome {
  return { line: compiled.lines[index], result: { ...result } as EvalResult, diagnostic: null };
}

const SOURCE = ['plot(sin(x))', 'a = 3', 'plot3d(x^2 - y^2)'];

function compiledFixture(): CompiledDocument {
  return compileDocument(SOURCE.join('\n'), { docId: 'doc-1', mode: 'simple' });
}

beforeEach(() => {
  useWorkbenchStore.setState({
    plots: [],
    results: [],
    variables: {},
    currentResult: null,
  } as never);
});

describe('applyRunToWorkbench', () => {
  it('重跑替换上一批脚本图形，而不是叠加', () => {
    const compiled = compiledFixture();
    applyRunToWorkbench(compiled, [
      outcome(compiled, 0, { success: true, result: '', latex: '', type: 'plot', plotExpression: 'sin(x)', plotType: 'cartesian', plotRange: [-10, 10] }),
    ]);
    applyRunToWorkbench(compiled, [
      outcome(compiled, 0, { success: true, result: '', latex: '', type: 'plot', plotExpression: 'sin(x)', plotType: 'cartesian', plotRange: [-10, 10] }),
    ]);
    const plots = useWorkbenchStore.getState().plots;
    expect(plots).toHaveLength(1);
    expect(plots[0]).toMatchObject({ expression: 'sin(x)', origin: 'script', visible: true });
  });

  it('手动添加的图形在重跑时保留', () => {
    useWorkbenchStore.getState().addPlot({
      expression: 'cos(x)',
      xRange: [-10, 10],
      yRange: [-50, 50],
      color: '#111111',
      plotType: 'cartesian',
      visible: true,
      origin: 'manual',
    });
    const compiled = compiledFixture();
    applyRunToWorkbench(compiled, [
      outcome(compiled, 0, { success: true, result: '', latex: '', type: 'plot', plotExpression: 'sin(x)', plotType: 'cartesian' }),
    ]);
    const plots = useWorkbenchStore.getState().plots;
    expect(plots.map((p) => p.origin).sort()).toEqual(['manual', 'script']);
  });

  it('曲线按出现顺序取系列色，并允许调用方覆盖取色', () => {
    const compiled = compiledFixture();
    const a = outcome(compiled, 0, { success: true, result: '', latex: '', type: 'plot', plotExpression: 'sin(x)', plotType: 'cartesian' });
    const b = outcome(compiled, 0, { success: true, result: '', latex: '', type: 'plot', plotExpression: 'cos(x)', plotType: 'cartesian' });
    applyRunToWorkbench(compiled, [a, b]);
    expect(useWorkbenchStore.getState().plots.map((p) => p.color)).toEqual([seriesColor(0), seriesColor(1)]);

    applyRunToWorkbench(compiled, [a, b], { colorFor: (i) => `c${i}` });
    expect(useWorkbenchStore.getState().plots.map((p) => p.color)).toEqual(['c0', 'c1']);
  });

  it('赋值语句写入变量面板，结果带源码行号与文档 id', () => {
    const compiled = compiledFixture();
    const summary = applyRunToWorkbench(compiled, [
      outcome(compiled, 1, { success: true, result: '3', latex: '3', type: 'assignment', variables: { a: 3 } }),
    ]);
    expect(useWorkbenchStore.getState().variables.a).toMatchObject({ name: 'a', value: 3, type: 'number' });
    expect(summary.lastResult).toMatchObject({ line: 2, docId: 'doc-1', input: 'a = 3' });
    expect(summary.resultCount).toBe(1);
  });

  it('草稿清空（没有任何可执行行）时变量一并清掉', () => {
    useWorkbenchStore.getState().setVariable('stale', { name: 'stale', value: 1, type: 'number' });
    const compiled = compileDocument('', { docId: 'doc-1', mode: 'simple' });
    applyRunToWorkbench(compiled, []);
    expect(useWorkbenchStore.getState().variables).toEqual({});
  });

  it('分节符会清空变量，与引擎重置作用域保持一致', () => {
    useWorkbenchStore.getState().setVariable('stale', { name: 'stale', value: 1, type: 'number' });
    const compiled = compileDocument('---\n1 + 1', { docId: 'doc-1', mode: 'simple' });
    applyRunToWorkbench(compiled, [
      outcome(compiled, 1, { success: true, result: '2', latex: '2', type: 'number' }),
    ]);
    expect(useWorkbenchStore.getState().variables).toEqual({});
  });

  it('可信度与步骤穿过边界，不在 store 外丢失', () => {
    const compiled = compileDocument('diff(x^3)', { docId: 'doc-1', mode: 'simple' });
    applyRunToWorkbench(compiled, [
      outcome(compiled, 0, {
        success: true,
        result: '3x^2',
        latex: '3x^2',
        type: 'symbolic',
        steps: ['3x^{2}'],
        provenance: { status: 'EXACT', method: 'test' },
      }),
    ]);
    expect(useWorkbenchStore.getState().results[0]).toMatchObject({
      steps: ['3x^{2}'],
      provenance: { status: 'EXACT', method: 'test' },
    });
  });

  it('3D 曲面计入摘要但不进 2D 曲线列表', () => {
    const compiled = compiledFixture();
    const summary = applyRunToWorkbench(compiled, [
      outcome(compiled, 2, { success: true, result: '', latex: '', type: 'plot', plotExpression: 'x^2 - y^2', plotType: 'surface3d' }),
    ]);
    expect(summary.surface3dAdded).toBe(true);
    expect(summary.plotAdded).toBe(false);
    expect(summary.runPlots).toEqual([]);
  });

  it('3D 曲面默认定义域是 [-5, 5]²，而不是 2D 曲线的 ±50 占位', () => {
    const compiled = compiledFixture();
    applyRunToWorkbench(compiled, [
      outcome(compiled, 2, { success: true, result: '', latex: '', type: 'plot', plotExpression: 'sin(x) * cos(y)', plotType: 'surface3d' }),
    ]);
    const surface = useWorkbenchStore.getState().plots.find((p) => p.plotType === 'surface3d');
    expect(surface?.xRange).toEqual([-5, 5]);
    expect(surface?.yRange).toEqual([-5, 5]);
  });

  it('plot3d(expr, a, b) 的显式范围同时用于 x 与 y', () => {
    const compiled = compiledFixture();
    applyRunToWorkbench(compiled, [
      outcome(compiled, 2, { success: true, result: '', latex: '', type: 'plot', plotExpression: 'x*y', plotType: 'surface3d', plotRange: [-2, 2] }),
    ]);
    const surface = useWorkbenchStore.getState().plots.find((p) => p.plotType === 'surface3d');
    expect(surface?.xRange).toEqual([-2, 2]);
    expect(surface?.yRange).toEqual([-2, 2]);
  });

  it('实时运行不写历史，但图形与变量照常更新，并带回每条图的 id 与行号', () => {
    const compiled = compiledFixture();
    const summary = applyRunToWorkbench(
      compiled,
      [
        outcome(compiled, 0, { success: true, result: '', latex: '', type: 'plot', plotExpression: 'sin(x)', plotType: 'cartesian' }),
        outcome(compiled, 1, { success: true, result: '3', latex: '3', type: 'assignment', variables: { a: 3 } }),
      ],
      { recordHistory: false },
    );
    expect(useWorkbenchStore.getState().results).toEqual([]);
    expect(summary.lastResult).toBeNull();
    expect(useWorkbenchStore.getState().variables.a).toBeDefined();
    expect(summary.plots).toHaveLength(1);
    expect(summary.plots[0]).toMatchObject({ line: 1, plotType: 'cartesian', visible: true });
    expect(useWorkbenchStore.getState().plots[0].id).toBe(summary.plots[0].id);
  });
});

describe('detectScopeType', () => {
  it('区分数字、矩阵、复数、函数、单位与布尔', () => {
    expect(detectScopeType(1)).toBe('number');
    expect(detectScopeType(true)).toBe('boolean');
    expect(detectScopeType('x')).toBe('string');
    expect(detectScopeType(() => 1)).toBe('function');
    expect(detectScopeType([[1, 2]])).toBe('matrix');
    expect(detectScopeType({ re: 1, im: 2 })).toBe('complex');
    expect(detectScopeType({ valueOf: () => [1], toJSON: () => ({}) })).toBe('matrix');
    expect(detectScopeType({ valueOf: () => 5, toJSON: () => ({}) })).toBe('number');
    expect(detectScopeType({ toJSON: () => ({}), mathjs: 'Unit' })).toBe('unit');
    expect(detectScopeType(null)).toBe('string');
  });
});
