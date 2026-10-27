/**
 * OmniMath Pro — Node Pipeline Engine (pure logic, no React)
 *
 * ComfyUI / blueprint-style node graph. Each node is an operation; edges
 * flow data between output ports → input ports. `executePipeline` does a
 * topological sort and evaluates each node in order, propagating outputs.
 *
 * Uses the SHARED configured mathjs instance (same log/ln semantics as
 * the console). Pipeline evaluations still cannot pollute the user scope
 * because every `evaluate` call gets an explicit throwaway scope built
 * by `getEvalScope(...)` — a shallow copy layered over the live user
 * scope, so blueprint expressions can reference console variables
 * (e.g. a `sin(a*x)` plot node follows the `a` slider).
 */

import type { MathNode } from 'mathjs';
import { math, symbolicMath, getEvalScope } from '@/lib/engine/mathInstance';
import type { ResultProvenance } from '@/lib/engine/types';
import { scanVariables } from '@/lib/engine/variableScanner';
import type { TranslationDict } from '@/lib/i18n';

// 循环引用防护：pipelineEngine <-> registry/index.ts（registry import NodeTypeDef from here）
// NodeType 在此文件内部放宽为 string，实际强约束由 registry/index.ts 的联合类型提供。
export type NodeType = string;
// 运行时 NODE_TYPES 注册表：从 registry 导入本地后再导出，保证文件内部可用
import { NODE_TYPES as REGISTRY_NODE_TYPES } from './registry';
export const NODE_TYPES: Record<string, NodeTypeDef> = REGISTRY_NODE_TYPES;

// 打包器（webpack/Turbopack）在客户端 bundle 中支持 CommonJS require；
// 这里仅补充类型声明，不改变运行时行为。
declare const require: (id: string) => unknown;

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

export type PortDataType = 'number' | 'expression' | 'matrix' | 'any' | 'plot' | 'curve' | 'curves' | 'image' | 'animation';

export type NodeCategory =
  | 'input'
  | 'operation'
  | 'function'
  | 'plot'
  | 'matrix'
  | 'calculus'
  | 'output'
  | 'mapping'
  | 'vector'
  | 'curve'
  | 'statistics'
  | 'logic'
  | 'vision'
  | 'simulation'
  | 'control';

export interface PortDef {
  id: string;
  /** i18n key — resolved by the UI (supports dot-separated nested paths). */
  labelKey: string;
  type: PortDataType;
  /**
   * 可选输入端口：为 true 时，即使该端口没有连线/值为 undefined，也不会
   * 阻止节点执行（用于「二选一」或「可省略」输入，如 curve-animate 的
   * animation 与 frames 端口，用户连其中一个即可）。默认 false（必须就绪）。
   */
  optional?: boolean;
}

/**
 * 声明式节点配置字段 —— 让「配置面板」由 schema 自动生成，消灭手写 case。
 *
 * 每个字段描述一个可编辑配置项；UI 侧（NodePipeline 的 SchemaConfig）据此
 * 渲染对应的控件（数字滑块 / 下拉 / 开关 / 文本 / 文件）。新增节点只需声明
 * 字段，无需手写 UI，从根本上消除「节点写了代码但没配 UI」类 bug。
 *
 * `label` 为直接展示文案（与蓝图现有配置面板一致的中文文案）；如需 i18n
 * 可扩展为 labelKey，此处暂用 plain label 以匹配既有 UI 风格。
 */
/**
 * 面板上的**条件显示**：只有当同一节点里 `key` 那个配置项等于 `equals` 之一时，
 * 本字段才出现。
 *
 * 为什么需要：分布类节点的参数是按分布各取所需的 —— `rate` 只有指数分布读，
 * `df` 只有卡方/t 读。无条件把 12 种分布的参数摊成一张长表，用户改了不生效，
 * 就又造出一批 §33.4 那类「控件骗人」的旋钮（面板上有、引擎不读它当前那个分布）。
 * 选择「不渲染」而不是 disabled：disabled 仍占位并暗示「这里可以改」。
 */
export interface NodeConfigFieldCondition {
  key: string;
  equals: string | string[];
}

type ConfigFieldShared = { showIf?: NodeConfigFieldCondition };
export type NodeConfigField =
  | (ConfigFieldShared & { key: string; label: string; type: 'number'; min?: number; max?: number; step?: number; default?: number })
  | (ConfigFieldShared & { key: string; label: string; type: 'select'; options: { value: string; label: string }[]; default?: string })
  | (ConfigFieldShared & { key: string; label: string; type: 'boolean'; default?: boolean })
  | (ConfigFieldShared & { key: string; label: string; type: 'text'; default?: string; placeholder?: string })
  | (ConfigFieldShared & { key: string; label: string; type: 'file'; accept: string; hint: string });

/**
 * 某字段此刻在面板上是否可见 —— 渲染器与测试共用这一份判定，
 * 避免「测试以为的规则」和「界面实际的规则」两件事。
 * 驱动值取 `config[key]`，缺失时回退到驱动字段自己的 `default`
 * （否则一个没被用户碰过的驱动项会让被驱动字段永远隐藏）。
 */
export function isFieldVisible(
  field: NodeConfigField,
  schema: NodeConfigField[],
  config: Record<string, unknown>,
): boolean {
  const cond = field.showIf;
  if (!cond) return true;
  const driver = schema.find((f) => f.key === cond.key);
  // `file` 变体没有 default，所以按结构读取而不是假定它有
  const driverDefault = (driver as { default?: unknown } | undefined)?.default;
  const raw = config[cond.key] ?? driverDefault;
  const wanted = Array.isArray(cond.equals) ? cond.equals : [cond.equals];
  return wanted.includes(String(raw));
}

/**
 * 节点这一轮的执行结论。**为什么要有它**：蓝图被反馈「根本用不了、像玩具」，
 * 直接原因不是算错，而是**什么都不显示** —— 引擎里原先有三条「静默留空」分支
 * （一个输入都没接、必需输入没接全、上游没出值），它们都把 result 清空且
 * `error = undefined`，于是节点卡片看起来一切正常却什么也没有，用户无法区分
 * 「我还没接线」「上游挂了」「这个节点不产出」。
 *
 * 引擎只给机器可读的状态与细节，**人话由 UI 组织**（端口名走 i18n 的
 * `labelKey`，引擎层不该去调 t()）。
 */
