'use client';

/**
 * OmniMath Studio — 工作台首页
 *
 * 设计目标：把「一打开就是一堆展开的面板」换成一张干净的入口。
 *  - 卡片只展示一句话价值和入口，不在这里堆参数；
 *  - 点开后才进入对应的紧凑工作区（白板 / 矩阵实验室 / 图表）；
 *  - 视觉上采用圆角卡片 + 单一强调色 + 大留白，移动端自动变单列。
 */

import {
  ArrowRight,
  BarChart3,
  Code2,
  Command,
  FunctionSquare,
  Grid3x3,
  House,
  LineChart,
  PencilRuler,
  Workflow,
  CircleGauge,
} from 'lucide-react';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { useLocale } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type StudioAction =
  | 'codePlot'
  | 'functionPlot'
  | 'whiteboard'
  | 'pipeline'
  | 'linalg'
  | 'stats'
  | 'solver'
  | 'control';

interface CardCopy {
  title: string;
  desc: string;
  tag: string;
}

interface Copy {
  eyebrow: string;
  title: string;
  subtitle: string;
  teaching: string;
  basics: string;
  back: string;
  command: string;
  hint: string;
  cards: Record<StudioAction, CardCopy>;
}

const COPY: Record<'zh-CN' | 'en', Copy> = {
  'zh-CN': {
    eyebrow: 'OmniMath Studio',
    title: '今天想做什么？',
    subtitle: '代码、函数、矩阵、白板、蓝图都在同一个工作台里。先从一张卡片开始，需要细节时再展开。',
    teaching: '教学与创作',
    basics: '基础工具',
    back: '返回工作台',
    command: '命令面板',
    hint: '试试新版工作台：一行一条、输入即算，草稿与画布并排。',
    cards: {
      codePlot: {
        title: '代码画图',
        desc: '写一行 plot(sin(x))，立刻看到曲线。',
        tag: '脚本',
      },
      functionPlot: {
        title: '函数画图',
        desc: 'Desmos 式表达式列表，参数和曲线实时联动。',
        tag: '2D / 3D',
      },
      whiteboard: {
        title: '手写白板',
        desc: '笔刷、橡皮、套圈；下一步接入公式识别。',
        tag: '手写',
      },
      pipeline: {
        title: '蓝图',
        desc: '把计算连成图，节点之间实时传值。',
        tag: '节点',
      },
      linalg: {
        title: '矩阵实验室',
        desc: '一个矩阵、五个常用运算，不再铺满整页。',
        tag: '线代',
      },
      stats: {
        title: '概率统计',
        desc: '数据、分布、拟合，结果用表格说话。',
        tag: '统计',
      },
      solver: {
        title: '方程求解',
        desc: '代数方程与方程组，步骤和条件可查。',
        tag: '求解',
      },
      control: {
        title: '控制理论',
        desc: '传递函数、方框图与稳定性分析。',
        tag: '控制',
      },
    },
  },
  en: {
    eyebrow: 'OmniMath Studio',
    title: 'What do you want to make today?',
    subtitle:
      'Code, functions, matrices, handwriting and node graphs live in one workspace. Start with a card, expand only when you need the details.',
    teaching: 'Teach & Create',
    basics: 'Core Tools',
    back: 'Back to Workbench',
    command: 'Command Palette',
    hint: 'Try the new workbench: one expression per line, results as you type, sheet and canvas side by side.',
    cards: {
      codePlot: {
        title: 'Code to Plot',
        desc: 'Write plot(sin(x)) and see the curve immediately.',
        tag: 'Script',
      },
      functionPlot: {
        title: 'Function Plot',
        desc: 'A Desmos-style expression list with live parameters.',
        tag: '2D / 3D',
      },
      whiteboard: {
        title: 'Handwriting',
        desc: 'Brush, eraser, lasso; math recognition comes next.',
        tag: 'Ink',
      },
      pipeline: {
        title: 'Blueprint',
        desc: 'Wire computations into a graph with live values.',
        tag: 'Nodes',
      },
      linalg: {
        title: 'Matrix Lab',
        desc: 'One matrix, five core operations — no wall of panels.',
        tag: 'Linear',
      },
      stats: {
        title: 'Statistics',
        desc: 'Data, distributions and fits, reported as tables.',
        tag: 'Stats',
      },
      solver: {
        title: 'Solver',
        desc: 'Equations and systems with steps and conditions.',
        tag: 'Solve',
      },
      control: {
        title: 'Control',
        desc: 'Transfer functions, block diagrams and stability.',
        tag: 'Control',
      },
    },
  },
};

