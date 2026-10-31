import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * 面板头 / 分组头 / 行内控制条的唯一实现。
 *
 * 为什么要有它：此前同一语义有四种高度（36 / 40 / 44 / 32）加 12 处靠
 * `pt-3 pb-2` 撑出来的「假头」，左内边距有六档（6/8/10/12/16/20），
 * 三列并排时起笔线分别是 12 / 16 / 12px。于是往下扫一眼就是参差的。
 *
 * 三档，够用且层级可辨：
 *   panel   36px  面板级（侧栏 / 编辑器 / 预览）
 *   section 32px  面板内分组
 *   row     28px  行内控件条（工具条、筛选条）
 *
 * 左基线一律 12px（`px-3`）：8pt 网格 1.5 格。按钮内部的 `pl-1.5` 不算基线。
 */
export type PanelHeaderLevel = 'panel' | 'section' | 'row';

const HEIGHT: Record<PanelHeaderLevel, string> = {
  panel: 'h-9',
  section: 'h-8',
  row: 'h-7',
};

const TEXT: Record<PanelHeaderLevel, string> = {
  panel: 'text-sm',
  section: 'text-xs',
  row: 'text-xs',
};

export interface PanelHeaderProps extends Omit<React.ComponentProps<'div'>, 'title'> {
  level?: PanelHeaderLevel;
  /** 左侧图标槽（统一 14px）。 */
  icon?: React.ReactNode;
  title?: React.ReactNode;
  /** 右侧操作区。 */
  actions?: React.ReactNode;
  /** 是否画底部 1px 分隔线（默认 panel/section 画，row 不画）。 */
  divided?: boolean;
}

export function PanelHeader({
  level = 'panel',
  icon,
  title,
  actions,
  divided,
  className,
  children,
  ...props
}: PanelHeaderProps) {
  const showDivider = divided ?? level !== 'row';
  return (
    <div
      data-slot="panel-header"
      data-level={level}
      className={cn(
        'flex shrink-0 items-center gap-2 px-3',
        HEIGHT[level],
        TEXT[level],
        'bg-surface-1 text-foreground',
        showDivider && 'border-b border-border/60',
        className,
      )}
      {...props}
    >
      {icon && <span className="grid size-4 shrink-0 place-items-center text-muted-foreground">{icon}</span>}
      {title != null && (
        <span className="min-w-0 truncate font-medium tracking-tight">{title}</span>
      )}
      {children}
      {actions && <div className="ml-auto flex shrink-0 items-center gap-1">{actions}</div>}
    </div>
  );
}
