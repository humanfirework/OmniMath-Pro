'use client';

/**
 * OmniMath Pro — 设置面板
 *
 * VS Code 风格的分类设置对话框：
 *   - 左侧分类导航（外观 / 编辑器 / 布局 / 导出 / 语言 / 快捷键 / 高级 / 关于）
 *   - 右侧设置项（Switch / Select / RadioGroup / Slider / Input）
 *   - "高级"区为结构化表单（原 JSON 编辑的替代），修改即时生效并带校验
 *
 * 数据来源：
 *   - useWorkbenchStore: theme, locale, activityBar* 设置
 *   - useLayoutStore: previewPosition, previewSize
 *   - useSettingsStore: 面板开关 + 导出默认设置
 */

import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { Slider } from '@/components/ui/slider';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  RadioGroup,
  RadioGroupItem,
} from '@/components/ui/radio-group';
import {
  Palette,
  Code2,
  Layout,
  Download,
  Languages,
  Sun,
  Moon,
  PanelLeft,
  PanelRight,
  Check,
  RotateCcw,
  Keyboard,
  Info,
  RefreshCw,
  Minimize2,
  SlidersHorizontal,
  GraduationCap,
  Trash2,
  AlertTriangle,
  HardDriveDownload,
  Upload,
  Cloud,
} from 'lucide-react';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { useLayoutStore, LAYOUT_KEY } from '@/lib/store/layoutStore';
import { useSettingsStore, SETTINGS_KEY } from '@/lib/store/settingsStore';
import { useEducationStore } from '@/lib/store/educationStore';
import { STAGES, STAGE_LABEL, type QuestionStage } from '@/lib/education/content';
import {
  useShortcutsStore,
  SHORTCUTS_KEY,
  DEFAULT_SHORTCUTS,
  formatShortcut,
  type ShortcutAction,
  type ShortcutDef,
} from '@/lib/store/shortcutsStore';
import { t, useLocale } from '@/lib/i18n';
import type { TranslationDict } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { BrandMark } from '@/components/BrandMark';
import { isVersionNewer } from '@/lib/version';
import { inTauri, setMinimizeToTray as syncMinimizeToTray } from '@/lib/tauri';
import { saveTextToFile } from '@/lib/nativeExport';
import {
  applySnapshot,
  collectSnapshot,
  parseSnapshot,
  snapshotFilename,
  snapshotSize,
} from '@/lib/sync/snapshot';
import {
  chooseSyncFolder,
  getSyncFolder,
  pullFromSyncFolder,
  pushToSyncFolder,
} from '@/lib/sync/folder';
import {
  getGistToken,
  getStoredGistId,
  pullFromGist,
  pushToGist,
  setGistToken,
  testGistToken,
} from '@/lib/sync/gist';
import { applySnapshotFiles } from '@/lib/sync/files';
import { toast } from 'sonner';

type Category = 'appearance' | 'editor' | 'layout' | 'data' | 'backup' | 'export' | 'language' | 'shortcuts' | 'advanced' | 'about';

// 版本号优先取构建期注入的 NEXT_PUBLIC_APP_VERSION（与 package.json 对齐），
// 缺失时回退到 package.json 中的版本（0.2.29）。
const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? '0.2.29';
// 关于页相关链接（仓库地址取自 package.json: humanfirework/OmniMath-Pro）。
const ABOUT_LINKS: { emoji: string; label: string; labelKey?: keyof TranslationDict; url: string }[] = [
  { emoji: '📖', label: '官方文档', labelKey: 'settingsLinkDocs', url: 'https://github.com/humanfirework/OmniMath-Pro#readme' },
  { emoji: '🐛', label: '反馈问题', labelKey: 'settingsLinkIssues', url: 'https://github.com/humanfirework/OmniMath-Pro/issues' },
  { emoji: '⭐', label: 'GitHub', url: 'https://github.com/humanfirework/OmniMath-Pro' },
  { emoji: '💬', label: '讨论社区', labelKey: 'settingsLinkDiscussions', url: 'https://github.com/humanfirework/OmniMath-Pro/discussions' },
];

