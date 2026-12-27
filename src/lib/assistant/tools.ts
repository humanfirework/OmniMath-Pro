'use client';

/**
 * 助手的统一工具注册表。
 *
 * 助手是动作层：会「产生内容」的工具（画图、计算、解方程、求导）把一行
 * 表达式写进当前草稿，由与用户手敲**完全相同**的运行管线出结果、上画布。
 * 于是：
 *   - 不存在「AI 画的图」和「用户画的图」两套 —— 只有一份草稿、一个引擎；
 *   - 数学结果一律由确定性引擎给出，模型只负责组织语言；
 *   - 这里不再 import mathjs：全应用只有 engine/mathInstance 一个求值实例。
 */

import {
  differentiateWithSteps,
  evaluateExpressionAsync,
  math,
  parseLinearSystem,
  solveEquation,
  solveLinearSystemWithSteps,
} from '@/lib/engine';
import { normalizeSymbols } from '@/lib/engine/symbols';
import { preprocessForMode } from '@/lib/engine/parser';
import type { AIToolDef } from '@/lib/ai-client';
import { useFileSystemStore } from '@/lib/store/fileSystemStore';
import { useStudioStore } from '@/lib/store/studioStore';
import type { Artifact } from './types';
import { uid } from './types';

export interface ToolRunResult {
  ok: boolean;
  /** 回给模型的文本（简洁、含结果）。 */
  content: string;
  /** 给用户看的一行摘要。 */
  summary: string;
  /** 只有长文（笔记）会成为产物；其余都进了草稿。 */
  artifact?: Artifact;
}

export interface AssistantTool {
  def: AIToolDef;
  run: (args: Record<string, unknown>) => Promise<ToolRunResult>;
}

/* ------------------------------ 参数整理 ------------------------------ */

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function titleOr(given: unknown, fallback: string): string {
  return typeof given === 'string' && given.trim() ? given.trim().slice(0, 60) : fallback;
}

function clip(s: string, max = 1200): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function fail(summary: string, content: string): ToolRunResult {
  return { ok: false, summary, content };
}

/**
 * 表达式能否被解析。引擎的 plot() 处理器只提取参数、不做语法检查，
 * `plot(1 +* 2)` 也会「成功」并在画布上留下一条空曲线；这里用与编译层
 * 完全相同的预处理链先验一遍，画不出来的式子在写进草稿之前就拦住。
 */
function parses(expr: string): boolean {
  try {
    math.parse(preprocessForMode(normalizeSymbols(expr), 'simple'));
    return true;
  } catch {
    return false;
  }
}

/**
 * 把一行写进当前草稿的末尾，返回它落在第几行（1-based）。
 * 没有活动文档时先建一个未命名草稿 —— 永远有地方可写。
 */
export function appendSheetLine(line: string): number {
  const fs = useFileSystemStore.getState();
  const id = fs.activeFileId ?? fs.ensureDraft();
  const cur = useFileSystemStore.getState().docs[id]?.text ?? '';
  const base = cur.replace(/\s+$/, '');
  const next = base ? `${base}\n${line}` : line;
  useFileSystemStore.getState().replaceDoc(id, next);
  return next.split('\n').length;
}

/** 把若干行一起写进草稿（连续行），返回首行行号。 */
function appendSheetLines(lines: string[]): { first: number; count: number } {
  const first = appendSheetLine(lines[0]);
  for (const l of lines.slice(1)) appendSheetLine(l);
  return { first, count: lines.length };
}

/* ------------------------------ 工具实现 ------------------------------ */

const plotFunction: AssistantTool = {
  def: {
    type: 'function',
    function: {
      name: 'plot_function',
      description:
        '把一个或多个一元函数画到 2D 坐标系里（如 sin(x)、x^2、cos(x)/x）。' +
        '每条曲线会作为一行写进用户的草稿并立即出现在画布上；坐标范围由用户在画布上缩放，不需要你指定。',
      parameters: {
        type: 'object',
        properties: {
          expressions: {
            type: 'array',
            items: { type: 'string' },
            description: '函数表达式数组，自变量用 x，例如 ["sin(x)", "cos(x)"]',
          },
        },
        required: ['expressions'],
      },
    },
  },
  async run(args) {
    const expressions = asStringArray(args.expressions ?? args.expression);
    if (expressions.length === 0) return fail('绘制函数（参数缺失）', '错误：需要至少一个表达式。');
    // 先验一遍：画不出来的式子在这里就告诉模型，而不是写进草稿后静默失败。
    const bad: string[] = [];
    for (const expr of expressions) {
      if (!parses(expr)) {
        bad.push(expr);
        continue;
      }
      const res = await evaluateExpressionAsync(`plot(${expr})`, 'simple');
      if (!res.success || !res.plotExpression) bad.push(expr);
    }
    const good = expressions.filter((e) => !bad.includes(e));
    if (good.length > 0) {
      appendSheetLines(good.map((e) => `plot(${e})`));
      useStudioStore.getState().setTool('plot2d');
    }
    if (bad.length > 0) {
      return fail(
        `绘制 ${bad.join(', ')}（失败）`,
        `以下表达式无法绘图：${bad.join('、')}。${good.length ? `其余 ${good.length} 条已画出。` : ''}`,
      );
    }
    return {
      ok: true,
      summary: `绘制 ${expressions.join(', ')}`,
      content: `已把 ${expressions.length} 条曲线写进草稿并显示在画布上：${expressions.map((e) => `y = ${e}`).join('；')}。`,
    };
  },
};

