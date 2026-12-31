'use client';

/**
 * 本地自适应数学键盘 v2 —— 仿输入法的全功能屏幕键盘。
 *
 * 布局（参考 GeoGebra / 输入法）：
 *   ┌ 输入预览条：当前行的输入回显 + 光标/选区 + 实时 LaTeX 预览（像候选栏）
 *   ├ 页签栏：常用 / 函数 / 希腊 / 微积分 / 矩阵 / 统计 · 功能 ▾ · 收起 ▾
 *   ├ 左：符号/模板区（4 列，随页签切换）
 *   └ 右：数字小键盘 + 运算键 + 操作键（⌫ ← → ↵ 5 列）
 * 「功能」按钮弹出分组函数面板（三角/反三角/双曲/指对/微积分/统计/矩阵），
 * 与 GeoGebra 的「功能」面板同思路，但按数学引擎真实支持的名字组织。
 *
 * 仍然保留自适应：分类跟着当前编辑行内容自动切换；手动点页签后，当前行
 * 内尊重手动选择，换行再重新推断。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { inputToLatex } from '@/lib/engine/latex';
import { Tex } from './Markdown';

export type MathCategoryId = 'common' | 'functions' | 'greek' | 'calculus' | 'matrix' | 'stats';

export type MathKeypadAction = 'backspace' | 'left' | 'right' | 'enter';

interface KeyDef {
  /** 按钮上显示的字符（可以是好看的数学写法） */
  label: string;
  /** 实际插入草稿的引擎语法文本 */
  insert: string;
  /** 插入后光标距插入片段起点的字符数；不填 = 放在片段末尾 */
  caret?: number;
  /** 悬停提示 */
  title?: string;
  /** 单字符希腊字母用斜体衬线显示，更像数学公式 */
  greek?: boolean;
}

const fn = (name: string): KeyDef => ({
  label: name,
  insert: `${name}()`,
  caret: name.length + 1,
  title: `${name}()`,
});

const GREEK_LOWER: Array<[string, string]> = [
  ['α', 'alpha'], ['β', 'beta'], ['γ', 'gamma'], ['δ', 'delta'], ['ε', 'epsilon'], ['ζ', 'zeta'],
  ['η', 'eta'], ['θ', 'theta'], ['ι', 'iota'], ['κ', 'kappa'], ['λ', 'lambda'], ['μ', 'mu'],
  ['ν', 'nu'], ['ξ', 'xi'], ['π', 'pi'], ['ρ', 'rho'], ['σ', 'sigma'], ['τ', 'tau'],
  ['υ', 'upsilon'], ['φ', 'phi'], ['χ', 'chi'], ['ψ', 'psi'], ['ω', 'omega'],
];
const GREEK_UPPER: Array<[string, string]> = [
  ['Γ', 'Gamma'], ['Δ', 'Delta'], ['Θ', 'Theta'], ['Λ', 'Lambda'], ['Ξ', 'Xi'],
  ['Π', 'Pi'], ['Σ', 'Sigma'], ['Φ', 'Phi'], ['Ψ', 'Psi'], ['Ω', 'Omega'],
];

const greekKey = ([glyph, name]: [string, string]): KeyDef => ({
  label: glyph,
  insert: glyph,
  title: `${name} (${glyph})`,
  greek: true,
});

const op = (label: string, insert: string, title?: string, caret?: number): KeyDef => ({
  label,
  insert,
  caret,
  title: title ?? insert,
});