export type NodeRunState =
  /** 正常产出 */
  | 'ok'
  /** 执行抛错（见 `error`） */
  | 'error'
  /** 声明了输入但一根线都没接：等用户接线 */
  | 'unwired'
  /** 接了部分线，但还有必需输入没有值 */
  | 'waiting-input'
  /** 上游节点存在但没给出值（它未运行 / 失败 / 也是空着） */
  | 'blocked-upstream'
  /** 被 Mute，透传首个输入 */
  | 'muted'
  /** 处于代数环中且无法由仿真求解器闭合 */
  | 'cycle'
  /** 本轮未执行到（如「执行到节点」的下游、或未知类型） */
  | 'not-run'
  /**
   * 结果已过期：图在这份结果产出之后被改动过（自身参数、来线、或任一上游）。
   *
   * 这是最危险的一种状态，因为**不标出来的话它长得和「最新结果」一模一样**：
   * 用户改完参数/断完线，卡片上还挂着上一轮的数，看起来就像新算的。
   * 空白只是难用，过期值冒充现值是不诚实。
   */
  | 'stale';

/** 状态的机器可读细节，供 UI 拼出「缺哪个口 / 被谁卡住」。 */
export interface NodeRunStateInfo {
  /** 仍缺值的必需输入端口 id */
  missingPorts?: string[];
  /** 有连线但没出值的上游节点 id */
  blockedBy?: string[];
}

export interface PipelineNode {
  id: string;
  type: NodeType;
  position: { x: number; y: number };
  config: Record<string, unknown>;
  /** Last computed primary output (for display in the node footer). */
  result?: unknown;
  /**
   * 这个结果的可信度陈述（与文本计算同一条口径，见 `@/lib/engine/provenance`）。
   * `undefined` = 没有可陈述的数值结论（布尔/曲线/图像/未运行/出错）。
   * 默认由 `defaultNodeProvenance` 给出，节点定义可用 `provenanceOf` 覆盖。
   */
  provenance?: ResultProvenance;
  /** Last computed all-outputs map. */
  outputs?: Record<string, unknown>;
  error?: string;
  /** 本轮结论；`undefined` 表示从未运行过（与「运行了但没输出」不同）。 */
  state?: NodeRunState;
  stateInfo?: NodeRunStateInfo;
  /**
   * 产出当前结果时的**局部图指纹**（自身类型/参数 + 来线拓扑）。
   * 只由 `executePipeline` 写入，用于 `markStaleNodes` 判断结果是否过期；
   * 不含 position —— 拖动节点不该让结果失效。
   */
  sig?: string;
  /** 静音：跳过执行，把首个输入透传到输出（Blender 式 Mute）。 */
  muted?: boolean;
  /** 分组：拥有相同 `group.id` 的节点归属同一 Frame（可命名/折叠）。 */
  group?: { id: string; title: string };
}

export interface PipelineEdge {
  id: string;
  from: string;
  fromPort: string;
  to: string;
  toPort: string;
}

export interface PipelineContext {
  /** Variables from the workbench store (for the Variable node). */
  variables: Record<string, unknown>;
  /**
   * 节点内长任务的进度回报（如视频→曲线逐帧处理）。
   * `fraction` ∈ [0,1]；`label` 为可选描述（如「处理第 x/y 帧」），UI 可展示。
   * 节点 render 期间可多次调用；未提供时保持屏静。
   */
  onProgress?: (fraction: number, label?: string) => void;
  /**
   * 供长任务节点（如视频→曲线）在逐帧之间检查用户是否手动终止。
   * 返回 true 时节点应尽快抛出 PipelineCancelledError，让流水线立刻停下。
   */
  shouldCancel?: () => boolean;
}

export interface NodeTypeDef {
  type: NodeType;
  category: NodeCategory;
  /** i18n key for the node title (supports dot-separated nested paths). */
  labelKey: string;
  /** Lucide icon name (string — UI maps to component). */
  icon: string;
  color: 'teal' | 'amber' | 'rose' | 'violet' | 'emerald' | 'orange' | 'cyan';
  inputs: PortDef[];
  outputs: PortDef[];
  defaultConfig: Record<string, unknown>;
  /**
   * 可选声明式配置 schema。存在时，NodePipeline 的配置面板由它自动生成，
   * 无需手写 UI case；缺省时回退到手写 switch（迁移期兜底）。
   */
  configSchema?: NodeConfigField[];
  execute: (
    inputs: Record<string, unknown>,
    config: Record<string, unknown>,
    ctx: PipelineContext,
  ) => Record<string, unknown> | Promise<Record<string, unknown>>;
  /**
   * 可选：节点**自己**声明结果的来源精度（例如内部走了自适应求积、知道误差界）。
   * 不提供就用 `defaultNodeProvenance` 的保守陈述 —— 宁可说「未定误差界」，
   * 也不替节点编一个位数。返回 undefined 表示「这个结果没什么可信度可陈述」
   * （布尔、曲线、图像等）。
   */
  provenanceOf?: (
    outputs: Record<string, unknown>,
    config: Record<string, unknown>,
  ) => ResultProvenance | undefined;
  /**
   * 可选：把这个节点翻译成脚本编辑器里的一行。
   *
   * 为什么需要声明式的一份：`exportPipelineToScript` 原来是一个 14 个 case 的手写
   * switch，**没有 default** —— 95 种节点里剩下那 81 种被**静默丢掉**：
   * 用户按「导出为脚本」拿到一段看起来完整的脚本，里面却缺了大半计算，
   * 而且没有任何一句话说明缺了什么。那是 §32 那一类（失败被当成数据）
   * 在导出方向上的复现。
   *
   * 规则：返回**完整的语句**（含赋值左侧，用 `ctx.out(...)`）；
   * 只有当脚本语言里存在**语义等价**的写法时才返回，否则返回 `null`
   * —— 那会被如实统计进「未翻译」清单，而不是被硬凑成一行看起来像的东西。
   * 每条映射都必须能通过对共享引擎的一次真实求值（见 pipeline-export.test.ts），
   * 所以我不能凭记忆发明 `lerp`/`clamp` 这类内置函数。
   */
  toScript?: (ctx: NodeScriptCtx) => string | string[] | null;
}

