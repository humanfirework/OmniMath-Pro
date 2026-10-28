import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * 空态。
 *
 * 此前 6 个空态各写各的：图标 4 种规格（16/8/3/无）、标题 3 种字号
 * （14/11/10.5）、内边距 6 种（py-2/8/10/12/16/p-6），只有 2 个给主操作。
 * 统一成同一副骨架：图标座 → 标题 → 说明 → 一个主操作。
 */
export interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description?: React.ReactNode;
  /** 主操作。空态最多一个主操作 —— 多了等于没有引导。 */
  action?: React.ReactNode;
  /** 紧凑版：给侧栏、弹层等窄区域用。 */
  compact?: boolean;
  className?: string;
}

function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  compact = false,
  className,
}: EmptyStateProps) {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        'flex flex-col items-center justify-center text-center',
        compact ? 'gap-2 px-4 py-8' : 'gap-3 px-6 py-12',
        className,
      )}
    >
      {Icon && (
        <div
          className={cn(
            'grid place-items-center rounded-xl bg-muted/50 text-muted-foreground',
            compact ? 'size-10' : 'size-12',
          )}
        >
          <Icon className={compact ? 'size-4' : 'size-5'} strokeWidth={1.75} />
        </div>
      )}
      <div className="space-y-1">
        <p className={cn('font-medium text-foreground', compact ? 'text-sm' : 'text-base')}>
          {title}
        </p>
        {description && (
          <p className="text-sm leading-relaxed text-muted-foreground/80">{description}</p>
        )}
      </div>
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

export { EmptyState };
