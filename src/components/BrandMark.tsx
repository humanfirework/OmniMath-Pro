'use client';

/**
 * OmniMath Pro — 品牌花朵标志
 *
 * 由原先的位图 logo 重绘为纯矢量：8 片花瓣 + 中心点，放大缩小都清晰，
 * 颜色跟随主题主色（墨青 / 樱花），不会再出现白底、模糊或与主题撞色。
 */

import { useId } from 'react';
import { cn } from '@/lib/utils';

export type BrandMarkVariant = 'solid' | 'soft';

export interface BrandMarkProps {
  className?: string;
  /** solid：主色底 + 反色花瓣；soft：淡主色底 + 主色花瓣。 */
  variant?: BrandMarkVariant;
  /** 无障碍标题；为空时视为装饰元素。 */
  title?: string;
}

const PETAL_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

export function BrandMark({
  className,
  variant = 'solid',
  title,
}: BrandMarkProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const gradientId = `brand-plate-${uid}`;
  const solid = variant === 'solid';
  const petalColor = solid ? 'var(--primary-foreground)' : 'var(--primary)';

  return (
    <svg
      viewBox="0 0 120 120"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      className={cn('shrink-0', className)}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--primary)" />
          <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.72" />
        </linearGradient>
      </defs>

      {/* 圆角底板 */}
      <rect
        x="2"
        y="2"
        width="116"
        height="116"
        rx="30"
        fill={solid ? `url(#${gradientId})` : 'var(--primary)'}
        fillOpacity={solid ? 1 : 0.12}
        stroke={solid ? 'transparent' : 'var(--primary)'}
        strokeOpacity={solid ? 0 : 0.3}
        strokeWidth={solid ? 0 : 2}
      />

      {/* 高光，让底板不显得死板 */}
      {solid && (
        <ellipse
          cx="42"
          cy="28"
          rx="34"
          ry="18"
          fill="white"
          opacity="0.12"
        />
      )}

      {/* 8 片花瓣 */}
      <g
        fill="none"
        stroke={petalColor}
        strokeWidth={5.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeOpacity={solid ? 0.96 : 0.9}
      >
        {PETAL_ANGLES.map((angle) => (
          <path
            key={angle}
            d="M60 58 C69.5 46 69.5 23 60 10 C50.5 23 50.5 46 60 58 Z"
            transform={`rotate(${angle} 60 60)`}
          />
        ))}
      </g>

      {/* 花心 */}
      <circle
        cx="60"
        cy="60"
        r="5.5"
        fill={solid ? 'var(--primary-foreground)' : 'var(--primary)'}
      />
    </svg>
  );
}