const plotSurface: AssistantTool = {
  def: {
    type: 'function',
    function: {
      name: 'plot_surface',
      description: '绘制三维曲面 z = f(x, y)（如 x^2 - y^2、sin(x)*cos(y)）。会作为一行写进草稿并切换到 3D 视图。',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: '二元函数表达式 f(x, y)，例如 "sin(x)*cos(y)"' },
        },
        required: ['expression'],
      },
    },
  },
  async run(args) {
    const expression = asString(args.expression);
    if (!expression) return fail('绘制曲面（参数缺失）', '错误：需要 expression。');
    if (!parses(expression)) return fail(`绘制曲面 z = ${expression}（失败）`, '无法绘图：表达式无法解析。');
    const res = await evaluateExpressionAsync(`plot3d(${expression})`, 'simple');
    if (!res.success || !res.plotExpression) {
      return fail(`绘制曲面 z = ${expression}（失败）`, `无法绘图：${clip(res.error ?? '表达式无效')}`);
    }
    appendSheetLine(`plot3d(${expression})`);
    useStudioStore.getState().setTool('plot3d');
    return {
      ok: true,
      summary: `绘制曲面 z = ${expression}`,
      content: `已把曲面 z = ${expression} 写进草稿并切换到 3D 视图。`,
    };
  },
};

const calculate: AssistantTool = {
  def: {
    type: 'function',
    function: {
      name: 'calculate',
      description:
        '精确计算一个数学表达式并写进草稿：四则运算、函数、矩阵（如 det([[1,2],[3,4]])）、单位等。' +
        '涉及具体数值运算时必须调用它，不要心算。返回引擎给出的结果与 LaTeX。',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: '要计算的表达式，例如 "sqrt(2)"、"det([[1,2],[3,4]])"' },
        },
        required: ['expression'],
      },
    },
  },
  async run(args) {
    const expression = asString(args.expression);
    if (!expression) return fail('计算（参数缺失）', '错误：需要 expression。');
    const res = await evaluateExpressionAsync(expression, 'simple');
    if (!res.success) {
      return fail(`计算 ${expression}（失败）`, `计算失败：${clip(res.error ?? '未知错误')}${res.hint ? `（提示：${res.hint}）` : ''}`);
    }
    appendSheetLine(expression);
    const prov = res.provenance?.status === 'NUMERIC' ? '（数值结果）' : '';
    return {
      ok: true,
      summary: `计算 ${expression}`,
      content: res.latex
        ? `${expression} = $${res.latex}$ ${prov}`
        : `${expression} = ${res.result} ${prov}`,
    };
  },
};

const solveEq: AssistantTool = {
  def: {
    type: 'function',
    function: {
      name: 'solve_equation',
      description: '求解单变量方程（如 "x^2 - 5x + 6 = 0"），返回精确或数值根，以及分步求解过程。方程会写进草稿。',
      parameters: {
        type: 'object',
        properties: {
          equation: { type: 'string', description: '含等号的方程，例如 "x^2 - 5x + 6 = 0"' },
          variable: { type: 'string', description: '未知数，默认 x' },
        },
        required: ['equation'],
      },
    },
  },
  async run(args) {
    const equation = asString(args.equation);
    if (!equation) return fail('解方程（参数缺失）', '错误：需要 equation。');
    const variable = asString(args.variable) || 'x';
    const out = await solveEquation(equation, variable, { mode: 'symbolic', rangeA: -20, rangeB: 20 });
    const r = out.result;
    if (out.error || !r) {
      return fail(`解方程 ${equation}（失败）`, `求解失败：${out.error ?? '未找到解'}`);
    }
    const roots = r.roots ?? [];
    const rootText = roots
      .map((c) => {
        const re = Math.abs(c.re) < 1e-10 ? 0 : Number(c.re.toFixed(8));
        const im = Math.abs(c.im) < 1e-10 ? 0 : Number(c.im.toFixed(8));
        return im === 0 ? `${variable} = ${re}` : `${variable} = ${re}${im >= 0 ? '+' : ''}${im}i`;
      })
      .join('；');
    const answer = rootText || r.symbolicExpression || r.latex;
    appendSheetLine(`solve(${equation}, ${variable})`);
    // 步骤是引擎已经算好的，原样交给模型 —— 此前这里把它丢掉了。
    const steps = (r.steps ?? []).map((s) => `$$${s}$$`).join('\n');
    return {
      ok: true,
      summary: `解方程 ${equation}`,
      content: [`解：${answer}`, r.symbolicLatex ? `通解：$${r.symbolicLatex}$` : '', steps ? `步骤：\n${steps}` : '']
        .filter(Boolean)
        .join('\n'),
    };
  },
};

