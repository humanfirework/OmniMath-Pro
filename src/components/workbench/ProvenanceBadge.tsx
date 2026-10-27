'use client';

/**
 * 结果可信度徽章 —— 把引擎已经判定的「该信到什么程度」显示给用户。
 *
 * 存在理由见 `@/lib/engine/provenance`：三态、误差界、有效位数、独立复核
 * 一直在引擎里产出，却从未穿过 store 边界，于是「数值且不足 1 位可信」与
 * 「符号且已复核」在界面上完全同形。专业软件靠这条陈述建立信任
 * （MATLAB 的数值/符号输出区分、Mathematica 的精度记号都是同一动机）。
 *
 * 文案口径全部来自 `describeProvenance`，组件只负责上色 —— 避免同一个结论
 * 在两个界面用两种说法。
 */

import { cn } from '@/lib/utils';
import { describeProvenance, type ProvenanceTone } from '@/lib/engine/provenance';
import type { ResultProvenance } from '@/lib/engine/types';

const TONE_CLASS: Record<ProvenanceTone, string> = {
  exact: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  numeric: 'border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400',
  'low-confidence': 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  unverified: 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  negative: 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400',
  unknown: 'border-border/60 bg-muted/40 text-muted-foreground',
};

export function ProvenanceBadge({ provenance, className }: {
  provenance?: ResultProvenance;
  className?: string;
}) {
  const badge = describeProvenance(provenance);
  if (!badge.visible) return null;

  return (
    <span
      // 不是装饰：它承载「这个数能信几位」这一实质结论，读屏器必须能拿到完整陈述。
      role="note"
      aria-label={badge.detail}
      title={badge.detail}
      className={cn(
        'inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-mono tracking-wide cursor-help',
        TONE_CLASS[badge.tone],
        className,
      )}
    >
      {badge.label}
    </span>
  );
}

/**
 * 列表用的紧凑形态：一个点，只在**需要留意**的结论上出现。
 *
 * 为什么不像卡片那样全文案：历史面板可能有几十行，每行一个彩色 chip 会把
 * 「有异常」稀释成「界面本来就是彩色的」。MATLAB 也不给正常输出加标记。
 * 所以精确 / 正常数值 → 不出声；不足 1 位可信 / 未复核 / 不成立 → 出一个点，
 * 完整陈述仍然在 `title` 与 `aria-label` 里，口径与徽章同源（`describeProvenance`）。
 */
const ATTENTION_TONES: ReadonlySet<ProvenanceTone> = new Set([
  'low-confidence',
  'unverified',
  'negative',
]);

const TONE_DOT_CLASS: Record<ProvenanceTone, string> = {
  exact: 'bg-emerald-500',
  numeric: 'bg-sky-500',
  'low-confidence': 'bg-amber-500',
  unverified: 'bg-amber-500',
  negative: 'bg-rose-500',
  unknown: 'bg-muted-foreground',
};

export function ProvenanceDot({ provenance }: { provenance?: ResultProvenance }) {
  const badge = describeProvenance(provenance);
  if (!badge.visible || !ATTENTION_TONES.has(badge.tone)) return null;
  return (
    <span
      role="note"
      aria-label={badge.detail}
      title={badge.detail}
      className={cn('size-1.5 shrink-0 rounded-full cursor-help', TONE_DOT_CLASS[badge.tone])}
    />
  );
}