/** 翻译单个节点时可用的现场：接线引用、配置读数、输出变量名。 */
export interface NodeScriptCtx {
  config: Record<string, unknown>;
  /** 输入端口名 → 脚本里代表它的变量名；**未接线的端口不在这个表里**。 */
  in: Record<string, string>;
  /** 本节点某个输出口在脚本里的变量名（左侧赋值目标）。 */
  out: (portId: string) => string;
  num: (key: string, fallback: number) => number;
  str: (key: string, fallback?: string) => string;
  /** 端口是否真的接了线（没接线时不能假装它有值）。 */
  wired: (portId: string) => boolean;
}

/* ------------------------------------------------------------------ *
 * Layout constants — used as initial estimates before DOM measurement
 * runs. The `getPortPosition` function prefers DOM-measured offsets
 * (from DomMeasuredNode.tsx's PortPositionsProvider) when available,
 * and falls back to these constants for the first render.
 * ------------------------------------------------------------------ */
export const NODE_WIDTH = 248;
export const NODE_HEADER_H = 34;
export const PORT_ROW_H = 22;
export const PORTS_PAD_TOP = 8;
export const RESULT_FOOTER_H = 58;

// Port dots are inset 12px from the left/right card edges and are 10px wide,
// so their center is 12 + 10/2 = 17px from the edge.
const PORT_INSET_X = 17;

/** Vertical center of port `i` (0-indexed) relative to the node's top-left. */
export function portCenterY(index: number): number {
  return NODE_HEADER_H + PORTS_PAD_TOP + PORT_ROW_H / 2 + index * PORT_ROW_H;
}

/**
 * Port offset relative to a node card's top-left, keyed by
 * `${nodeId}:${portId}:${'in'|'out'}`. Populated by DomMeasuredNode's
 * PortPositionsProvider at runtime.
 */
export type PortOffsetsMap = Map<string, { x: number; y: number }>;

/** Port center in canvas-content coordinates. */
export function getPortPosition(
  node: PipelineNode,
  portId: string,
  isOutput: boolean,
  portOffsets?: PortOffsetsMap,
): { x: number; y: number } | null {
  const def = NODE_TYPES[node.type];
  if (!def) return null;
  const ports = isOutput ? def.outputs : def.inputs;
  const idx = ports.findIndex((p) => p.id === portId);
  if (idx < 0) return null;

  // Prefer DOM-measured offset (accurate even when content overflows the
  // fixed NODE_WIDTH estimate or when the config UI grows the card).
  if (portOffsets) {
    const key = `${node.id}:${portId}:${isOutput ? 'out' : 'in'}`;
    const measured = portOffsets.get(key);
    if (measured) {
      return {
        x: node.position.x + measured.x,
        y: node.position.y + measured.y,
      };
    }
  }

  // Fallback: estimate from fixed constants.
  return {
    x: node.position.x + (isOutput ? NODE_WIDTH - PORT_INSET_X : PORT_INSET_X),
    y: node.position.y + portCenterY(idx),
  };
}

/** Body height required for the ports section (drives node card sizing). */
export function portsSectionHeight(node: PipelineNode): number {
  const def = NODE_TYPES[node.type];
  if (!def) return 0;
  return Math.max(def.inputs.length, def.outputs.length) * PORT_ROW_H + 12;
}

/* ------------------------------------------------------------------ *
 * Math helpers
 * ------------------------------------------------------------------ */

/** Format a number as a LaTeX-safe string (for building integral/derivative LaTeX). */
function formatNumTex(v: number): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    return Number.isNaN(v) ? '\\text{NaN}' : String(v);
  }
  const rounded = Math.round(v);
  if (Math.abs(v - rounded) < 1e-9) return String(rounded);
  return parseFloat(v.toPrecision(8)).toString();
}

function toNumber(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const n = Number(v);
    if (!Number.isNaN(n)) return n;
  }
  if (v && typeof v === 'object' && 're' in (v as object)) {
    return (v as { re: number }).re;
  }
  return 0;
}

function toExprString(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && 'toString' in (v as object)) {
    return String((v as { toString: () => string }).toString());
  }
  return String(v ?? '');
}

function toMatrix(v: unknown): any {
  if (v == null) return math.matrix([[0]]);
  if (math.isMatrix(v)) return v;
  if (Array.isArray(v)) return math.matrix(v);
  return math.matrix([[Number(v) || 0]]);
}

/** Parse a 2D string grid (from the matrix-input editor) into a mathjs matrix. */
export function parseMatrixGrid(cells: { value: string }[][]): any {
  const rows = cells.length || 1;
  const cols = cells[0]?.length || 1;
  const data: number[][] = [];
  for (let i = 0; i < rows; i++) {
    const row: number[] = [];
    for (let j = 0; j < cols; j++) {
      const raw = cells[i]?.[j]?.value ?? '0';
      const n = Number(raw);
      row.push(Number.isNaN(n) ? 0 : n);
    }
    data.push(row);
  }
  return math.matrix(data);
}

/* ------------------------------------------------------------------ *
 * Node type registry — LEGACY MONOLITHIC REMOVED
 * Original inline NODE_TYPES object (approx. lines 231-770) removed
 * and replaced by registry-based import at the top of this file:
 *   export type { NodeType } from "./registry";
 *   export { NODE_TYPES } from "./registry";
 * ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ *
 * Compatibility check — can `from` port connect to `to` port?
 * ------------------------------------------------------------------ */
export function canConnect(
  fromType: PortDataType,
  toType: PortDataType,
): boolean {
  if (toType === 'any' || fromType === 'any') return true;
  return fromType === toType;
}

