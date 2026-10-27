import { describe, it, expect } from 'vitest';
import {
  PALETTE_GROUPS,
  DEFAULT_EXPANDED_CATEGORIES,
  groupByCategory,
  paletteNodeTypeSet,
} from './paletteGroups';

describe('paletteGroups — 右键菜单分类（vision/simulation/curve 清晰分组可见）', () => {
  it('vision 分类包含全部视觉节点（搜索可见 → 菜单也可见）', () => {
    const map = groupByCategory();
    const vision = map.get('vision');
    expect(vision).toBeDefined();
    // 关键：视觉节点必须出现在菜单分组里，解决"搜索能搜到、菜单却不显示"。
    expect(vision).toEqual(
      expect.arrayContaining([
        'image-input',
        'grayscale-threshold',
        'edge-detect',
        'contour-trace',
        'curve-fit',
        'plot-curves',
        'video-input',
        'frame-extract',
        'pose-track',
        'curve-animate',
      ]),
    );
  });

  it('simulation 分类包含全部仿真节点', () => {
    const sim = groupByCategory().get('simulation');
    expect(sim).toBeDefined();
    expect(sim).toContain('sim-scope');
    expect(sim).toContain('sim-sine');
    expect(sim).toContain('sim-integrator');
    expect(sim!.length).toBeGreaterThanOrEqual(10);
  });

  it('curve 分类包含曲线处理节点', () => {
    const curve = groupByCategory().get('curve');
    expect(curve).toBeDefined();
    expect(curve).toContain('parametric-curve');
    expect(curve).toContain('curve-resample');
  });

  it('control 分类包含 MATLAB 风格控制节点', () => {
    const ctl = groupByCategory().get('control');
    expect(ctl).toBeDefined();
    expect(ctl).toEqual(
      expect.arrayContaining([
        'control-tf',
        'control-feedback',
        'control-step',
        'control-impulse',
        'control-bode',
        'control-pole',
        'control-roots',
        'control-rlocus',
        'control-nyquist',
      ]),
    );
  });

  it('所有分类默认收起（用户偏好），搜索时再展开', () => {
    expect(DEFAULT_EXPANDED_CATEGORIES.size).toBe(0);
  });

  it('每个分类至少含一个节点，且无空分组', () => {
    for (const g of PALETTE_GROUPS) {
      expect(g.types.length).toBeGreaterThan(0);
    }
  });

  // ── 派生式面板的回归锁：注册即可达，且不得重复 ──────────────────────
  // 旧实现手写 types 白名单，实际漂移成：matrix 整组缺失、statistics 只列 4/7、
  // mapping 与 logic 各被书写两次。以下三条把这类漂移变成测试失败。
  it('注册表里的每一个节点类型都能出现在面板中（注册即可达）', async () => {
    const { NODE_TYPES } = await import('./registry');
    const palette = paletteNodeTypeSet();
    const missing = Object.keys(NODE_TYPES).filter((t) => !palette.has(t as never));
    expect(missing).toEqual([]);
  });

  it('分类不重复，节点类型也不重复', () => {
    const cats = PALETTE_GROUPS.map((g) => g.category);
    expect(new Set(cats).size).toBe(cats.length);
    const seen = new Set<string>();
    for (const g of PALETTE_GROUPS) {
      for (const t of g.types) {
        expect(seen.has(t), `节点 ${t} 在面板中重复出现`).toBe(false);
        seen.add(t);
      }
    }
  });

  it('matrix 与 statistics 的全部注册节点都可达（旧版曾整组漏掉 matrix）', async () => {
    const { NODE_TYPES } = (await import('./registry')) as {
      NODE_TYPES: Record<string, { category: string }>;
    };
    const map = groupByCategory();
    const matrix = map.get('matrix') ?? [];
    const stats = map.get('statistics') ?? [];
    const registeredMatrix = Object.keys(NODE_TYPES).filter((t) => NODE_TYPES[t].category === 'matrix');
    const registeredStats = Object.keys(NODE_TYPES).filter((t) => NODE_TYPES[t].category === 'statistics');
    expect(matrix.length).toBe(registeredMatrix.length);
    expect(stats.length).toBe(registeredStats.length);
    expect(matrix.length).toBeGreaterThanOrEqual(5);
  });
});