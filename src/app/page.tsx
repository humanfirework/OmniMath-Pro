'use client';

import { useCallback, useEffect, useState } from 'react';
import { Workbench } from '@/components/workbench/Workbench';
import { SplashScreen } from '@/components/workbench/SplashScreen';
import { ErrorBoundary } from '@/components/ErrorBoundary';

/**
 * The workbench mounts immediately. The splash is only a brand overlay on
 * top — previously the whole app waited for a ~5s video before mounting,
 * which made cold start feel much slower than it actually was.
 */
export default function Home() {
  const [showSplash, setShowSplash] = useState(false);

  useEffect(() => {
    try {
      // 品牌页只在“这台设备的第一次访问”出现；之后启动直接进工作台。
      if (localStorage.getItem('omnimath-splash-seen-v2') === '1') return;
      // 深链（?view=pipeline / whiteboard …）说明用户是直奔某个工具的，
      // 不要用品牌动画再挡一次；系统开启“减少动态效果”时同样跳过。
      const params = new URLSearchParams(window.location.search);
      // `?splash=1` 用于预览/演示启动动画，即使已经看过也强制显示。
      if (params.get('splash') === '1') {
        setShowSplash(true);
        return;
      }
      if (params.get('view')) return;
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      setShowSplash(true);
    } catch {
      setShowSplash(true);
    }
  }, []);

  // 设置面板可以手动重播启动动画。
  useEffect(() => {
    const replay = () => setShowSplash(true);
    window.addEventListener('omnimath:play-splash', replay);
    return () => window.removeEventListener('omnimath:play-splash', replay);
  }, []);

  // 静态首屏启动页（layout.tsx 中的 #boot-splash）在 React 首次绘制后
  // 柔和淡出；双 rAF 确保工作台已经真正画出第一帧，避免白屏或闪跳。
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        document.body.classList.add('app-ready');
      });
    });
    return () => {
      cancelAnimationFrame(first);
      if (second) cancelAnimationFrame(second);
    };
  }, []);

  const finishSplash = useCallback(() => {
    try {
      localStorage.setItem('omnimath-splash-seen-v2', '1');
    } catch {
      // ignore private-mode storage errors
    }
    setShowSplash(false);
  }, []);

  return (
    <ErrorBoundary>
      <Workbench />
      {showSplash && <SplashScreen onFinish={finishSplash} />}
    </ErrorBoundary>
  );
}
