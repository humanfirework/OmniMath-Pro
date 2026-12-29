'use client';

/**
 * 面板拖拽调宽手柄。
 *
 * 草稿栏（右侧边）与助手抽屉（左侧边）共用：按住左右拖动即可实时改变
 * 宽度，松开落盘；双击恢复默认宽度；聚焦后可用 ←/→ 每次调 16px。
 * 指针事件用 setPointerCapture 捕获，拖到画布外也不会丢事件。
 */

import { useCallback, useRef, useState } from 'react';

interface DragHandleProps {
  /** 手柄贴在面板的哪一侧：'right' = 面板在左、手柄在右（向右拖变宽）。 */
  side: 'left' | 'right';
  width: number;
  min: number;
  max: number;
  onResize: (width: number) => void;
  onReset?: () => void;
  label: string;
}

const STEP = 16;

export function DragHandle({ side, width, min, max, onResize, onReset, label }: DragHandleProps) {
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const clampWidth = useCallback(
    (w: number) => {
      const viewportMax = typeof window !== 'undefined' ? Math.max(min, window.innerWidth * 0.55) : max;
      return Math.min(Math.min(max, viewportMax), Math.max(min, Math.round(w)));
    },
    [min, max],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startWidth: width };
    setDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const next = drag.startWidth + (side === 'right' ? dx : -dx);
    onResize(clampWidth(next));
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* 指针已释放 */
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const dir = e.key === 'ArrowRight' ? 1 : -1;
    onResize(clampWidth(width + (side === 'right' ? dir : -dir) * STEP));
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      title={`${label}（拖动调整宽度，双击恢复默认）`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
      className="omni-resize-handle"
      data-side={side}
      data-dragging={dragging || undefined}
    >
      <span className="omni-resize-grip" aria-hidden />
    </div>
  );
}