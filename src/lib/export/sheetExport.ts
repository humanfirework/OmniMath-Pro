/**
 * 草稿结果导出：把每行的输入与结果整理成 Markdown 表格或 CSV。
 *
 * 纯函数，不碰 DOM —— 方便单测；浏览器的 Blob 下载在文件末尾的 downloadText 里。
 */

import type { EvalResult } from '@/lib/engine/types';

export interface SheetExportRow {
  line: string;
  result?: EvalResult;
}

/** Markdown 表格里一个单元格的安全写法：竖线转义、换行压成空格。 */
function mdCell(text: string): string {
  return text.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

/** CSV 单元格：含逗号 / 引号 / 换行时加引号，引号翻倍。 */
function csvCell(text: string): string {
  const s = text.replace(/\r?\n/g, ' ');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 一条结果的展示文本：LaTeX 优先，其次是纯文本结果。 */
export function resultDisplay(result?: EvalResult): string {
  if (!result) return '';
  if (!result.success) return result.error ? `\u26a0 ${result.error}` : '';
  if (result.plotExpression) return '（图形）';
  if (result.latex) return `$${result.latex}$`;
  return result.result ?? '';
}

/** 只保留有内容的行（空行不进导出）。 */
function meaningful(rows: SheetExportRow[]): SheetExportRow[] {
  return rows.filter((r) => r.line.trim() !== '' || r.result);
}

export function resultsToMarkdown(rows: SheetExportRow[]): string {
  const kept = meaningful(rows);
  const out: string[] = ['# OmniMath 草稿与结果', '', '| # | 输入 | 结果 |', '| --- | --- | --- |'];
  kept.forEach((row, i) => {
    const input = mdCell(row.line).replace(/`/g, '\\`');
    out.push(`| ${i + 1} | \`${input}\` | ${mdCell(resultDisplay(row.result))} |`);
  });
  if (kept.length === 0) out.push('| | | |');
  return `${out.join('\n')}\n`;
}

export function resultsToCsv(rows: SheetExportRow[]): string {
  const kept = meaningful(rows);
  const out = ['line,input,result,latex'];
  kept.forEach((row, i) => {
    const r = row.result;
    const plain = r ? (r.success ? (r.plotExpression ? '（图形）' : (r.result ?? '')) : (r.error ?? '')) : '';
    const latex = r?.success && r.latex ? r.latex : '';
    out.push([String(i + 1), csvCell(row.line), csvCell(plain), csvCell(latex)].join(','));
  });
  return `${out.join('\n')}\n`;
}

/** 触发浏览器下载。只在客户端调用（依赖 document / URL.createObjectURL）。 */
export function downloadText(filename: string, text: string, mime: string, bom = false): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([bom ? `\ufeff${text}` : text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}