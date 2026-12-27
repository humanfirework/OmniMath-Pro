/**
 * 依赖完整性与渲染信任项的回归锁（§51）。
 *
 * 今天实际发生的事，就是这些测试存在的理由：
 *  npm 在剪枝时把 `@mediapipe/tasks-vision` 从 `dependencies` 里**删掉**了，
 *  只留下一个自洽的 `optionalDependencies: ^0.10.14` —— 包仍然装着、`import()` 仍然能过，
 *  但"运行时必需的可执行模块"变成了"装不上也不报错"的可选依赖，
 *  而且两处版本范围互相矛盾。是 `noRemoteCode.test.ts` 抓到它的，不是人。
 *
 * 所以这里锁四件事，全部是可执行的判据，不是规范文档：
 *  1. **不许有幽灵依赖**：src 里 import 的每个裸包名都必须在 package.json 里有声明。
 *     （装了但没声明 = 换机器/清缓存就崩，也是供应链上的暗面。）
 *  2. **optionalDependencies 里不许有被运行时代码 import 的包**（今天的直接教训）。
 *  3. **已剪除的死依赖不许回来**（本次移除 105 个包、消掉 4 条公告）。
 *  4. **sharp 只能待在 devDependencies**：桌面产物里没有 Node 图像后端。
 *  5. 每个 `katex.renderToString` 调用点都必须显式 `trust: false` ——
 *     LaTeX 在本项目里**来自用户输入与 AI 输出**，`trust:true` 会放行 `\href`/`\includegraphics`，
 *     而渲染结果是通过 `dangerouslySetInnerHTML` 进 DOM 的（webview 里有 IPC 桥）。
 */

import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

const PKG = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

const FILES = walk(join(process.cwd(), 'src')).filter(
  (f) => !/\.(test|bench)\.tsx?$/.test(f) && !f.includes('__tests__'),
);

/** 裸包名：跳过相对路径、`@/` 别名、以及 Node 内建。 */
/**
 * 用 TypeScript 的 AST 取真正的模块说明符。
 *
 * 前两版都是**正则扫原文**，于是注释与字符串里的 `from "…"` 也被当成 import，
 * 报出 16 个形如"`=源端` 未声明"的荒唐违规。判据坏掉时报的是"一堆新问题"，
 * 不是"我坏了" —— 解析源码就得用解析器。这次连 `import('pkg')` 的动态形式
 * 也按 `CallExpression` 处理，不再靠文本猜。
 */
