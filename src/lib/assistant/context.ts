'use client';

/**
 * 助手的工作区上下文快照。
 *
 * 每轮对话开始时现取一次：当前工具、当前文件（含草稿全文）、文件列表、
 * 每行求值结果/报错、变量与图形池。模型因此能直接回答「我这个草稿里写了
 * 什么」「第 3 行为什么报错」「把另一个文件打开」这类问题，而不是反问用户。
 */

import { useFileSystemStore } from '@/lib/store/fileSystemStore';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { useBoardStore } from '@/lib/store/boardStore';
import { useStudioStore, type ToolId } from '@/lib/store/studioStore';

const TOOL_LABELS: Record<ToolId, string> = {
  plot2d: '2D 绘图 (plot2d)',
  plot3d: '3D 曲面 (plot3d)',
  solver: '求解 (solver)',
  matrix: '矩阵 (matrix)',
  stats: '统计 (stats)',
  whiteboard: '白板 (whiteboard)',
  control: '控制 (control)',
  pipeline: '流程编排 (pipeline)',
  script: '脚本 (script)',
};

const MAX_CONTEXT_CHARS = 9000;

function clip(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…（已截断）` : s;
}

export function buildWorkspaceContext(): string {
  const fs = useFileSystemStore.getState();
  const wb = useWorkbenchStore.getState();
  const st = useStudioStore.getState();

  const activeId = fs.activeFileId;
  const activeNode = activeId ? fs.nodes[activeId] : undefined;
  const activePath = activeId ? fs.getPath(activeId) : '';
  const text = fs.activeDocText();
  const lines = text.split('\n');

  const parts: string[] = [];
  parts.push('【当前工作台快照（每轮对话开始时自动生成）】');
  parts.push(`- 当前工具：${TOOL_LABELS[st.tool] ?? st.tool}`);
  if (activeNode) {
    parts.push(`- 当前文件：${activePath}（id: ${activeNode.id}，${lines.length} 行）`);
  } else {
    parts.push('- 当前文件：（尚未打开任何文件；草稿为空）');
  }

  const fileNodes = Object.values(fs.nodes).filter((n) => n.type === 'file');
  if (fileNodes.length > 0) {
    const shown = fileNodes
      .slice(0, 40)
      .map((n) => `${fs.getPath(n.id)}${n.id === activeId ? '（当前）' : ''}`);
    parts.push(`- 文件列表（共 ${fileNodes.length} 个文件）：\n  ${shown.join('\n  ')}`);
  } else {
    parts.push('- 文件列表：暂无文件');
  }

  if (text.trim()) {
    const maxLines = 160;
    const shownLines = lines.slice(0, maxLines);
    let body = shownLines.map((l, i) => `${i + 1} | ${l}`).join('\n');
    if (lines.length > maxLines) body += `\n…（共 ${lines.length} 行，仅展示前 ${maxLines} 行）`;
    parts.push(`- 当前文件内容（行号 | 原文）：\n\`\`\`\n${clip(body, 4200)}\n\`\`\``);
  } else {
    parts.push('- 当前文件内容：（空）');
  }

  // 行级结果 / 报错
  const resultEntries = Object.entries(st.lineResults)
    .map(([k, r]) => ({ line: Number(k), r }))
    .sort((a, b) => a.line - b.line);
  if (resultEntries.length > 0) {
    const rows = resultEntries.slice(0, 30).map(({ line, r }) => {
      if (!r.success) return `  第 ${line} 行：错误 —— ${clip(r.error ?? '未知错误', 140)}${r.hint ? `（提示：${clip(r.hint, 100)}）` : ''}`;
      if (r.plotExpression) return `  第 ${line} 行：图形（${r.plotType ?? 'plot'}）${r.plotExpression}`;
      return `  第 ${line} 行：${clip(r.result ?? '（无结果）', 120)}`;
    });
    parts.push(`- 最近一次运行的行级结果：\n${rows.join('\n')}`);
  }

  const vars = Object.entries(wb.variables);
  if (vars.length > 0) {
    const varText = vars
      .slice(0, 30)
      .map(([name, v]) => `${name} = ${(v as { latex?: string; value?: unknown }).latex ?? String((v as { value?: unknown }).value ?? '')}`)
      .join('；');
    parts.push(`- 变量（${vars.length} 个）：${clip(varText, 600)}`);
  } else {
    parts.push('- 变量：暂无');
  }

  const plots2d = wb.plots.filter((p) => p.plotType !== 'surface3d').length;
  const plots3d = wb.plots.filter((p) => p.plotType === 'surface3d').length;
  parts.push(`- 图形池：2D ${plots2d} 个，3D ${plots3d} 个`);

  const boardCount = useBoardStore.getState().doc.objects.length;
  parts.push(
    `- 手写白板：${boardCount} 个对象${boardCount > 0 ? '（用户可在白板里用「智能拟合」把手绘曲线转成函数）' : ''}`,
  );

  return clip(parts.join('\n'), MAX_CONTEXT_CHARS);
}