/* ------------------------------------------------------------------ *
 * Variable dependency tracking (N1 integration)
 * ------------------------------------------------------------------ *
 * 下列函数把 variableScanner 接入蓝图：
 *   - `getNodeExpression`       抽取节点 config 中的表达式串
 *   - `getNodeVariableDeps`     扫描单个节点依赖哪些用户变量
 *   - `findVariableDependents`  反向查询：某变量被哪些节点引用
 *
 * 用途：
 *   - Inspector 中显示 "依赖: a, b"
 *   - 删除变量前弹警告 "被 N 个节点引用"
 *   - （未来）变量变化时只重算受影响子图（当前 auto-execute 已全量重算）
 *
 * 注意：只扫描节点自身 config 中的表达式，不递归上游节点 ——
 * 上游节点的输出已经通过 edge 传播，不需要重复扫描。
 */

/**
 * 抽取节点 config 中的表达式串（用于变量扫描）。
 * 没有表达式的节点类型返回空串。
 */
export function getNodeExpression(node: PipelineNode): string {
  const cfg = node.config;
  switch (node.type) {
    case 'expression-input':
      return String(cfg.expr ?? '');
    case 'function-apply':
      // 自定义函数表达式才扫描；预设函数 (sin/cos/...) 不含用户变量
      if (String(cfg.fn ?? '') === 'custom') {
        return String(cfg.customExpr ?? '');
      }
      return '';
    case 'plot-output':
      // plot-output 的 expr 来自上游 expression-input，
      // 但 config 中也可能有 xMin/xMax 表达式（罕见，先不扫）
      return '';
    case 'derivative':
    case 'integrate':
    case 'symbolic-integrate':
    case 'solve-equation':
      // 这些节点的 expr 来自上游，自身 config 仅有 variable 名（不算依赖）
      return '';
    case 'evaluate':
      // 同上，expr 来自上游
      return '';
    case 'variable':
      // variable 节点的 config.name 就是它引用的变量名 —— 这是最直接的依赖
      return String(cfg.name ?? '');
    case 'simplify':
      return '';
    default:
      return '';
  }
}

/**
 * 扫描单个节点依赖 `knownVars` 中的哪些变量。
 * 返回的变量名顺序与 knownVars 一致。
 */
export function getNodeVariableDeps(
  node: PipelineNode,
  knownVars: string[],
): string[] {
  const expr = getNodeExpression(node);
  if (!expr) return [];
  return scanVariables(expr, knownVars);
}

/**
 * 反向索引：给定变量名，返回引用它的节点 id 列表。
 * 用于"删除变量前警告影响范围"。
 */
export function findVariableDependents(
  nodes: PipelineNode[],
  varName: string,
  knownVars: string[],
): string[] {
  if (!knownVars.includes(varName)) return [];
  const out: string[] = [];
  for (const n of nodes) {
    const deps = getNodeVariableDeps(n, knownVars);
    if (deps.includes(varName)) out.push(n.id);
  }
  return out;
}

/**
 * 构建全图变量依赖索引：nodeId → 依赖的变量名列表。
 * 用于 Inspector 批量显示 + 未来按需重算。
 */
export function buildPipelineDependencyIndex(
  nodes: PipelineNode[],
  knownVars: string[],
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of nodes) {
    out.set(n.id, getNodeVariableDeps(n, knownVars));
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * choleskyDecompose — mathjs v15 没有 cholesky，本地实现
 * A = L · Lᵀ（L 为下三角矩阵，A 要求对称正定）；
 * 非方阵 / 非对称 / 非正定时抛出明确错误，由节点 catch 转为 error 字段。
 * ------------------------------------------------------------------ */
function choleskyDecompose(m: any): any {
  const A = (math.isMatrix(m) ? m.toArray() : m) as number[][];
  const n = Array.isArray(A) ? A.length : 0;
  if (n === 0 || A.some((row) => !Array.isArray(row) || row.length !== n)) {
    throw new Error('Cholesky decomposition requires a square matrix');
  }
  // Symmetry check
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(Number(A[i][j]) - Number(A[j][i])) > 1e-9) {
        throw new Error('Cholesky decomposition requires a symmetric matrix');
      }
    }
  }
  const L: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = Number(A[i][j]) || 0;
      for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
      if (i === j) {
        if (sum <= 0) throw new Error('Matrix is not positive definite');
        L[i][j] = Math.sqrt(sum);
      } else {
        L[i][j] = sum / L[j][j];
      }
    }
  }
  return math.matrix(L);
}

/* ------------------------------------------------------------------ *
 * 矩阵秩：统一使用 lib/engine/matrixCore 的 matrixRank（含测试）。
 * 此处曾有一份本地副本，且**无任何调用点** —— 它之所以长期存活，
 * 是因为 eslint 的 no-unused-vars 被关闭（见 docs/专业化体检与改进路线.md §4.1）。
 * ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ *
 * executePipeline — topological sort + per-node evaluation
 * ------------------------------------------------------------------ *
 * Returns a new array of nodes with `result`, `outputs`, and `error`
 * populated. Nodes involved in cycles are marked with an error and
 * skipped.
 */
/** 用户手动终止流水线时抛出的错误。调用方据此区分「终止」与「失败」。 */
export class PipelineCancelledError extends Error {
  constructor() {
    super('流水线已终止');
    this.name = 'PipelineCancelledError';
  }
}

/**
 * 节点跑完之后，给它的主输出一句**诚实的**可信度陈述。
 *
 * 规则刻意保守，理由有实测支撑：整个节点 registry 里今天**没有任何一处**产出
 * `errorBound` 或 `significantDigits`（grep 零命中）。所以：
 *   - 有限数值 → `NUMERIC` 且**不填位数**，界面会说「数值 · 未定误差界」；
 *     绝不替节点编一个 12 位 —— 那正是 §22 一路在消灭的「假装有精度」；
 *   - NaN / Infinity → `UNEVALUATED` + 明确 code，节点卡片上的「NaN」
 *     于是有了下半句：不是答案，是算不出来；
 *   - 布尔 / 字符串 / 曲线 / 图像 / 点集 → 不是一句「近似数」能陈述的对象，
 *     返回 undefined，徽章与色点都不出现。
 * 真知道自己精度的节点用 `NodeTypeDef.provenanceOf` 覆盖这条默认。
 */
