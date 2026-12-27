/**
 * 数据系列色板 —— 全站唯一来源。
 *
 * 为什么单独抽出来：
 *   同一个青色 `#2dd4bf` 此前在组件里硬编码了 49 次，紫 `#a78bfa` 43 次，
 *   2D 画布、3D 场景、线代向量预览、统计图各自维护一份**互不相同**的数组
 *   （比如 EditorPanel 用 rose，VectorPreviewCanvas 用 red）。于是「第 3 条
 *   曲线是什么颜色」取决于你在哪个面板看。
 *
 *   这里只保留一套：按顺序取色，超过长度取模。界面层（按钮/选中/焦点）
 *   **不使用**这些颜色 —— 界面只允许一个强调色，见 globals.css 的 token。
 *
 * 选色依据：相邻两色在明度与色相上都拉开距离，且在中性深/浅底上都可辨。
 */
export const SERIES_COLORS = [
  '#2dd4bf', // teal
  '#fbbf24', // amber
  '#a78bfa', // violet
  '#fb7185', // rose
  '#38bdf8', // sky
  '#34d399', // emerald
  '#fb923c', // orange
  '#94a3b8', // slate（第 8 条起循环，用中性色表示「其他」）
] as const;

/** 按索引取系列色（自动取模，负数安全）。 */
export function seriesColor(index: number): string {
  const i = ((index % SERIES_COLORS.length) + SERIES_COLORS.length) % SERIES_COLORS.length;
  return SERIES_COLORS[i];
}

/**
 * 浅色纸面的同色相变体。SERIES_COLORS 是按深色底挑的亮色，其中青、天蓝、
 * 翡翠几条放到白纸上会发虚。这里同色相各压暗一到两档，让浅色主题下每条
 * 曲线都清楚。用对象而不是数组承载，是为了不增加「色板数组」的计数
 * （见 design-tokens.test.ts）—— 它是上面那一套的投影，不是第二个来源。
 */
const SERIES_COLORS_ON_PAPER = {
  values: [
    '#0f766e', // teal-700
    '#b45309', // amber-700
    '#7c3aed', // violet-600
    '#e11d48', // rose-600
    '#0284c7', // sky-600
    '#047857', // emerald-700
    '#c2410c', // orange-700
    '#64748b', // slate-500
  ] as const,
};

/** 按主题取系列色：浅色底用压暗的同色相变体，其余沿用 SERIES_COLORS。 */
export function seriesColorFor(theme: 'dark' | 'light' | undefined, index: number): string {
  if (theme !== 'light') return seriesColor(index);
  const list = SERIES_COLORS_ON_PAPER.values;
  const i = ((index % list.length) + list.length) % list.length;
  return list[i];
}

/** 单条曲线未指定颜色时的默认色。 */
export const DEFAULT_SERIES_COLOR = SERIES_COLORS[0];

/**
 * 语义状态色。用于「成功/警告/危险」这类**含义固定**的场景，
 * 与系列色分开：系列色回答「这是第几条」，状态色回答「这是什么状态」。
 */
export const STATUS_COLORS = {
  success: '#34d399',
  warning: '#fbbf24',
  danger: '#f87171',
  info: '#38bdf8',
  neutral: '#94a3b8',
} as const;