const TEACHING: StudioAction[] = ['codePlot', 'functionPlot', 'whiteboard', 'pipeline'];
const BASICS: StudioAction[] = ['linalg', 'stats', 'solver', 'control'];

const ICONS: Record<StudioAction, typeof Code2> = {
  codePlot: Code2,
  functionPlot: LineChart,
  whiteboard: PencilRuler,
  pipeline: Workflow,
  linalg: Grid3x3,
  stats: BarChart3,
  solver: FunctionSquare,
  control: CircleGauge,
};

const TONES: Record<StudioAction, string> = {
  codePlot: 'bg-sky-500/10 text-sky-500',
  functionPlot: 'bg-emerald-500/10 text-emerald-500',
  whiteboard: 'bg-violet-500/10 text-violet-500',
  pipeline: 'bg-amber-500/10 text-amber-500',
  linalg: 'bg-cyan-500/10 text-cyan-500',
  stats: 'bg-rose-500/10 text-rose-500',
  solver: 'bg-indigo-500/10 text-indigo-500',
  control: 'bg-teal-500/10 text-teal-500',
};

export function StudioHome() {
  const locale = useLocale();
  const copy = COPY[locale] ?? COPY['zh-CN'];
  const setViewMode = useWorkbenchStore((s) => s.setViewMode);
  const setActivePreviewTab = useWorkbenchStore((s) => s.setActivePreviewTab);
  const setInputView = useWorkbenchStore((s) => s.setInputView);
  const setPreviewVisible = useWorkbenchStore((s) => s.setPreviewVisible);
  const setEditorVisible = useWorkbenchStore((s) => s.setEditorVisible);
  const setCommandPaletteOpen = useWorkbenchStore((s) => s.setCommandPaletteOpen);

  const open = (action: StudioAction) => {
    switch (action) {
      case 'codePlot':
        setEditorVisible(true);
        setPreviewVisible(true);
        setActivePreviewTab('plot2d');
        setViewMode('workbench');
        break;
      case 'functionPlot':
        setEditorVisible(true);
        setPreviewVisible(true);
        setInputView('demos');
        setActivePreviewTab('plot2d');
        setViewMode('workbench');
        break;
      default:
        setViewMode(action);
        break;
    }
  };

  const renderCard = (action: StudioAction) => {
    const Icon = ICONS[action];
    const card = copy.cards[action];
    return (
      <button
        key={action}
        type="button"
        onClick={() => open(action)}
        className="group relative flex min-h-[112px] flex-col items-start gap-3 rounded-2xl border border-border/60 bg-card/40 p-4 text-left transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card/70 hover:shadow-lg hover:shadow-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <div className="flex w-full items-start justify-between gap-2">
          <span className={cn('grid size-9 place-items-center rounded-xl', TONES[action])}>
            <Icon className="size-[18px]" />
          </span>
          <span className="rounded-full border border-border/60 px-2 py-0.5 text-2xs text-muted-foreground">
            {card.tag}
          </span>
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1 text-sm font-medium text-foreground">
            {card.title}
            <ArrowRight className="size-3.5 -translate-x-1 text-muted-foreground opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" />
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{card.desc}</p>
        </div>
      </button>
    );
  };

  return (
    <div className="h-full w-full overflow-auto bg-background">
      <div className="mx-auto flex max-w-6xl flex-col gap-8 px-5 py-8 sm:px-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="grid size-11 place-items-center rounded-2xl bg-primary/10 text-foreground">
              <House className="size-5" />
            </div>
            <div>
              <div className="text-2xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
                {copy.eyebrow}
              </div>
              <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                {copy.title}
              </h1>
              <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                {copy.subtitle}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/60 bg-background px-3 text-xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
            >
              <Command className="size-3.5" />
              {copy.command}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('workbench')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-white transition-colors hover:bg-primary/90"
            >
              {copy.back}
            </button>
          </div>
        </header>

        {/* 通向新版工作台（/）。此前这里是一条长得像输入框、实际不可交互的
            渐变横条 —— 看着能输入，点了没反应。现在它是一个诚实的链接。 */}
        <a
          href="/"
          className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card/40 px-5 py-4 transition-colors hover:border-primary/40 hover:bg-card/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          aria-label={copy.hint}
        >
          <PencilRuler className="size-4 shrink-0 text-muted-foreground" />
          <p className="text-sm text-foreground/80">{copy.hint}</p>
          <ArrowRight className="ml-auto size-4 text-muted-foreground" />
        </a>

        <section className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            {copy.teaching}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {TEACHING.map(renderCard)}
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            {copy.basics}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {BASICS.map(renderCard)}
          </div>
        </section>
      </div>
    </div>
  );
}