export function defaultNodeProvenance(
  value: unknown,
  nodeType: string,
): ResultProvenance | undefined {
  if (typeof value !== 'number') return undefined;
  if (!Number.isFinite(value)) {
    return {
      status: 'UNEVALUATED',
      significantDigits: 0,
      method: `蓝图节点 ${nodeType}`,
      messageCode: 'OMNI-NODE-NONFINITE',
      conditions: ['求值得到 NaN / Infinity，不是可用的数值结果'],
    };
  }
  return { status: 'NUMERIC', method: `蓝图节点 ${nodeType} 的数值求值` };
}

export async function executePipeline(
  nodes: PipelineNode[],
  edges: PipelineEdge[],
  ctx: PipelineContext,
  opts?: {
    stopAt?: string;
    onProgress?: (done: number, total: number) => void;
    /** 每次执行节点前检查；返回 true 则立即终止并抛 PipelineCancelledError。 */
    shouldCancel?: () => boolean;
  },
): Promise<PipelineNode[]> {
  const byId = new Map<string, PipelineNode>();
  for (const n of nodes) byId.set(n.id, { ...n });

  // Build in-degree map + adjacency (from -> [to, to, ...]).
  const inDeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    inDeg.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
    adj.get(e.from)!.push(e.to);
  }

  // Kahn's algorithm.
  const queue: string[] = [];
  for (const [id, deg] of inDeg) if (deg === 0) queue.push(id);
  const ordered: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    ordered.push(id);
    for (const next of adj.get(id) ?? []) {
      inDeg.set(next, (inDeg.get(next) ?? 0) - 1);
      if (inDeg.get(next) === 0) queue.push(next);
    }
  }

  // P3「执行到节点」：若指定了 stopAt，只执行拓扑序中到该节点为止的部分，
  // 后续节点保持未执行（result/outputs 置为 undefined，不报错）。
  const effectiveOrder = opts?.stopAt
    ? ordered.slice(0, ordered.indexOf(opts.stopAt) + 1)
    : ordered;
  const executedSet = new Set(effectiveOrder);

  // Execute in topo order, propagating outputs.
  const outputs = new Map<string, Record<string, unknown>>();
  const total = effectiveOrder.length;
  for (let step = 0; step < effectiveOrder.length; step++) {
    const id = effectiveOrder[step];
    // 用户手动终止：在逐节点之间检查，抛出可识别错误，UI 据此显示「已终止」。
    if (opts?.shouldCancel?.()) {
      throw new PipelineCancelledError();
    }
    // P2-5: 逐节点上报进度（供 UI 显示「运行中」进度条）。
    opts?.onProgress?.(step + 1, total);
    const node = byId.get(id)!;
    // 记下「产出本轮结果时的局部图指纹」，供 markStaleNodes 判过期。
    node.sig = nodeSignature(node, edges);
    const def = NODE_TYPES[node.type];
    if (!def) {
      node.error = 'Unknown node type';
      node.state = 'error';
      outputs.set(id, {});
      continue;
    }
    // Gather inputs from incoming edges.
    const ins: Record<string, unknown> = {};
    const incoming = new Map<string, string>(); // toPort -> from node id
    let hasAnyInput = false;
    for (const e of edges) {
      if (e.to !== id) continue;
      ins[e.toPort] = (outputs.get(e.from) ?? {})[e.fromPort];
      incoming.set(e.toPort, e.from);
      hasAnyInput = true;
    }
    // Skip execution for nodes that declare inputs but have no incoming
    // edges (e.g. freshly added, not yet connected). This prevents
    // spurious error messages on the node card before the user has wired
    // anything up.
    if (def.inputs.length > 0 && !hasAnyInput) {
      // 原先这里只把 error 置空 —— 界面于是「什么都不显示」。留一个明确状态，
      // 用户能一眼看出「这个节点在等接线」而不是「它坏了」。
      node.result = null;
      node.outputs = {};
      node.provenance = undefined;
      node.error = undefined;
      node.state = 'unwired';
      node.stateInfo = { missingPorts: def.inputs.filter((p) => !p.optional).map((p) => p.id) };
      outputs.set(id, {});
      continue;
    }
    // Muted node：跳过执行，把首个输入透传到首个输出（Blender 式 Mute），
    // 让下游节点仍能拿到数据、且不报错。
    if (node.muted) {
      const firstInId = def.inputs[0]?.id;
      const firstOutId = def.outputs[0]?.id;
      const out: Record<string, unknown> = {};
      if (firstInId && firstOutId) out[firstOutId] = ins[firstInId];
      outputs.set(id, out);
      node.outputs = out;
      node.result = firstOutId ? out[firstOutId] : undefined;
      // 透传的不是「我算的数」，所以陈述也不该由我另写一份：继承上游节点的。
      // 上游没给（布尔/曲线等）就跟着一同为空 —— 避免出现「值来自别人、
      // 精度声明却是我编的」这种最容易被忽略的错配。
      const sourceId = firstInId ? incoming.get(firstInId) : undefined;
      node.provenance = sourceId ? byId.get(sourceId)?.provenance : undefined;
      node.error = undefined;
      node.state = 'muted';
      node.stateInfo = undefined;
      continue;
    }
    // Also skip if some inputs are connected but NOT all REQUIRED (non-optional)
    // inputs have values yet (e.g. a node with 2 inputs where only 1 is wired).
    // Optional ports (port.optional === true) never gate execution — this lets
    // nodes with "either/or" inputs (like curve-animate's animation | frames)
    // run even when only one of them is connected.
    if (def.inputs.length > 0 && hasAnyInput) {
      const missing = def.inputs.filter(
        (port) => !port.optional && ins[port.id] === undefined,
      );
      if (missing.length > 0) {
        // 区分两种「没值」：根本没有线接上来（等接线），还是线接上来了但上游
        // 没给值（被上游卡住）。这两件事用户要做的操作完全不同。
        const blockedBy = missing
          .map((p) => incoming.get(p.id))
          .filter((v): v is string => v !== undefined);
        node.result = null;
        node.outputs = {};
        node.provenance = undefined;
        node.error = undefined;
        node.state = blockedBy.length > 0 ? 'blocked-upstream' : 'waiting-input';
        node.stateInfo = {
          missingPorts: missing.map((p) => p.id),
          blockedBy: blockedBy.length > 0 ? blockedBy : undefined,
        };
        outputs.set(id, {});
        continue;
      }
    }
    try {
      const out = await def.execute(ins, node.config, ctx);
      outputs.set(id, out);
      node.outputs = out;
      node.error = undefined;
      node.state = 'ok';
      node.stateInfo = undefined;
      // Primary result = first output value (or for display, the input).
      const firstOutId = def.outputs[0]?.id;
      node.result = firstOutId ? out[firstOutId] : (out as any).value ?? ins.value;
      // 可信度跟着结果一起产出：节点知道自己精度就用它说的，否则走保守默认。
      node.provenance = def.provenanceOf?.(out, node.config) ?? defaultNodeProvenance(node.result, node.type);
    } catch (err) {
      // 用户手动终止：节点内部（如长任务视觉节点）检测到取消后抛出的
      // PipelineCancelledError 必须向上传播为「终止」，而不是被当作普通
      // 节点错误吞掉（否则停止按钮只会在下一个节点检查时才生效）。
      if (err instanceof PipelineCancelledError) throw err;
      node.result = null;
      node.outputs = {};
      // 出错时旧陈述必须一起清掉：留着上一轮的「数值 · …」比没有更糟。
      node.provenance = undefined;
      node.error = (err as Error).message || 'Evaluation failed';
      node.state = 'error';
      node.stateInfo = undefined;
      outputs.set(id, {});
    }
  }

  // Mark nodes in cycles (never reached `ordered`).
  for (const n of nodes) {
    if (!ordered.includes(n.id)) {
      const node = byId.get(n.id)!;
      node.error = 'Cycle detected';
      node.state = 'cycle';
      node.stateInfo = undefined;
      node.result = null;
      node.outputs = {};
      node.provenance = undefined;
    }
  }

  // P3「执行到节点」：未执行到的节点清除旧结果，避免显示过期值。
  if (opts?.stopAt) {
    for (const n of Array.from(byId.values())) {
      if (!executedSet.has(n.id) && !ordered.includes(n.id)) {
        n.result = undefined;
        n.outputs = {};
        n.provenance = undefined;
        n.error = undefined;
        n.state = 'not-run';
        n.stateInfo = undefined;
      }
    }
  }

  return Array.from(byId.values());
}

