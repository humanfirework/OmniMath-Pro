'use client';

/**
 * OmniMath Pro — 应用启动序列（两个工作台共用）
 *
 * 恢复持久化状态、同步主题类与语言、把高级设置灌进纯库、装上持久化
 * 失败的报警。经典工作台与新工作台都必须做同一套事，所以收成一个 hook：
 * 谁挂载谁就具备完整的应用上下文，不会出现「新壳忘了同步主题」这类漂移。
 *
 * 与界面布局相关的启动（Tauri 窗口尺寸监听、全局快捷键）不在这里 ——
 * 那是各工作台自己的事。
 */

import { useEffect } from 'react';
import { toast } from 'sonner';
import { installPersistenceGuards, setPersistenceFailureHandler } from '@/lib/store/persistence';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { useFileSystemStore } from '@/lib/store/fileSystemStore';
import { useLayoutStore } from '@/lib/store/layoutStore';
import { useSettingsStore } from '@/lib/store/settingsStore';
import { useShortcutsStore } from '@/lib/store/shortcutsStore';
import { setDefaultSampleCount } from '@/lib/plots/plot2d';
import { setDefault3DResolution } from '@/lib/plots/plot3d';
import { setResultPrecision } from '@/lib/engine/latex';
import { setLocale as setI18nLocale, getLocale, useLocale } from '@/lib/i18n';

export function useWorkbenchBoot() {
  useLocale();

  const loadWorkbench = useWorkbenchStore((s) => s.loadFromStorage);
  const theme = useWorkbenchStore((s) => s.theme);
  const locale = useWorkbenchStore((s) => s.locale);
  const loadLayout = useLayoutStore((s) => s.loadFromStorage);
  const loadShortcuts = useShortcutsStore((s) => s.loadFromStorage);
  const loadSettings = useSettingsStore((s) => s.loadFromStorage);
  const advancedPlotSamples = useSettingsStore((s) => s.advancedPlotSamples);
  const advancedPlot3dResolution = useSettingsStore((s) => s.advancedPlot3dResolution);
  const advancedResultPrecision = useSettingsStore((s) => s.advancedResultPrecision);
  const fsLoaded = useFileSystemStore((s) => s.loaded);
  const loadFs = useFileSystemStore((s) => s.loadFromStorage);

  // Mount: 恢复持久化状态（一次）+ 装上全局错误守卫。
  useEffect(() => {
    loadWorkbench();
    loadLayout();
    loadShortcuts();
    // 设置此前只在打开设置面板时才恢复，于是采样点 / 3D 分辨率 / 精度
    // 要等用户点开过一次设置才生效。启动时恢复一次，行为才与设置一致。
    loadSettings();
    if (!fsLoaded) void loadFs();

    const onUnhandledRejection = (e: PromiseRejectionEvent) => {
      if (typeof console !== 'undefined') {
        console.warn('[OmniMath] unhandled rejection:', e.reason);
      }
      e.preventDefault();
    };
    const onError = (e: ErrorEvent) => {
      if (typeof console !== 'undefined') {
        console.warn('[OmniMath] window error:', e.error ?? e.message);
      }
    };
    // WebView2（和部分浏览器）在拖拽 HTML 元素时，若 drop 落在非明确放置
    // 目标上，会把 dataTransfer 当作 URL 导航当前页面。这里在 window 上
    // 拦截，阻止默认导航；React 合成事件（文件树自己的处理）不受影响。
    const onWindowDragOver = (e: DragEvent) => {
      e.preventDefault();
    };
    const onWindowDrop = (e: DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    window.addEventListener('error', onError);
    window.addEventListener('dragover', onWindowDragOver);
    window.addEventListener('drop', onWindowDrop);
    return () => {
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
      window.removeEventListener('error', onError);
      window.removeEventListener('dragover', onWindowDragOver);
      window.removeEventListener('drop', onWindowDrop);
    };
  }, [loadWorkbench, loadLayout, loadShortcuts, loadSettings, fsLoaded, loadFs]);

  // 语言：store 是真源，i18n 字典跟着它切。
  useEffect(() => {
    if (getLocale() !== locale) setI18nLocale(locale);
  }, [locale]);

  /**
   * 持久化失败必须说出口。一旦 localStorage 满了，之后每次自动保存都
   * 静默失败，用户要到「下次打开发现工作没了」才知道。
   */
  useEffect(() => {
    setPersistenceFailureHandler(({ key, bytes, reason, detail }) => {
      toast.error(
        reason === 'quota'
          ? `本地存储空间已满（本次需写入约 ${(bytes / 1048576).toFixed(1)} MB），自动保存已停止。${detail ?? '请清理运行历史或图像曲线后再继续。'}`
          : `自动保存失败（${key}），当前改动可能未落盘。${detail ?? ''}`,
        { id: 'persistence-failure', duration: 0 },
      );
    });
    installPersistenceGuards();
    return () => setPersistenceFailureHandler(null);
  }, []);

  // 主题类挂到 <html>。
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (theme === 'dark') document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  }, [theme]);

  // 高级设置 → 纯库的模块级默认值（plot2d / plot3d / latex 没有 React 上下文）。
  useEffect(() => {
    setDefaultSampleCount(advancedPlotSamples);
  }, [advancedPlotSamples]);
  useEffect(() => {
    setDefault3DResolution(advancedPlot3dResolution);
  }, [advancedPlot3dResolution]);
  useEffect(() => {
    setResultPrecision(advancedResultPrecision);
  }, [advancedResultPrecision]);
}
