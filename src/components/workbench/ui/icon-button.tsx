'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * 图标按钮的唯一实现。
 *
 * 此前工具栏上遍地是手写的 `grid place-items-center size-7 rounded-md
 * text-muted-foreground hover:bg-accent ...`，命中区有 36 / 28 / 24 / 20
 * 四档，同一个「关闭」动作在标题栏、面板头、chip 里分别是 14 / 12 / 20px。
 *
 * 三档命中区（24 只给带 tooltip 的行内操作）：
 *   xs 24px  状态栏、chip
 *   sm 28px  工具条（默认）
 *   md 32px  主操作
 *
 * 图标一律 14px（status 档 12px），与 PanelHeader 的图标槽对齐。
 */
export type IconButtonSize = 'xs' | 'sm' | 'md';

const SIZE: Record<IconButtonSize, string> = {
  xs: 'size-6',
  sm: 'size-7',
  md: 'size-8',
};

export interface IconButtonProps extends React.ComponentProps<'button'> {
  size?: IconButtonSize;
  /** 必填：既是无障碍名称，也是 tooltip 文案。 */
  label: string;
  /** 当前是否处于激活态（会拿到 primary 着色）。 */
  active?: boolean;
  /** 关掉 tooltip（例如已经在 Tooltip 里包了一层）。 */
  bare?: boolean;
  children: React.ReactNode;
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(
    { size = 'sm', label, active = false, bare = false, className, children, ...props },
    ref,
  ) {
    const button = (
      <button
        ref={ref}
        type="button"
        aria-label={label}
        aria-pressed={active || undefined}
        data-slot="icon-button"
        className={cn(
          'grid shrink-0 place-items-center rounded-md transition-colors',
          SIZE[size],
          'text-muted-foreground hover:bg-accent hover:text-foreground',
          'focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
          'disabled:pointer-events-none disabled:opacity-40',
          active && 'bg-primary/12 text-primary hover:bg-primary/16 hover:text-primary',
          className,
        )}
        {...props}
      >
        {children}
      </button>
    );

    if (bare) return button;
    return (
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="bottom">{label}</TooltipContent>
      </Tooltip>
    );
  },
);