/* ------------------------------------------------------------------ *
 * 过期结果标记（stale）
 * ------------------------------------------------------------------ *
 * 指纹只覆盖**会影响该节点输出的东西**：节点类型、参数、以及入边拓扑
 * （谁、从哪个口接进来）。刻意不含 position，否则拖动布局会让全屏变灰。
 */
function nodeSignature(node: PipelineNode, edges: PipelineEdge[]): string {
  const incoming = edges
    .filter((e) => e.to === node.id)
    .map((e) => `${e.from}:${e.fromPort}->${e.toPort}`)
    .sort();
  // config 里的键序不稳定，先排序；值用 JSON 而非 String()，
  // 否则数组/对象类参数（如矩阵、曲线编辑）会被压成 "[object Object]" 而漏判。
  const cfg = Object.keys(node.config ?? {})
    .sort()
    .map((k) => `${k}=${stableStringify(node.config[k])}`)
    .join(';');
  return `${node.type}|${cfg}|${incoming.join(',')}`;
}

function stableStringify(v: unknown): string {
  try {
    if (v === null || typeof v !== 'object') return String(v);
    if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
    return Object.keys(v as Record<string, unknown>)
      .sort()
      .map((k) => `${k}:${stableStringify((v as Record<string, unknown>)[k])}`)
      .join(',');
  } catch {
    return '<?>';
  }
}

/**
 * 返回一份新节点数组：把「结果已经跟不上图」的节点标成 `stale`。
 *
 * 判据（两条都要）：
 *   1. 局部指纹变了 —— 自己改了参数，或来线增删改；
 *   2. 任一上游是 stale —— 即使本节点的线与参数都没动，它的**输入值**也可能变。
 *      不传递的话，下游会继续顶着旧数字装作最新，正是这条要防的事。
 *
 * 只标 `ok` / `muted` 这类「卡片上正显示着一个值」的状态；
 * `error` 保持红色原文（它本身就是待处理提示），空态也保持空态。
 * 纯函数、不改入参 —— 由 UI 在 nodes/edges 变化时派生调用。
 */
export function markStaleNodes(
  nodes: PipelineNode[],
  edges: PipelineEdge[],
): PipelineNode[] {
  const sigs = new Map(nodes.map((n) => [n.id, nodeSignature(n, edges)]));
  /**
   * 卡片上正显示着一个值的节点。必须包含 `stale` 本身：否则一旦被判过期，
   * 它就不再是候选，**永远无法在用户改回原样后恢复**（这个坑由可逆性用例抓到）。
   */
  const carriesResult = (n: PipelineNode) =>
    n.state === 'ok' || n.state === 'muted' || n.state === 'stale';
  // 只有跑过（带 sig）的节点才谈得上过期。
  const selfStale = new Set(
    nodes.filter(carriesResult).filter((n) => n.sig !== sigs.get(n.id)).map((n) => n.id),
  );

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, string[]>();
  for (const e of edges) {
    const list = incoming.get(e.to) ?? [];
    list.push(e.from);
    incoming.set(e.to, list);
  }

  /** 沿上游传播：命中自身过期，或上游链条里有过期节点。 */
  const memo = new Map<string, boolean>();
  const staleOf = (id: string, seen: Set<string>): boolean => {
    if (selfStale.has(id)) return true;
    if (memo.has(id)) return memo.get(id)!;
    if (seen.has(id)) return false; // 代数环：停，别递归
    seen.add(id);
    let up = false;
    for (const src of incoming.get(id) ?? []) {
      const srcNode = byId.get(src);
      // 上游若是仿真块，它的值不来自 executePipeline 的这轮指纹，跳过比较。
      if (srcNode && carriesResult(srcNode) && staleOf(src, seen)) {
        up = true;
        break;
      }
    }
    seen.delete(id);
    memo.set(id, up);
    return up;
  };

  return nodes.map((n) => {
    if (!carriesResult(n)) return n;
    const isStale = selfStale.has(n.id) || staleOf(n.id, new Set());
    if (!isStale) {
      // 之前被标过期、如今图又改回原样：结果重新变成当前值，回到 ok。
      // 不能清成 undefined —— 那会让节点退回「什么都不显示」，正是本模块要消灭的状态。
      return n.state === 'stale' ? { ...n, state: 'ok' as NodeRunState } : n;
    }
    return { ...n, state: 'stale' as NodeRunState };
  });
}

