/**
 * OmniMath Kernel — AST 反打印（AST → 源码）
 *
 * 用于把符号化简/微积分结果重新写成可再次解析的表达式。
 * 打印结果只保证「语义等价」，不保留原输入的空白与括号。
 */

import type { ExprNode } from './types';

const PREC: Record<string, number> = {
  or: 1, xor: 2, and: 3,
  '=': 4, '==': 4, '!=': 4, '<': 4, '<=': 4, '>': 4, '>=': 4,
  '+': 5, '-': 5,
  '*': 6, '/': 6, '%': 6,
  '^': 7,
};

const PREC_UNARY = 8;
const PREC_ATOM = 9;

function precOf(node: ExprNode): number {
  switch (node.kind) {
    case 'binary':
    case 'rel':
      return PREC[node.op] ?? PREC_ATOM;
    case 'unary':
      return PREC_UNARY;
    case 'call':
    case 'index':
      return PREC_ATOM;
    default:
      return PREC_ATOM;
  }
}

function printNode(node: ExprNode, parentPrec: number): string {
  const self = precOf(node);
  const body = printRaw(node);
  // 右结合与左结合不区分：保守地加括号，保证再解析语义不变。
  return self < parentPrec ? `(${body})` : body;
}

function printRaw(node: ExprNode): string {
  switch (node.kind) {
    case 'num':
      return node.raw;
    case 'sym':
      return node.name;
    case 'unary':
      return `${node.op}${printNode(node.arg, PREC_UNARY)}`;
    case 'binary':
      return `${printNode(node.left, PREC[node.op] ?? PREC_ATOM)} ${node.op} ${printNode(
        node.right,
        (PREC[node.op] ?? PREC_ATOM) + 1,
      )}`;
    case 'rel':
      return `${printNode(node.left, PREC[node.op] ?? PREC_ATOM)} ${node.op} ${printNode(
        node.right,
        (PREC[node.op] ?? PREC_ATOM) + 1,
      )}`;
    case 'call':
      return `${printNode(node.callee, PREC_ATOM)}(${node.args.map((a) => printNode(a, 0)).join(', ')})`;
    case 'index':
      return `${printNode(node.object, PREC_ATOM)}[${node.index.map((a) => printNode(a, 0)).join(', ')}]`;
    case 'array':
      return `[${node.rows.map((r) => r.map((c) => printNode(c, 0)).join(', ')).join('; ')}]`;
    case 'object':
      return `{${node.props.map((p) => `${p.key}: ${printNode(p.value, 0)}`).join(', ')}}`;
    case 'lambda':
      return `(${node.params.join(', ')}) => ${printNode(node.body, 0)}`;
    case 'block':
      return node.body.map((n) => printNode(n, 0)).join('; ');
    case 'raw':
      return node.source;
  }
}

/** 把 AST 打印成单行源码表达式。 */
export function printExpr(node: ExprNode): string {
  return printNode(node, 0);
}
