'use client';

/**
 * OmniMath Pro — Statistics Workbench (全屏概率统计视图)
 *
 * 布局按「容器宽度」而不是窗口宽度来排（Tailwind v4 @container）：
 *  - 宽（≥896px）：左侧模块导航 + 右侧主区；
 *  - 窄（<896px，例如工作台右侧只分到 550px）：导航收成顶部一排标签，
 *    内容单列排布，不再被 256px 的侧栏挤爆。
 * 子模块复用 StatisticsPanel 中已导出的 Tab 组件，与经典侧边栏逻辑完全一致。
 */

import { useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import {
  BarChart3,
  Sigma,
  FlaskConical,
  TrendingUp,
  PanelTopOpen,
} from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  DescriptiveStatsTab,
  DistributionTab,
  HypothesisTab,
  RegressionTab,
} from './StatisticsPanel';
import { FigureWindow } from '@/components/figure/FigureWindow';
import { cn } from '@/lib/utils';

type StatNavId = 'descriptive' | 'distribution' | 'hypothesis' | 'regression';

const NAV_ITEMS: {
  id: StatNavId;
  icon: typeof Sigma;
  label: string;
  desc: string;
}[] = [
  { id: 'descriptive', icon: Sigma, label: '描述统计', desc: '均值 / 中位数 / 标准差 / 分位数' },
  { id: 'distribution', icon: BarChart3, label: '概率分布', desc: 'PDF / CDF / 分位数 / 随机数' },
  { id: 'hypothesis', icon: FlaskConical, label: '假设检验', desc: 't 检验 / 卡方拟合优度' },
  { id: 'regression', icon: TrendingUp, label: '回归分析', desc: '最小二乘线性回归' },
];