/* ------------------------------------------------------------------ *
 * traceErrorChain — P3 错误传播链
 * ------------------------------------------------------------------ *
 * 给定一个出错节点，沿其直接上游边反向收集出错路径上的节点 id，
 * 用于高亮「首个出错节点」及其上游链，帮助定位根因。
 * 返回 { chain: string[], roots: string[] }：
 *   - chain : 从根因到该出错节点的有序上游节点 id（含出错节点自身）
 *   - roots : 链中真正抛出错误的节点 id（上游执行失败会向下游传播）
 */
export function traceErrorChain(
  nodes: PipelineNode[],
  edges: PipelineEdge[],
  targetId: string,
): { chain: string[]; roots: string[] } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // 反向邻接：to -> [from, ...]
  const revAdj = new Map<string, string[]>();
  for (const e of edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    if (!revAdj.has(e.to)) revAdj.set(e.to, []);
    revAdj.get(e.to)!.push(e.from);
  }

  const chain: string[] = [];
  const visited = new Set<string>();
  const roots = new Set<string>(); // 直接报错的节点（其自身 error 非空）
  const stack = [targetId];
  while (stack.length) {
    const id = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    chain.push(id);
    const node = byId.get(id);
    if (node?.error) roots.add(id);
    for (const from of revAdj.get(id) ?? []) {
      if (!visited.has(from)) stack.push(from);
    }
  }
  return { chain, roots: Array.from(roots) };
}

/* ------------------------------------------------------------------ *
 * Export pipeline → script (for the "导出脚本" button)
 * ------------------------------------------------------------------ *
 * Walks the topo order and emits one line per node, using the
 * workbench's simple-mode syntax so the result can be pasted back
 * into the editor and run.
 */
export function exportPipelineToScript(
  nodes: PipelineNode[],
  edges: PipelineEdge[],
): string {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const inDeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    inDeg.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
    adj.get(e.from)!.push(e.to);
  }
  const queue: string[] = [];
  for (const [id, deg] of inDeg) if (deg === 0) queue.push(id);
  const ordered: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    ordered.push(id);
    for (const next of adj.get(id) ?? []) {
      inDeg.set(next, (inDeg.get(next) ?? 0) - 1);
      if (inDeg.get(next) === 0) queue.push(next);
    }
  }

  const lines: string[] = ['# OmniMath Pro — Pipeline Export', '#'];
  const untranslated: string[] = [];
  const varName = (id: string) => `n_${id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6)}`;
  const outRef = (nodeId: string, portId: string) => `${varName(nodeId)}_${portId}`;

  for (const id of ordered) {
    const node = byId.get(id);
    if (!node) continue;
    const def = NODE_TYPES[node.type];
    const incoming: Record<string, { from: string; fromPort: string }> = {};
    for (const e of edges) {
      if (e.to === id) incoming[e.toPort] = { from: e.from, fromPort: e.fromPort };
    }
    const cfg = node.config;
    const inRefs: Record<string, string> = {};
    for (const [port, src] of Object.entries(incoming)) {
      inRefs[port] = outRef(src.from, src.fromPort);
    }
    const ctx: NodeScriptCtx = {
      config: cfg,
      in: inRefs,
      out: (portId) => outRef(id, portId),
      num: (key, fallback) => {
        const n = Number(cfg[key]);
        return Number.isFinite(n) ? n : fallback;
      },
      str: (key, fallback = '') => String(cfg[key] ?? fallback),
      wired: (portId) => Boolean(incoming[portId]),
    };
    // 声明式映射优先：新节点把 toScript 写在自己旁边，不需要回来加 case
    const declarative = def.toScript?.(ctx);
    if (declarative) {
      // 一个节点可以展开成多条语句（mean-variance 给 mean/variance/stddev 三个口），
      // 所以这里接数组而不是要求映射自己把换行拼进字符串。
      if (Array.isArray(declarative)) lines.push(...declarative);
      else lines.push(declarative);
      continue;
    }
    if (def.toScript) {
      // 明确返回 null = 语言里没有等价写法。**不能沉默**：沉默就是丢掉半个计算。
      untranslated.push(`${def.category}/${node.type}`);
      continue;
    }
    const beforeSwitch = lines.length;
    switch (node.type) {
      case 'number-input':
        lines.push(`${outRef(id, 'value')} = ${cfg.value}`);
        break;
      case 'expression-input':
        lines.push(`${outRef(id, 'value')} = "${String(cfg.expr).replace(/"/g, '\\"')}"`);
        break;
      case 'variable':
        lines.push(`${outRef(id, 'value')} = ${cfg.name || '0'}`);
        break;
      case 'constant': {
        const cname = String(cfg.name ?? 'pi');
        const exprMap: Record<string, string> = {
          pi: 'pi',
          e: 'e',
          tau: '2 * pi',
          phi: '(1 + sqrt(5)) / 2',
          sqrt2: 'sqrt(2)',
        };
        lines.push(`${outRef(id, 'value')} = ${exprMap[cname] ?? 'pi'}`);
        break;
      }
      case 'arithmetic': {
        const a = incoming.a ? outRef(incoming.a.from, incoming.a.fromPort) : '0';
        const b = incoming.b ? outRef(incoming.b.from, incoming.b.fromPort) : '0';
        lines.push(`${outRef(id, 'result')} = ${a} ${cfg.op} ${b}`);
        break;
      }
      case 'plot-output': {
        const e = incoming.expr ? outRef(incoming.expr.from, incoming.expr.fromPort) : `"${cfg.expr ?? 'x'}"`;
        lines.push(`${outRef(id, 'plot')} = plot(${e})`);
        break;
      }
      case 'matrix-input': {
        const cells = (cfg.cells as { value: string }[][]) ?? [];
        const rows = cells.map((r) => r.map((c) => c.value).join(', ')).join('; ');
        lines.push(`${outRef(id, 'matrix')} = [${rows}]`);
        break;
      }
      case 'matrix-multiply': {
        const a = incoming.a ? outRef(incoming.a.from, incoming.a.fromPort) : '[]';
        const b = incoming.b ? outRef(incoming.b.from, incoming.b.fromPort) : '[]';
        lines.push(`${outRef(id, 'result')} = ${a} * ${b}`);
        break;
      }
      case 'derivative': {
        const e = incoming.expr ? outRef(incoming.expr.from, incoming.expr.fromPort) : `"${cfg.expr ?? 'x'}"`;
        lines.push(`${outRef(id, 'result')} = derivative(${e}, "${cfg.variable ?? 'x'}")`);
        break;
      }
      case 'integrate': {
        const e = incoming.expr ? outRef(incoming.expr.from, incoming.expr.fromPort) : `"x"`;
        lines.push(`# integrate(${e}, ${cfg.a}, ${cfg.b})  — numeric`);
        break;
      }
      case 'evaluate': {
        const e = incoming.expr ? outRef(incoming.expr.from, incoming.expr.fromPort) : '"x"';
        const x = incoming.x ? outRef(incoming.x.from, incoming.x.fromPort) : '0';
        lines.push(`${outRef(id, 'result')} = substitute(${e}, x = ${x})`);
        break;
      }
      case 'display': {
        const v = incoming.value ? outRef(incoming.value.from, incoming.value.fromPort) : '0';
        lines.push(`display(${v})`);
        break;
      }
    }
    // 手写 switch 也没有命中 = 这个节点一行都没写出来。以前这里**什么都没有**，
    // 于是 95 种节点里 81 种被静默丢弃，导出的脚本看起来却是完整的。
    if (lines.length === beforeSwitch) {
      untranslated.push(`${def.category}/${node.type}`);
    }
  }
  if (untranslated.length > 0) {
    const counts = new Map<string, number>();
    for (const t of untranslated) counts.set(t, (counts.get(t) ?? 0) + 1);
    lines.push('#');
    lines.push(
      `# ⚠ 有 ${untranslated.length} 个节点没有翻译进这段脚本（脚本语言里还没有等价写法）：`,
    );
    for (const [t, n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
      lines.push(`#   ${t} ×${n}`);
    }
    lines.push('#   它们的结果不会出现在这段脚本里。请自行补写，或直接在蓝图里运行。');
  }
  const emitted = lines.filter((l) => !l.startsWith('#')).length;
  lines.splice(1, 1, `# 翻译了 ${emitted} 行，覆盖 ${ordered.length - untranslated.length}/${ordered.length} 个节点`);
  return lines.join('\n');
}

