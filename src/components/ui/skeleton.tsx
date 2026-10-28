import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * 骨架屏。
 *
 * 此前没有统一载体：加载态靠 14 个 `animate-spin`（6 种尺寸：2.5/3/3.5/4/5/6）
 * 加 7 处 `animate-pulse` 文字，于是「切面板」和「跑流水线」的等待观感完全不同。
 * 结构可预期的区域（列表、表格、结果卡）用骨架屏；不可预期的（整页懒加载）用 spinner。
 */
function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      className={cn('animate-pulse rounded-md bg-muted-foreground/15', className)}
      {...props}
    />
  );
}

/** 常用组合：多行文本占位。 */
function SkeletonLines({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn('space-y-2', className)} aria-hidden>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton
          key={i}
          className="h-3"
          style={{ width: i === lines - 1 ? '60%' : `${92 - i * 6}%` }}
        />
      ))}
    </div>
  );
}

export { Skeleton, SkeletonLines };
