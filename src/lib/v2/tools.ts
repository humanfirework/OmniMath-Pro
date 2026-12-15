'use client';

/**
 * 新壳的统一工具注册表。
 *
 * 旧工作台里「面板按钮」和「AI 的 9 个工具」是两套平行世界，行为不一致、
 * 能力也各自漏。这里只有一份定义：Agent 调它、界面上的按钮也走它。
 */
import { all, create } from 'mathjs';
import { solveEquation } from '@/lib/engine/equationSolver';
import type { AIToolDef } from '@/lib/ai-client';
import type { Artifact, ArtifactKind } from './types';
import { uid } from './types';

const m = create(all, {});

export interface ToolRunResult {
  ok: boolean;
  /** 回给模型的文本（简洁、含 artifactId 便于后续引用）。 */
  content: string;
  artifact?: Artifact;
  /** 给用户看的一行摘要。 */
  summary: string;
}

export interface V2Tool {
  def: AIToolDef;
  run: (args: Record<string, unknown>, now?: number) => Promise<ToolRunResult>;
}

function asNumberList(value: unknown): number[] | null {
  if (Array.isArray(value)) {
    const nums = value.map(Number).filter((n) => Number.isFinite(n));
    return nums.length === value.length ? nums : null;
  }
  return null;
}

function toRange(value: unknown, fallback: [number, number]): [number, number] {
  const list = asNumberList(value);
  if (!list || list.length !== 2) return fallback;
  const [a, b] = list;
  if (a === b) return fallback;
  // 限幅，避免模型给出 [-1e9, 1e9] 这类采样上不去的范围
  const lo = Math.max(-1e4, Math.min(1e4, Math.min(a, b)));
  const hi = Math.max(-1e4, Math.min(1e4, Math.max(a, b)));
  return [lo, hi === lo ? lo + 1 : hi];
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
}

function titleOr(given: unknown, fallback: string): string {
  return typeof given === 'string' && given.trim() ? given.trim().slice(0, 60) : fallback;
}

function ts(now?: number): number {
  return now ?? Date.now();
}

/* ------------------------------ 工具实现 ------------------------------ */

const plotFunction: V2Tool = {
  def: {
    type: 'function',
    function: {
      name: 'plot_function',
      description:
        '在 2D 直角坐标系里绘制一个或多个函数图像（如 sin(x)、x^2、导数）。' +
        '会自动创建一张可查看、可打开的图像产物。',
      parameters: {
        type: 'object',
        properties: {
          expressions: {
            type: 'array',
            items: { type: 'string' },
            description: '要画的函数表达式数组，例如 ["sin(x)", "cos(x)"]',
          },
          x_range: {
            type: 'array',
            items: { type: 'number' },
            description: 'x 轴范围 [xmin, xmax]，默认 [-10, 10]',
          },
          title: { type: 'string', description: '图像标题（可选）' },
        },
        required: ['expressions'],
      },
    },
  },
  async run(args, now) {
    const expressions = asStringArray(args.expressions ?? args.expression);
    if (expressions.length === 0) {
      return { ok: false, content: '错误：需要至少一个表达式。', summary: '绘制函数（参数缺失）' };
    }
    const xRange = toRange(args.x_range, [-10, 10]);
    const title = titleOr(args.title, expressions.join(', ').slice(0, 48));
    const artifact: Artifact = {
      id: uid('art'),
      kind: 'plot2d',
      title,
      expressions,
      xRange,
      createdAt: ts(now),
    };
    return {
      ok: true,
      artifact,
      summary: `绘制 y = ${expressions.join(', ')}`,
      content: `已创建 2D 图像产物 artifactId=${artifact.id}，表达式=${expressions.join(', ')}，x 范围=[${xRange[0]}, ${xRange[1]}]。用户可在右侧画布查看。`,
    };
  },
};

const plotSurface: V2Tool = {
  def: {
    type: 'function',
    function: {
      name: 'plot_surface',
      description: '绘制三维曲面 z = f(x, y)（如 x^2 - y^2、sin(x)*cos(y)）。会创建 3D 产物。',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: '二元函数表达式 f(x, y)，例如 "sin(x)*cos(y)"' },
          x_range: { type: 'array', items: { type: 'number' }, description: 'x 范围 [xmin, xmax]' },
          y_range: { type: 'array', items: { type: 'number' }, description: 'y 范围 [ymin, ymax]' },
          title: { type: 'string' },
        },
        required: ['expression'],
      },
    },
  },
  async run(args, now) {
    const expression = typeof args.expression === 'string' ? args.expression.trim() : '';
    if (!expression) {
      return { ok: false, content: '错误：需要 expression。', summary: '绘制曲面（参数缺失）' };
    }
    const xRange = toRange(args.x_range, [-5, 5]);
    const yRange = toRange(args.y_range, [-5, 5]);
    const title = titleOr(args.title, `z = ${expression}`.slice(0, 48));
    const artifact: Artifact = {
      id: uid('art'),
      kind: 'plot3d',
      title,
      expression,
      xRange,
      yRange,
      createdAt: ts(now),
    };
    return {
      ok: true,
      artifact,
      summary: `绘制曲面 z = ${expression}`,
      content: `已创建 3D 曲面产物 artifactId=${artifact.id}，z=${expression}，范围 x∈[${xRange[0]},${xRange[1]}], y∈[${yRange[0]},${yRange[1]}]。`,
    };
  },
};

