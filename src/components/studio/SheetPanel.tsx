'use client';

/**
 * 草稿栏 —— 工作台的唯一输入口。
 *
 * 一行一条语句：输入即算、含 x 即画。它不是「另一个编辑器」，而是当前文档
 * 的一种投影：行就是 docs[id].text 按 \n 切开的结果，改一行 = 改文档，
 * 与经典工作台的脚本编辑器看到的是同一份内容。
 *
 * 键盘：Enter 在下方插入一行并聚焦；↑/↓ 在行首/行尾跨行；空行 Backspace
 * 删行；Ctrl+Enter 显式运行并记入历史。
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, Keyboard, Play, Plus, Trash2, X } from 'lucide-react';
import { tf, useT } from '@/lib/i18n';
import { describeProvenance } from '@/lib/engine/provenance';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { useFileSystemStore } from '@/lib/store/fileSystemStore';
import { useStudioStore } from '@/lib/store/studioStore';
import { useSettingsStore } from '@/lib/store/settingsStore';
import { Tex } from './Markdown';
import { MathKeypad, type MathKeypadAction } from './MathKeypad';
import { downloadText, resultsToCsv, resultsToMarkdown } from '@/lib/export/sheetExport';
import type { EvalResult } from '@/lib/engine/types';

/* ─── 一行的结果 ─────────────────────────────────────────────── */

