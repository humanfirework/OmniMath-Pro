'use client';

import {
  chatWithToolsStream,
  type AIMessage,
  type AIToolCallRecord,
} from '@/lib/ai-client';
import { useV2Store } from './store';
import { runV2Tool, V2_TOOL_DEFS } from './tools';
import type { ThreadMessage, ToolCallView } from './types';

/**
 * 新壳的 Agent 回合。
 *
 * 一轮里模型可以：先输出文本 → 请求工具 → 收到工具结果 → 继续输出，
 * 直到给出最终回答。工具调用在本地同步执行（画图/计算/解方程/写笔记），
 * 产物立即进入 store，供右侧画布展示，也供下一轮「刚才那张图」引用。
 */

const AGENT_CONTEXT = `你是 OmniMath 的数学助手，帮助学生和老师理解、计算、可视化数学。

你有以下本地工具，必须在需要时真实调用，不要凭空声称结果：
- plot_function：画 2D 函数图像（可多条曲线）
- plot_surface：画 3D 曲面 z = f(x, y)
- calculate：精确计算表达式（数值/矩阵/化简）
- solve_equation：解单变量方程
- write_note：生成可保存的笔记/讲解/解题步骤（Markdown + $LaTeX$）

规则：
1. 用户要图、要解方程、要精确数值时，先调用工具，再根据工具返回的真实结果作答。
2. 引用工具结果时必须与返回值一致；不确定就说不确定，不编造数值。
3. 回答用中文，公式用 $...$（行内）或 $$...$$（块级）。简洁、分点、少客套。
4. 产物已自动出现在用户界面的右侧画布，回答里用一句话说明它是什么即可，不用贴 artifactId。
5. 如果用户说「刚才那张图」或「改成…」，回顾对话历史里的表达式并重新调用工具。`;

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
  switch (name) {
    case 'plot_function': {
      const list = Array.isArray(args.expressions)
        ? (args.expressions as unknown[]).map(String)
        : [s(args.expression)].filter(Boolean);
      return `绘制 2D 图像：${list.join(', ') || '—'}`;
    }
    case 'plot_surface':
      return `绘制 3D 曲面：z = ${s(args.expression) || '—'}`;
    case 'calculate':
      return `计算：${s(args.expression) || '—'}`;
    case 'solve_equation':
      return `解方程：${s(args.equation) || '—'}`;
    case 'write_note':
      return `写笔记：${s(args.title) || '笔记'}`;
    default:
      return `调用工具 ${name}`;
  }
}

function toToolView(rec: AIToolCallRecord): ToolCallView {
  return {
    id: rec.id,
    name: rec.name,
    args: rec.args,
    ok: rec.ok,
    summary: summarize(rec.name, rec.args),
    result: clip(rec.result, 400),
  };
}

export async function runAgentTurn(opts: RunTurnOptions): Promise<void> {
  const { threadId, assistantId, history, signal } = opts;
  const patch = (p: Partial<ThreadMessage>) =>
    useV2Store.getState().updateMessage(threadId, assistantId, p);

  let streamed = '';
  const createdArtifacts: string[] = [];
  const toolViews: ToolCallView[] = [];

  try {
    const result = await chatWithToolsStream(
      history,
      V2_TOOL_DEFS,
      async (name, argsJson) => {
        let args: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(argsJson);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            args = parsed as Record<string, unknown>;
          }
        } catch {
          /* 非法 JSON → 空参数，由工具自己报缺参 */
        }
        const out = await runV2Tool(name, args);
        if (out.artifact) {
          useV2Store.getState().addArtifact(out.artifact);
          createdArtifacts.push(out.artifact.id);
        }
        return { ok: out.ok, content: out.content };
      },
      {
        signal,
        context: AGENT_CONTEXT,
        onToken: (delta) => {
          if (!delta) return;
          streamed += delta;
          patch({ content: streamed });
        },
        onToolCall: (rec) => {
          toolViews.push(toToolView(rec));
          patch({ toolCalls: [...toolViews], artifactIds: [...createdArtifacts] });
        },
      },
    );

    if (result.ok) {
      patch({
        content: result.reply,
        toolCalls: toolViews,
        artifactIds: createdArtifacts,
        status: 'done',
      });
      // 打开最后一个产物，让用户立刻看到结果
      const last = createdArtifacts[createdArtifacts.length - 1];
      if (last) useV2Store.getState().openArtifact(last);
      return;
    }

    if (result.error === 'ABORTED') {
      patch({
        content: streamed || '（已停止）',
        toolCalls: toolViews,
        artifactIds: createdArtifacts,
        status: 'done',
      });
      return;
    }

    patch({
      content: streamed,
      toolCalls: toolViews,
      artifactIds: createdArtifacts,
      status: 'error',
      error: result.error,
    });
  } catch (err) {
    patch({
      content: streamed,
      toolCalls: toolViews,
      artifactIds: createdArtifacts,
      status: 'error',
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
