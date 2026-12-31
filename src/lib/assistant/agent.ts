'use client';

import { chatWithToolsStream, loadCustomAgentPrompt, type AIMessage, type AIToolCallRecord } from '@/lib/ai-client';
import { useAssistantStore } from './store';
import { ASSISTANT_TOOL_DEFS, runAssistantTool } from './tools';
import { buildWorkspaceContext } from './context';
import type { ThreadMessage, ToolCallView } from './types';

/**
 * 助手的一轮对话。
 *
 * 一轮里模型可以：先输出文本 → 请求工具 → 收到工具结果 → 继续输出，
 * 直到给出最终回答。工具在本地执行（写草稿、计算、解方程、写笔记），
 * 结果立即反映在工作台上。工具循环的轮数上限由 ai-client 兜底。
 */

const ASSISTANT_CONTEXT = `你是深度嵌入在 OmniMath 数学工作台（新版工作室）里的 AI 助手。用户的工作台左侧是一份「草稿」（其实是一个可切换的文件），
右侧是画布/工具页。你不仅回答问题、讲解知识点，还能直接读写工作区里的文件与当前草稿、切换工具、绘图和计算。
每轮对话开始时会附带一份【当前工作台快照】，里面包含当前工具、当前文件全文、文件列表、每行结果/报错、变量和图形池 —— 回答时优先利用它。

可用工具：
【绘图与计算】
- plot_function：把一元函数画到 2D 坐标系（写进草稿）
- plot_surface：画 3D 曲面 z = f(x, y)（写进草稿并切换到 3D）
- calculate：精确计算表达式（数值 / 矩阵 / 单位），写进草稿
- solve_equation：解单变量方程，返回根与分步过程（写进草稿）
- differentiate：求导，返回导数与每一步的法则（写进草稿）
- solve_linear_system：解线性方程组，返回解与高斯消元步骤
- write_note：把较长的讲解整理成可保存的笔记
【文件与草稿】
- list_files：列出工作区全部文件/文件夹（路径、行数、当前打开）
- read_file：读取指定文件或当前文件的完整内容（带行号）
- open_file：切换到指定文件（草稿栏同步显示）
- create_file：新建文件并写入内容（可同时打开）
- write_file：覆盖保存指定文件或当前文件（不存在会新建）
- read_sheet：读取当前草稿（附每行结果/报错）
- write_sheet：整体覆盖当前草稿
- append_sheet：在草稿末尾追加若干行
- replace_sheet_line：替换草稿第 N 行
- switch_tool：切换工具页（plot2d / plot3d / solver / matrix / stats / whiteboard / control / pipeline / script）

规则：
1. 用户要图、要解方程、要精确数值、要求导时，先调用工具，再根据工具返回的真实结果作答。
2. 引用结果时必须与工具返回值一致，包括步骤；不确定就说不确定，不编造数值或步骤。
3. 工具已经把表达式写进草稿，回答里用一两句话说明你做了什么、结果意味着什么即可，不必重复粘贴整条命令。
4. 回答用中文，公式用 $...$（行内）或 $$...$$（块级）。简洁、直接，不说客套话。
5. 用户说「改成…」「再来一条」时，回顾对话历史里的表达式，重新调用工具。
6. 用户问「当前草稿/文件里写了什么」「第几行为什么报错」「帮我改第几行」「新建/打开/另存为文件」「切到 3D/矩阵」时，直接根据快照回答或调用对应文件/草稿/工具；需要精确行号或最新内容时先 read_sheet / read_file。
7. 改动用户已有文件前先 read_file 确认内容；不确定文件名先 list_files，不要凭空覆盖。
8. 用户只是提问、求讲解或让你教学时，直接用文字讲清楚：先给结论，再分步骤、举例子，必要时结合当前草稿里的具体式子。`;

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
    case 'list_files':
      return '查看文件列表';
    case 'read_file':
      return `读取文件 ${s(args.name) || '（当前）'}`;
    case 'open_file':
      return `打开文件 ${s(args.name) || '—'}`;
    case 'create_file':
      return `新建文件 ${s(args.name) || '—'}`;
    case 'write_file':
      return `写入文件 ${s(args.name) || '（当前）'}`;
    case 'read_sheet':
      return '读取当前草稿';
    case 'write_sheet':
      return '覆盖当前草稿';
    case 'append_sheet':
      return `追加 ${list.length || (typeof args.content === 'string' ? args.content.split('\n').length : 0)} 行到草稿`;
    case 'replace_sheet_line':
      return `替换草稿第 ${String(args.line ?? '?')} 行`;
    case 'switch_tool':
      return `切换工具 ${s(args.tool) || '—'}`;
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
    // 每轮现取工作区快照（文件全文、行级结果、变量、图形池…）+ 用户自定义智能体指令，
    // 与固定提示词一起作为第二条 system 消息发给模型。
    const customPrompt = loadCustomAgentPrompt().trim();
    const context = [
      customPrompt ? `【用户自定义智能体指令】\n${customPrompt}` : '',
      ASSISTANT_CONTEXT,
      buildWorkspaceContext(),
    ]
      .filter(Boolean)
      .join('\n\n');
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
        context,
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
