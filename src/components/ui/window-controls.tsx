'use client';

/**
 * 窗口控制按钮（仅 Tauri 桌面壳）。
 *
 * 桌面窗口是 decorations:false，没有原生标题栏，最小化 / 最大化 / 全屏 /
 * 关闭都要自己画。经典工作台的标题栏与新工作台的顶栏共用这一份。
 *
 * 拖拽说明：不要给这里的按钮加 data-tauri-drag-region —— Tauri 2 的拖拽脚本
 * 只对命中带该属性元素**自身**的 mousedown 启动拖拽，所以按钮上的点击不会被
 * 拖拽吞掉；反过来，父级的 drag region 仍然覆盖按钮之间的空白。
 */

import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Maximize, Minimize2, Minus, Square, X } from 'lucide-react';
import { inTauri } from '@/lib/tauri';

export function WindowControls() {
  // 初始一律 false（预渲染 / 浏览器），挂载后再判定，避免 hydration 不一致。
  const [isDesktop, setIsDesktop] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (!inTauri()) return;
    setIsDesktop(true);
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    const syncFullscreen = () => {
      win.isFullscreen().then(setIsFullscreen).catch(() => undefined);
    };
    syncFullscreen();
    // 全屏切换会改变窗口尺寸并触发 onResized，借此同步图标（覆盖按钮 / 系统手势等所有路径）。
    win.onResized(syncFullscreen).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  if (!isDesktop) return null;

  const toggleFullscreen = () => {
    const next = !isFullscreen;
    setIsFullscreen(next); // 乐观更新，onResized 回调再校准
    void getCurrentWindow().setFullscreen(next);
  };

  return (
    <div className="ml-1 flex items-center border-l pl-1.5 omni-hairline">
      <button type="button" onClick={() => void getCurrentWindow().minimize()} aria-label="最小化" className="omni-btn">
        <Minus className="size-3.5" />
      </button>
      <button type="button" onClick={() => void getCurrentWindow().toggleMaximize()} aria-label="最大化或还原" className="omni-btn">
        <Square className="size-3" />
      </button>
      <button
        type="button"
        onClick={toggleFullscreen}
        aria-label={isFullscreen ? '退出全屏' : '全屏'}
        className="omni-btn"
      >
        {isFullscreen ? <Minimize2 className="size-3.5" /> : <Maximize className="size-3.5" />}
      </button>
      <button
        type="button"
        onClick={() => void getCurrentWindow().close()}
        aria-label="关闭窗口"
        className="omni-btn omni-btn-close"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
