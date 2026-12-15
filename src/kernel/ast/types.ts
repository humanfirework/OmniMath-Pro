/**
 * OmniMath Kernel — 表达式 AST
 *
 * 内核只认一种表达式表示：`Expr`（源码 + 根节点 + 方言）。
 * AST 本身不依赖 mathjs / React / DOM，可以在 Worker、主线程、
 * 测试里任意复用；数学引擎只在 adapter 里把 mathjs 节点翻译成
 * 这份 AST，避免内核 API 被 mathjs 的类型泄漏污染。
 */

/** 二元运算符集合（与求值语义一一对应）。 */
export type BinaryOp =
  | '+' | '-' | '*' | '/' | '^' | '%'
  | 'and' | 'or' | 'xor';

/** 关系运算符集合。 */
export type RelOp = '=' | '==' | '<' | '<=' | '>' | '>=' | '!=';

/** 数字字面量保留原始文本，避免 `0.1 + 0.2` 之类的显示误差。 */
export interface NumberNode {
  kind: 'num';
  value: number;
  raw: string;
}

export interface SymbolNode {
  kind: 'sym';
  name: string;
}

export interface UnaryNode {
  kind: 'unary';
  op: '+' | '-';
  arg: ExprNode;
}

export interface BinaryNode {
  kind: 'binary';
  op: BinaryOp;
  left: ExprNode;
  right: ExprNode;
}

export interface RelNode {
  kind: 'rel';
  op: RelOp;
  left: ExprNode;
  right: ExprNode;
}

export interface CallNode {
  kind: 'call';
  callee: ExprNode;
  args: ExprNode[];
}

export interface IndexNode {
  kind: 'index';
  object: ExprNode;
  index: ExprNode[];
}

/** 数组 / 矩阵字面量，按行保留。 */
export interface ArrayNode {
  kind: 'array';
  rows: ExprNode[][];
}

export interface ObjectNode {
  kind: 'object';
  props: Array<{ key: string; value: ExprNode }>;
}

export interface LambdaNode {
  kind: 'lambda';
  params: string[];
  body: ExprNode;
}

export interface BlockNode {
  kind: 'block';
  body: ExprNode[];
}

/** 无法结构化识别时的兜底节点，保证 AST 永远可遍历。 */
export interface RawNode {
  kind: 'raw';
  source: string;
}

export type ExprNode =
  | NumberNode
  | SymbolNode
  | UnaryNode
  | BinaryNode
  | RelNode
  | CallNode
  | IndexNode
  | ArrayNode
  | ObjectNode
  | LambdaNode
  | BlockNode
  | RawNode;

/** 表达式方言（决定预处理与函数别名解析）。 */
export type Dialect = 'omnimath' | 'python' | 'matlab';

/** 内核表达式：源码是唯一真相，AST 是可选的解析产物。 */
export interface Expr {
  root: ExprNode;
  source: string;
  dialect: Dialect;
}

/** 解析结果（失败时带诊断而不抛异常）。 */
export type ParsedExpr =
  | { ok: true; expr: Expr }
  | { ok: false; diagnostics: Array<{ code: string; message: string }> };
