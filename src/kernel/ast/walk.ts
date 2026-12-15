/**
 * OmniMath Kernel — AST 遍历工具
 *
 * 只做结构性访问，不做求值。所有 visitor 都允许提前终止。
 */

import type { ExprNode } from './types';

/** 前序遍历；visitor 返回 `false` 时跳过该节点的子树。 */
export function walk(node: ExprNode, visit: (n: ExprNode) => void | false): void {
  if (visit(node) === false) return;
  for (const child of childrenOf(node)) walk(child, visit);
}

/** 收集所有出现的符号名（去重、保持出现顺序）。 */
export function collectSymbols(node: ExprNode): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  walk(node, (n) => {
    if (n.kind === 'sym' && !seen.has(n.name)) {
      seen.add(n.name);
      out.push(n.name);
    }
  });
  return out;
}

/** 调用表达式里出现的函数名（用于能力/别名提示）。 */
export function collectCallees(node: ExprNode): string[] {
  const out: string[] = [];
  walk(node, (n) => {
    if (n.kind === 'call' && n.callee.kind === 'sym') out.push(n.callee.kind === 'sym' ? n.callee.name : '');
  });
  return out.filter(Boolean);
}

/** 节点数量（用于复杂度保护与统计）。 */
export function countNodes(node: ExprNode): number {
  let n = 0;
  walk(node, () => {
    n++;
  });
  return n;
}

/** 直接子节点，顺序稳定，便于打印与改写。 */
export function childrenOf(node: ExprNode): ExprNode[] {
  switch (node.kind) {
    case 'unary':
      return [node.arg];
    case 'binary':
    case 'rel':
      return [node.left, node.right];
    case 'call':
      return [node.callee, ...node.args];
    case 'index':
      return [node.object, ...node.index];
    case 'array':
      return node.rows.flat();
    case 'object':
      return node.props.map((p) => p.value);
    case 'lambda':
      return [node.body];
    case 'block':
      return node.body;
    default:
      return [];
  }
}
