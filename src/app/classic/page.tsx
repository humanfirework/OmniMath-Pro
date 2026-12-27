'use client';

import { useState } from 'react';
import { Workbench } from '@/components/workbench/Workbench';
import { SplashScreen } from '@/components/workbench/SplashScreen';
import { ErrorBoundary } from '@/components/ErrorBoundary';

/**
 * 经典工作台（`/classic`）。
 *
 * 新工作台（`/`）是主入口；这里是功能齐全的 IDE 式界面，供需要
 * 文件树、多标签、完整编辑器的场景使用。两者共享同一份文档与状态，
 * 在一边做的改动在另一边同样可见。
 */
export default function ClassicWorkbenchPage() {
  // 启动顺序：先播放下方 SplashScreen 的启动动画，结束后再挂载主工作台。
  const [splashDone, setSplashDone] = useState(false);

  return (
    <>
      {!splashDone && <SplashScreen onFinish={() => setSplashDone(true)} />}
      {splashDone && (
        <ErrorBoundary>
          <Workbench />
        </ErrorBoundary>
      )}
    </>
  );
}
