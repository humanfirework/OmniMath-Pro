/**
 * OmniMath Pro — 标识与源码位置
 *
 * 纯类型 + 纯函数：无 React、无 store、无 DOM。
 *
 * 这一层存在的理由：此前「脚本文本」「图形」「诊断」是三份互不知道对方
 * 存在的状态，图形不知道自己来自哪一行，诊断根本不存在。`SourceSpan`
 * 是它们之间唯一的连接点 —— 每个图形、每条错误都带着 `from/to`，
 * 可以直接喂给 CodeMirror 的 `posFromIndex` / `dispatch(selection)`。
 */

/** 文档 id。沿用现有 `FileNode.id`，迁移零成本。 */
export type DocId = string;

/** 文档内的代码块 id（按行序号生成，稳定且可读）。 */
export type BlockId = string;

/** 图形 id。由「规范化语句 + 出现序号」哈希得到，见 `figureIdOf`。 */
export type FigureId = string;

/** 诊断 id。 */
export type DiagnosticId = string;

/**
 * 未命名草稿的固定 id。
 *
 * 固定（而不是每次会话随机生成）→ 天然幂等：存在即复用，绝不会因为
 * 「反复关闭最后一个标签」而在库里堆出一串草稿。
 */
export const DRAFT_DOC_ID = '__scratch__';

/**
 * 源码位置。
 *
 * - `startLine` / `endLine` 为 1-based 闭区间，给人看；
 * - `startCol` 为 1-based，`endCol` 在 `endLine` 上为开区间；
 * - `from` / `to` 是 UTF-16 绝对偏移，直接用于 CodeMirror。
 */
export interface SourceSpan {
  docId: DocId;
  blockId: BlockId;
  startLine: number;
  endLine: number;
  startCol: number;
  endCol: number;
  from: number;
  to: number;
}

/**
 * FNV-1a 32 位哈希。
 *
 * 用来把「规范化后的语句」映射成稳定的图形 id —— 而不是用行号：
 * 在上面插一行不该让所有图形的样式偏好失效，改某一条语句只让那一条重置。
 */
export function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** 生成稳定的块 id。 */
export function makeBlockId(docId: DocId, ordinal: number): BlockId {
  return `${docId}:b${ordinal}`;
}

/**
 * 由语句文本 + 同语句出现序号得到图形 id。
 *
 * `occurrence` 用于区分同一文档里重复出现的同一条语句（例如两处
 * `plot(sin(x))`）—— 否则两条曲线会抢同一个样式偏好。
 */
export function figureIdOf(docId: DocId, statement: string, occurrence = 0): FigureId {
  const normalized = statement.replace(/\s+/g, ' ').trim();
  return `${docId}:f${fnv1a(normalized)}${occurrence > 0 ? `-${occurrence}` : ''}`;
}
