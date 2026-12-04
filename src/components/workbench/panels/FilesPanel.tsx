'use client';

/**
 * OmniMath Pro — Files Panel (VSCode-style file explorer)
 *
 * Renders a virtual file tree backed by `useFileSystemStore`. Supports:
 *   - Create / rename / delete files and folders
 *   - Click a file to load it into the editor
 *   - Right-click context menu (rename / delete / move to root)
 *   - Active file highlighting
 *   - Empty state with quick-create buttons
 *
 * The tree is rendered recursively. Folders can be expanded/collapsed.
 * Sorting: folders first, then files, alphabetical within each group.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  FileCode2,
  Folder,
  FolderOpen,
  FolderPlus,
  FilePlus,
  HardDrive,
  Trash2,
  Pencil,
  RefreshCw,
  ChevronRight,
  ChevronDown,
  CornerDownRight,
} from 'lucide-react';
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from '@/components/ui/context-menu';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useFileSystemStore, type FileNode } from '@/lib/store/fileSystemStore';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { useLocale, type Locale } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import type { InputMode } from '@/lib/engine/types';

/* ------------------------------------------------------------------ */
/*  Drag & drop state                                                 */
/* ------------------------------------------------------------------ */
/**
 * Module-level tracker of the node id currently being dragged. HTML5
 * drag dataTransfer is not reliably readable on every drop target in
 * every browser (and can be cleared by nested re-renders), so we keep a
 * plain module variable as the source of truth. It is written on
 * dragstart and cleared on dragend.
 */
let dragNodeId: string | null = null;
let dragOverRootRef = false;

/* ------------------------------------------------------------------ */
/*  Name dialog state — replaces window.prompt (unavailable in Tauri) */
/* ------------------------------------------------------------------ */

interface NameDialogState {
  type: 'file' | 'folder';
  name: string;
  parentId: string | null;
}

interface FilesCopy {
  loading: string;
  newFile: string;
  newFolder: string;
  refresh: string;
  noFiles: string;
  noFilesHint: string;
  newFileCta: string;
  dropToRoot: string;
  rename: string;
  moveToRoot: string;
  delete: string;
  newFileTitle: string;
  newFolderTitle: string;
  fileNamePlaceholder: string;
  folderNamePlaceholder: string;
  defaultFileName: string;
  defaultFolderName: string;
  cancel: string;
  create: string;
  deleteTitle: string;
  deleteFolderConfirm: (name: string) => string;
  deleteFileConfirm: (name: string) => string;
  createdFile: (name: string) => string;
  createdFolder: (name: string) => string;
  createFailed: string;
  moved: string;
  moveFailed: string;
  renamed: string;
  renameFailed: string;
  deleted: string;
  deleteFailed: string;
  movedToRoot: string;
  localHint: string;
}

const FILES_COPY: Record<Locale, FilesCopy> = {
  'zh-CN': {
    loading: '加载中…',
    newFile: '新建文件',
    newFolder: '新建文件夹',
    refresh: '刷新',
    noFiles: '暂无文件',
    noFilesHint: '新建文件或文件夹，开始整理你的脚本',
    newFileCta: '新建文件',
    dropToRoot: '移动到根目录',
    rename: '重命名',
    moveToRoot: '移动到根目录',
    delete: '删除',
    newFileTitle: '新建文件',
    newFolderTitle: '新建文件夹',
    fileNamePlaceholder: '文件名.omni',
    folderNamePlaceholder: '文件夹名',
    defaultFileName: '新文件.omni',
    defaultFolderName: '新文件夹',
    cancel: '取消',
    create: '创建',
    deleteTitle: '确认删除',
    deleteFolderConfirm: (name) => `确定删除文件夹 "${name}" 及其所有内容？`,
    deleteFileConfirm: (name) => `确定删除文件 "${name}"？`,
    createdFile: (name) => `已创建 ${name}`,
    createdFolder: (name) => `已创建文件夹 ${name}`,
    createFailed: '创建失败',
    moved: '已移动',
    moveFailed: '移动失败',
    renamed: '已重命名',
    renameFailed: '重命名失败',
    deleted: '已删除',
    deleteFailed: '删除失败',
    movedToRoot: '已移动到根目录',
    localHint: '文件保存在本机',
  },
  en: {
    loading: 'Loading…',
    newFile: 'New file',
    newFolder: 'New folder',
    refresh: 'Refresh',
    noFiles: 'No files yet',
    noFilesHint: 'Create a file or folder to organise your scripts',
    newFileCta: 'New file',
    dropToRoot: 'Move to root',
    rename: 'Rename',
    moveToRoot: 'Move to root',
    delete: 'Delete',
    newFileTitle: 'New file',
    newFolderTitle: 'New folder',
    fileNamePlaceholder: 'name.omni',
    folderNamePlaceholder: 'Folder name',
    defaultFileName: 'untitled.omni',
    defaultFolderName: 'New folder',
    cancel: 'Cancel',
    create: 'Create',
    deleteTitle: 'Confirm delete',
    deleteFolderConfirm: (name) => `Delete folder "${name}" and everything inside?`,
    deleteFileConfirm: (name) => `Delete file "${name}"?`,
    createdFile: (name) => `Created ${name}`,
    createdFolder: (name) => `Created folder ${name}`,
    createFailed: 'Create failed',
    moved: 'Moved',
    moveFailed: 'Move failed',
    renamed: 'Renamed',
    renameFailed: 'Rename failed',
    deleted: 'Deleted',
    deleteFailed: 'Delete failed',
    movedToRoot: 'Moved to root',
    localHint: 'Files are stored locally',
  },
};

