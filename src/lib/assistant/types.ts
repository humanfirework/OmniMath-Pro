/**
 * 助手（AI）层的数据模型。
 *
 * 定位：助手是**动作层**，不是另一个工作台。它会做的「产生内容」的事
 * （画图、解方程、求导、计算）一律写进当前草稿，由与用户手敲完全相同的
 * 运行管线出结果、上画布；只有无法用一行表达式表达的长文，才成为「笔记」
 * 产物留在这里。
 *
 * 会话 → 消息 → 笔记，存的是可重建的内容，不存采样数据。
 */

import { t } from '@/lib/i18n';

export type ArtifactKind = 'note';

interface ArtifactBase {
  id: string;
  kind: ArtifactKind;
  title: string;
  createdAt: number;
}

export interface NoteArtifact extends ArtifactBase {
  kind: 'note';
  markdown: string;
}

export type Artifact = NoteArtifact;

export interface ToolCallView {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  /** 给用户看的一行摘要（「画 y = sin(x)」），由工具自己生成。 */
  summary?: string;
  result?: string;
}

export type MessageStatus = 'streaming' | 'done' | 'error';

export interface ThreadMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: ToolCallView[];
  /** 本轮产生的笔记 id（消息下方的笔记链接）。 */
  artifactIds?: string[];
  status?: MessageStatus;
  error?: string;
  ts: number;
}

export interface Thread {
  id: string;
  title: string;
  messages: ThreadMessage[];
  createdAt: number;
  updatedAt: number;
}

/** 短标识。用 CSPRNG 而不是 Math.random —— 可预测的 id 没有任何好处。 */
export function uid(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return `${prefix}_${rand}`;
}

/** 从首条用户消息推导会话标题。 */
export function deriveTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return t('studio.newChat');
  return clean.length > 24 ? `${clean.slice(0, 24)}…` : clean;
}
