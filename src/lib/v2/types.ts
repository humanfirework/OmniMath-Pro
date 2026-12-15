/**
 * 新壳（/app）的数据模型。
 *
 * 旧工作台是「一堆面板 + 一个 plots 池」，没有「对话」和「产物」的概念。
 * 这里把一切都收进三个对象：Thread（会话）→ Message（消息）→ Artifact（产物）。
 * 产物只存"怎么做"的参数（表达式、范围），不存采样点——可重建、可导出、可再次编辑。
 */

export type ArtifactKind = 'plot2d' | 'plot3d' | 'note' | 'calc';

interface ArtifactBase {
  id: string;
  kind: ArtifactKind;
  title: string;
  createdAt: number;
}

export interface Plot2DArtifact extends ArtifactBase {
  kind: 'plot2d';
  expressions: string[];
  xRange: [number, number];
  yRange?: [number, number];
}

export interface Plot3DArtifact extends ArtifactBase {
  kind: 'plot3d';
  expression: string;
  xRange: [number, number];
  yRange: [number, number];
}

export interface NoteArtifact extends ArtifactBase {
  kind: 'note';
  markdown: string;
}

export interface CalcArtifact extends ArtifactBase {
  kind: 'calc';
  expression: string;
  result: string;
  latex?: string;
}

export type Artifact = Plot2DArtifact | Plot3DArtifact | NoteArtifact | CalcArtifact;

export interface ToolCallView {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  /** 给用户看的一行摘要（"画 y = sin(x)"），由工具自己生成。 */
  summary?: string;
  result?: string;
}

export type MessageStatus = 'streaming' | 'done' | 'error';

export interface ThreadMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: ToolCallView[];
  /** 本轮产生的产物 id（用于消息下方的产物卡片）。 */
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

export function uid(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

/** 从首条用户消息推导会话标题。 */
export function deriveTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '新会话';
  return clean.length > 24 ? `${clean.slice(0, 24)}…` : clean;
}
