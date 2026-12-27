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

const Plot2DPanel = lazy(() =>
  import('@/components/workbench/plots/Plot2DPanel').then((m) => ({ default: m.Plot2DPanel })),
);
const Plot3DPanel = lazy(() =>
  import('@/components/workbench/plots/Plot3DPanel').then((m) => ({ default: m.Plot3DPanel })),
);
const SolverWorkbench = lazy(() =>
  import('@/components/workbench/panels/SolverWorkbench').then((m) => ({ default: m.SolverWorkbench })),
);
const LinalgStudio = lazy(() =>
  import('@/components/workbench/studio/LinalgStudio').then((m) => ({ default: m.LinalgStudio })),
);
const StatisticsWorkbench = lazy(() =>
  import('@/components/workbench/panels/StatisticsWorkbench').then((m) => ({ default: m.StatisticsWorkbench })),
);
const ControlTheoryWorkbench = lazy(() =>
  import('@/components/workbench/panels/ControlTheoryWorkbench').then((m) => ({ default: m.ControlTheoryWorkbench })),
);
const WhiteboardCanvas = lazy(() =>
  import('@/components/workbench/whiteboard/WhiteboardCanvas').then((m) => ({ default: m.WhiteboardCanvas })),
);
const NodePipeline = lazy(() =>
  import('@/components/workbench/nodes/NodePipeline').then((m) => ({ default: m.NodePipeline })),
);
const EditorPanel = lazy(() =>
  import('@/components/workbench/layout/EditorPanel').then((m) => ({ default: m.EditorPanel })),
);

/** 工具 → 组件。顺序即注册表，新增工具只在这里加一行。 */
const REGISTRY: Record<ToolId, LazyExoticComponent<ComponentType<object>>> = {
  plot2d: Plot2DPanel,
  plot3d: Plot3DPanel,
  solver: SolverWorkbench,
  matrix: LinalgStudio,
  stats: StatisticsWorkbench,
  whiteboard: WhiteboardCanvas,
  control: ControlTheoryWorkbench,
  pipeline: NodePipeline,
  script: EditorPanel,
};

function ToolLoading() {
  const t = useT();
  return (
    <div className="grid h-full w-full place-items-center">
      <span className="omni-ink-muted text-xs">{t('studio.loadingTool')}</span>
    </div>
  );
}

export function ToolStage() {
  const t = useT();
  const tool = useStudioStore((s) => s.tool);
  const visited = useStudioStore((s) => s.visitedTools);
  const plotCount = useWorkbenchStore((s) => s.plots.length);
  // 画布类面板在渲染期间就读 window（devicePixelRatio 等），只能在客户端挂载。
  // 工作台本身在启动画面期间就已挂载并隐藏，这里的延迟只是「等这一次 commit」。
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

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

      {/* 空态：只在画布上什么都没有时出现，一行字，不画卡片 */}
      {mounted && plotCount === 0 && (tool === 'plot2d' || tool === 'plot3d') && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <p className="omni-empty">{tool === 'plot2d' ? t('studio.emptyCanvas') : t('studio.emptyCanvas3d')}</p>
        </div>
      )}
    </div>
  );
}