/**
 * 导出覆盖率：**给界面看的那句话**用同一个纯函数算，
 * 免得脚本正文说"缺 3 个"而提示条说"全部翻译完成"（两处必须同源）。
 *
 * 这里做的是**保守下界**：`toScript` 在无接线现场下返回 null 的、
 * 以及既没有 `toScript` 也不在 legacy switch 名单里的，都算未覆盖。
 * 具体某张图里到底缺哪些，以 `exportPipelineToScript` 自己写进脚本尾部的清单为准。
 */
export function pipelineExportCoverage(
  nodes: PipelineNode[],
): { total: number; untranslated: string[] } {
  const untranslated: string[] = [];
  for (const n of nodes) {
    const def = NODE_TYPES[n.type as keyof typeof NODE_TYPES];
    if (!def) {
      untranslated.push(`unknown/${String(n.type)}`);
      continue;
    }
    if (def.toScript) {
      const cfg = n.config ?? {};
      const ctx: NodeScriptCtx = {
        config: cfg,
        in: {},
        out: (p) => `n_${n.id}_${p}`,
        num: (k, f) => {
          const v = Number((cfg as Record<string, unknown>)[k]);
          return Number.isFinite(v) ? v : f;
        },
        str: (k, f = '') => String((cfg as Record<string, unknown>)[k] ?? f),
        wired: () => false,
      };
      let produced: string | string[] | null = null;
      try {
        produced = def.toScript(ctx);
      } catch {
        produced = null;
      }
      const emittedLines = Array.isArray(produced) ? produced.length : produced ? 1 : 0;
      // 有 toScript 的类型不再依赖 legacy 名单（它自己就是那份声明）
      if (emittedLines === 0) untranslated.push(`${def.category}/${String(n.type)}`);
      continue;
    }
    if (!LEGACY_SCRIPT_TYPES.has(String(n.type))) untranslated.push(`${def.category}/${String(n.type)}`);
  }
  return { total: nodes.length, untranslated };
}

/** `exportPipelineToScript` 里那个手写 switch 覆盖的类型（迁移期兜底，**只减不增**）。 */
export const LEGACY_SCRIPT_TYPES: ReadonlySet<string> = new Set<string>([
  'number-input', 'expression-input', 'variable', 'constant', 'arithmetic',
  'plot-output', 'matrix-input', 'matrix-multiply',
  'derivative', 'integrate', 'evaluate', 'display',
]);


/* ------------------------------------------------------------------ *
 * Legacy / unknown node compatibility — discard unknown types
 * ------------------------------------------------------------------ */
export function sanitizeNodeType(type: string): string | null {
  if (type in NODE_TYPES) return type;
  console.warn(`[pipelineEngine] Discarding unknown node type: "${type}"`);
  return null;
}