const calculate: V2Tool = {
  def: {
    type: 'function',
    function: {
      name: 'calculate',
      description:
        '精确计算一个数学表达式（四则运算、函数、矩阵、求导表达式等），返回数值或化简结果。' +
        '涉及具体数值运算时应优先调用它，而不是心算。',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: '要计算的表达式，例如 "sqrt(2)"、"det([[1,2],[3,4]])"' },
        },
        required: ['expression'],
      },
    },
  },
  async run(args, now) {
    const expression = typeof args.expression === 'string' ? args.expression.trim() : '';
    if (!expression) {
      return { ok: false, content: '错误：需要 expression。', summary: '计算（参数缺失）' };
    }
    try {
      const value = m.evaluate(expression);
      const text = m.format(value, { precision: 10 });
      const artifact: Artifact = {
        id: uid('art'),
        kind: 'calc',
        title: expression.slice(0, 48),
        expression,
        result: text,
        createdAt: ts(now),
      };
      return {
        ok: true,
        artifact,
        summary: `计算 ${expression}`,
        content: `计算结果（artifactId=${artifact.id}）：${expression} = ${text}`,
      };
    } catch (err) {
      return {
        ok: false,
        summary: `计算 ${expression}（失败）`,
        content: `计算失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

const solveEq: V2Tool = {
  def: {
    type: 'function',
    function: {
      name: 'solve_equation',
      description: '求解单变量方程（如 "x^2 - 5x + 6 = 0"），返回精确或数值根。',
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
  async run(args, now) {
    const equation = typeof args.equation === 'string' ? args.equation.trim() : '';
    if (!equation) {
      return { ok: false, content: '错误：需要 equation。', summary: '解方程（参数缺失）' };
    }
    const variable = typeof args.variable === 'string' && args.variable.trim() ? args.variable.trim() : 'x';
    try {
      const out = await solveEquation(equation, variable, {
        mode: 'symbolic',
        rangeA: -20,
        rangeB: 20,
      });
      if (out.error || !out.result) {
        return {
          ok: false,
          summary: `解方程 ${equation}（失败）`,
          content: `求解失败：${out.error ?? '未找到解'}`,
        };
      }
      const roots = out.result.roots ?? [];
      const rootText = roots
        .map((r) => {
          const re = Math.abs(r.re) < 1e-10 ? 0 : Number(r.re.toFixed(8));
          const im = Math.abs(r.im) < 1e-10 ? 0 : Number(r.im.toFixed(8));
          return im === 0 ? `${variable} = ${re}` : `${variable} = ${re}${im >= 0 ? '+' : ''}${im}i`;
        })
        .join('；');
      const answer = rootText || out.result.latex || out.result.symbolicExpression || '';
      const artifact: Artifact = {
        id: uid('art'),
        kind: 'calc',
        title: `解 ${equation}`.slice(0, 48),
        expression: equation,
        result: answer,
        latex: out.result.latex || out.result.symbolicLatex,
        createdAt: ts(now),
      };
      return {
        ok: true,
        artifact,
        summary: `解方程 ${equation}`,
        content: `解（artifactId=${artifact.id}）：${answer}`,
      };
    } catch (err) {
      return {
        ok: false,
        summary: `解方程 ${equation}（失败）`,
        content: `求解异常：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

const writeNote: V2Tool = {
  def: {
    type: 'function',
    function: {
      name: 'write_note',
      description:
        '创建一篇可保存的笔记产物（支持 Markdown 与 $LaTeX$ 公式）。' +
        '适合整理讲解、解题步骤、知识点总结，供用户之后回看。',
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
  async run(args, now) {
    const title = titleOr(args.title, '笔记');
    const content = typeof args.content === 'string' ? args.content : '';
    if (!content.trim()) {
      return { ok: false, content: '错误：content 为空。', summary: '写笔记（内容为空）' };
    }
    const artifact: Artifact = {
      id: uid('art'),
      kind: 'note',
      title,
      markdown: content,
      createdAt: ts(now),
    };
    return {
      ok: true,
      artifact,
      summary: `写笔记《${title}》`,
      content: `已创建笔记产物 artifactId=${artifact.id}，标题《${title}》，共 ${content.length} 字。`,
    };
  },
};

export const V2_TOOLS: V2Tool[] = [plotFunction, plotSurface, calculate, solveEq, writeNote];

export const V2_TOOL_DEFS: AIToolDef[] = V2_TOOLS.map((t) => t.def);

/** 按名字执行工具。未注册的工具返回明确错误，不静默。 */
export async function runV2Tool(name: string, args: Record<string, unknown>): Promise<ToolRunResult> {
  const tool = V2_TOOLS.find((t) => t.def.function.name === name);
  if (!tool) {
    return { ok: false, content: `未知工具：${name}`, summary: `未知工具 ${name}` };
  }
  return tool.run(args);
}

export const ARTIFACT_KIND_LABEL: Record<ArtifactKind, string> = {
  plot2d: '2D 图像',
  plot3d: '3D 曲面',
  note: '笔记',
  calc: '计算',
};