function bareSpecifiers(text: string): string[] {
  const out: string[] = [];
  const source = ts.createSourceFile('probe.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

  const push = (raw: string) => {
    if (!raw || raw.startsWith('.') || raw.startsWith('@/') || raw.startsWith('node:')) return;
    if (/^(fs|path|url|crypto|os|http|https|process|buffer|stream)$/.test(raw)) return;
    const parts = raw.split('/');
    out.push(raw.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]);
  };

  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      push(node.moduleSpecifier.text);
    }
    // 副作用 import 'pkg' 也是 ImportDeclaration（无 clause），上面已覆盖。
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isDynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(callee) && callee.text === 'require';
      const arg = node.arguments[0];
      if ((isDynamicImport || isRequire) && arg && ts.isStringLiteral(arg)) push(arg.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/** 相对仓库根的报告路径。 */
function rel(f: string): string {
  const root = process.cwd();
  const bare = f.startsWith(root) ? f.slice(root.length) : f;
  return bare.split(sep).join('/').replace(/^\/+/, '');
}

describe('依赖完整性', () => {
  const declared = new Set([
    ...Object.keys(PKG.dependencies ?? {}),
    ...Object.keys(PKG.devDependencies ?? {}),
    ...Object.keys(PKG.optionalDependencies ?? {}),
  ]);

  it('扫描本身要覆盖到东西（文件数为 0 时这条会空转）', () => {
    expect(FILES.length).toBeGreaterThan(100);
  });

  it('src 里 import 的包都必须显式声明（禁止幽灵依赖）', () => {
    const phantoms = new Map<string, string>();
    for (const f of FILES) {
      for (const name of bareSpecifiers(readFileSync(f, 'utf8'))) {
        if (!declared.has(name)) phantoms.set(name, rel(f));
      }
    }
    expect(
      [...phantoms.entries()].map(([n, f]) => `${n}（被 ${f} import，但 package.json 未声明）`),
      '未声明就被使用的包',
    ).toEqual([]);
  });

  it('被运行时代码 import 的包不得放在 optionalDependencies', () => {
    const used = new Set<string>();
    for (const f of FILES) for (const n of bareSpecifiers(readFileSync(f, 'utf8'))) used.add(n);
    const offenders = Object.keys(PKG.optionalDependencies ?? {}).filter((n) => used.has(n));
    expect(
      offenders,
      `optional 的语义是"装不上也不报错"，这些是运行时必需：${offenders.join(', ')}`,
    ).toEqual([]);
  });

  it('同一包不得同时出现在多个依赖区块（版本范围会互相矛盾）', () => {
    const blocks = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;
    const seen = new Map<string, string[]>();
    for (const b of blocks) {
      for (const name of Object.keys(PKG[b] ?? {})) {
        seen.set(name, [...(seen.get(name) ?? []), b]);
      }
    }
    const dupes = [...seen.entries()].filter(([, where]) => where.length > 1);
    expect(dupes.map(([n, w]) => `${n}: ${w.join('+')}`).join(', '), '重复声明').toBe('');
  });

  it('本轮剪除的死依赖不得回来（它们只贡献公告与安装面）', () => {
    const BANNED = ['react-markdown', 'react-syntax-highlighter', 'uuid', 'z-ai-web-dev-sdk'];
    const back = BANNED.filter((n) => declared.has(n));
    expect(
      back,
      `这些包在 src 里没有任何 import，却带回 4 条安全公告：${back.join(', ')}`,
    ).toEqual([]);
  });

  it('sharp 只允许是开发依赖（桌面产物里没有 Node 图像后端）', () => {
    expect(PKG.dependencies?.sharp, 'sharp 又在运行时依赖里了').toBeUndefined();
    expect(PKG.optionalDependencies?.sharp).toBeUndefined();
    expect(PKG.devDependencies?.sharp, 'sharp 应留在 devDependencies（测试可选加载）').toBeTruthy();
  });

  it('声明的版本范围与已安装版本一致（否则 CI 与本机会解析出不同代码）', () => {
    const pinned = Object.entries(PKG.dependencies ?? {}).filter(([, v]) => !/^[\^~]/.test(v));
    for (const [name, range] of pinned) {
      let installed = '';
      try {
        installed = JSON.parse(
          readFileSync(join(process.cwd(), 'node_modules', name, 'package.json'), 'utf8'),
        ).version as string;
      } catch {
        continue; // 未安装（平台相关依赖）不在本判据范围内
      }
      expect(installed, `${name} 声明 ${range} 但装着 ${installed}`).toBe(range);
    }
    // 至少钉住一个：mediapipe 是今天真正出问题的东西
    expect(pinned.map(([n]) => n)).toContain('@mediapipe/tasks-vision');
  });
});

describe('KaTeX 渲染的信任项', () => {
  it('每个 renderToString 调用点都显式 trust: false', () => {
    const sites: string[] = [];
    const problems: string[] = [];
    for (const f of FILES) {
      const text = readFileSync(f, 'utf8');
      const re = /renderToString\s*\(/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        sites.push(rel(f));
        // 取调用点起 500 字符内的选项对象文本来判断 —— 粗糙但可执行，
        // 且方向是"没写就红"，不会把漏项当成安全。
        const window = text.slice(m.index, m.index + 500);
        if (!/trust:\s*false/.test(window)) {
          problems.push(`${rel(f)} 的 renderToString 附近没有 trust:false`);
        }
      }
    }
    expect(sites.length, '一个 renderToString 都没扫到，判据已失效').toBeGreaterThan(0);
    expect(problems, problems.join('\n')).toEqual([]);
  });

  /**
   * `dangerouslySetInnerHTML` 的落点逐个评审过，钉成**只减不增**的名单。
   *
   * layout.tsx 那处是主题启动脚本：它注入的是**源码里的常量字符串**（不插值任何外部值），
   * 但它是"内联脚本"这一事实正是 CSP 需要 'unsafe-inline' 的原因 ——
   * 把这条写在这里，是为了让那个决定有出处，而不是将来有人当作未知风险猜。
   */
  // §52：原先还有 src/app/layout.tsx 的主题**内联**脚本一项 —— 它已移成
  // public/theme-boot.js 外链，于是本条测试以"落点已消失"的方向报过一次红，
  // 逼着名单同步收缩。这正是只减不增名单的意义。
  const REVIEWED_SINKS: Record<string, string> = {
    'src/components/workbench/FormulaRenderer.tsx': 'katex.renderToString，trust:false（本文件另一条测试守着）',
    'src/components/studio/Markdown.tsx':
      '工作台的 Markdown / 公式渲染（对话、笔记、草稿结果）：所有文本先 escapeHtml 再拼 KaTeX 输出（trust:false），不允许模型原始 HTML',
  };

  it('HTML 注入点只允许 katex 输出一处，并且注释说明理由', () => {
    const sinks: Array<[string, number]> = [];
    for (const f of FILES) {
      const lines = readFileSync(f, 'utf8').split('\n');
      lines.forEach((l, i) => {
        if (/dangerouslySetInnerHTML/.test(l)) sinks.push([rel(f), i + 1]);
      });
    }
    const files = sinks.map(([f]) => f.split(sep).join('/'));
    const unreviewed = files.filter((f) => !(f in REVIEWED_SINKS));
    expect(unreviewed, `新增未评审的 HTML 注入点：${unreviewed.join(', ')}`).toEqual([]);
    const stale = Object.keys(REVIEWED_SINKS).filter((f) => !files.includes(f));
    expect(stale, `这些注入点已经不存在了，请从 REVIEWED_SINKS 删除：${stale.join(', ')}`).toEqual([]);
    // katex 那两个落点仍然要有 trust:false
    for (const f of files) {
      if (!f.includes('FormulaRenderer')) continue;
      const text = readFileSync(join(process.cwd(), f), 'utf8');
      expect(/trust:\s*false/.test(text), `${f} 用 dangerouslySetInnerHTML 却没有 trust:false`).toBe(true);
    }
  });
});

