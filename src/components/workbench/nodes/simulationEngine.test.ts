/**
 * Simulation engine tests — 连续状态（integrator / first-order）、RK4、RKF45、
 * 代数环不动点求解、过零事件。
 */

import { describe, it, expect } from 'vitest';
import {
  runSimulation,
  findIgnoredConnectedNodes,
  findCyclePath,
  canCloseLoopWithSimEngine,
  type SimConfig,
} from './simulationEngine';
import type { PipelineNode, PipelineEdge } from './pipelineEngine';

function node(id: string, type: string, config: Record<string, unknown> = {}): PipelineNode {
  return { id, type, position: { x: 0, y: 0 }, config };
}

function edge(id: string, from: string, fromPort: string, to: string, toPort: string): PipelineEdge {
  return { id, from, fromPort, to, toPort };
}

const last = (arr: number[]): number => arr[arr.length - 1];

describe('simulation — integrator 连续状态', () => {
  it('euler：常输入 1 的积分器在 t=1 时 ≈ 1', () => {
    const nodes = [
      node('c', 'sim-constant', { value: 1 }),
      node('int', 'sim-integrator', { initialCondition: 0 }),
      node('s', 'sim-scope'),
    ];
    const edges = [
      edge('e1', 'c', 'out', 'int', 'u'),
      edge('e2', 'int', 'out', 's', 'u'),
    ];
    const r = runSimulation(nodes, edges, { t0: 0, tEnd: 1, method: 'euler', dt: 0.01 });
    expect(r.series['s'].length).toBeGreaterThan(2);
    expect(last(r.series['s'])).toBeCloseTo(1, 1);
  });

  it('rk4：常输入 1 的积分器在 t=1 时精确 ≈ 1', () => {
    const nodes = [
      node('c', 'sim-constant', { value: 1 }),
      node('int', 'sim-integrator', { initialCondition: 0 }),
      node('s', 'sim-scope'),
    ];
    const edges = [
      edge('e1', 'c', 'out', 'int', 'u'),
      edge('e2', 'int', 'out', 's', 'u'),
    ];
    const r = runSimulation(nodes, edges, { t0: 0, tEnd: 1, method: 'rk4', dt: 0.01 });
    expect(last(r.series['s'])).toBeCloseTo(1, 4);
  });
});

describe('simulation — first-order 连续状态（RK 精度）', () => {
  const nodes = [
    node('step', 'sim-step', { stepTime: 0, initialValue: 0, finalValue: 1 }),
    node('fo', 'sim-first-order', { timeConstant: 1, initialOutput: 0 }),
    node('s', 'sim-scope'),
  ];
  const edges = [
    edge('e1', 'step', 'out', 'fo', 'u'),
    edge('e2', 'fo', 'out', 's', 'u'),
  ];
  // 解析解 y(t) = 1 − e^(−t/T)，T=1, t=1 ⇒ 0.63212
  const ANALYTIC = 1 - Math.exp(-1);

  it('rk4 比 euler 更接近解析解', () => {
    const euler = runSimulation(nodes, edges, { t0: 0, tEnd: 1, method: 'euler', dt: 0.05 });
    const rk4 = runSimulation(nodes, edges, { t0: 0, tEnd: 1, method: 'rk4', dt: 0.05 });
    const eErr = Math.abs(last(euler.series['s']) - ANALYTIC);
    const rErr = Math.abs(last(rk4.series['s']) - ANALYTIC);
    expect(rErr).toBeLessThan(eErr);
    expect(rErr).toBeLessThan(1e-3);
  });

  it('rkf45 自适应：误差很小', () => {
    const r = runSimulation(nodes, edges, { t0: 0, tEnd: 1, method: 'rkf45', dt: 0.1 });
    expect(Math.abs(last(r.series['s']) - ANALYTIC)).toBeLessThan(1e-3);
  });
});