export function StatisticsWorkbench() {
  const [nav, setNav] = useState<StatNavId>('descriptive');
  const [popupOpen, setPopupOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const active = NAV_ITEMS.find((n) => n.id === nav) ?? NAV_ITEMS[0];
  const ActiveIcon = active.icon;

  // 切换模块时把主区滚回顶部：否则在「描述统计」里往下滚过再切到「概率分布」，
  // 新模块会继承旧的滚动位置，一进来标题和第一行参数就被截掉。
  const selectNav = (id: StatNavId) => {
    setNav(id);
    requestAnimationFrame(() => {
      const viewport = contentRef.current?.closest(
        '[data-radix-scroll-area-viewport], [data-slot="scroll-area-viewport"]',
      ) as HTMLElement | null;
      viewport?.scrollTo({ top: 0 });
    });
  };

  const figureButton = (
    <button
      type="button"
      onClick={() => setPopupOpen((v) => !v)}
      className={cn(
        'flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 h-7 text-xs transition-colors',
        popupOpen
          ? 'bg-primary/15 text-primary border-primary/30'
          : 'border-border/60 text-muted-foreground hover:text-foreground hover:bg-accent',
      )}
      title="在独立 Figure 窗口中打开（共享标题栏 / 工具栏 / 导出）"
    >
      <PanelTopOpen className="size-3.5" />
      <span className="hidden @2xl:inline">{popupOpen ? '关闭 Figure' : '独立 Figure'}</span>
    </button>
  );

  return (
    <div className="@container flex h-full w-full min-h-0 flex-col bg-background/40">
      {/* ─── 窄容器：顶部标签条（宽容器时隐藏） ─────────────── */}
      <div className="flex @4xl:hidden shrink-0 items-center gap-1 border-b border-border/60 bg-card/30 px-2 h-10 overflow-x-auto">
        <BarChart3 className="size-3.5 shrink-0 text-muted-foreground" />
        {NAV_ITEMS.map((item) => {
          const isActive = item.id === nav;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectNav(item.id)}
              className={cn(
                'shrink-0 whitespace-nowrap rounded-md px-2.5 h-7 text-xs transition-colors',
                isActive
                  ? 'bg-accent text-foreground font-medium'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              )}
            >
              {item.label}
            </button>
          );
        })}
        <span className="flex-1" />
        {figureButton}
      </div>

      <div className="flex min-h-0 flex-1">
        {/* ─── 宽容器：左侧统计模块导航 ─────────────────────── */}
        <aside className="hidden @4xl:flex w-60 shrink-0 flex-col border-r border-border/60 bg-card/30">
          <div className="shrink-0 h-10 px-3 flex items-center gap-1.5 border-b border-border/60 bg-background/40">
            <BarChart3 className="size-3.5 text-primary" />
            <span className="text-sm font-semibold tracking-tight">概率统计</span>
          </div>
          <ScrollArea className="flex-1 min-h-0">
            <ul className="p-2 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = item.id === nav;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => selectNav(item.id)}
                      className={cn(
                        'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md transition-colors text-left',
                        isActive
                          ? 'bg-primary/12 text-primary'
                          : 'hover:bg-accent/60 text-foreground/85',
                      )}
                    >
                      <span
                        className={cn(
                          'grid place-items-center size-7 rounded-md shrink-0',
                          isActive
                            ? 'bg-primary/20 text-primary border border-primary/40'
                            : 'bg-muted/50 border border-border/60 text-muted-foreground',
                        )}
                      >
                        <Icon className="size-3.5" />
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold truncate">{item.label}</div>
                        <div className="text-2xs text-muted-foreground truncate">{item.desc}</div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </ScrollArea>
        </aside>

        {/* ─── 主区域 ────────────────────────────────────────── */}
        <main className="flex-1 min-w-0 min-h-0 flex flex-col">
          {/* 宽容器：标题条（窄容器时标题就是上面的标签） */}
          <div className="hidden @4xl:flex shrink-0 h-11 px-4 items-center gap-2 border-b border-border/60 bg-background/30">
            <ActiveIcon className="size-4 text-primary" />
            <span className="whitespace-nowrap text-base font-semibold tracking-tight">{active.label}</span>
            <span className="truncate text-xs text-muted-foreground">{active.desc}</span>
            <div className="flex-1" />
            {figureButton}
          </div>

          <ScrollArea className="flex-1 min-h-0">
            {/* 这一层是内容容器：里面的 @3xl / @4xl 按「主区可用宽度」决定单列还是双列 */}
            <div ref={contentRef} className="@container min-w-0 p-3 @3xl:p-4">
              {/* 保持挂载：各统计子模块仅用 CSS 隐藏，切换时保留输入/结果，避免回到默认 */}
              <div className={cn(nav !== 'descriptive' && 'hidden')}><DescriptiveStatsTab fullscreen /></div>
              <div className={cn(nav !== 'distribution' && 'hidden')}><DistributionTab fullscreen /></div>
              <div className={cn(nav !== 'hypothesis' && 'hidden')}><HypothesisTab /></div>
              <div className={cn(nav !== 'regression' && 'hidden')}><RegressionTab /></div>
            </div>
          </ScrollArea>
        </main>
      </div>

      {/* ─── G4：独立 Figure 窗口（共享标题栏 / 工具栏 / 导出） ── */}
      <AnimatePresence>
        {popupOpen && (
          <FigureWindow
            id="statistics-figure"
            title={`${active.label} · 独立 Figure`}
            icon={<BarChart3 className="size-3 text-primary" />}
            onClose={() => setPopupOpen(false)}
            getSources={() => ({
              node: contentRef.current,
              defaultName: `omnimath-stats-${nav}`,
            })}
            initial={{ x: 60, y: 60, w: 560, h: 440 }}
          >
            <div className="@container h-full w-full overflow-auto p-3">
              {nav === 'descriptive' && <DescriptiveStatsTab fullscreen />}
              {nav === 'distribution' && <DistributionTab fullscreen />}
              {nav === 'hypothesis' && <HypothesisTab />}
              {nav === 'regression' && <RegressionTab />}
            </div>
          </FigureWindow>
        )}
      </AnimatePresence>
    </div>
  );
}