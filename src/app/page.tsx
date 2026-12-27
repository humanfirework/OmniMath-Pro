'use client';

import { useState } from 'react';
import './studio.css';
import { StudioShell } from '@/components/studio/StudioShell';
import { SplashScreen } from '@/components/workbench/SplashScreen';
import { ErrorBoundary } from '@/components/ErrorBoundary';

/**
 * OmniMath 工作台首页。
 *
 * 启动顺序：先播放启动画面（曼陀罗），结束后进入工作台。
 * 工作台在启动画面期间就已经挂载（只是不可见）—— 恢复状态、读取文档、
 * 预热引擎这些事与动画并行进行，动画结束时界面已经就绪，而不是那一刻才开始启动。
 */
export default function HomePage() {
  const [splashDone, setSplashDone] = useState(false);

  return (
    <>
      <ErrorBoundary>
        <StudioShell hidden={!splashDone} />
      </ErrorBoundary>
      {!splashDone && <SplashScreen onFinish={() => setSplashDone(true)} />}
    </>
  );
}
