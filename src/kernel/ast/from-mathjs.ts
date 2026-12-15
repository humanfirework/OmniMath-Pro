/**
 * OmniMath Kernel — mathjs 节点 → 内核 AST
 *
 * 这里刻意 *不* import mathjs 运行时：只用鸭子类型读取节点的
 * `type` / 字段，type-only import 保证编译后不会把 mathjs 带进
 * 主线程包体。真正的解析仍发生在 Worker 的 adapter 里。
 */

import type { ExprNode } from './types';

interface MathjsNode {
  type?: string;
  [key: string]: unknown;
}

const MAX_NODES = 5000;

function convert(node: unknown, budget: { left: number }): ExprNode {
  if (!node || typeof node !== 'object') return { kind: 'raw', source: String(node) };
  if (budget.left-- <= 0) return { kind: 'raw', source: '/* too-large */' };
  const n = node as MathjsNode;
  const type = n.type;

  switch (type) {
    case 'ConstantNode': {
      const value = n.value;
      if (typeof value === 'number') {
        return { kind: 'num', value, raw: String(value) };
      }
      // string / boolean 常量保留原始字面量
      if (typeof value === 'boolean') return { kind: 'sym', name: String(value) };
      return { kind: 'raw', source: JSON.stringify(value) };
    }

    case 'SymbolNode':
      return { kind: 'sym', name: String(n.name ?? '') };

    case 'ParenthesisNode':
      return convert(n.content, budget);

    case 'OperatorNode': {
      const op = String(n.op ?? '');
      const args = Array.isArray(n.args) ? (n.args as unknown[]) : [];
      if (args.length === 1) {
        const arg = convert(args[0], budget);
        if (op === '-' || op === '+') return { kind: 'unary', op, arg };
        if (op === 'not') return { kind: 'call', callee: { kind: 'sym', name: 'not' }, args: [arg] };
        return { kind: 'call', callee: { kind: 'sym', name: op }, args: [arg] };
      }
      if (args.length >= 2) {
        const first = convert(args[0], budget);
        return args
          .slice(1)
          .reduce<ExprNode>((acc, cur) => combine(op, acc, convert(cur, budget)), first);
      }
      return { kind: 'raw', source: op };
    }

    case 'FunctionNode': {
      const fnNode = n.fn as MathjsNode | undefined;
      const callee: ExprNode = fnNode
        ? fnNode.type === 'SymbolNode'
          ? { kind: 'sym', name: String(fnNode.name ?? '') }
          : convert(fnNode, budget)
        : { kind: 'sym', name: 'unknown' };
      const args = Array.isArray(n.args)
        ? (n.args as unknown[]).map((a) => convert(a, budget))
        : [];
      return { kind: 'call', callee, args };
    }

    case 'AssignmentNode': {
      const object = convert(n.object, budget);
      const value = convert(n.value, budget);
      return { kind: 'rel', op: '=', left: object, right: value };
    }

    case 'FunctionAssignmentNode': {
      const params = Array.isArray(n.params) ? (n.params as string[]) : [];
      const body = convert(n.expr, budget);
      return {
        kind: 'rel',
        op: '=',
        left: { kind: 'sym', name: String(n.name ?? '') },
        right: { kind: 'lambda', params, body },
      };
    }

    case 'ArrayNode': {
      const items = Array.isArray(n.items) ? (n.items as unknown[]) : [];
      const rows = items.map((item) => {
        if (item && typeof item === 'object' && (item as MathjsNode).type === 'ArrayNode') {
          const rowItems = (item as MathjsNode).items;
          return Array.isArray(rowItems)
            ? rowItems.map((cell) => convert(cell, budget))
            : [convert(item, budget)];
        }
        return [convert(item, budget)];
      });
      return { kind: 'array', rows };
    }

    case 'IndexNode': {
      const index = Array.isArray(n.dimensions)
        ? (n.dimensions as unknown[]).map((d) => convert(d, budget))
        : [];
      return { kind: 'index', object: convert(n.object, budget), index };
    }

    case 'AccessorNode':
      return convert(n.object, budget);

    case 'ObjectNode': {
      const props = Array.isArray(n.properties) ? (n.properties as MathjsNode[]) : [];
      return {
        kind: 'object',
        props: props.map((p) => ({
          key: String(p.key ?? ''),
          value: convert(p.value, budget),
        })),
      };
    }

    case 'BlockNode': {
      const blocks = Array.isArray(n.blocks) ? (n.blocks as MathjsNode[]) : [];
      return {
        kind: 'block',
        body: blocks.map((b) => convert(b.node ?? b, budget)),
      };
    }

    case 'RelationalNode': {
      const params = Array.isArray(n.params) ? (n.params as unknown[]) : [];
      const cond = Array.isArray(n.conditionals) ? (n.conditionals as string[]) : [];
      if (params.length >= 2) {
        return {
          kind: 'rel',
          op: (cond[0] ?? '==') as never,
          left: convert(params[0], budget),
          right: convert(params[params.length - 1], budget),
        };
      }
      return { kind: 'raw', source: '/* relational */' };
    }

    case 'ConditionalNode': {
      return {
        kind: 'call',
        callee: { kind: 'sym', name: 'if' },
        args: [convert(n.condition, budget), convert(n.trueExpr, budget), convert(n.falseExpr, budget)],
      };
    }

    default:
      return { kind: 'raw', source: String(n.toString?.() ?? type ?? '/* node */') };
  }
}

function normaliseOp(op: string): 'binary' | 'rel' {
  return op === '==' || op === '!=' || op === '<' || op === '<=' || op === '>' || op === '>='
    ? 'rel'
    : 'binary';
}

function combine(op: string, left: ExprNode, right: ExprNode): ExprNode {
  return normaliseOp(op) === 'rel'
    ? { kind: 'rel', op: op as never, left, right }
    : { kind: 'binary', op: op as never, left, right };
}

/** 把任意 mathjs 节点（或字符串）转换成内核 AST。 */
export function fromMathjs(node: unknown): ExprNode {
  return convert(node, { left: MAX_NODES });
}

/** 解析失败时的安全兜底：整段源码作为 raw 节点。 */
export function rawExpr(source: string): ExprNode {
  return { kind: 'raw', source };
}