/**
 * Flush the debounced editor auto-save for the currently-open file.
 * The EditorPanel saves edits with a 500ms debounce; switching or
 * replacing the active file within that window would otherwise drop the
 * last keystrokes. `exceptId` skips the flush when the target file is
 * the one already open.
 */
function flushActiveFileEdits(exceptId?: string) {
  const fs = useFileSystemStore.getState();
  const prevId = fs.activeFileId;
  if (prevId && prevId !== exceptId && fs.nodes[prevId]?.type === 'file') {
    fs.updateFileContent(prevId, useWorkbenchStore.getState().editorContent);
  }
}

export function FilesPanel() {
  const locale = useLocale();
  const copy = FILES_COPY[locale] ?? FILES_COPY['zh-CN'];
  const nodes = useFileSystemStore((s) => s.nodes);
  const loaded = useFileSystemStore((s) => s.loaded);
  const loadFromStorage = useFileSystemStore((s) => s.loadFromStorage);
  const createFile = useFileSystemStore((s) => s.createFile);
  const createFolder = useFileSystemStore((s) => s.createFolder);
  const moveNode = useFileSystemStore((s) => s.moveNode);

  // 拖拽到根目录
  const [rootDragOver, setRootDragOver] = useState(false);
  // 仅在拖动文件树节点时显示「移动到根目录」放置区，
  // 平时不占位置、不制造一块常驻的虚线框。
  const [treeDragging, setTreeDragging] = useState(false);
  const handleRootDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    dragOverRootRef = true;
    setRootDragOver(true);
  }, []);
  const handleRootDragLeave = useCallback(() => {
    dragOverRootRef = false;
    setRootDragOver(false);
  }, []);
  const handleRootDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragOverRootRef = false;
    setRootDragOver(false);
    const draggedId = dragNodeId ?? e.dataTransfer.getData('text/plain');
    if (!draggedId) return;
    try {
      moveNode(draggedId, null);
      toast.success(copy.movedToRoot);
    } catch (err) {
      toast.error(copy.moveFailed, { description: (err as Error).message });
    }
  }, [moveNode, copy]);
  const refresh = useCallback(() => {
    void loadFromStorage();
  }, [loadFromStorage]);

  // Name dialog state — replaces window.prompt (unavailable in Tauri 2).
  const [nameDialog, setNameDialog] = useState<NameDialogState | null>(null);

  // Load on mount.
  useEffect(() => {
    if (!loaded) void loadFromStorage();
  }, [loaded, loadFromStorage]);

  const rootChildren = Object.values(nodes)
    .filter((n) => n.parentId === null)
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });

  const handleNewFile = useCallback(() => {
    setNameDialog({ type: 'file', name: copy.defaultFileName, parentId: null });
  }, [copy]);

  const handleNewFolder = useCallback(() => {
    setNameDialog({ type: 'folder', name: copy.defaultFolderName, parentId: null });
  }, [copy]);

  const handleConfirmName = useCallback(() => {
    if (!nameDialog) return;
    const trimmed = nameDialog.name.trim();
    if (!trimmed) return;
    try {
      if (nameDialog.type === 'file') {
        // The new file becomes active — persist pending edits of the
        // previously-open file first (see flushActiveFileEdits).
        flushActiveFileEdits();
        createFile(trimmed, nameDialog.parentId, '', 'simple');
        toast.success(copy.createdFile(trimmed));
      } else {
        createFolder(trimmed, nameDialog.parentId);
        toast.success(copy.createdFolder(trimmed));
      }
    } catch (err) {
      toast.error(copy.createFailed, { description: (err as Error).message });
    }
    setNameDialog(null);
  }, [nameDialog, createFile, createFolder, copy]);

  if (!loaded) {
    return (
      <div className="flex h-full items-center justify-center text-[11px] text-muted-foreground">
        {copy.loading}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex shrink-0 items-center gap-1 border-b border-border/60 px-2 py-1.5 sm:py-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={handleNewFile}
              className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:size-6 sm:rounded"
              aria-label={copy.newFile}
            >
              <FilePlus className="size-4 sm:size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">{copy.newFile}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={handleNewFolder}
              className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:size-6 sm:rounded"
              aria-label={copy.newFolder}
            >
              <FolderPlus className="size-4 sm:size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">{copy.newFolder}</TooltipContent>
        </Tooltip>
        <div className="flex-1" />
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={refresh}
              className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:size-6 sm:rounded"
              aria-label={copy.refresh}
            >
              <RefreshCw className="size-4 sm:size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="left">{copy.refresh}</TooltipContent>
        </Tooltip>
      </div>

      {/* File tree */}
      <ScrollArea className="flex-1 min-h-0">
        {/* min-h-full 让根目录放置区占满整个可视高度，即使树被填满，也能把
            文件夹里的文件拖到空白处移动到根目录。 */}
        <div
          className="min-h-full pb-1"
          onDragOver={handleRootDragOver}
          onDragLeave={handleRootDragLeave}
          onDrop={handleRootDrop}
          onDragStart={() => setTreeDragging(true)}
          onDragEnd={() => setTreeDragging(false)}
        >
          {rootChildren.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
              <div className="relative mb-3">
                <span
                  aria-hidden
                  className="absolute -inset-2 rounded-2xl border border-dashed border-primary/15"
                />
                <div className="relative grid size-12 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary/80">
                  <Folder className="size-5" />
                </div>
              </div>
              <p className="text-[12px] font-medium text-foreground/85">{copy.noFiles}</p>
              <p className="mt-1 max-w-[190px] text-[10.5px] leading-relaxed text-muted-foreground">
                {copy.noFilesHint}
              </p>
              <button
                type="button"
                onClick={handleNewFile}
                className="mt-3 inline-flex h-8 items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/15"
              >
                <FilePlus className="size-3.5" />
                {copy.newFileCta}
              </button>
            </div>
          ) : (
            rootChildren.map((node) => (
              <FileTreeNode key={node.id} node={node} depth={0} copy={copy} />
            ))
          )}

          {/* 拖拽到根目录的放置区：仅在拖动文件树节点时出现 */}
          {treeDragging && (
            <div
              className={cn(
                'mt-1 mx-1.5 flex h-8 items-center justify-center gap-1.5 rounded-md border border-dashed text-[10.5px] transition-colors',
                rootDragOver
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border/60 text-muted-foreground/50 hover:border-border hover:text-muted-foreground',
              )}
              onDragOver={handleRootDragOver}
              onDragLeave={handleRootDragLeave}
              onDrop={handleRootDrop}
              title={copy.dropToRoot}
            >
              <CornerDownRight className="size-3" />
              <span>{copy.dropToRoot}</span>
            </div>
          )}
        </div>
      </ScrollArea>

      {/* 本地存储提示：说明文件不会上传服务器 */}
      <div className="flex shrink-0 items-center gap-1.5 border-t border-border/50 px-2.5 py-1.5 text-[10px] text-muted-foreground/60">
        <HardDrive className="size-3 shrink-0" />
        {copy.localHint}
      </div>

      {/* Name dialog — replaces window.prompt */}
      <Dialog open={nameDialog !== null} onOpenChange={(open) => { if (!open) setNameDialog(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-[13px]">
              {nameDialog?.type === 'file' ? copy.newFileTitle : copy.newFolderTitle}
            </DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={nameDialog?.name ?? ''}
            onChange={(e) => setNameDialog((prev) => prev ? { ...prev, name: e.target.value } : null)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleConfirmName();
              if (e.key === 'Escape') setNameDialog(null);
            }}
            placeholder={nameDialog?.type === 'file' ? copy.fileNamePlaceholder : copy.folderNamePlaceholder}
            className="text-[12px]"
          />
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setNameDialog(null)}>
              {copy.cancel}
            </Button>
            <Button size="sm" onClick={handleConfirmName}>
              {copy.create}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Recursive tree node                                               */
/* ------------------------------------------------------------------ */

function FileTreeNode({
  node,
  depth,
  copy,
}: {
  node: FileNode;
  depth: number;
  copy: FilesCopy;
}) {
  const nodes = useFileSystemStore((s) => s.nodes);
  const activeFileId = useFileSystemStore((s) => s.activeFileId);
  const openFile = useFileSystemStore((s) => s.openFile);
  const toggleFolderExpanded = useFileSystemStore((s) => s.toggleFolderExpanded);
  const renameNode = useFileSystemStore((s) => s.renameNode);
  const deleteNode = useFileSystemStore((s) => s.deleteNode);
  const moveNode = useFileSystemStore((s) => s.moveNode);
  const setEditorContent = useWorkbenchStore((s) => s.setEditorContent);

  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(node.name);
  // Delete confirmation dialog — replaces window.confirm (unavailable in Tauri 2).
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  // 拖拽悬停高亮
  const [dragOver, setDragOver] = useState(false);

  const isFolder = node.type === 'folder';
  const expanded = isFolder ? node.expanded !== false : false;
  const isActive = !isFolder && activeFileId === node.id;

  // HTML5 拖拽：拖动节点到文件夹中
  const handleDragStart = useCallback((e: React.DragEvent) => {
    dragNodeId = node.id;
    e.dataTransfer.setData('text/plain', node.id);
    e.dataTransfer.effectAllowed = 'move';
  }, [node.id]);

  const handleDragEnd = useCallback(() => {
    dragNodeId = null;
    setDragOver(false);
  }, []);

  // 无论文件还是文件夹都阻止默认行为并阻止冒泡：
  //  - 文件节点不是放置目标，但不能让 drop 冒泡到根目录（否则“放到文件上”会被当成“移动到根目录”）。
  //  - 文件夹节点是放置目标，stopPropagation 防止 drop 冒泡到根 div 的 handleRootDrop，
  //    否则文件夹的移动会被根目录的移动覆盖（这正是“无法拖进文件夹”的根因）。
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isFolder) return;
    e.dataTransfer.dropEffect = 'move';
    setDragOver(true);
    // 拖动到折叠的文件夹上时自动展开，方便用户把文件拖进其子层。
    if (!expanded && dragNodeId && dragNodeId !== node.id) {
      toggleFolderExpanded(node.id);
    }
  }, [isFolder, expanded, node.id, toggleFolderExpanded]);

  const handleDragLeave = useCallback(() => {
    setDragOver(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    // 文件不是容器，不能作为放置目标。
    if (!isFolder) return;
    const draggedId = dragNodeId ?? e.dataTransfer.getData('text/plain');
    if (!draggedId || draggedId === node.id) return;
    // 不允许将文件夹拖入自己的子文件夹（moveNode 内部也会校验，这里提前短路）。
    try {
      moveNode(draggedId, node.id);
      toast.success(copy.moved);
    } catch (err) {
      toast.error(copy.moveFailed, { description: (err as Error).message });
    }
  }, [node.id, isFolder, moveNode, copy]);

  // Children (sorted: folders first, then files, alphabetical).
  const children = isFolder
    ? Object.values(nodes)
        .filter((n) => n.parentId === node.id)
        .sort((a, b) => {
          if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
          return a.name.localeCompare(b.name, 'zh-CN');
        })
    : [];

  const handleClick = useCallback(() => {
    if (isFolder) {
      toggleFolderExpanded(node.id);
      return;
    }
    // Clicking the already-open file must not reload its stored content —
    // the editor may hold edits not yet flushed by the debounced auto-save.
    if (activeFileId === node.id) return;
    // Persist pending edits of the previously-open file before switching.
    flushActiveFileEdits(node.id);
    // Open (or reactivate) the file's editor tab.
    openFile(node.id);
    // Load content into editor.
    if (node.content !== undefined) {
      setEditorContent(node.content);
    }
  }, [isFolder, node.id, node.content, activeFileId, toggleFolderExpanded, openFile, setEditorContent]);

  const handleRename = useCallback(() => {
    setRenameValue(node.name);
    setRenaming(true);
  }, [node.name]);

  const commitRename = useCallback(() => {
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== node.name) {
      try {
        renameNode(node.id, trimmed);
        toast.success(copy.renamed);
      } catch (err) {
        toast.error(copy.renameFailed, { description: (err as Error).message });
      }
    }
    setRenaming(false);
  }, [renameValue, node.id, node.name, renameNode, copy]);

  const handleDelete = useCallback(() => {
    setDeleteConfirm(true);
  }, []);

  const confirmDelete = useCallback(() => {
    try {
      deleteNode(node.id);
      toast.success(copy.deleted);
    } catch (err) {
      toast.error(copy.deleteFailed, { description: (err as Error).message });
    }
    setDeleteConfirm(false);
  }, [node.id, deleteNode, copy]);

  const handleMoveToRoot = useCallback(() => {
    try {
      moveNode(node.id, null);
      toast.success(copy.movedToRoot);
    } catch (err) {
      toast.error(copy.moveFailed, { description: (err as Error).message });
    }
  }, [node.id, moveNode, copy]);

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div>
          {renaming ? (
            <div
              className="mx-1 flex items-center gap-1 rounded-md py-1 pr-1.5 sm:py-0.5"
              style={{ paddingLeft: 6 + depth * 12 }}
            >
              {isFolder ? (
                <Folder className="size-3.5 shrink-0 text-amber-500/80" />
              ) : (
                <FileCode2 className="size-3.5 shrink-0 text-primary/80" />
              )}
              <input
                type="text"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename();
                  if (e.key === 'Escape') setRenaming(false);
                }}
                autoFocus
                className="h-7 flex-1 rounded border border-primary/50 bg-background px-1 font-mono text-[11px] text-foreground outline-none sm:h-5"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={handleClick}
              onDoubleClick={handleRename}
              draggable
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={cn(
                'relative mx-1 flex w-[calc(100%-0.5rem)] items-center gap-1 rounded-md py-1.5 pr-1.5 text-left transition-colors sm:py-0.5',
                isActive
                  ? 'bg-primary/12 text-primary'
                  : 'text-foreground/80 hover:bg-accent/60 hover:text-foreground',
                dragOver && 'ring-2 ring-primary/50 bg-primary/10',
              )}
              style={{ paddingLeft: 6 + depth * 12 }}
            >
              {/* 层级引导线：只画最近一级，避免细行里出现多条竖线 */}
              {depth > 0 && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-y-1 border-l border-border/50"
                  style={{ left: 6 + (depth - 1) * 12 + 6 }}
                />
              )}
              {isFolder ? (
                <>
                  {expanded ? (
                    <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
                  )}
                  {expanded ? (
                    <FolderOpen className="size-3.5 shrink-0 text-amber-500/80" />
                  ) : (
                    <Folder className="size-3.5 shrink-0 text-amber-500/80" />
                  )}
                </>
              ) : (
                <>
                  <span className="w-3 shrink-0" />
                  <FileCode2 className="size-3.5 shrink-0 text-primary/70" />
                </>
              )}
              <span className="truncate font-mono text-[12px] sm:text-[11px]">{node.name}</span>
            </button>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="text-[11px]">
        <ContextMenuItem onClick={handleRename}>
          <Pencil className="mr-2 size-3" />
          {copy.rename}
        </ContextMenuItem>
        {node.parentId !== null && (
          <ContextMenuItem onClick={handleMoveToRoot}>
            <CornerDownRight className="mr-2 size-3" />
            {copy.moveToRoot}
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={handleDelete} className="text-destructive focus:text-destructive">
          <Trash2 className="mr-2 size-3" />
          {copy.delete}
        </ContextMenuItem>
      </ContextMenuContent>
      {isFolder && expanded && children.length > 0 && (
        <div>
          {children.map((child) => (
            <FileTreeNode key={child.id} node={child} depth={depth + 1} copy={copy} />
          ))}
        </div>
      )}

      {/* Delete confirmation dialog — replaces window.confirm */}
      <Dialog open={deleteConfirm} onOpenChange={setDeleteConfirm}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-[13px]">{copy.deleteTitle}</DialogTitle>
          </DialogHeader>
          <p className="text-[11.5px] text-muted-foreground">
            {isFolder
              ? copy.deleteFolderConfirm(node.name)
              : copy.deleteFileConfirm(node.name)}
          </p>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDeleteConfirm(false)}>
              {copy.cancel}
            </Button>
            <Button variant="destructive" size="sm" onClick={confirmDelete}>
              {copy.delete}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ContextMenu>
  );
}
