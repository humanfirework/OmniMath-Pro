/**
 * OmniMath Pro — 文档（Document）
 *
 * 「正文」的唯一实体。
 *
 * 此前脚本正文有两份持久化副本：workbenchStore.editorContent（localStorage
 * `omnimath-pro-v2`）与 FileNode.content（IndexedDB `file-tree-v1`），靠
 * EditorPanel 里四条 flush 路径维持一致。任何一条漏掉或时序错位，用户就会
 * 看到「脚本还在、图没了」或反过来。
 *
 * 现在：正文只存在于 `docs[docId].text`（IndexedDB `docs` store），
 * `workbenchStore.editorContent` 降级为「当前文档的只读投影」。
 */

import type { InputMode } from '@/lib/engine/types';
import type { DocId } from './ids';

export interface Document {
  /** 恒等于 FileNode.id —— 迁移时零成本。 */
  id: DocId;
  text: string;
  language: InputMode;
  /** 内容真正变化（且落盘）时 +1。图形写回与「是否陈旧」判断都用它。 */
  revision: number;
  updatedAt: number;
  /**
   * 来源：
   *   user      = 用户文件
   *   seed      = 首启种下的示例
   *   scratch   = 未命名草稿（固定 id，见 DRAFT_DOC_ID）
   *   recovered = 迁移时从 localStorage 救回来的孤儿草稿
   */
  origin: 'user' | 'seed' | 'scratch' | 'recovered';
}

/**
 * 计算新 revision。
 *
 * 内容没变就沿用旧值 —— 否则「敲一个空格再删掉」也会让所有图形的写回
 * 判据失效。首次写入为 1。
 */
export function nextDocRevision(prev: Document | undefined, text: string): number {
  if (!prev) return 1;
  return prev.text === text ? prev.revision : prev.revision + 1;
}

/** 新建文档时的默认字段。 */
export function createDocument(
  id: DocId,
  text: string,
  language: InputMode = 'simple',
  origin: Document['origin'] = 'user',
  now: number = Date.now(),
): Document {
  return { id, text, language, revision: 1, updatedAt: now, origin };
}
