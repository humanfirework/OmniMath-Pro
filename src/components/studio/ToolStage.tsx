'use client';

/**
 * 工具舞台 —— 主区按当前工具挂载对应的工作面板。
 *
 * 「换骨架，不换器官」：这里挂的全是经典工作台已经成熟的组件（2D 绘图、
 * 3D 曲面、求解器、矩阵实验室、统计、控制理论、白板、蓝图、脚本编辑器）。
 * 它们自己从 store 读状态、自己处理交互，这个壳只负责给它们一个位置。
 *
 * 访问过的工具保持挂载、用 display 切换：3D 的 WebGL 上下文不能反复销毁重建
 * （浏览器对上下文数量有上限），画布的视口与选中状态也不该因为切一下工具就丢。
 */

import { lazy, Suspense, useEffect, useState, type ComponentType, type LazyExoticComponent } from 'react';
import { useT } from '@/lib/i18n';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { useStudioStore, type ToolId } from '@/lib/store/studioStore';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { StartPage } from './StartPage';

/**
 * 工具 → 异步加载器。顺序即注册表，新增工具只在这里加一行。
 * 注册表同时供 `lazy()` 与空闲预加载使用：同一份 import 请求，webpack 只切一个 chunk。
 */
const LOADERS: Record<ToolId, () => Promise<ComponentType<object>>> = {
  plot2d: async () => (await import('@/components/workbench/plots/Plot2DPanel')).Plot2DPanel,
  plot3d: async () => (await import('@/components/workbench/plots/Plot3DPanel')).Plot3DPanel,
  solver: async () => (await import('@/components/workbench/panels/SolverWorkbench')).SolverWorkbench,
  matrix: async () => (await import('@/components/workbench/studio/LinalgStudio')).LinalgStudio,
  stats: async () => (await import('@/components/workbench/panels/StatisticsWorkbench')).StatisticsWorkbench,
  whiteboard: async () => (await import('@/components/workbench/whiteboard/WhiteboardCanvas')).WhiteboardCanvas,
  control: async () => (await import('@/components/workbench/panels/ControlTheoryWorkbench')).ControlTheoryWorkbench,
  pipeline: async () => (await import('@/components/workbench/nodes/NodePipeline')).NodePipeline,
  script: async () => (await import('@/components/workbench/layout/EditorPanel')).EditorPanel,
};

const REGISTRY = Object.fromEntries(
  (Object.keys(LOADERS) as ToolId[]).map((id) => [
    id,
    lazy(async () => ({ default: await LOADERS[id]() })),
  ]),
) as Record<ToolId, LazyExoticComponent<ComponentType<object>>>;

/** 预加载顺序：最常用的先来，让第一次切换工具不必等代码块加载。 */
const PREFETCH_ORDER: ToolId[] = ['plot2d', 'plot3d', 'solver', 'matrix', 'stats', 'whiteboard', 'control', 'pipeline', 'script'];

function ToolLoading() {
  const t = useT();
  return (
    <div className="grid h-full w-full place-items-center">
      <span className="omni-ink-muted text-xs">{t('studio.loadingTool')}</span>
    </div>
  );
}

export function ToolStage() {
  const tool = useStudioStore((s) => s.tool);
  const visited = useStudioStore((s) => s.visitedTools);
  // 2D 与 3D 各算各的「空」：画着 3D 曲面不等于 2D 画布上有东西。
  const planeCount = useWorkbenchStore((s) => s.plots.filter((p) => p.plotType !== 'surface3d').length);
  const surfaceCount = useWorkbenchStore((s) => s.plots.filter((p) => p.plotType === 'surface3d').length);
  // 画布类面板在渲染期间就读 window（devicePixelRatio 等），只能在客户端挂载。
  // 工作台本身在启动画面期间就已挂载并隐藏，这里的延迟只是「等这一次 commit」。
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // 空闲预加载：启动画面播放 / 首次空闲时逐个把工具的代码块取回，
  // 之后第一次点「3D」「求解」「统计」不再停在「加载中」。
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const schedule = (fn: () => void) => {
      const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
      if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(fn, { timeout: 2500 });
      else timer = window.setTimeout(fn, 600);
    };
    const run = (i: number) => {
      if (cancelled || i >= PREFETCH_ORDER.length) return;
      const id = PREFETCH_ORDER[i];
      // 已经访问过的工具本来就会挂载，不必重复拉取
      if (useStudioStore.getState().visitedTools[id]) {
        run(i + 1);
        return;
      }
      LOADERS[id]()
        .catch(() => undefined)
        .then(() => schedule(() => run(i + 1)));
    };
    schedule(() => run(0));
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  return (
    <div className="relative min-h-0 min-w-0 flex-1">
      {mounted &&
        (Object.keys(REGISTRY) as ToolId[]).map((id) => {
          if (!visited[id]) return null;
          const Tool = REGISTRY[id];
          const active = id === tool;
          return (
            <div
              key={id}
              className="absolute inset-0"
              style={{ display: active ? 'block' : 'none' }}
              aria-hidden={!active}
            >
              <ErrorBoundary>
                <Suspense fallback={<ToolLoading />}>
                  <Tool />
                </Suspense>
              </ErrorBoundary>
            </div>
          );
        })}

      {/* 空画布：起始页（一张能马上动笔的纸），点例子即写入草稿并成图 */}
      {mounted &&
        ((tool === 'plot2d' && planeCount === 0) || (tool === 'plot3d' && surfaceCount === 0)) && (
          <div className="omni-start-wrap absolute inset-0 overflow-y-auto">
            <StartPage />
          </div>
        )}
    </div>
  );
}