describe('simulation — 代数环不动点求解', () => {
  it('环路 sum = 2 + 0.5·sum → sum=4', () => {
    const nodes = [
      node('c', 'sim-constant', { value: 2 }),
      node('sum', 'sim-sum', { signs: '++' }),
      node('g', 'sim-gain', { gain: 0.5 }),
      node('s', 'sim-scope'),
    ];
    const edges = [
      edge('e1', 'c', 'out', 'sum', 'in1'),
      edge('e2', 'sum', 'out', 'g', 'u'),
      edge('e3', 'g', 'out', 'sum', 'in2'),
      edge('e4', 'sum', 'out', 's', 'u'),
    ];
    const r = runSimulation(nodes, edges, { t0: 0, tEnd: 1, method: 'euler', dt: 0.1 });
    expect(last(r.series['s'])).toBeCloseTo(4, 6);
  });
});

describe('simulation — 过零事件', () => {
  it('正弦信号跨零产生事件', () => {
    const nodes = [
      node('sine', 'sim-sine', { amplitude: 1, frequency: 0.5, phase: 0, bias: 0 }),
      node('s', 'sim-scope'),
    ];
    const edges = [edge('e1', 'sine', 'out', 's', 'u')];
    const r = runSimulation(nodes, edges, { t0: 0, tEnd: 2, method: 'euler', dt: 0.01 });
    expect(r.events.length).toBeGreaterThan(0);
  });
});

describe('findIgnoredConnectedNodes — 混合图不得静默忽略', () => {
  it('与仿真块相连的非仿真节点会被列出（此前被静默跳过）', () => {
    const nodes = [
      node('expr', 'expression'),
      node('gain', 'sim-gain', { gain: 2 }),
      node('scope', 'sim-scope'),
    ];
    const edges = [
      edge('e1', 'expr', 'out', 'gain', 'u'),
      edge('e2', 'gain', 'out', 'scope', 'in'),
    ];
    expect(findIgnoredConnectedNodes(nodes, edges)).toEqual(['expr']);
  });

  it('未与仿真块相连的普通节点不算被忽略（常规数据流图不受影响）', () => {
    const nodes = [node('a', 'number-input'), node('b', 'arithmetic')];
    const edges = [edge('e1', 'a', 'out', 'b', 'x')];
    expect(findIgnoredConnectedNodes(nodes, edges)).toEqual([]);
  });

  it('纯仿真图不产生任何忽略项', () => {
    const nodes = [node('sine', 'sim-sine'), node('scope', 'sim-scope')];
    const edges = [edge('e1', 'sine', 'out', 'scope', 'in')];
    expect(findIgnoredConnectedNodes(nodes, edges)).toEqual([]);
  });

  it('反向连接（仿真 → 非仿真）同样要报告', () => {
    const nodes = [node('gain', 'sim-gain'), node('disp', 'display')];
    const edges = [edge('e1', 'gain', 'out', 'disp', 'in')];
    expect(findIgnoredConnectedNodes(nodes, edges)).toEqual(['disp']);
  });

  it('悬空边指向不存在的节点时不崩溃', () => {
    const nodes = [node('expr', 'expression')];
    const edges = [edge('e1', 'expr', 'out', 'ghost', 'u')];
    expect(() => findIgnoredConnectedNodes(nodes, edges)).not.toThrow();
    expect(findIgnoredConnectedNodes(nodes, edges)).toEqual([]);
  });
});