export function SettingsPanel() {
  useLocale();
  const open = useSettingsStore((s) => s.open);
  const setOpen = useSettingsStore((s) => s.setOpen);
  const loadSettings = useSettingsStore((s) => s.loadFromStorage);
  const cloudAutoCheck = useSettingsStore((s) => s.cloudAutoCheck);
  const setCloudAutoCheck = useSettingsStore((s) => s.setCloudAutoCheck);
  const defaultExportDpi = useSettingsStore((s) => s.defaultExportDpi);
  const setDefaultExportDpi = useSettingsStore((s) => s.setDefaultExportDpi);
  const defaultFormulaFontSize = useSettingsStore((s) => s.defaultFormulaFontSize);
  const setDefaultFormulaFontSize = useSettingsStore((s) => s.setDefaultFormulaFontSize);
  const useMathFont = useSettingsStore((s) => s.useMathFont);
  const setUseMathFont = useSettingsStore((s) => s.setUseMathFont);
  const fontPreset = useSettingsStore((s) => s.fontPreset);
  const setFontPreset = useSettingsStore((s) => s.setFontPreset);
  const editorFontSize = useSettingsStore((s) => s.editorFontSize);
  const setEditorFontSize = useSettingsStore((s) => s.setEditorFontSize);
  const plotAxisFontSize = useSettingsStore((s) => s.plotAxisFontSize);
  const setPlotAxisFontSize = useSettingsStore((s) => s.setPlotAxisFontSize);
  const resetSettings = useSettingsStore((s) => s.resetToDefaults);

  // Workbench store
  const theme = useWorkbenchStore((s) => s.theme);
  const setTheme = useWorkbenchStore((s) => s.setTheme);
  const accentTheme = useWorkbenchStore((s) => s.accentTheme);
  const setAccentTheme = useWorkbenchStore((s) => s.setAccentTheme);
  const locale = useWorkbenchStore((s) => s.locale);
  const setLocale = useWorkbenchStore((s) => s.setLocale);
  const inputMode = useWorkbenchStore((s) => s.inputMode);
  const setInputMode = useWorkbenchStore((s) => s.setInputMode);
  const activityBarPosition = useWorkbenchStore((s) => s.activityBarPosition);
  const setActivityBarPosition = useWorkbenchStore((s) => s.setActivityBarPosition);
  const activityBarLocked = useWorkbenchStore((s) => s.activityBarLocked);
  const toggleActivityBarLock = useWorkbenchStore((s) => s.toggleActivityBarLock);
  const activityBarAutoHide = useWorkbenchStore((s) => s.activityBarAutoHide);
  const setActivityBarAutoHide = useWorkbenchStore((s) => s.setActivityBarAutoHide);

  // Layout store
  const previewPosition = useLayoutStore((s) => s.previewPosition);
  const setPreviewPosition = useLayoutStore((s) => s.setPreviewPosition);
  const previewSize = useLayoutStore((s) => s.previewSize);
  const setPreviewSize = useLayoutStore((s) => s.setPreviewSize);
  const resetLayout = useLayoutStore((s) => s.resetToDefaults);

  // Shortcuts store
  const shortcuts = useShortcutsStore((s) => s.shortcuts);
  const setShortcut = useShortcutsStore((s) => s.setShortcut);
  const resetShortcuts = useShortcutsStore((s) => s.resetToDefaults);

  const [category, setCategory] = useState<Category>('appearance');
  // Reset confirmation dialog — replaces window.confirm (unavailable in Tauri 2).
  const [resetConfirm, setResetConfirm] = useState(false);
  // 学习数据：学段与一键清空
  const eduStage = useEducationStore((s) => s.stage);
  const eduOnboarded = useEducationStore((s) => s.onboarded);
  const eduSetStage = useEducationStore((s) => s.setStage);
  const eduCompleteOnboarding = useEducationStore((s) => s.completeOnboarding);
  const eduResetAll = useEducationStore((s) => s.resetAll);
  const [eduClearConfirm, setEduClearConfirm] = useState(false);
  // Update check state
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<{ available: boolean; latest?: string; notes?: string } | null>(null);
  // Minimize to tray setting (persisted in localStorage)
  const [minimizeToTray, setMinimizeToTray] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('omnimath-minimize-tray') === 'true';
  });
  // Workspace backup / restore
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [backupInfo, setBackupInfo] = useState<{ keys: number; bytes: number; at: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const backupFileRef = useRef<HTMLInputElement>(null);
  const [syncFolder, setSyncFolderState] = useState<string | null>(() => getSyncFolder());
  const [folderBusy, setFolderBusy] = useState(false);
  // GitHub Gist cloud sync (optional, token never leaves the device except to GitHub)
  const [gistTokenInput, setGistTokenInput] = useState(() => getGistToken());
  const [gistAccount, setGistAccount] = useState<string | null>(null);
  const [gistBusy, setGistBusy] = useState(false);
  const [gistId, setGistId] = useState(() => getStoredGistId());

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  // Apply font preset to <html> — changes data-font-preset attribute which
  // triggers CSS variable overrides in globals.css for the selected preset.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.setAttribute('data-font-preset', fontPreset ?? 'modern');
  }, [fontPreset]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('omnimath-minimize-tray', String(minimizeToTray));
    }
    // 同步到 Tauri 后端（系统托盘行为）。浏览器环境无副作用。
    syncMinimizeToTray(minimizeToTray);
  }, [minimizeToTray]);

  const handleReset = () => {
    setResetConfirm(true);
  };

  const handleExportBackup = async () => {
    const snap = collectSnapshot();
    const size = snapshotSize(snap);
    if (size.keys === 0) {
      toast.error('没有可导出的本地数据');
      return;
    }
    const ok = await saveTextToFile(JSON.stringify(snap, null, 2), {
      defaultName: snapshotFilename(),
      extensions: ['json'],
    });
    if (!ok) return;
    setBackupInfo({ keys: size.keys, bytes: size.bytes, at: new Date().toLocaleString() });
    toast.success(`已导出 ${size.keys} 项数据`, {
      description: '可在另一台设备用「导入备份」恢复',
    });
  };

  const handleImportBackup = async (file: File) => {
    setImporting(true);
    try {
      const snap = parseSnapshot(await file.text());
      const result = applySnapshot(snap, importMode);
      toast.success(
        importMode === 'replace'
          ? `已恢复 ${result.written} 项数据`
          : `已补全 ${result.written} 项、合并 ${result.merged} 项，保留 ${result.skipped} 项现有数据`,
        { description: '即将重新载入界面…', duration: 2200 },
      );
      setTimeout(() => {
        if (typeof window !== 'undefined') window.location.reload();
      }, 900);
    } catch (err) {
      toast.error('导入失败', { description: (err as Error).message });
    } finally {
      setImporting(false);
      if (backupFileRef.current) backupFileRef.current.value = '';
    }
  };

  const handleChooseSyncFolder = async () => {
    try {
      const folder = await chooseSyncFolder();
      if (folder) {
        setSyncFolderState(folder);
        toast.success('已选择同步文件夹');
      }
    } catch (err) {
      toast.error('无法选择文件夹', { description: (err as Error).message });
    }
  };

  const handlePushToFolder = async () => {
    setFolderBusy(true);
    try {
      const result = await pushToSyncFolder();
      setBackupInfo({
        keys: result.keys,
        bytes: result.bytes,
        at: new Date().toLocaleString(),
      });
      toast.success(`已写入 ${result.keys} 项数据`, { description: result.path });
    } catch (err) {
      toast.error('写入同步文件夹失败', { description: (err as Error).message });
    } finally {
      setFolderBusy(false);
    }
  };

  const handlePullFromFolder = async () => {
    setFolderBusy(true);
    try {
      const result = await pullFromSyncFolder(importMode);
      toast.success(
        importMode === 'replace'
          ? `已从文件夹恢复 ${result.written} 项数据`
          : `已合并 ${result.merged} 项记录、补全 ${result.written} 项，保留 ${result.skipped} 项本机数据`,
        { description: '即将重新载入界面…', duration: 2200 },
      );
      setTimeout(() => {
        if (typeof window !== 'undefined') window.location.reload();
      }, 900);
    } catch (err) {
      toast.error('读取同步文件夹失败', { description: (err as Error).message });
    } finally {
      setFolderBusy(false);
    }
  };

  /* ── GitHub Gist cloud sync ──────────────────────────────────── */

  const handleSaveGistToken = () => {
    setGistToken(gistTokenInput);
    setGistAccount(null);
    toast.success(gistTokenInput.trim() ? 'Token 已保存在本机' : '已清除 Token');
  };

  const handleVerifyGist = async () => {
    setGistBusy(true);
    try {
      setGistToken(gistTokenInput);
      const login = await testGistToken(gistTokenInput);
      setGistAccount(login);
      toast.success(`已连接 GitHub：${login}`);
    } catch (err) {
      setGistAccount(null);
      toast.error('Token 验证失败', { description: (err as Error).message });
    } finally {
      setGistBusy(false);
    }
  };

  const handlePushGist = async () => {
    setGistBusy(true);
    try {
      setGistToken(gistTokenInput);
      const result = await pushToGist(gistTokenInput);
      setGistId(result.gistId);
      toast.success('已上传到 GitHub Gist', {
        description: `Gist ${result.gistId.slice(0, 8)} · 另一台设备用同一 Token 读取`,
        duration: 3200,
      });
    } catch (err) {
      toast.error('上传失败', { description: (err as Error).message });
    } finally {
      setGistBusy(false);
    }
  };

  const handlePullGist = async () => {
    setGistBusy(true);
    try {
      setGistToken(gistTokenInput);
      const { snapshot, gistId: id } = await pullFromGist(gistTokenInput);
      const result = applySnapshot(snapshot, importMode);
      // 文件树在 IndexedDB：单独合并，随后 reload 让编辑器重新载入。
      const files = await applySnapshotFiles(snapshot);
      setGistId(id);
      const filesNote = files && (files.added > 0 || files.updated > 0)
        ? `，文件 +${files.added} / 更新 ${files.updated}`
        : '';
      toast.success(
        importMode === 'replace'
          ? `已从 Gist 恢复 ${result.written} 项数据${filesNote}`
          : `已合并 ${result.merged} 项记录、补全 ${result.written} 项，保留 ${result.skipped} 项本机数据${filesNote}`,
        { description: '即将重新载入界面…', duration: 2200 },
      );
      setTimeout(() => {
        if (typeof window !== 'undefined') window.location.reload();
      }, 900);
    } catch (err) {
      toast.error('读取失败', { description: (err as Error).message });
    } finally {
      setGistBusy(false);
    }
  };

  const confirmReset = () => {
    setResetConfirm(false);
    try {
      // 清理 localStorage 中的设置数据，确保下次启动使用默认值
      try {
        localStorage.removeItem(LAYOUT_KEY);
        localStorage.removeItem(SETTINGS_KEY);
        localStorage.removeItem(SHORTCUTS_KEY);
        localStorage.removeItem('omnimath-editor-fontpx');
        // 也清理 pipeline 持久化数据，避免损坏状态导致问题
        localStorage.removeItem('omnimath-pipeline-v1');
        // 清理 workbench 主持久化数据，确保完全重置
        localStorage.removeItem('omnimath-pro-v2');
      } catch {
        // localStorage 不可用时忽略
      }
      // 通过各 store 的 resetToDefaults action 重置（会自动 saveToStorage）。
      // 每步独立 try/catch，避免某个 store 重置失败阻塞其他 store。
      try { resetSettings(); } catch (e) { console.warn('[reset] settings:', e); }
      try { resetLayout(); } catch (e) { console.warn('[reset] layout:', e); }
      try { resetShortcuts(); } catch (e) { console.warn('[reset] shortcuts:', e); }
      // workbench store 字段（无 resetToDefaults，逐项重置）
      try {
        setTheme('dark');
        setLocale('zh-CN');
        setInputMode('simple');
        setActivityBarPosition('left');
        setActivityBarAutoHide(false);
      } catch (e) {
        console.warn('[reset] workbench:', e);
      }
      toast.success(t('commonReset'));
      // 延迟一帧后 reload，确保所有 store 写入默认值后从干净状态重启，
      // 避免内存中残留的不一致状态导致渲染崩溃。
      setTimeout(() => {
        try { window.location.reload(); } catch { /* ignore */ }
      }, 100);
    } catch (err) {
      console.error('[SettingsPanel] reset error:', err);
      toast.error('重置失败', { description: (err as Error).message });
    }
  };

  // 检查更新：仅在 Tauri 桌面环境下联网查询 GitHub Releases 最新版本；
  // Web 环境无法可靠检查更新（CORS / 无打包元数据），提示用户使用桌面应用。
  // GitHub 仓库地址取自 package.json 的 repository 字段（humanfirework/OmniMath-Pro）。
  const checkForUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateInfo(null);
    try {
      if (!inTauri()) {
        setUpdateInfo({
          available: false,
          notes: t('settingsUpdateDesktopOnly'),
        });
        return;
      }
      const response = await fetch(
        'https://api.github.com/repos/humanfirework/OmniMath-Pro/releases/latest',
      );
      if (!response.ok) throw new Error('Failed to fetch release info');
      const data = await response.json();
      const latestVersion = (data?.tag_name ?? '').replace(/^v/, '');
      const currentVersion = APP_VERSION;
      if (latestVersion && isVersionNewer(latestVersion, currentVersion)) {
        setUpdateInfo({
          available: true,
          latest: latestVersion,
          notes: `${t('settingsCurrentVersion')} v${currentVersion}`,
        });
        toast.success(`${t('settingsUpdateAvailable')} v${latestVersion}`);
      } else {
        setUpdateInfo({
          available: false,
          latest: currentVersion,
          notes: '',
        });
        toast.success(`${t('settingsCurrentVersion')} v${APP_VERSION} ${t('settingsUpToDateSuffix')}`);
      }
    } catch {
      setUpdateInfo({
        available: false,
        notes: t('settingsUpdateFailed'),
      });
      toast.error(t('settingsUpdateFailed'));
    } finally {
      setCheckingUpdate(false);
    }
  };

  // 分类标签统一走 i18n（settings* 词条），保持中英文一致。
  const categories: { id: Category; labelKey?: keyof TranslationDict; label?: string; icon: typeof Palette }[] = [
    { id: 'appearance', labelKey: 'settingsAppearance', icon: Palette },
    { id: 'editor', labelKey: 'settingsEditor', icon: Code2 },
    { id: 'layout', labelKey: 'settingsLayout', icon: Layout },
    { id: 'data', labelKey: 'settingsData', icon: GraduationCap },
    { id: 'backup', labelKey: 'settingsBackup', icon: HardDriveDownload },
    { id: 'export', labelKey: 'settingsExport', icon: Download },
    { id: 'language', labelKey: 'settingsLanguage', icon: Languages },
    { id: 'shortcuts', labelKey: 'settingsShortcuts', icon: Keyboard },
    { id: 'advanced', labelKey: 'settingsAdvanced', icon: SlidersHorizontal },
    { id: 'about', labelKey: 'settingsAbout', icon: Info },
  ];

  const activeCategory = categories.find((c) => c.id === category);
  const activeCategoryLabel = activeCategory?.labelKey
    ? t(activeCategory.labelKey)
    : activeCategory?.label;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-[min(56rem,calc(100vw-3rem))] min-h-0 sm:min-h-[560px] max-h-[88vh] p-0 gap-0 overflow-hidden flex flex-col">
        <DialogHeader className="shrink-0 px-4 py-3.5 border-b border-border/60 sm:px-6 sm:py-4">
          <DialogTitle className="flex items-center gap-2.5 text-left">
            <span className="grid size-8 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10">
              <Palette className="size-4 text-primary" />
            </span>
            <span className="min-w-0">
              <span className="block text-[15px] font-semibold leading-tight tracking-tight sm:text-base">
                {t('settingsTitle')}
              </span>
              <span className="mt-0.5 block truncate text-[10.5px] font-normal text-muted-foreground sm:text-[11px]">
                {t('settingsSubtitle')}
              </span>
            </span>
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-1 min-h-0 flex-col sm:flex-row">
          {/* 分类导航：移动端横向滚动 chips，桌面端左侧竖排 */}
          <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-border/60 bg-muted/20 px-2 py-2 scrollbar-none sm:w-52 sm:flex-col sm:gap-0.5 sm:overflow-visible sm:border-b-0 sm:border-r sm:px-2.5 sm:py-3">
            {categories.map((cat) => {
              const Icon = cat.icon;
              const isActive = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={cn(
                    'flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-[12px] font-medium transition-colors sm:w-full sm:px-3 sm:py-2.5',
                    isActive
                      ? 'bg-primary/10 text-primary shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--primary)_22%,transparent)]'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent/40',
                  )}
                >
                  <Icon className="size-3.5 shrink-0" />
                  {cat.labelKey ? t(cat.labelKey) : cat.label}
                </button>
              );
            })}
            <div className="ml-auto flex shrink-0 items-center pl-1 sm:ml-0 sm:mt-2 sm:w-full sm:border-t sm:border-border/40 sm:pt-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={handleReset}
                className="h-8 gap-2 px-2.5 text-[11px] text-muted-foreground hover:text-destructive sm:w-full sm:justify-start sm:px-3"
                title={t('settingsResetAll')}
              >
                <RotateCcw className="size-3.5 shrink-0" />
                <span className="hidden sm:inline">{t('settingsResetAll')}</span>
              </Button>
            </div>
          </div>

          {/* 右侧设置内容 */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
            <div className="mb-3.5 flex items-center gap-2 sm:mb-4">
              <span className="h-3.5 w-1 rounded-full bg-primary/70" />
              <h2 className="text-[13px] font-semibold tracking-tight">
                {activeCategoryLabel}
              </h2>
            </div>
            {category === 'appearance' && (
              <motion.div
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.15 }}
                className="space-y-5"
              >
                <SettingRow label={t('settingsTheme')}>
                  <RadioGroup
                    value={theme}
                    onValueChange={(v) => setTheme(v as 'dark' | 'light')}
                    className="flex items-center gap-3"
                  >
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <RadioGroupItem value="dark" id="theme-dark" />
                      <Moon className="size-3.5 text-muted-foreground" />
                      <span className="text-xs">{t('menuDark')}</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <RadioGroupItem value="light" id="theme-light" />
                      <Sun className="size-3.5 text-muted-foreground" />
                      <span className="text-xs">{t('menuLight')}</span>
                    </label>
                  </RadioGroup>
                </SettingRow>

                <SettingRow label={locale === 'en' ? 'Accent theme' : '视觉主题'}>
                  <div className="flex items-center gap-2">
                    {([
                      {
                        id: 'ink' as const,
                        name: locale === 'en' ? 'Ink Teal' : '墨青',
                        swatch: 'oklch(0.78 0.13 170)',
                      },
                      {
                        id: 'sakura' as const,
                        name: locale === 'en' ? 'Sakura' : '樱花',
                        swatch: 'oklch(0.82 0.14 350)',
                      },
                    ]).map((item) => {
                      const active = accentTheme === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setAccentTheme(item.id)}
                          aria-pressed={active}
                          className={cn(
                            'inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors sm:h-8',
                            active
                              ? 'border-primary/50 bg-primary/10 text-foreground'
                              : 'border-border/60 text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                          )}
                        >
                          <span
                            className="size-3 rounded-full ring-1 ring-black/10"
                            style={{ backgroundColor: item.swatch }}
                          />
                          {item.name}
                          {active && <Check className="size-3.5 text-primary" />}
                        </button>
                      );
                    })}
                  </div>
                </SettingRow>

                <SettingRow label={t('settingsFontPreset')}>
                  <Select value={fontPreset ?? 'modern'} onValueChange={(v) => setFontPreset(v as 'modern' | 'scholarly' | 'system')}>
                    <SelectTrigger className="w-40 h-9 text-xs sm:h-8">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="modern" className="text-xs">{t('fontPresetModern')} (Inter)</SelectItem>
                      <SelectItem value="scholarly" className="text-xs">{t('fontPresetScholarly')} (Space Grotesk + Newsreader)</SelectItem>
                      <SelectItem value="system" className="text-xs">{t('fontPresetSystem')}</SelectItem>
                    </SelectContent>
                  </Select>
                </SettingRow>

                <SettingRow label={t('settingsActivityBarPosition')}>
                  <RadioGroup
                    value={activityBarPosition}
                    onValueChange={(v) => setActivityBarPosition(v as 'left' | 'right')}
                    className="flex items-center gap-3"
                  >
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <RadioGroupItem value="left" id="ab-pos-left" />
                      <PanelLeft className="size-3.5 text-muted-foreground" />
                      <span className="text-xs">{t('abMoveLeft')}</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <RadioGroupItem value="right" id="ab-pos-right" />
                      <PanelRight className="size-3.5 text-muted-foreground" />
                      <span className="text-xs">{t('abMoveRight')}</span>
                    </label>
                  </RadioGroup>
                </SettingRow>

                <SettingRow label={t('settingsActivityBarLocked')}>
                  <Switch
                    checked={activityBarLocked}
                    onCheckedChange={toggleActivityBarLock}
                  />
                </SettingRow>

                <SettingRow label={t('settingsActivityBarAutoHide')}>
                  <Switch
                    checked={activityBarAutoHide}
                    onCheckedChange={(v) => setActivityBarAutoHide(v)}
                    disabled={activityBarLocked}
                  />
                </SettingRow>

                <div className="h-px bg-border/40 my-1" />

                <SettingRow label={t('settingsMinimizeToTray')} experimental>
                  <Switch
                    checked={minimizeToTray}
                    onCheckedChange={setMinimizeToTray}
                  />
                </SettingRow>
              </motion.div>
            )}

            {category === 'editor' && (
              <motion.div
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.15 }}
                className="space-y-5"
              >
                <SettingRow label={t('editorTitle') + ' ' + t('menuRun')}>
                  <Select value={inputMode} onValueChange={(v) => setInputMode(v as typeof inputMode)}>
                    <SelectTrigger className="w-40 h-9 text-xs sm:h-8">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="simple" className="text-xs">{t('editorModeSimple')}</SelectItem>
                      <SelectItem value="python" className="text-xs">{t('editorModePython')}</SelectItem>
                      <SelectItem value="matlab" className="text-xs">{t('editorModeMatlab')}</SelectItem>
                      <SelectItem value="advanced" className="text-xs">{t('editorModeAdvanced')}</SelectItem>
                    </SelectContent>
                  </Select>
                </SettingRow>

                <SettingRow label={t('settingsUseMathFont')} experimental>
                  <Switch
                    checked={useMathFont}
                    onCheckedChange={setUseMathFont}
                  />
                </SettingRow>

                <SettingRow label="编辑器字号">
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={8}
                      max={32}
                      step={1}
                      value={editorFontSize}
                      onChange={(e) => setEditorFontSize(Number(e.target.value))}
                      className="w-32 accent-primary"
                    />
                    <span className="text-xs font-mono text-muted-foreground w-12">
                      {editorFontSize}px
                    </span>
                  </div>
                </SettingRow>

                <SettingRow label="坐标轴字号">
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={8}
                      max={24}
                      step={1}
                      value={plotAxisFontSize}
                      onChange={(e) => setPlotAxisFontSize(Number(e.target.value))}
                      className="w-32 accent-primary"
                    />
                    <span className="text-xs font-mono text-muted-foreground w-12">
                      {plotAxisFontSize}px
                    </span>
                  </div>
                </SettingRow>
              </motion.div>
            )}

            {category === 'layout' && (
              <motion.div
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.15 }}
                className="space-y-5"
              >
                <SettingRow label={t('layoutSwitch')}>
                  <RadioGroup
                    value={previewPosition}
                    onValueChange={(v) => setPreviewPosition(v as 'right' | 'bottom')}
                    className="flex items-center gap-3"
                  >
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <RadioGroupItem value="right" id="pv-pos-right" />
                      <PanelRight className="size-3.5 text-muted-foreground" />
                      <span className="text-xs">{t('layoutRight')}</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <RadioGroupItem value="bottom" id="pv-pos-bottom" />
                      <Layout className="size-3.5 text-muted-foreground" />
                      <span className="text-xs">{t('layoutBottom')}</span>
                    </label>
                  </RadioGroup>
                </SettingRow>

                <SettingRow label={t('layoutSize')}>
                  <RadioGroup
                    value={previewSize}
                    onValueChange={(v) => setPreviewSize(v as 'compact' | 'large')}
                    className="flex items-center gap-3"
                  >
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <RadioGroupItem value="compact" id="pv-size-compact" />
                      <span className="text-xs">{t('layoutCompact')}</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <RadioGroupItem value="large" id="pv-size-large" />
                      <span className="text-xs">{t('layoutLarge')}</span>
                    </label>
                  </RadioGroup>
                </SettingRow>
              </motion.div>
            )}

            {category === 'data' && (
              <motion.div
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.15 }}
                className="space-y-5"
              >
                <SettingRow label="学段">
                  <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border/60 bg-background/40 p-1">
                    {STAGES.map((st) => {
                      const active = st === eduStage;
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() =>
                            eduOnboarded ? eduSetStage(st) : eduCompleteOnboarding(st)
                          }
                          className={cn(
                            'rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium transition-colors',
                            active
                              ? 'bg-primary/15 text-primary'
                              : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                          )}
                        >
                          {STAGE_LABEL[st]}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-1 w-full text-[10px] text-muted-foreground">
                    决定「每日一题」的出题范围与 AI 助教讲解深度。
                  </p>
                </SettingRow>

                <div className="rounded-2xl border border-border/60 bg-background/40 p-4">
                  <div className="flex items-center gap-2 text-[12.5px] font-semibold text-foreground/90">
                    <AlertTriangle className="size-4 text-rose-500" />
                    一键清空学习数据
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    将删除本地全部打卡、进度、成就、错题与自定义题库，且不可撤销。
                    学习数据仅保存在本机，清空后无法恢复。
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setEduClearConfirm(true)}
                    className="mt-3 h-8 gap-1.5 text-[11.5px] text-rose-600 hover:text-rose-500 hover:border-rose-500/40"
                  >
                    <Trash2 className="size-3.5" />
                    清空学习数据
                  </Button>
                </div>
              </motion.div>
            )}

            {category === 'backup' && (
              <motion.div
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.15 }}
                className="space-y-4"
              >
                <div className="rounded-lg border border-border/60 bg-muted/20 p-3.5">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <HardDriveDownload className="size-3.5 text-primary" />
                    本地快照备份
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    备份包含笔记、白板、脚本、公式、设置与个人字形库；不包含 AI 密钥。
                    在另一台设备导入即可迁移全部内容。
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button size="sm" onClick={() => void handleExportBackup()} className="gap-1.5">
                      <HardDriveDownload className="size-3.5" />
                      导出备份
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={importing}
                      onClick={() => backupFileRef.current?.click()}
                      className="gap-1.5"
                    >
                      <RefreshCw className={cn('size-3.5', importing && 'animate-spin')} />
                      导入备份
                    </Button>
                    <input
                      ref={backupFileRef}
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleImportBackup(file);
                      }}
                    />
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-muted-foreground">导入方式</span>
                    <RadioGroup
                      value={importMode}
                      onValueChange={(v) => setImportMode(v as 'merge' | 'replace')}
                      className="flex items-center gap-3"
                    >
                      <label className="flex cursor-pointer items-center gap-1.5">
                        <RadioGroupItem value="merge" id="backup-merge" />
                        <span className="text-[11px]">合并（保留本机现有）</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5">
                        <RadioGroupItem value="replace" id="backup-replace" />
                        <span className="text-[11px]">覆盖恢复</span>
                      </label>
                    </RadioGroup>
                  </div>

                  {importMode === 'replace' && (
                    <div className="mt-2 flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 p-2 text-[10.5px] text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                      覆盖恢复会先删除本机现有 OmniMath 数据（AI 密钥除外），建议先导出备份。
                    </div>
                  )}

                  {backupInfo && (
                    <p className="mt-2 text-[10.5px] text-muted-foreground">
                      上次导出：{backupInfo.at} · {backupInfo.keys} 项 ·{' '}
                      {(backupInfo.bytes / 1024).toFixed(1)} KB
                    </p>
                  )}
                </div>

                <div className="rounded-lg border border-dashed border-border/70 p-3.5">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <Cloud className="size-3.5 text-primary" />
                    同步文件夹
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    把快照写入 OneDrive / iCloud Drive / Dropbox / Syncthing 等已同步的文件夹，
                    另一台设备读取同一文件即可互通；不需要账号或服务器。
                  </p>
                  {inTauri() ? (
                    <>
                      <div
                        className="mt-2 truncate rounded-md bg-muted/40 px-2 py-1.5 font-mono text-[10.5px] text-muted-foreground"
                        title={syncFolder ?? ''}
                      >
                        {syncFolder ?? '未选择文件夹'}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleChooseSyncFolder()}
                          className="gap-1.5"
                        >
                          <HardDriveDownload className="size-3.5" />
                          选择文件夹
                        </Button>
                        <Button
                          size="sm"
                          disabled={!syncFolder || folderBusy}
                          onClick={() => void handlePushToFolder()}
                          className="gap-1.5"
                        >
                          <RefreshCw className={cn('size-3.5', folderBusy && 'animate-spin')} />
                          写入快照
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!syncFolder || folderBusy}
                          onClick={() => void handlePullFromFolder()}
                          className="gap-1.5"
                        >
                          读取并{importMode === 'replace' ? '恢复' : '合并'}
                        </Button>
                      </div>
                      <p className="mt-2 text-[10px] text-muted-foreground">
                        读取时使用上方选择的「合并 / 覆盖恢复」方式。
                      </p>
                    </>
                  ) : (
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      桌面版支持同步文件夹；网页版请使用上方的导出 / 导入。
                    </p>
                  )}
                </div>

                <div className="rounded-lg border border-dashed border-border/70 p-3.5">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <Cloud className="size-3.5 text-primary" />
                    GitHub Gist 云同步（可选）
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    用 GitHub Token 把工作区（含代码文件）上传为私有 Gist，另一台设备填同一 Token 读取即可。
                    Token 只保存在本机，不会写进备份。
                  </p>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <Input
                      type="password"
                      value={gistTokenInput}
                      onChange={(e) => setGistTokenInput(e.target.value)}
                      placeholder="ghp_...（只需 gist 权限）"
                      className="h-8 flex-1 font-mono text-[11px]"
                      autoComplete="off"
                    />
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={handleSaveGistToken} className="gap-1.5">
                        保存
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!gistTokenInput.trim() || gistBusy}
                        onClick={() => void handleVerifyGist()}
                      >
                        验证
                      </Button>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      disabled={!gistTokenInput.trim() || gistBusy}
                      onClick={() => void handlePushGist()}
                      className="gap-1.5"
                    >
                      <Upload className={cn('size-3.5', gistBusy && 'animate-pulse')} />
                      上传到 Gist
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!gistTokenInput.trim() || gistBusy}
                      onClick={() => void handlePullGist()}
                    >
                      读取并{importMode === 'replace' ? '恢复' : '合并'}
                    </Button>
                  </div>
                  <p className="mt-2 text-[10px] text-muted-foreground">
                    {gistAccount
                      ? `已连接：${gistAccount}`
                      : gistId
                        ? `上次 Gist：${gistId.slice(0, 8)}`
                        : '尚未上传备份'}
                    {' · '}读取时使用上方「合并 / 覆盖恢复」方式。
                  </p>
                  <div className="mt-3 flex items-start justify-between gap-3 border-t border-border/50 pt-3">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-foreground/85">
                        启动时检查云端更新
                      </div>
                      <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">
                        有较新备份时提示合并，不会自动覆盖本机；需要先保存 Token。
                      </p>
                    </div>
                    <Switch
                      checked={cloudAutoCheck}
                      onCheckedChange={setCloudAutoCheck}
                      aria-label="启动时检查云端更新"
                    />
                  </div>
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    在 github.com/settings/tokens 创建 Token，只需勾选 gist 权限。
                  </p>
                </div>
              </motion.div>
            )}

            {category === 'export' && (
              <motion.div
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.15 }}
                className="space-y-5"
              >
                <SettingRow label={t('settingsDefaultExportDpi')}>
                  <Select
                    value={String(defaultExportDpi)}
                    onValueChange={(v) => setDefaultExportDpi(Number(v) as 1 | 2 | 4)}
                  >
                    <SelectTrigger className="w-32 h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1" className="text-xs">1× 标准</SelectItem>
                      <SelectItem value="2" className="text-xs">2× 高清</SelectItem>
                      <SelectItem value="4" className="text-xs">4× 超清</SelectItem>
                    </SelectContent>
                  </Select>
                </SettingRow>

                <SettingRow label={t('settingsFormulaFontSize')}>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={16}
                      max={56}
                      step={2}
                      value={defaultFormulaFontSize}
                      onChange={(e) => setDefaultFormulaFontSize(Number(e.target.value))}
                      className="w-32 accent-primary"
                    />
                    <span className="text-xs font-mono text-muted-foreground w-12">
                      {defaultFormulaFontSize}px
                    </span>
                  </div>
                </SettingRow>
              </motion.div>
            )}

            {category === 'language' && (
              <motion.div
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.15 }}
                className="space-y-5"
              >
                <SettingRow label={t('languageLabel')}>
                  <RadioGroup
                    value={locale}
                    onValueChange={(v) => setLocale(v as 'zh-CN' | 'en')}
                    className="flex items-center gap-3"
                  >
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <RadioGroupItem value="zh-CN" id="locale-zh" />
                      <span className="text-xs">{t('languageZh')}</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <RadioGroupItem value="en" id="locale-en" />
                      <span className="text-xs">{t('languageEn')}</span>
                    </label>
                  </RadioGroup>
                </SettingRow>
              </motion.div>
            )}

            {category === 'shortcuts' && (
              <motion.div
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.15 }}
                className="space-y-3"
              >
                <div className="rounded-md border border-border/60 bg-muted/30 p-2.5 text-[11px] text-muted-foreground">
                  点击"重新绑定"后按下新的快捷键组合即可修改。Esc 取消绑定。
                </div>
                <ShortcutsList
                  shortcuts={shortcuts}
                  onSet={setShortcut}
                  onResetOne={(action) => setShortcut(action, DEFAULT_SHORTCUTS[action])}
                  onResetAll={resetShortcuts}
                />
              </motion.div>
            )}

            {category === 'advanced' && (
              <motion.div
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.15 }}
                className="space-y-5"
              >
                <AdvancedSettings />
              </motion.div>
            )}

            {category === 'about' && (
              <motion.div
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.15 }}
                className="space-y-5"
              >
                {/* Version info */}
                <div className="rounded-lg border border-border/60 bg-muted/20 p-4 text-center">
                  <div className="flex items-center justify-center gap-2 mb-2">
                    <BrandMark variant="solid" className="size-12" title="OmniMath Pro" />
                  </div>
                  <h3 className="text-base font-semibold">OmniMath Pro</h3>
                  <p className="text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1.5">
                    {t('settingsVersionLabel')} {APP_VERSION}
                    <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-[1px] text-[9px] font-semibold tracking-wide text-amber-600 dark:text-amber-400">
                      Beta
                    </span>
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-2">{t('settingsTagline')}</p>
                </div>

                <SettingRow label={locale === 'en' ? 'Launch animation' : '启动动画'}>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                    onClick={() => {
                      setOpen(false);
                      window.setTimeout(() => {
                        window.dispatchEvent(new Event('omnimath:play-splash'));
                      }, 120);
                    }}
                  >
                    <RefreshCw className="size-3.5" />
                    {locale === 'en' ? 'Replay' : '重新播放'}
                  </Button>
                </SettingRow>

                <SettingRow label={locale === 'en' ? 'New user guide' : '新手引导'}>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                    onClick={() => {
                      setOpen(false);
                      window.setTimeout(() => {
                        window.dispatchEvent(new Event('omnimath:play-onboarding'));
                      }, 120);
                    }}
                  >
                    <GraduationCap className="size-3.5" />
                    {locale === 'en' ? 'Replay' : '重新查看'}
                  </Button>
                </SettingRow>

                {/* Update check */}
                <SettingRow label={t('settingsCheckUpdate')}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={checkForUpdates}
                    disabled={checkingUpdate}
                    className="gap-2 h-8 text-xs"
                  >
                    <RefreshCw className={cn('size-3.5', checkingUpdate && 'animate-spin')} />
                    {checkingUpdate ? t('settingsChecking') : t('settingsCheckUpdate')}
                  </Button>
                </SettingRow>

                {/* Update result */}
                <AnimatePresence>
                  {updateInfo && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className={cn(
                        'rounded-lg border p-3 text-xs',
                        updateInfo.available
                          ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                          : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
                      )}
                    >
                      <div className="font-medium">
                        {updateInfo.available
                          ? `${t('settingsUpdateAvailable')} v${updateInfo.latest}`
                          : `${t('settingsCurrentVersion')} v${APP_VERSION} ${t('settingsUpToDateSuffix')}`}
                      </div>
                      {updateInfo.notes && (
                        <div className="mt-1 text-[11px] opacity-80">{updateInfo.notes}</div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Links */}
                <div className="space-y-2">
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{t('settingsLinks')}</div>
                  <div className="grid grid-cols-2 gap-2">
                    {ABOUT_LINKS.map((link) => (
                      <button
                        key={link.label}
                        type="button"
                        onClick={() => window.open(link.url, '_blank', 'noopener,noreferrer')}
                        className="rounded-md border border-border/60 px-3 py-2 text-xs text-left hover:bg-accent/40 transition-colors"
                      >
                        {link.emoji} {link.labelKey ? t(link.labelKey) : link.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="text-[10px] text-muted-foreground text-center pt-2">
                  © 2025 OmniMath. Built with Tauri + React.
                </div>
              </motion.div>
            )}
          </div>
        </div>

        {/* 底栏：说明自动保存并提供明确的关闭动作，
            也避免短分类（如外观）下方留下大块空白。 */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border/60 bg-background/60 px-4 py-2.5 sm:px-5 sm:py-3">
          <span className="flex min-w-0 items-center gap-1.5 text-[10.5px] text-muted-foreground">
            <span className="grid size-4 shrink-0 place-items-center rounded-full bg-emerald-500/10">
              <Check className="size-2.5 text-emerald-500" />
            </span>
            <span className="truncate">{t('settingsAutosaveLocal')}</span>
          </span>
          <Button
            variant="outline"
            size="sm"
            className="h-8 shrink-0 px-3.5 text-[11.5px]"
            onClick={() => setOpen(false)}
          >
            {t('commonClose')}
          </Button>
        </div>
      </DialogContent>

      {/* Reset confirmation dialog — replaces window.confirm (unavailable in Tauri 2) */}
      <Dialog open={resetConfirm} onOpenChange={setResetConfirm}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-[13px]">{t('settingsResetAll')}</DialogTitle>
          </DialogHeader>
          <p className="text-[11.5px] text-muted-foreground">
            {t('settingsResetConfirm')}
          </p>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setResetConfirm(false)}>
              {t('commonCancel')}
            </Button>
            <Button variant="destructive" size="sm" onClick={confirmReset}>
              {t('commonReset')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 清空学习数据 · 二次确认（应用内对话框，兼容桌面 WebView） */}
      <Dialog open={eduClearConfirm} onOpenChange={setEduClearConfirm}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[13px]">
              <AlertTriangle className="size-4 text-rose-500" />
              清空全部学习数据？
            </DialogTitle>
          </DialogHeader>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            将删除本地全部打卡、进度、成就、错题与自定义题库，且不可撤销。确定要清空吗？
          </p>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setEduClearConfirm(false)}>
              {t('commonCancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                eduResetAll();
                setEduClearConfirm(false);
                toast.success('学习数据已清空');
              }}
            >
              <Trash2 className="size-3.5" />
              确认清空
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}

/** "实验性"徽章：标记尚未接入实际逻辑、仅做占位/未来扩展的设置项。 */
function ExperimentalBadge() {
  return (
    <span className="text-[9px] px-1 py-0.5 rounded bg-amber-500/20 text-amber-600 dark:text-amber-400">
      {t('settingsExperimental')}
    </span>
  );
}

/** 设置行：左侧标签 + 右侧控件 */
function SettingRow({
  label,
  experimental,
  children,
}: {
  label: string;
  experimental?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="flex min-w-0 items-center gap-1.5">
        <Label className="text-[12.5px] font-normal text-foreground/90">{label}</Label>
        {experimental && <ExperimentalBadge />}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/** 快捷键动作的中文标签映射 */
const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  run: '执行计算',
  toggleSidebar: '切换侧边栏',
  focusMode: '专注模式',
  openSettings: '打开设置',
  openPalette: '命令面板',
  clearEditor: '清空编辑器',
  togglePreview: '切换预览',
  zoomIn: '放大',
  zoomOut: '缩小',
  resetView: '重置视图',
};

/** 快捷键列表 + 自定义 UI */
function ShortcutsList({
  shortcuts,
  onSet,
  onResetOne,
  onResetAll,
}: {
  shortcuts: Record<ShortcutAction, ShortcutDef>;
  onSet: (action: ShortcutAction, def: ShortcutDef) => void;
  onResetOne: (action: ShortcutAction) => void;
  onResetAll: () => void;
}) {
  const [listeningAction, setListeningAction] = useState<ShortcutAction | null>(null);

  useEffect(() => {
    if (!listeningAction) return;
    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setListeningAction(null);
        return;
      }
      // 忽略纯修饰键按下
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      const mods: string[] = [];
      if (e.ctrlKey || e.metaKey) mods.push('ctrl');
      if (e.shiftKey) mods.push('shift');
      if (e.altKey) mods.push('alt');
      onSet(listeningAction, { mod: mods.join('+'), key: e.key });
      setListeningAction(null);
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [listeningAction, onSet]);

  const actions = Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[];

  return (
    <div className="space-y-1">
      {actions.map((action) => {
        const def = shortcuts[action];
        const isListening = listeningAction === action;
        const isModified = def.mod !== DEFAULT_SHORTCUTS[action].mod ||
          def.key !== DEFAULT_SHORTCUTS[action].key;
        return (
          <div
            key={action}
            className="flex items-center justify-between gap-3 rounded-md border border-border/40 bg-background/40 px-2.5 py-1.5"
          >
            <div className="flex items-center gap-2">
              <span className="text-xs text-foreground/85">{SHORTCUT_LABELS[action]}</span>
              {isModified && (
                <span className="text-[9px] text-amber-500/80" title="已自定义">●</span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <kbd
                className={cn(
                  'inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono text-[10px]',
                  isListening
                    ? 'border-primary bg-primary/10 text-primary animate-pulse'
                    : 'border-border/60 bg-muted/40 text-foreground/70',
                )}
              >
                {isListening ? '按下快捷键…' : formatShortcut(def)}
              </kbd>
              <button
                type="button"
                onClick={() => setListeningAction(isListening ? null : action)}
                className="rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:bg-accent/40 transition-colors"
              >
                {isListening ? '取消' : '重新绑定'}
              </button>
              {isModified && (
                <button
                  type="button"
                  onClick={() => onResetOne(action)}
                  className="rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:bg-accent/40 transition-colors"
                  title="恢复默认"
                >
                  恢复
                </button>
              )}
            </div>
          </div>
        );
      })}
      <div className="pt-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={onResetAll}
          className="text-[10px] text-muted-foreground hover:text-foreground"
        >
          <RotateCcw className="mr-1 size-3" />
          恢复全部默认快捷键
        </Button>
      </div>
    </div>
  );
}

/** 高级设置行：上排 标签+控件，下排 说明文字，非法输入时红字提示 */
function AdvRow({
  label,
  desc,
  error,
  experimental,
  children,
}: {
  label: string;
  desc: string;
  error?: string;
  experimental?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-1.5">
          <Label className="text-xs text-foreground/85 font-normal">{label}</Label>
          {experimental && <ExperimentalBadge />}
        </div>
        {children}
      </div>
      <p className="text-[11px] text-muted-foreground leading-relaxed">{desc}</p>
      {error && <p className="text-[11px] text-destructive">{error}</p>}
    </div>
  );
}

/** 校验数值输入：返回错误文案，合法时返回 null */
function validateNumberInput(raw: string, min: number, max: number): string | null {
  if (raw.trim() === '') return '请输入数值';
  const n = Number(raw);
  if (!Number.isFinite(n)) return '请输入有效数字';
  if (!Number.isInteger(n)) return '请输入整数';
  if (n < min || n > max) return `取值范围为 ${min} – ${max}`;
  return null;
}

/**
 * 高级设置（结构化表单，替代原 JSON 文本编辑）：
 *   - 修改即时写入 settingsStore 并自动持久化，无需保存按钮
 *   - 数值/字符串输入非法时就地红字提示且不写入 store，失焦后回退为 store 中的合法值
 *   - 顶部"恢复默认"仅重置高级区，不影响其他分类
 */
function AdvancedSettings() {
  const plotSamples = useSettingsStore((s) => s.advancedPlotSamples);
  const setPlotSamples = useSettingsStore((s) => s.setAdvancedPlotSamples);
  const plot3dResolution = useSettingsStore((s) => s.advancedPlot3dResolution);
  const setPlot3dResolution = useSettingsStore((s) => s.setAdvancedPlot3dResolution);
  const resultPrecision = useSettingsStore((s) => s.advancedResultPrecision);
  const setResultPrecision = useSettingsStore((s) => s.setAdvancedResultPrecision);
  const historyLimit = useSettingsStore((s) => s.advancedHistoryLimit);
  const setHistoryLimit = useSettingsStore((s) => s.setAdvancedHistoryLimit);
  const angleUnit = useSettingsStore((s) => s.advancedAngleUnit);
  const setAngleUnit = useSettingsStore((s) => s.setAdvancedAngleUnit);
  const showSteps = useSettingsStore((s) => s.advancedShowSteps);
  const setShowSteps = useSettingsStore((s) => s.setAdvancedShowSteps);
  const animations = useSettingsStore((s) => s.advancedAnimations);
  const setAnimations = useSettingsStore((s) => s.setAdvancedAnimations);
  const exportPrefix = useSettingsStore((s) => s.advancedExportPrefix);
  const setExportPrefix = useSettingsStore((s) => s.setAdvancedExportPrefix);
  const resetAdvanced = useSettingsStore((s) => s.resetAdvanced);

  // 文本类控件的草稿值与校验错误（滑块/开关/下拉不会产生非法值，无需草稿）
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  /** 数值输入：更新草稿 → 校验 → 合法则立即写入 store，非法则仅提示 */
  const handleNumber = (
    key: string,
    raw: string,
    min: number,
    max: number,
    apply: (n: number) => void,
  ) => {
    setDrafts((d) => ({ ...d, [key]: raw }));
    const err = validateNumberInput(raw, min, max);
    setErrors((e) => ({ ...e, [key]: err ?? '' }));
    if (!err) apply(Number(raw));
  };

  /** 文件名前缀输入：非空、≤40 字符、仅限字母/数字/连字符/下划线 */
  const handlePrefix = (raw: string) => {
    setDrafts((d) => ({ ...d, exportPrefix: raw }));
    let err = '';
    if (raw.trim() === '') err = '前缀不能为空';
    else if (raw.length > 40) err = '最长 40 个字符';
    else if (!/^[\w-]+$/.test(raw)) err = '仅限字母、数字、连字符与下划线';
    setErrors((e) => ({ ...e, exportPrefix: err }));
    if (!err) setExportPrefix(raw);
  };

  /** 失焦丢弃未生效的草稿与错误提示，回显 store 中的合法值 */
  const handleBlur = (key: string) => {
    setDrafts((d) => {
      const next = { ...d };
      delete next[key];
      return next;
    });
    setErrors((e) => {
      const next = { ...e };
      delete next[key];
      return next;
    });
  };

  /** 仅重置高级区，并清空本地草稿/错误状态 */
  const handleResetAdvanced = () => {
    resetAdvanced();
    setDrafts({});
    setErrors({});
    toast.success('高级设置已恢复默认');
  };

  return (
    <>
      {/* 分区说明 + 仅重置高级区的按钮 */}
      <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/30 px-2.5 py-2">
        <p className="text-[11px] text-muted-foreground">
          修改即时生效并自动保存，无需手写 JSON。
        </p>
        <Button
          variant="ghost"
          size="sm"
          onClick={handleResetAdvanced}
          className="shrink-0 gap-1.5 text-[11px] text-muted-foreground hover:text-destructive"
        >
          <RotateCcw className="size-3" />
          恢复默认
        </Button>
      </div>

      {/* 数值·有明确范围 → 滑块（滑块本身不会产生非法值） */}
      <AdvRow
        label="2D 曲线采样点数"
        desc="采样越密曲线越平滑，但计算量越大；拖动参数滑块时会临时降采样以保证流畅。"
      >
        <div className="flex items-center gap-2">
          <Slider
            value={[plotSamples]}
            min={100}
            max={2000}
            step={50}
            onValueChange={(v) => setPlotSamples(v[0])}
            className="w-32"
          />
          <span className="text-xs font-mono text-muted-foreground w-12 text-right">
            {plotSamples}
          </span>
        </div>
      </AdvRow>

      <AdvRow
        label="3D 曲面网格分辨率"
        desc="每根坐标轴的网格数量，顶点数为分辨率的平方；过高会影响 3D 视图流畅度。"
      >
        <div className="flex items-center gap-2">
          <Slider
            value={[plot3dResolution]}
            min={10}
            max={200}
            step={5}
            onValueChange={(v) => setPlot3dResolution(v[0])}
            className="w-32"
          />
          <span className="text-xs font-mono text-muted-foreground w-12 text-right">
            {plot3dResolution}
          </span>
        </div>
      </AdvRow>

      {/* 数值·需键入 → Input(type=number)，带范围校验 */}
      <AdvRow
        label="结果有效数字位数"
        desc="数值结果保留的有效数字位数，位数越多越精确。"
        error={errors.resultPrecision}
      >
        <Input
          type="number"
          min={2}
          max={15}
          step={1}
          value={drafts.resultPrecision ?? String(resultPrecision)}
          onChange={(e) => handleNumber('resultPrecision', e.target.value, 2, 15, setResultPrecision)}
          onBlur={() => handleBlur('resultPrecision')}
          className={cn('w-24 h-8 text-xs', errors.resultPrecision && 'border-destructive')}
        />
      </AdvRow>

      <AdvRow
        label="历史记录条数上限"
        desc="计算历史最多保留的条数，超出后最早的记录会被移除。"
        error={errors.historyLimit}
      >
        <Input
          type="number"
          min={10}
          max={500}
          step={10}
          value={drafts.historyLimit ?? String(historyLimit)}
          onChange={(e) => handleNumber('historyLimit', e.target.value, 10, 500, setHistoryLimit)}
          onBlur={() => handleBlur('historyLimit')}
          className={cn('w-24 h-8 text-xs', errors.historyLimit && 'border-destructive')}
        />
      </AdvRow>

      {/* 枚举 → 下拉选择 */}
      <AdvRow
        label="三角函数角度单位"
        desc="sin/cos/tan 等三角函数求值时使用的角度单位。"
        experimental
      >
        <Select value={angleUnit} onValueChange={(v) => setAngleUnit(v as 'rad' | 'deg')}>
          <SelectTrigger className="w-32 h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="rad" className="text-xs">弧度 rad</SelectItem>
            <SelectItem value="deg" className="text-xs">角度 deg</SelectItem>
          </SelectContent>
        </Select>
      </AdvRow>

      {/* 布尔 → 开关 */}
      <AdvRow
        label="默认展开分步求解"
        desc="方程、求导、积分等求解结果默认展示完整分步过程。"
      >
        <Switch checked={showSteps} onCheckedChange={setShowSteps} />
      </AdvRow>

      <AdvRow
        label="启用界面过渡动画"
        desc="面板与视图切换时的过渡动效；关闭可减少动态效果、提升低端设备流畅度。"
        experimental
      >
        <Switch checked={animations} onCheckedChange={setAnimations} />
      </AdvRow>

      {/* 字符串 → 文本输入，带格式校验 */}
      <AdvRow
        label="导出文件名前缀"
        desc="导出图片/文件时的默认文件名前缀，如 omnimath-1717000000000.png。"
        error={errors.exportPrefix}
        experimental
      >
        <Input
          type="text"
          value={drafts.exportPrefix ?? exportPrefix}
          onChange={(e) => handlePrefix(e.target.value)}
          onBlur={() => handleBlur('exportPrefix')}
          maxLength={40}
          className={cn('w-40 h-8 text-xs', errors.exportPrefix && 'border-destructive')}
        />
      </AdvRow>
    </>
  );
}
