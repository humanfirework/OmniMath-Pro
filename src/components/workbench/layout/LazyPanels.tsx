'use client';

/**
 * 延迟加载的重面板。
 *
 * EditorPanel / PreviewPanel / SidePanel / SettingsPanel 在模块作用域静态依赖
 * mathjs（约 1.4 MB）和整套绘图引擎。首屏是 Studio 首页，这些面板一个都用不到，
 * 但静态导入会把 mathjs 塞进首屏 chunk，拖慢启动并常驻内存。
 *
 * 这里统一改成按需加载：只有用户真的进入工作台 / 打开设置时才下载对应代码块。
 * 每个包装自带 Suspense 边界，未加载完时显示同尺寸的空面板，避免布局跳动。
 */

import { lazy, Suspense, type ReactNode } from 'react';

const EditorPanelLazy = lazy(() =>
  import('@/components/workbench/layout/EditorPanel').then((m) => ({ default: m.EditorPanel })),
);
const PreviewPanelLazy = lazy(() =>
  import('@/components/workbench/layout/PreviewPanel').then((m) => ({ default: m.PreviewPanel })),
);
const SidePanelLazy = lazy(() =>
  import('@/components/workbench/layout/SidePanel').then((m) => ({ default: m.SidePanel })),
);
const SettingsPanelLazy = lazy(() =>
  import('@/components/workbench/panels/SettingsPanel').then((m) => ({ default: m.SettingsPanel })),
);

/** 面板加载占位：保持透明，不闪烁、不改变布局。 */
function PanelFallback() {
  return <div className="h-full w-full bg-background/30" aria-hidden />;
}

/** 浮层类（设置）加载占位：什么都不画。 */
function OverlayFallback() {
  return null;
}

// 空闲预取：首页是纯静态卡片，用户往往在 1–3 秒后才点「打开编辑器」。
// 这段时间足够在后台把编辑器代码块（含 mathjs）拉下来，让第一次进入工作台
// 不再对着加载占位等待。只在网络条件允许时执行，并保证全局只跑一次。
let corePrefetchStarted = false;

export function prefetchCorePanels(): void {
  if (corePrefetchStarted || typeof window === 'undefined') return;
  const conn = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (conn?.saveData) return;
  if (conn?.effectiveType && ['slow-2g', '2g', '3g'].includes(conn.effectiveType)) return;

  corePrefetchStarted = true;
  // 串行：先拉编辑器（同时把共享的 mathjs 块带下来），再补预览与侧栏，
  // 避免在弱网下四个请求互相抢带宽。
  void import('@/components/workbench/layout/EditorPanel')
    .then(() =>
      Promise.all([
        import('@/components/workbench/layout/PreviewPanel'),
        import('@/components/workbench/layout/SidePanel'),
      ]),
    )
    .catch(() => {
      // 预取失败不影响正常点击时的按需加载。
      corePrefetchStarted = false;
    });
}

function Boundary({ fallback, children }: { fallback: ReactNode; children: ReactNode }) {
  return <Suspense fallback={fallback}>{children}</Suspense>;
}

export function LazyEditorPanel() {
  return (
    <Boundary fallback={<PanelFallback />}>
      <EditorPanelLazy />
    </Boundary>
  );
}

export function LazyPreviewPanel() {
  return (
    <Boundary fallback={<PanelFallback />}>
      <PreviewPanelLazy />
    </Boundary>
  );
}

export function LazySidePanel({ onClose }: { onClose?: () => void } = {}) {
  return (
    <Boundary fallback={<PanelFallback />}>
      <SidePanelLazy onClose={onClose} />
    </Boundary>
  );
}

export function LazySettingsPanel() {
  return (
    <Boundary fallback={<OverlayFallback />}>
      <SettingsPanelLazy />
    </Boundary>
  );
}
