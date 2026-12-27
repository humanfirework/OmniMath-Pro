'use client';

import { useMemo } from 'react';
import katex from 'katex';

/**
 * 轻量 Markdown + KaTeX 渲染（助手对话、笔记、草稿结果共用）。
 *
 * 只支持真正会用到的子集：段落、标题、无序/有序列表、行内代码、
 * 代码块、粗体、$行内公式$、$$块级公式$$。所有文本先做 HTML 转义再插公式，
 * 不允许模型输出原始 HTML —— 宁可少渲染，不让界面里出现注入面。
 *
 * 这是整个工作台唯一的 HTML 注入点（见 dependencyIntegrity.test.ts 的
 * 评审名单）；`Tex` 也走这里，不另开落点。
 */

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function tex(src: string, display: boolean): string {
  try {
    return katex.renderToString(src, { displayMode: display, throwOnError: false, strict: false, trust: false });
  } catch {
    return `<code>${escapeHtml(src)}</code>`;
  }
}

/**
 * 行内渲染：先在**原文**上把行内代码与行内公式抽成占位，再转义其余文本，
 * 最后放回。顺序很重要：公式与代码必须原样交给 KaTeX / <code>，不能先被
 * HTML 转义 —— 此前先整体转义，`$x < 1$` 里的 `<` 变成 `&lt;`，KaTeX 不认，
 * 整条公式就退化成了一段代码。
 */
function renderInline(text: string): string {
  const slots: string[] = [];
  let out = text.replace(
    /`([^`]+)`|\$([^$\n]+?)\$/g,
    (_m, code: string | undefined, expr: string | undefined) => {
      slots.push(code !== undefined ? `<code>${escapeHtml(code)}</code>` : tex(expr ?? '', false));
      return `\u0000${slots.length - 1}\u0000`;
    },
  );
  out = escapeHtml(out);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => slots[Number(i)]);
  return out;
}

function renderBlocks(source: string): string {
  const chunks: string[] = [];
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 代码块
    const fence = /^```(\w*)\s*$/.exec(line.trim());
    if (fence) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        buf.push(lines[i]);
        i++;
      }
      i++; // 跳过结束围栏
      chunks.push(`<pre><code>${escapeHtml(buf.join('\n'))}</code></pre>`);
      continue;
    }

    // 块级公式 $$...$$（可跨行）
    if (line.trim().startsWith('$$')) {
      const rest = line.trim().slice(2);
      if (rest.endsWith('$$') && rest.length > 2) {
        chunks.push(tex(rest.slice(0, -2), true));
        i++;
        continue;
      }
      const buf: string[] = rest ? [rest] : [];
      i++;
      while (i < lines.length && !lines[i].trim().endsWith('$$')) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) {
        const last = lines[i].trim();
        buf.push(last.slice(0, -2));
        i++;
      }
      chunks.push(tex(buf.join('\n'), true));
      continue;
    }

    // 空行
    if (!line.trim()) {
      i++;
      continue;
    }

    // 标题
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      chunks.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    // 列表
    const bullet = /^\s*[-*]\s+/;
    const ordered = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || ordered.test(line)) {
      const isOrdered = ordered.test(line);
      const re = isOrdered ? ordered : bullet;
      const items: string[] = [];
      while (i < lines.length && re.test(lines[i])) {
        items.push(lines[i].replace(re, ''));
        i++;
      }
      const tag = isOrdered ? 'ol' : 'ul';
      chunks.push(`<${tag}>${items.map((it) => `<li>${renderInline(it)}</li>`).join('')}</${tag}>`);
      continue;
    }

    // 段落：连续非空行
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|```|\$\$)/.test(lines[i].trim())) {
      para.push(lines[i]);
      i++;
    }
    chunks.push(`<p>${para.map(renderInline).join('<br/>')}</p>`);
  }

  return chunks.join('\n');
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => renderBlocks(text), [text]);
  return (
    <div
      className={`omni-md ${className ?? ''}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/**
 * 渲染一条 LaTeX。走 Markdown 的块级 / 行内公式路径，不另开注入点。
 * 空字符串什么都不画。
 */
export function Tex({ latex, display = false, className }: { latex: string; display?: boolean; className?: string }) {
  if (!latex.trim()) return null;
  return <Markdown text={display ? `$$${latex}$$` : `$${latex}$`} className={className} />;
}
