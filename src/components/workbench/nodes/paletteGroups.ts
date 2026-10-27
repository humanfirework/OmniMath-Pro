import type { NodeCategory, NodeType } from './pipelineEngine';
import { NODE_TYPES } from './registry';

/**
 * 节点添加面板 / 右键菜单的分组定义。
 *
 * **这里不再手写节点清单。**
 * 旧版本在此维护一份 `types: [...]` 白名单，结果必然与注册表漂移：
 *   - `matrix` 分类整组漏掉（5 个真实可用的矩阵节点在菜单与搜索里都找不到）；
 *   - `statistics` 只列了 7 个中的 4 个；
 *   - `mapping` / `logic` 两组的条目被重复书写，`groupByCategory()` 用 `map.set`
 *     静默覆盖，重复分组仍会在 UI 里渲染两遍。
 * 现在按 `NODE_TYPES[type].category` 派生：注册即出现在面板中，永不脱钩。
 * 顺序仍按「搭图工作流」手工排（ComfyUI 式心智模型）：
 *   输入 → 基础运算/函数/映射/逻辑 → 数学核心（微积分/矩阵/向量/统计）
 *   → 曲线/绘图 → 输出 → 领域专属（视觉/仿真/控制）
 * 未列进 CATEGORY_ORDER 的分类会被追加到末尾，因此**新增分类也不可能消失**。
 */
export interface PaletteGroup {
  category: NodeCategory;
  types: NodeType[];
}

/** 分类的展示顺序（不在此列表中的分类会被追加到末尾）。 */
const CATEGORY_ORDER: NodeCategory[] = [
  'input',
  'operation',
  'function',
  'mapping',
  'logic',
  'calculus',
  'matrix',
  'vector',
  'statistics',
  'curve',
  'plot',
  'output',
  'vision',
  'simulation',
  'control',
];

/** 同一分类内的节点排序偏好：输入类靠前，其余按名称稳定排序。 */
function sortWithinCategory(types: NodeType[]): NodeType[] {
  return [...types].sort((a, b) => {
    const aInput = NODE_TYPES[a]?.category === 'input' ? 0 : 1;
    const bInput = NODE_TYPES[b]?.category === 'input' ? 0 : 1;
    if (aInput !== bInput) return aInput - bInput;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

function buildPaletteGroups(): PaletteGroup[] {
  const byCategory = new Map<NodeCategory, NodeType[]>();
  for (const [type, def] of Object.entries(NODE_TYPES) as [NodeType, { category: NodeCategory }][]) {
    const list = byCategory.get(def.category);
    if (list) list.push(type);
    else byCategory.set(def.category, [type]);
  }

  const ordered: NodeCategory[] = [
    ...CATEGORY_ORDER.filter((c) => byCategory.has(c)),
    // 注册表里存在但未列入顺序表的分类：追加，绝不丢弃
    ...[...byCategory.keys()].filter((c) => !CATEGORY_ORDER.includes(c)),
  ];

  return ordered.map((category) => ({
    category,
    types: sortWithinCategory(byCategory.get(category) ?? []),
  }));
}

export const PALETTE_GROUPS: PaletteGroup[] = buildPaletteGroups();

/**
 * 默认展开的分组分类。按用户偏好，所有分类默认「收起」，只在用户点击展开
 * 或搜索节点时展开（搜索时一律忽略折叠，直接显示匹配结果）。
 */
export const DEFAULT_EXPANDED_CATEGORIES: ReadonlySet<string> = new Set([]);

/** 按分类索引分组，便于测试「某分类下应包含哪些节点」。 */
export function groupByCategory(): Map<NodeCategory, NodeType[]> {
  const map = new Map<NodeCategory, NodeType[]>();
  for (const g of PALETTE_GROUPS) {
    // 合并而非覆盖：同名分类若重复出现，条目应并起来而不是悄悄丢掉前一份。
    const prev = map.get(g.category);
    map.set(g.category, prev ? [...prev, ...g.types] : [...g.types]);
  }
  return map;
}

/** 面板应覆盖的全部节点类型（用于回归测试：注册即可达）。 */
export function paletteNodeTypeSet(): Set<NodeType> {
  const s = new Set<NodeType>();
  for (const g of PALETTE_GROUPS) for (const t of g.types) s.add(t);
  return s;
}
