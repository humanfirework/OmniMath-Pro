'use client';

import { chatWithToolsStream, type AIMessage, type AIToolCallRecord } from '@/lib/ai-client';
import { useAssistantStore } from './store';
import { ASSISTANT_TOOL_DEFS, runAssistantTool } from './tools';
import type { ThreadMessage, ToolCallView } from './types';

/**
 * 助手的一轮对话。
 *
 * 一轮里模型可以：先输出文本 → 请求工具 → 收到工具结果 → 继续输出，
 * 直到给出最终回答。工具在本地执行（写草稿、计算、解方程、写笔记），
 * 结果立即反映在工作台上。工具循环的轮数上限由 ai-client 兜底。
 */

const ASSISTANT_CONTEXT = `你是 OmniMath 数学工作台里的助手。用户正在一份「草稿」里逐行输入表达式，
右侧画布实时显示结果。你可以通过工具把内容写进这份草稿。

可用工具：
- plot_function：把一元函数画到 2D 坐标系（写进草稿）
- plot_surface：画 3D 曲面 z = f(x, y)（写进草稿并切换到 3D）
- calculate：精确计算表达式（数值 / 矩阵 / 单位），写进草稿
- solve_equation：解单变量方程，返回根与分步过程（写进草稿）
- differentiate：求导，返回导数与每一步的法则（写进草稿）
- solve_linear_system：解线性方程组，返回解与高斯消元步骤
- write_note：把较长的讲解整理成可保存的笔记

规则：
1. 用户要图、要解方程、要精确数值、要求导时，先调用工具，再根据工具返回的真实结果作答。
2. 引用结果时必须与工具返回值一致，包括步骤；不确定就说不确定，不编造数值或步骤。
3. 工具已经把表达式写进草稿，回答里用一两句话说明你做了什么、结果意味着什么即可，不必重复粘贴整条命令。
4. 回答用中文，公式用 $...$（行内）或 $$...$$（块级）。简洁、直接，不说客套话。
5. 用户说「改成…」「再来一条」时，回顾对话历史里的表达式，重新调用工具。`;

export interface RunTurnOptions {
  threadId: string;
  assistantId: string;
  /** 包含本轮用户消息在内的完整历史。 */
  history: AIMessage[];
  signal?: AbortSignal;
}

function clip(s: string, max = 500): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** 给工具调用生成一行人类可读摘要。 */
function summarize(name: string, args: Record<string, unknown>): string {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const list = Array.isArray(args.expressions) ? (args.expressions as unknown[]).map(String) : [];
  switch (name) {
    case 'plot_function':
      return `绘制 ${list.join(', ') || s(args.expression) || '—'}`;
    case 'plot_surface':
      return `绘制曲面 z = ${s(args.expression) || '—'}`;
    case 'calculate':
      return `计算 ${s(args.expression) || '—'}`;
    case 'solve_equation':
      return `解方程 ${s(args.equation) || '—'}`;
    case 'differentiate':
      return `求导 ${s(args.expression) || '—'}`;
    case 'solve_linear_system':
      return `解线性方程组`;
    case 'write_note':
      return `写笔记 ${s(args.title) || ''}`.trim();
    default:
      return `调用工具 ${name}`;
  }
}

function toToolView(rec: AIToolCallRecord): ToolCallView {
  // ai-client 交给回调的 args 已经是解析好的对象。
  const args = rec.args && typeof rec.args === 'object' && !Array.isArray(rec.args) ? rec.args : {};
  return { id: rec.id, name: rec.name, args, ok: rec.ok, summary: summarize(rec.name, args), result: clip(rec.result) };
}

export async function runAgentTurn(opts: RunTurnOptions): Promise<void> {
  const { threadId, assistantId, history, signal } = opts;
  const patch = (p: Partial<ThreadMessage>) => useAssistantStore.getState().updateMessage(threadId, assistantId, p);

  let streamed = '';
  const createdArtifacts: string[] = [];
  const toolViews: ToolCallView[] = [];

  const settle = (status: 'done' | 'error', error?: string) =>
    patch({ content: streamed, toolCalls: toolViews, artifactIds: createdArtifacts, status, error });

  try {
    const result = await chatWithToolsStream(
      history,
      ASSISTANT_TOOL_DEFS,
      async (name, argsJson) => {
        let args: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(argsJson);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
        } catch {
          /* 非法 JSON → 空参数，由工具自己报缺参 */
        }
        const out = await runAssistantTool(name, args);
        if (out.artifact) {
          useAssistantStore.getState().addArtifact(out.artifact);
          createdArtifacts.push(out.artifact.id);
          patch({ artifactIds: [...createdArtifacts] });
        }
        return { ok: out.ok, content: out.content };
      },
      {
        signal,
        context: ASSISTANT_CONTEXT,
        onToken: (delta) => {
          if (!delta) return;
          streamed += delta;
          patch({ content: streamed });
        },
        onToolCall: (rec) => {
          toolViews.push(toToolView(rec));
          patch({ toolCalls: [...toolViews] });
        },
      },
    );

    if (result.ok) {
      patch({ content: result.reply, status: 'done' });
      return;
    }
    if (result.error === 'ABORTED') {
      patch({ content: streamed || '（已停止）', status: 'done' });
      return;
    }
    settle('error', result.error);
  } catch (err) {
    settle('error', err instanceof Error ? err.message : String(err));
  }
}
