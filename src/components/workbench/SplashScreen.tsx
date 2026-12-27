'use client';

/**
 * OmniMath Pro — SplashScreen
 *
 * 启动画面：全屏播放「曼陀罗」WebM 启动 logo，播放结束后淡出并进入工作台。
 * 两个工作台（/ 与 /classic）共用。
 *
 * 健壮性设计：
 *  - muted + autoPlay + playsInline：保证 WebView2 / 浏览器环境都能自动播放；
 *  - onEnded：正常播放结束 → 淡出；
 *  - 兜底定时器（MAX_MS）：若 onEnded 未触发（解码失败 / 被拦截）也强制进入，
 *    避免用户卡在启动页无法进入应用；
 *  - onError / 点击跳过：立即进入；
 *  - 视频限定在视口内（max-w / max-h），不溢出大屏。
 */

import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { t } from '@/lib/i18n';
import pkg from '@/../package.json';

/** 兜底：若 onEnded 未触发，最长停留时间（ms）。 */
const MAX_MS = 6000;

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? pkg.version;

export function SplashScreen({ onFinish }: { onFinish: () => void }) {
  const [exiting, setExiting] = useState(false);
  // 用 ref 保证 finish 只执行一次（onEnded / 定时器 / 点击 / onError 并发触发）。
  const finishedRef = useRef(false);

  const finish = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setExiting(true);
    // 等淡出动画结束后再卸载视图，避免生硬跳变。
    window.setTimeout(onFinish, 450);
  };

  // 兜底定时器：防止视频异常导致永远停留在启动页。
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
          // 挂在 .omni 的令牌作用域里：启动画面的底色与进入后的工作台是同一张纸，
          // 淡出时才没有「换了一块背景」的跳变。
          className="omni fixed inset-0 z-[120] flex cursor-pointer flex-col items-center justify-center gap-8 bg-background p-6"
          exit={{ opacity: 0 }}
          transition={{ duration: 0.45, ease: 'easeOut' }}
          role="status"
          aria-label="OmniMath Pro"
        >
          <motion.video
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.6, ease: 'easeOut' }}
            src="/splash.webm"
            autoPlay
            muted
            playsInline
            preload="auto"
            onEnded={finish}
            onError={finish}
            className="h-auto w-auto max-h-[55vh] max-w-[70vw] select-none"
          />

          <div className="flex flex-col items-center gap-2">
            {/* 动画本身就是进度指示，不再叠一个转圈 */}
            <div className="flex items-baseline gap-2 text-foreground">
              <span className="text-sm font-medium tracking-[0.08em]">OmniMath Pro</span>
              <span className="font-mono text-2xs text-muted-foreground">v{APP_VERSION}</span>
            </div>
            <span className="text-2xs text-muted-foreground opacity-70">{t('splashSkip')}</span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