describe('findCyclePath / canCloseLoopWithSimEngine — 反馈环放行判据', () => {
  it('不构成回路时返回 null 且放行', () => {
    const edges = [edge('e1', 'a', 'out', 'b', 'u')];
    expect(findCyclePath(edges, 'b', 'c')).toBeNull();
    expect(canCloseLoopWithSimEngine(
      [node('a', 'sim-constant'), node('b', 'sim-gain'), node('c', 'sim-scope')],
      edges, 'b', 'c',
    )).toBe(true);
  });

  it('找出回路的成员节点', () => {
    const edges = [
      edge('e1', 'a', 'out', 'b', 'u'),
      edge('e2', 'b', 'out', 'c', 'u'),
    ];
    const path = findCyclePath(edges, 'c', 'a');
    expect(path).not.toBeNull();
    expect(new Set(path)).toEqual(new Set(['a', 'b', 'c']));
  });

  it('自环也算回路', () => {
    expect(findCyclePath([], 'x', 'x')).toEqual(['x']);
  });

  it('全仿真块组成的环 → 放行（交给代数环/状态积分求解）', () => {
    const nodes = [
      node('g', 'sim-gain', { gain: 0.5 }),
      node('int', 'sim-integrator', { initialCondition: 1 }),
    ];
    const edges = [edge('e1', 'int', 'out', 'g', 'u')];
    // 再加 g → int 就成环
    expect(canCloseLoopWithSimEngine(nodes, edges, 'g', 'int')).toBe(true);
  });

  it('环上混有非仿真节点 → 拒绝（那些块会被仿真路径忽略，留下无值输入）', () => {
    const nodes = [
      node('g', 'sim-gain', { gain: 2 }),
      node('expr', 'expression', { expr: 'x+1' }),
    ];
    const edges = [edge('e1', 'expr', 'out', 'g', 'u')];
    expect(canCloseLoopWithSimEngine(nodes, edges, 'g', 'expr')).toBe(false);
  });

  it('非仿真块的计算值可按常量注入仿真（此前被静默丢弃）', () => {
    // 用户语义：expression 块算出 2，连到 gain(×3) 上 → 仿真输出应为 6，
    // 而不是「该节点不参与仿真、输入恒为 0」。
    const nodes = [node('g', 'sim-gain', { gain: 3 }), node('s', 'sim-scope')];
    const edges = [
      edge('e1', 'expr', 'out', 'g', 'u'),   // 'expr' 不是仿真块，也不在 nodes 里
      edge('e2', 'g', 'out', 's', 'u'),
    ];
    const without = runSimulation(nodes, edges, { t0: 0, tEnd: 1, method: 'euler', dt: 0.01 });
    const withExternal = runSimulation(
      nodes, edges, { t0: 0, tEnd: 1, method: 'euler', dt: 0.01 },
      new Map([['expr', 2]]),
    );
    expect(last(without.series['s'])).toBeCloseTo(0, 6);
    expect(last(withExternal.series['s'])).toBeCloseTo(6, 4);
  });

  it('注入值非有限（NaN）时不产生假输入', () => {
    const nodes = [node('g', 'sim-gain', { gain: 3 }), node('s', 'sim-scope')];
    const edges = [edge('e1', 'expr', 'out', 'g', 'u'), edge('e2', 'g', 'out', 's', 'u')];
    const r = runSimulation(nodes, edges, { t0: 0, tEnd: 1, method: 'euler', dt: 0.01 },
      new Map([['expr', NaN]]));
    expect(last(r.series['s'])).toBeCloseTo(0, 6);
  });

  it('真实闭环：y′ = 0.5·y（int → gain → int）解出 y(1) ≈ e^0.5', () => {
    const nodes = [
      node('g', 'sim-gain', { gain: 0.5 }),
      node('int', 'sim-integrator', { initialCondition: 1 }),
      node('s', 'sim-scope'),
    ];
    const edges = [
      edge('e1', 'g', 'out', 'int', 'u'),
      edge('e2', 'int', 'out', 'g', 'u'),
      edge('e3', 'int', 'out', 's', 'u'),
    ];
    const r = runSimulation(nodes, edges, { t0: 0, tEnd: 1, method: 'rk4', dt: 0.01 });
    expect(r.series['s']).toBeDefined();
    expect(last(r.series['s'])).toBeCloseTo(Math.exp(0.5), 2);
  });
});