const CATEGORY_KEYS: Record<MathCategoryId, KeyDef[]> = {
  common: [
    op('x', 'x'), op('y', 'y'), op('z', 'z'), op('π', 'π', '圆周率 π', undefined),
    op('(', '('), op(')', ')'), op('|x|', 'abs()', '绝对值：abs()', 4), op('√', 'sqrt()', '平方根：sqrt()', 5),
    op('x²', '^2', '平方：x^2'), op('xⁿ', '^', '幂：x^n'), op('a/b', '()/()', '分数：()/()', 1), op('eˣ', 'e^()', 'e 的幂：e^()', 3),
    op('≤', ' <= ', '小于等于：<='), op('≥', ' >= ', '大于等于：>='), op('≠', ' != ', '不等于：!='), op('∞', '∞', '无穷大 ∞'),
  ],
  functions: [
    fn('ln'), fn('log'), fn('sin'), fn('cos'),
    fn('tan'), fn('asin'), fn('acos'), fn('atan'),
    fn('sinh'), fn('cosh'), fn('tanh'), fn('abs'),
    fn('exp'), fn('sqrt'), fn('floor'), fn('ceil'),
  ],
  greek: [...GREEK_LOWER.map(greekKey), ...GREEK_UPPER.map(greekKey)],
  calculus: [
    op('d/dx', 'diff(, x)', '求导：diff(expr, x)', 5),
    op('d²/dx²', 'diff(, x, 2)', '二阶导：diff(expr, x, 2)', 5),
    op('d/dy', 'diff(, y)', '对 y 求导：diff(expr, y)', 5),
    op('∫ dx', 'integrate(, x)', '不定积分：integrate(expr, x)', 10),
    op('∫ dy', 'integrate(, y)', '对 y 积分：integrate(expr, y)', 10),
    op('∫ᵃᵇ', 'integrate(, x, 0, 1)', '定积分：integrate(expr, x, a, b)', 10),
    op('lim', 'limit(, x, 0)', '极限：limit(expr, x, 0)', 6),
    op('Taylor', 'taylor(, x, 0, 5)', '泰勒展开：taylor(expr, x, 0, 5)', 8),
    op('simplify', 'simplify()', '化简：simplify(expr)', 9),
    op('factor', 'factor()', '因式分解：factor(expr)', 7),
    op('expand', 'expand()', '展开：expand(expr)', 7),
    op('solve', 'solve(, x)', '解方程：solve(eq, x)', 6),
    op('plot', 'plot()', '2D 绘图：plot(expr)', 5),
    op('plot3d', 'plot3d()', '3D 曲面：plot3d(f(x, y))', 7),
    op('∂/∂x', 'diff(, x)', '偏导：diff(expr, x)', 5),
    op('∫ dt', 'integrate(, t)', '对 t 积分：integrate(expr, t)', 10),
  ],
  matrix: [
    op('[ ]', '[]', '矩阵 / 向量：[]', 1),
    op('2×2', '[1, 2; 3, 4]', '2×2 矩阵示例'),
    op('3×3', '[1, 0, 0; 0, 1, 0; 0, 0, 1]', '3×3 单位矩阵示例'),
    op('det', 'det()', '行列式：det(A)', 4),
    op('inv', 'inv()', '逆矩阵：inv(A)', 4),
    op('T', 'transpose()', '转置：transpose(A)', 10),
    op('I₃', 'identity(3)', '单位矩阵：identity(3)'),
    op('solve', 'solve(, x)', '解方程 / 方程组：solve(eq, x)', 6),
    op('( )', '()', '括号', 1),
    op(',', ', ', '逗号（分隔参数）'),
    op(';', '; ', '分号（矩阵换行）'),
    op('=', ' = ', '等号'),
    op('≤', ' <= ', '小于等于'),
    op('≥', ' >= ', '大于等于'),
    op('≠', ' != ', '不等于'),
    op('trace', 'trace()', '迹：trace(A)', 6),
  ],
  stats: [
    fn('mean'), fn('median'), fn('min'), fn('max'),
    fn('std'), fn('variance'), fn('sum'), fn('prod'),
    fn('count'), fn('mode'), fn('abs'), fn('round'),
    fn('floor'), fn('ceil'), fn('log10'), fn('sqrt'),
  ],
};

/** 分类顺序与 i18n key。 */
const CATEGORY_ORDER: Array<{ id: MathCategoryId; labelKey: 'kbCommon' | 'kbFunctions' | 'kbGreek' | 'kbCalculus' | 'kbMatrix' | 'kbStats' }> = [
  { id: 'common', labelKey: 'kbCommon' },
  { id: 'functions', labelKey: 'kbFunctions' },
  { id: 'greek', labelKey: 'kbGreek' },
  { id: 'calculus', labelKey: 'kbCalculus' },
  { id: 'matrix', labelKey: 'kbMatrix' },
  { id: 'stats', labelKey: 'kbStats' },
];

