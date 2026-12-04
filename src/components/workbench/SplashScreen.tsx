'use client';

/**
 * OmniMath Pro — SplashScreen
 *
 * 首启品牌页：只显示一次（localStorage 记忆），使用纯矢量花朵标志，
 * 不加载位图，也不会与应用代码抢带宽。
 *
 *  - 约 1.1s 后自动进入；点击任意位置立即进入；
 *  - 深链与“减少动态效果”会在 page.tsx 直接跳过，不出现这一层；
 *  - 动画只用 transform / opacity，避免启动阶段触发重排。
 */

import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { BrandMark } from '@/components/BrandMark';

/** 兜底：品牌页最长停留时间（ms）。主工作台已在背后加载。 */
const MAX_MS = 1100;

const GLYPHS = [
  { text: '∫', x: -74, y: -34, delay: 0.1 },
  { text: 'Σ', x: 72, y: -28, delay: 0.18 },
  { text: 'π', x: -68, y: 34, delay: 0.24 },
  { text: '√', x: 78, y: 38, delay: 0.3 },
  { text: '∞', x: -34, y: -66, delay: 0.36 },
  { text: '∂', x: 38, y: 66, delay: 0.42 },
];

export function SplashScreen({ onFinish }: { onFinish: () => void }) {
  const [exiting, setExiting] = useState(false);
  // 用 ref 保证 finish 只执行一次（定时器 / 点击并发触发）。
  const finishedRef = useRef(false);

  const finish = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setExiting(true);
    // 等淡出动画结束后再卸载视图，避免生硬跳变。
    window.setTimeout(onFinish, 220);
  };

  // 兜底定时器：防止异常导致永远停留在启动页。
  useEffect(() => {
    const timer = window.setTimeout(finish, MAX_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <AnimatePresence>
      {!exiting && (
        <motion.div
          key="splash"
          onClick={finish}
          className="fixed inset-0 z-[120] grid cursor-pointer place-items-center overflow-hidden bg-background"
          exit={{ opacity: 0, scale: 1.015 }}
          transition={{ duration: 0.22, ease: 'easeOut' }}
        >
          {/* 柔和品牌光晕 */}
          <div aria-hidden className="pointer-events-none absolute inset-0">
            <div className="absolute left-1/2 top-1/2 size-[420px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/10 blur-3xl" />
            <div className="absolute left-1/2 top-1/2 size-[220px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/10 blur-2xl" />
          </div>

          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: 'easeOut' }}
            className="relative flex flex-col items-center gap-5 p-6"
          >
            <div className="relative grid size-36 place-items-center">
              {/* 缓慢旋转的虚线环 */}
              <motion.div
                aria-hidden
                className="absolute inset-3 rounded-full border border-dashed border-primary/25"
                animate={{ rotate: 360 }}
                transition={{ duration: 18, ease: 'linear', repeat: Infinity }}
              />

              {/* 环绕的数学符号 */}
              {GLYPHS.map((g) => (
                <motion.span
                  key={g.text}
                  aria-hidden
                  className="absolute select-none font-serif text-[15px] text-primary/45"
                  style={{ left: '50%', top: '50%', x: g.x, y: g.y }}
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1, y: [g.y, g.y - 3, g.y] }}
                  transition={{
                    opacity: { duration: 0.3, delay: g.delay },
                    scale: { duration: 0.3, delay: g.delay },
                    y: {
                      duration: 2.8 + g.delay,
                      repeat: Infinity,
                      ease: 'easeInOut',
                      delay: g.delay,
                    },
                  }}
                >
                  {g.text}
                </motion.span>
              ))}

              {/* 品牌花标 */}
              <motion.div
                initial={{ scale: 0.82, opacity: 0 }}
                animate={{ scale: [0.82, 1.04, 1], opacity: 1 }}
                transition={{ duration: 0.55, ease: [0.2, 0.8, 0.2, 1] }}
                style={{
                  filter:
                    'drop-shadow(0 18px 36px color-mix(in oklab, var(--primary) 28%, transparent))',
                }}
              >
                <BrandMark variant="solid" className="size-24" title="OmniMath Pro" />
              </motion.div>
            </div>

            <div className="flex flex-col items-center gap-1.5">
              <div className="text-gradient-teal text-[22px] font-semibold tracking-tight">
                OmniMath Pro
              </div>
              <div className="text-[11px] tracking-[0.18em] text-muted-foreground">
                写下数学 · 看见答案
              </div>
            </div>

            {/* 进度条：不依赖真实加载进度，只表达“正在进入” */}
            <div className="relative h-0.5 w-40 overflow-hidden rounded-full bg-border/60">
              <motion.div
                className="absolute inset-y-0 left-0 rounded-full bg-primary"
                initial={{ width: '8%' }}
                animate={{ width: '100%' }}
                transition={{ duration: MAX_MS / 1000, ease: 'easeInOut' }}
              />
            </div>
          </motion.div>

          <div className="absolute bottom-6 text-[10px] text-muted-foreground/60">
            点击任意位置进入
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