const differentiate: AssistantTool = {
  def: {
    type: 'function',
    function: {
      name: 'differentiate',
      description: '对表达式求导，返回导数与每一步应用的求导法则。求导命令会写进草稿。',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: '被求导的表达式，如 "x^3 + sin(x)"' },
          variable: { type: 'string', description: '自变量，默认 x' },
        },
        required: ['expression'],
      },
    },
  },
  async run(args) {
    const expression = asString(args.expression);
    if (!expression) return fail('求导（参数缺失）', '错误：需要 expression。');
    const variable = asString(args.variable) || 'x';
    try {
      const r = differentiateWithSteps(expression, variable);
      appendSheetLine(`diff(${expression}, ${variable})`);
      return {
        ok: true,
        summary: `求导 ${expression}`,
        content: [
          `导数：$${r.resultLatex}$`,
          `可绘图形式：${r.resultString}`,
          r.steps.length ? `步骤：\n${r.steps.map((s) => `$$${s}$$`).join('\n')}` : '',
        ].filter(Boolean).join('\n'),
      };
    } catch (err) {
      return fail(`求导 ${expression}（失败）`, `求导失败：${err instanceof Error ? err.message : String(err)}`);
    }
  },
};

const solveLinear: AssistantTool = {
  def: {
    type: 'function',
    function: {
      name: 'solve_linear_system',
      description: '求解线性方程组（每行一个方程，如 ["x + y = 3", "2x - y = 0"]），返回解与高斯消元的每一步。',
      parameters: {
        type: 'object',
        properties: {
          equations: { type: 'array', items: { type: 'string' }, description: '方程列表，每个方程含等号' },
        },
        required: ['equations'],
      },
    },
  },
  async run(args) {
    const equations = asStringArray(args.equations ?? args.system);
    if (equations.length === 0) return fail('解方程组（参数缺失）', '错误：需要 equations。');
    const parsed = parseLinearSystem(equations.join('\n'));
    if ('error' in parsed) return fail('解方程组（解析失败）', `无法解析方程组：${parsed.error}`);
    if (!parsed.linear) return fail('解方程组（非线性）', `含非线性方程，本工具只解线性方程组：${parsed.errorLine ?? ''}`);
    const sol = solveLinearSystemWithSteps(parsed.A, parsed.b);
    const vars = parsed.varList;
    const solution =
      sol.kind === 'unique' && sol.vector
        ? sol.vector.map((v, i) => `${vars[i]} = ${Number(v.toFixed(8))}`).join('，')
        : sol.kind === 'infinite' ? '无穷多解' : '无解';
    return {
      ok: true,
      summary: `解 ${equations.length} 元线性方程组`,
      content: [
        `解：${solution}`,
        sol.vector ? `向量：$${sol.latex}$` : '',
        `消元步骤：\n${sol.steps.map((s) => `$$${s}$$`).join('\n')}`,
      ].filter(Boolean).join('\n'),
    };
  },
};

const writeNote: AssistantTool = {
  def: {
    type: 'function',
    function: {
      name: 'write_note',
      description:
        '把一段较长的讲解整理成可保存的笔记（Markdown 与 $LaTeX$ 公式）。适合解题步骤、知识点总结；短的结论直接回答即可，不必写笔记。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '笔记标题' },
          content: { type: 'string', description: 'Markdown 正文，公式用 $…$ 或 $$…$$' },
        },
        required: ['title', 'content'],
      },
    },
  },
  async run(args) {
    const title = titleOr(args.title, '笔记');
    const content = asString(args.content);
    if (!content) return fail('写笔记（内容为空）', '错误：content 为空。');
    const artifact: Artifact = { id: uid('note'), kind: 'note', title, markdown: content, createdAt: Date.now() };
    return {
      ok: true,
      summary: `写笔记《${title}》`,
      content: `已创建笔记《${title}》，共 ${content.length} 字。`,
      artifact,
    };
  },
};

export const ASSISTANT_TOOLS: AssistantTool[] = [
  plotFunction,
  plotSurface,
  calculate,
  solveEq,
  differentiate,
  solveLinear,
  writeNote,
];

export const ASSISTANT_TOOL_DEFS: AIToolDef[] = ASSISTANT_TOOLS.map((t) => t.def);

/** 按名字执行工具。未注册的工具返回明确错误，不静默。 */
export async function runAssistantTool(name: string, args: Record<string, unknown>): Promise<ToolRunResult> {
  const tool = ASSISTANT_TOOLS.find((t) => t.def.function.name === name);
  if (!tool) return { ok: false, summary: `未知工具 ${name}`, content: `未知工具：${name}` };
  return tool.run(args);
}