/** 「功能」弹窗里的分组函数表（覆盖各常用分类，一次看全）。 */
const FUNCTION_GROUPS: Array<{
  titleKey:
    | 'kbGrpTrig'
    | 'kbGrpInvTrig'
    | 'kbGrpHyperbolic'
    | 'kbGrpExpLog'
    | 'kbGrpCalc'
    | 'kbGrpStats'
    | 'kbGrpMatrix';
  names: string[];
}> = [
  { titleKey: 'kbGrpTrig', names: ['sin', 'cos', 'tan', 'cot', 'sec', 'csc'] },
  { titleKey: 'kbGrpInvTrig', names: ['asin', 'acos', 'atan'] },
  { titleKey: 'kbGrpHyperbolic', names: ['sinh', 'cosh', 'tanh'] },
  { titleKey: 'kbGrpExpLog', names: ['exp', 'ln', 'log', 'log10', 'log2', 'sqrt', 'cbrt'] },
  { titleKey: 'kbGrpCalc', names: ['diff', 'integrate', 'limit', 'taylor', 'solve', 'simplify', 'factor', 'expand'] },
  { titleKey: 'kbGrpStats', names: ['mean', 'median', 'min', 'max', 'std', 'variance', 'sum', 'prod'] },
  { titleKey: 'kbGrpMatrix', names: ['det', 'inv', 'transpose', 'identity', 'trace', 'rank'] },
];

/**
 * 根据当前行内容推断最可能用到的键盘分类（导出以便单测）。
 * 只做粗粒度关键词匹配：错判也不影响使用，用户随时可手动切 tab。
 */