function LineResult({ result }: { result: EvalResult }) {
  const t = useT();
  const [showSteps, setShowSteps] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!result.success) {
    return (
      <div className="omni-line-result is-error">
        {result.error}
        {result.hint ? <span className="block opacity-80">{result.hint}</span> : null}
      </div>
    );
  }
  // 图形不占结果行：行首的色点已经说明「这一行是一条曲线」。
  if (result.plotExpression) return null;

  const steps = result.steps ?? [];
  const prov = describeProvenance(result.provenance);
  if (!result.latex && !result.result) return null;

  const copyLabel = result.latex ? t('studio.copyLatex') : t('studio.copyResult');
  const payload = result.latex ? `$${result.latex}$` : result.result;
  const copy = () => {
    if (!navigator.clipboard) return;
    void navigator.clipboard
      .writeText(payload)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      })
      .catch(() => {});
  };

  return (
    <div className="omni-line-result">
      {result.latex ? <Tex latex={result.latex} /> : <span className="font-mono">{result.result}</span>}
      {prov.visible && (
        <span className={`omni-prov omni-prov-${prov.tone}`} title={prov.detail}>
          {prov.label}
        </span>
      )}
      <button
        type="button"
        className="omni-result-copy"
        onClick={copy}
        title={copied ? t('studio.copied') : copyLabel}
        aria-label={copied ? t('studio.copied') : copyLabel}
      >
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      </button>
      {steps.length > 0 && (
        <>
          <button
            type="button"
            className="omni-steps-toggle"
            onClick={() => setShowSteps((v) => !v)}
            aria-expanded={showSteps}
          >
            {showSteps ? t('studio.hideSteps') : tf('studio.showSteps', { n: steps.length })}
          </button>
          {showSteps && (
            <ol className="omni-steps">
              {steps.map((s, i) => (
                <li key={i}>
                  <Tex latex={s} display />
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </div>
  );
}

/* ─── 一行 ───────────────────────────────────────────────────── */

type LineKind = 'code' | 'comment' | 'section' | 'param';

/** 草稿行补全（初版）：常用函数名，走原生 datalist 前缀匹配，零依赖。 */
const COMPLETIONS = [
  'sin(', 'cos(', 'tan(', 'asin(', 'acos(', 'atan(', 'sinh(', 'cosh(', 'tanh(',
  'sqrt(', 'abs(', 'exp(', 'log(', 'ln(', 'floor(', 'ceil(', 'round(',
  'solve(', 'diff(', 'integrate(', 'limit(', 'simplify(', 'factor(', 'expand(',
  'plot(', 'plot3d(', 'det(', 'inv(', 'transpose(', 'sum(', 'mean(', 'std(',
];

/** 只看前缀，与 model/classify 的判定优先级一致；这里只决定行的样子，不参与求值。 */
function lineKind(value: string): LineKind {
  const text = value.trim();
  if (!text) return 'code';
  if (text === '---' || text === '%%%') return 'section';
  if (text.startsWith('#@param')) return 'param';
  if (text.startsWith('#') || text.startsWith('//')) return 'comment';
  return 'code';
}

interface LineProps {
  index: number;
  value: string;
  result?: EvalResult;
  plots?: { id: string; color: string; visible: boolean; plotType?: string }[];
  placeholder: string;
  isLast: boolean;
  register: (el: HTMLInputElement | null) => void;
  onChange: (value: string) => void;
  onEnter: () => void;
  onRemove: () => void;
  onNavigate: (delta: 1 | -1, pos: 'start' | 'end') => void;
  onTogglePlot: (id: string) => void;
  onRunNow: () => void;
  /** 行获得焦点：记录当前活跃行，数学键盘据此插入与推断分类 */
  onFocusLine: (index: number, el: HTMLInputElement) => void;
  /** 光标/选区变化：记录插入位置 */
  onCaret: (index: number, start: number, end: number) => void;
}

function SheetLine({
  index,
  value,
  result,
  plots,
  placeholder,
  isLast,
  register,
  onChange,
  onEnter,
  onRemove,
  onNavigate,
  onTogglePlot,
  onRunNow,
  onFocusLine,
  onCaret,
}: LineProps) {
  const t = useT();
  const [focused, setFocused] = useState(false);
  const empty = value.trim() === '';
  const kind = lineKind(value);

  return (
    <div className="omni-line" data-kind={kind} data-active={focused || undefined}>
      <div className="omni-gutter">
        {plots?.map((p) => (
          <button
            key={p.id}
            type="button"
            className="omni-swatch"
            data-shape={p.plotType === 'surface3d' ? 'square' : undefined}
            style={{ background: p.color }}
            aria-pressed={p.visible}
            aria-label={p.visible ? t('studio.hidePlot') : t('studio.showPlot')}
            title={p.visible ? t('studio.hidePlot') : t('studio.showPlot')}
            onClick={() => onTogglePlot(p.id)}
          />
        ))}
        <span>{isLast && empty ? '' : index + 1}</span>
      </div>
      <input
        ref={register}
        className="omni-line-editor"
        value={value}
        placeholder={isLast ? placeholder : ''}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        list="omni-fn-list"
        onChange={(e) => {
          onChange(e.target.value);
          // 输入/删除后同步光标，让键盘顶部的输入预览条实时跟上
          const el = e.currentTarget;
          onCaret(index, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length);
        }}
        onFocus={(e) => {
          setFocused(true);
          onFocusLine(index, e.currentTarget);
        }}
        onBlur={() => setFocused(false)}
        onSelect={(e) => {
          const el = e.currentTarget;
          onCaret(index, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length);
        }}
        onKeyDown={(e) => {
          const el = e.currentTarget;
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' && e.ctrlKey) {
            e.preventDefault();
            onRunNow();
          } else if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            onEnter();
          } else if (e.key === 'Backspace' && el.value === '') {
            e.preventDefault();
            onRemove();
          } else if (e.key === 'ArrowUp' && el.selectionStart === 0 && el.selectionEnd === 0) {
            e.preventDefault();
            onNavigate(-1, 'end');
          } else if (e.key === 'ArrowDown' && el.selectionStart === el.value.length) {
            e.preventDefault();
            onNavigate(1, 'start');
          }
        }}
      />
      <button
        type="button"
        className="omni-btn omni-line-remove"
        aria-label={t('studio.deleteLine')}
        title={t('studio.deleteLine')}
        onClick={onRemove}
        tabIndex={-1}
      >
        <X className="size-3.5" />
      </button>
      {result && <LineResult result={result} />}
    </div>
  );
}

/* ─── 变量 ───────────────────────────────────────────────────── */

function VariablesSection() {
  const t = useT();
  const variables = useWorkbenchStore((s) => s.variables);
  const removeVariable = useWorkbenchStore((s) => s.removeVariable);
  const [open, setOpen] = useState(true);
  const names = Object.keys(variables).sort();

  return (
    <div className="shrink-0 border-t omni-hairline">
      <button
        type="button"
        className="omni-btn w-full justify-start px-3"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        {t('studio.variables')}
        <span className="omni-ink-muted">({names.length})</span>
      </button>
      {open && names.length === 0 && (
        <p className="omni-ink-muted px-3 pb-2 text-2xs">{t('studio.noVariables')}</p>
      )}
      {/* 变量多时在区內滚动，不把上面的草稿挤扁。 */}
      {open && names.length > 0 && (
        <div className="max-h-40 overflow-y-auto pb-1">
          {names.map((name) => {
            const entry = variables[name];
            return (
              <div key={name} className="flex items-center gap-1 pr-1 pl-3">
                <span className="truncate font-mono text-xs">
                  {name} <span className="omni-ink-muted">=</span>
                </span>
                <span className="min-w-0 flex-1 truncate text-xs">
                  {entry.latex ? <Tex latex={entry.latex} /> : <span className="font-mono">{String(entry.value)}</span>}
                </span>
                <button
                  type="button"
                  className="omni-btn"
                  aria-label={`${t('studio.deleteVariable')} ${name}`}
                  onClick={() => removeVariable(name)}
                >
                  <X className="size-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ─── 面板 ───────────────────────────────────────────────────── */

export function SheetPanel({ runNow }: { runNow: () => void }) {
  const t = useT();
  const text = useWorkbenchStore((s) => s.editorContent);
  const togglePlotVisibility = useWorkbenchStore((s) => s.togglePlotVisibility);
  const updateDocText = useFileSystemStore((s) => s.updateDocText);
  const lineResults = useStudioStore((s) => s.lineResults);
  const linePlots = useStudioStore((s) => s.linePlots);
  const runState = useStudioStore((s) => s.runState);
  const mathKeyboardOpen = useSettingsStore((s) => s.mathKeyboardOpen);
  const setMathKeyboardOpen = useSettingsStore((s) => s.setMathKeyboardOpen);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  // 是否已经聚焦过某一行：没聚焦时点键盘应写入末尾空行，而不是示例文档第一行。
  const [hasActive, setHasActive] = useState(false);
  const caretRef = useRef<{ index: number; start: number; end: number }>({ index: 0, start: 0, end: 0 });
  // 与 caretRef 同步的 UI 状态：驱动键盘预览条的光标/选区回显。
  const [caretUi, setCaretUi] = useState<{ index: number; start: number; end: number }>({
    index: 0,
    start: 0,
    end: 0,
  });
  const [confirmClear, setConfirmClear] = useState(false);
  // 清空之后留一条「撤销」：草稿是用户敲出来的，误触清空不能没有回头路。
  const [undoText, setUndoText] = useState<string | null>(null);

  const lines = useMemo(() => text.split('\n'), [text]);

  const commit = useCallback(
    (next: string[]) => {
      const fs = useFileSystemStore.getState();
      const id = fs.activeFileId ?? fs.ensureDraft();
      updateDocText(id, next.join('\n'));
    },
    [updateDocText],
  );

  // 聚焦要等这一次 commit 落地（新行的 input 还没挂上）。用 setTimeout 而不是
  // requestAnimationFrame：窗口不可见 / 不重绘时（最小化、被遮挡、内嵌 WebView）
  // rAF 会被挂起，Enter 插入的新行就得不到焦点。
  const focusLine = useCallback((i: number, pos?: 'start' | 'end') => {
    window.setTimeout(() => {
      const el = inputs.current[i];
      if (!el) return;
      el.focus();
      if (pos === 'end') el.setSelectionRange(el.value.length, el.value.length);
      else if (pos === 'start') el.setSelectionRange(0, 0);
      if (pos) {
        const p = pos === 'end' ? el.value.length : 0;
        const next = { index: i, start: p, end: p };
        caretRef.current = next;
        setCaretUi(next);
        setActiveIndex(i);
        setHasActive(true);
      }
    }, 0);
  }, []);

  // 末尾始终留一个空行：它是「下一行写在这里」的占位，有输入即成为正式行。
  // 对它做「插入 / 删除」之前，先把它本身落成正式行，再操作。
  const trailingEmpty = lines.length > 0 && lines[lines.length - 1].trim() === '';
  const rows = trailingEmpty ? lines : [...lines, ''];
  const withVirtual = (i: number) => (i >= lines.length ? [...lines, ''] : lines);

  const editLine = (i: number, value: string) => {
    const next = withVirtual(i).slice();
    next[i] = value;
    commit(next);
  };

  const insertAfter = (i: number) => {
    const next = withVirtual(i).slice();
    next.splice(i + 1, 0, '');
    commit(next);
    focusLine(i + 1, 'start');
  };

  const removeLine = (i: number) => {
    const base = withVirtual(i);
    if (base.length <= 1) {
      commit(['']);
      focusLine(0, 'start');
      return;
    }
    const next = base.slice();
    next.splice(i, 1);
    commit(next);
    focusLine(Math.max(0, i - 1), 'end');
  };

  const navigate = (i: number, delta: 1 | -1, pos: 'start' | 'end') => {
    const target = i + delta;
    if (target < 0 || target >= rows.length) return;
    focusLine(target, pos);
  };

  /* ── 本地数学键盘：记录活跃行与光标位置，点按插入 ─────────── */
  const handleFocusLine = (i: number, el: HTMLInputElement) => {
    const len = el.value.length;
    const next = {
      index: i,
      start: el.selectionStart ?? len,
      end: el.selectionEnd ?? len,
    };
    caretRef.current = next;
    setCaretUi(next);
    setActiveIndex(i);
    setHasActive(true);
  };

  const handleCaret = (i: number, start: number, end: number) => {
    const next = { index: i, start, end };
    caretRef.current = next;
    setCaretUi(next);
  };

  /** 写入某一行并把光标放到指定位置（插入 / 退格 / 左右移共用）。 */
  const setLineWithCaret = (i: number, value: string, caret: number) => {
    const base = withVirtual(i).slice();
    base[i] = value;
    commit(base);
    const pos = Math.max(0, Math.min(caret, value.length));
    const next = { index: i, start: pos, end: pos };
    caretRef.current = next;
    setCaretUi(next);
    setActiveIndex(i);
    setHasActive(true);
    window.setTimeout(() => {
      const el = inputs.current[i];
      if (!el) return;
      el.focus();
      const p = Math.min(pos, el.value.length);
      el.setSelectionRange(p, p);
    }, 0);
  };

  const insertAtCaret = (insert: string, caretFromStart?: number) => {
    const cur = caretRef.current;
    // 从未聚焦过输入框时，默认写到末尾空行（避免把示例文档第一行改掉）。
    const fallbackRow = rows.length - 1;
    const i = hasActive ? Math.max(0, Math.min(cur.index, lines.length)) : fallbackRow;
    const current = withVirtual(i)[i] ?? '';
    const start = hasActive ? Math.max(0, Math.min(cur.start, current.length)) : current.length;
    const end = hasActive ? Math.max(start, Math.min(cur.end, current.length)) : current.length;
    const nextValue = current.slice(0, start) + insert + current.slice(end);
    const caret =
      start + (caretFromStart != null ? Math.min(Math.max(caretFromStart, 0), insert.length) : insert.length);
    setLineWithCaret(i, nextValue, caret);
  };

  /** 屏幕键盘上的操作键：退格 / 光标左右 / 换行（与物理键盘行为一致）。 */
  const handleKeypadAction = (action: MathKeypadAction) => {
    const cur = caretRef.current;
    const fallbackRow = rows.length - 1;
    const i = hasActive ? Math.max(0, Math.min(cur.index, lines.length)) : fallbackRow;
    const current = (hasActive ? withVirtual(i)[i] : rows[i]) ?? '';
    const start = hasActive ? Math.max(0, Math.min(cur.start, current.length)) : current.length;
    const end = hasActive ? Math.max(start, Math.min(cur.end, current.length)) : current.length;

    if (action === 'enter') {
      insertAfter(i);
      return;
    }
    if (action === 'left') {
      if (start > 0) {
        setLineWithCaret(i, current, start === end ? start - 1 : start);
      } else if (i > 0) {
        focusLine(i - 1, 'end');
      }
      return;
    }
    if (action === 'right') {
      if (end < current.length) {
        setLineWithCaret(i, current, start === end ? end + 1 : end);
      } else if (i < rows.length - 1) {
        focusLine(i + 1, 'start');
      }
      return;
    }
    // backspace
    if (start !== end) {
      setLineWithCaret(i, current.slice(0, start) + current.slice(end), start);
    } else if (start > 0) {
      setLineWithCaret(i, current.slice(0, start - 1) + current.slice(start), start - 1);
    } else if (current === '' && lines.length > 1) {
      removeLine(i);
    }
  };

  const activeRow = hasActive ? Math.min(activeIndex, rows.length - 1) : rows.length - 1;

  const clear = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      window.setTimeout(() => setConfirmClear(false), 2500);
      return;
    }
    setConfirmClear(false);
    setUndoText(text);
    commit(['']);
    focusLine(0, 'start');
  };

  const undoClear = () => {
    if (undoText == null) return;
    commit(undoText.split('\n'));
    setUndoText(null);
  };

  const doExport = (kind: 'md' | 'csv') => {
    const data = lines.map((line, i) => ({ line, result: lineResults[i + 1] }));
    if (kind === 'csv') downloadText('omnimath-sheet.csv', resultsToCsv(data), 'text/csv', true);
    else downloadText('omnimath-sheet.md', resultsToMarkdown(data), 'text/markdown');
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-10 shrink-0 items-center gap-1 border-b px-2 omni-hairline">
        <h2 className="px-1 text-sm font-semibold">{t('studio.sheetTitle')}</h2>
        <span className="flex-1" />
        <button
          type="button"
          className="omni-btn"
          aria-pressed={mathKeyboardOpen}
          onClick={() => setMathKeyboardOpen(!mathKeyboardOpen)}
          title={t('studio.mathKeyboard')}
          aria-label={t('studio.mathKeyboard')}
          aria-expanded={mathKeyboardOpen}
        >
          <Keyboard className="size-3.5" />
          <ChevronDown
            className={`size-3 opacity-60 transition-transform ${mathKeyboardOpen ? 'rotate-180' : ''}`}
          />
        </button>
        <button
          type="button"
          className="omni-btn"
          onClick={() => {
            if (!trailingEmpty) insertAfter(lines.length - 1);
            else focusLine(lines.length - 1, 'end');
          }}
          title={t('studio.addLine')}
          aria-label={t('studio.addLine')}
        >
          <Plus className="size-3.5" />
        </button>
        <button
          type="button"
          className="omni-btn"
          onClick={runNow}
          title={t('studio.runNow')}
          aria-label={t('studio.run')}
          aria-disabled={runState === 'running'}
        >
          <Play className="size-3.5" />
        </button>
        <button
          type="button"
          className="omni-btn px-1.5 text-2xs"
          onClick={() => doExport('md')}
          title={t('studio.exportMd')}
          aria-label={t('studio.exportMd')}
        >
          MD
        </button>
        <button
          type="button"
          className="omni-btn px-1 text-2xs"
          onClick={() => doExport('csv')}
          title={t('studio.exportCsv')}
          aria-label={t('studio.exportCsv')}
        >
          CSV
        </button>
        <button
          type="button"
          className={`omni-btn${confirmClear ? ' omni-btn-danger' : ''}`}
          onClick={clear}
          title={confirmClear ? t('studio.clearConfirm') : t('studio.clearSheet')}
          aria-label={t('studio.clearSheet')}
        >
          <Trash2 className="size-3.5" />
        </button>
      </header>

      {undoText != null && (
        <div className="omni-undo-bar shrink-0" role="status">
          <span>{t('studio.clearedUndo')}</span>
          <button type="button" onClick={undoClear}>
            {t('studio.undo')}
          </button>
          <span className="flex-1" />
          <button type="button" onClick={() => setUndoText(null)} aria-label={t('studio.close')}>
            ×
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {rows.map((value, i) => (
          <SheetLine
            key={i}
            index={i}
            value={value}
            isLast={i === rows.length - 1}
            placeholder={t('studio.placeholder')}
            result={lineResults[i + 1]}
            plots={linePlots[i + 1]}
            register={(el) => {
              inputs.current[i] = el;
            }}
            onChange={(v) => editLine(i, v)}
            onEnter={() => insertAfter(i)}
            onRemove={() => removeLine(i)}
            onNavigate={(d, pos) => navigate(i, d, pos)}
            onTogglePlot={togglePlotVisibility}
            onRunNow={runNow}
            onFocusLine={handleFocusLine}
            onCaret={handleCaret}
          />
        ))}
        {rows.length === 1 && rows[0] === '' && (
          <p className="omni-ink-muted px-3 pt-6 pb-2 text-xs">{t('studio.emptySheet')}</p>
        )}
      </div>

      {mathKeyboardOpen && (
        <MathKeypad
          activeKey={activeRow}
          activeText={rows[activeRow] ?? ''}
          caretStart={caretUi.index === activeRow ? caretUi.start : undefined}
          caretEnd={caretUi.index === activeRow ? caretUi.end : undefined}
          onInsert={insertAtCaret}
          onAction={handleKeypadAction}
          onCollapse={() => setMathKeyboardOpen(false)}
        />
      )}

      <VariablesSection />

      <datalist id="omni-fn-list">
        {COMPLETIONS.map((fn) => (
          <option key={fn} value={fn} />
        ))}
      </datalist>
    </div>
  );
}