export function inferMathCategory(text: string): MathCategoryId {
  const s = text.toLowerCase();
  if (/(diff|integrate|limit|taylor|simplify|factor|expand|∫|∂|d\/d)/.test(s)) return 'calculus';
  if (/(solve|det\b|inv\b|transpose|identity|trace\(|matrix|eigen|\[)/.test(s)) return 'matrix';
  if (/(mean|median|variance|\bstd\b|\bsum\b|\bmin\b|\bmax\b|prod\()/.test(s)) return 'stats';
  if (/(sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|ln\b|log|sqrt|cbrt|abs|exp|floor|ceil|round)/.test(s)) {
    return 'functions';
  }
  if (/[α-ωΑ-Ω]/.test(text)) return 'greek';
  return 'common';
}

/* ─── 数字小键盘（右侧 5 列） ───────────────────────────────── */

type PadKey =
  | { kind: 'insert'; label: string; insert: string; title?: string; accent?: 'enter' }
  | { kind: 'action'; label: string; action: MathKeypadAction; title: string; accent?: 'enter' };

const NUMPAD_KEYS: PadKey[] = [
  { kind: 'insert', label: '7', insert: '7' },
  { kind: 'insert', label: '8', insert: '8' },
  { kind: 'insert', label: '9', insert: '9' },
  { kind: 'insert', label: '÷', insert: ' / ', title: '除：/' },
  { kind: 'action', label: '⌫', action: 'backspace', title: '退格' },

  { kind: 'insert', label: '4', insert: '4' },
  { kind: 'insert', label: '5', insert: '5' },
  { kind: 'insert', label: '6', insert: '6' },
  { kind: 'insert', label: '×', insert: '*', title: '乘：*' },
  { kind: 'action', label: '←', action: 'left', title: '光标左移' },

  { kind: 'insert', label: '1', insert: '1' },
  { kind: 'insert', label: '2', insert: '2' },
  { kind: 'insert', label: '3', insert: '3' },
  { kind: 'insert', label: '−', insert: '-', title: '减：-' },
  { kind: 'action', label: '→', action: 'right', title: '光标右移' },

  { kind: 'insert', label: '0', insert: '0' },
  { kind: 'insert', label: '.', insert: '.' },
  { kind: 'insert', label: '=', insert: ' = ', title: '等号' },
  { kind: 'insert', label: '+', insert: '+' },
  { kind: 'action', label: '↵', action: 'enter', title: '换行', accent: 'enter' },
];

interface MathKeypadProps {
  /** 当前活跃行索引（换行时用于重置手动分类） */
  activeKey: number | string;
  /** 当前活跃行的文本（用于推断分类与预览） */
  activeText: string;
  /** 当前光标位置（用于预览条显示光标/选区） */
  caretStart?: number;
  caretEnd?: number;
  /** 插入文本；caretFromStart 为插入后光标距片段起点的位置（缺省在末尾） */
  onInsert: (insert: string, caretFromStart?: number) => void;
  /** 操作键：退格 / 光标左右 / 换行 */
  onAction?: (action: MathKeypadAction) => void;
  /** 收起键盘 */
  onCollapse?: () => void;
}

export function MathKeypad({
  activeKey,
  activeText,
  caretStart,
  caretEnd,
  onInsert,
  onAction,
  onCollapse,
}: MathKeypadProps) {
  const t = useT();
  const [category, setCategory] = useState<MathCategoryId>(() => inferMathCategory(activeText));
  const [manual, setManual] = useState(false);
  const [fnOpen, setFnOpen] = useState(false);
  const prevKey = useRef(activeKey);
  const rootRef = useRef<HTMLElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (prevKey.current === activeKey) return;
    prevKey.current = activeKey;
    setManual(false);
    setCategory(inferMathCategory(activeText));
  }, [activeKey, activeText]);

  // 点击键盘外部 / Esc 关闭「功能」面板
  useEffect(() => {
    if (!fnOpen) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setFnOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFnOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [fnOpen]);

  const keys = useMemo(() => CATEGORY_KEYS[category], [category]);
  const suggested = useMemo(() => inferMathCategory(activeText), [activeText]);

  // 预览条：光标/选区回显 + 实时 LaTeX 候选预览
  const textLen = activeText.length;
  const selStart = Math.max(0, Math.min(caretStart ?? textLen, textLen));
  const selEnd = Math.max(selStart, Math.min(caretEnd ?? selStart, textLen));
  const before = activeText.slice(0, selStart);
  const selected = activeText.slice(selStart, selEnd);
  const after = activeText.slice(selEnd);

  const latexPreview = useMemo(() => {
    const trimmed = activeText.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('#') || trimmed.startsWith('//')) return '';
    try {
      const latex = inputToLatex(trimmed.slice(0, 120), 'simple');
      // inputToLatex 对无法转换的输入可能返回空串 / 'undefined'，不要显示出来
      if (typeof latex !== 'string' || !latex || latex === 'undefined') return '';
      return latex;
    } catch {
      return '';
    }
  }, [activeText]);

  // 让光标始终保持在预览条可见范围内
  useEffect(() => {
    const el = previewRef.current;
    if (!el) return;
    const caretEl = el.querySelector<HTMLElement>('[data-caret="true"]');
    if (!caretEl) return;
    const left = caretEl.offsetLeft;
    const right = left + Math.max(caretEl.offsetWidth, 2) + 12;
    if (left < el.scrollLeft + 8) el.scrollLeft = Math.max(0, left - 16);
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth + 12;
  }, [activeText, selStart, selEnd]);

  const blurOnMouseDown = (e: React.MouseEvent) => e.preventDefault();

  return (
    <section
      ref={rootRef}
      className="omni-keypad shrink-0"
      aria-label={t('studio.mathKeyboard')}
      title={t('studio.kbHint')}
    >
      {/* 功能面板（像 GeoGebra 的「功能」弹窗，浮在键盘上方） */}
      {fnOpen && (
        <div className="omni-kb-popup" role="dialog" aria-label={t('studio.kbFunctionPanel')}>
          <div className="omni-kb-popup-head">
            <span>{t('studio.kbFunctionPanel')}</span>
            <button
              type="button"
              className="omni-kb-popup-close"
              aria-label={t('studio.close')}
              onMouseDown={blurOnMouseDown}
              onClick={() => setFnOpen(false)}
            >
              ×
            </button>
          </div>
          <div className="omni-kb-popup-body">
            {FUNCTION_GROUPS.map((group) => (
              <div key={group.titleKey} className="omni-kb-popup-group">
                <div className="omni-kb-popup-title">{t(`studio.${group.titleKey}` as const)}</div>
                <div className="omni-kb-popup-grid">
                  {group.names.map((name) => (
                    <button
                      key={name}
                      type="button"
                      className="omni-kb-key"
                      title={`${name}()`}
                      onMouseDown={blurOnMouseDown}
                      onClick={() => onInsert(`${name}()`, name.length + 1)}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 输入法式预览条：显示当前输入、光标/选区与 LaTeX 预览 */}
      <div className="omni-kb-preview" aria-live="polite">
        <span className="omni-kb-preview-tag">{t('studio.kbPreview')}</span>
        <div className="omni-kb-preview-text" ref={previewRef}>
          {textLen === 0 ? (
            <span className="omni-kb-preview-empty">在草稿行里点一下，或用下面的按键输入…</span>
          ) : (
            <>
              <span>{before}</span>
              {selected ? <mark className="omni-kb-selection">{selected}</mark> : null}
              <span className="omni-kb-caret" data-caret="true" aria-hidden="true">
                {selected ? '' : '\u200b'}
              </span>
              <span>{after}</span>
            </>
          )}
        </div>
        {latexPreview ? (
          <span className="omni-kb-tex" aria-hidden="true">
            <Tex latex={latexPreview} />
          </span>
        ) : null}
      </div>

      {/* 页签 + 功能按钮 + 收起 */}
      <div className="omni-kb-tabs">
        <div className="omni-kb-tablist" role="tablist" aria-label={t('studio.mathKeyboard')}>
          {CATEGORY_ORDER.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={category === c.id}
              className="omni-kb-tab"
              data-suggested={!manual && suggested === c.id ? true : undefined}
              onMouseDown={blurOnMouseDown}
              onClick={() => {
                setCategory(c.id);
                setManual(c.id !== suggested);
              }}
            >
              {t(`studio.${c.labelKey}` as const)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="omni-kb-fnbtn"
          aria-expanded={fnOpen}
          aria-pressed={fnOpen}
          onMouseDown={blurOnMouseDown}
          onClick={() => setFnOpen((v) => !v)}
        >
          {t('studio.kbFunctionPanel')} ▾
        </button>
        {onCollapse && (
          <button
            type="button"
            className="omni-kb-collapse"
            aria-label={t('studio.kbHide')}
            title={t('studio.kbHide')}
            onMouseDown={blurOnMouseDown}
            onClick={onCollapse}
          >
            ▾
          </button>
        )}
      </div>

      {/* 键盘主体：左侧符号区 + 右侧数字/操作小键盘 */}
      <div className="omni-kb-body">
        <div
          className="omni-kb-grid"
          role="group"
          aria-label={t(`studio.${CATEGORY_ORDER.find((c) => c.id === category)!.labelKey}` as const)}
        >
          {keys.map((k) => (
            <button
              key={`${k.label}-${k.insert}`}
              type="button"
              className="omni-kb-key"
              data-greek={k.greek || undefined}
              title={k.title ?? k.insert}
              onMouseDown={blurOnMouseDown}
              onClick={() => onInsert(k.insert, k.caret)}
            >
              {k.label}
            </button>
          ))}
        </div>

        <div className="omni-kb-numpad" role="group" aria-label="number pad">
          {NUMPAD_KEYS.map((k) =>
            k.kind === 'insert' ? (
              <button
                key={`pad-${k.label}`}
                type="button"
                className="omni-kb-key omni-kb-num"
                title={k.title ?? k.insert}
                onMouseDown={blurOnMouseDown}
                onClick={() => onInsert(k.insert)}
              >
                {k.label}
              </button>
            ) : (
              <button
                key={`pad-${k.label}`}
                type="button"
                className="omni-kb-key omni-kb-action"
                data-enter={k.accent === 'enter' || undefined}
                aria-label={k.title}
                title={k.title}
                disabled={!onAction}
                onMouseDown={blurOnMouseDown}
                onClick={() => onAction?.(k.action)}
              >
                {k.label}
              </button>
            ),
          )}
        </div>
      </div>
    </section>
  );
}