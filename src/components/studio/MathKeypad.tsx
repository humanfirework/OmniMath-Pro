'use client';

/**
 * 本地自适应数学键盘 —— 给草稿栏用的屏幕符号面板。
 *
 * 键盘上是一批「键盘上不好打、但写数学必须用」的符号和模板：
 * π、∞、√、e^x、a/b、ln/sin/cos…、希腊字母、积分/求导/极限模板、矩阵等。
 * 点一下就把对应文本插到当前草稿行的光标处（有选区则替换选区），
 * 用 onMouseDown preventDefault 保住输入框焦点，不用用户再点一次输入框。
 *
 * 「自适应」体现在分类会跟着当前编辑行内容走：行里出现 diff/integrate/
 * limit 就切到「微积分」，出现 solve/det/[...] 就切到「矩阵」，光标换行
 * 时自动重新推断；用户手动点了分类后，在当前行内尊重手动选择。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useT, type TranslationDict } from '@/lib/i18n';

export type MathCategoryId = 'common' | 'functions' | 'greek' | 'calculus' | 'matrix';

interface KeyDef {
  /** 按钮上显示的字符（可以是好看的数学写法） */
  label: string;
  /** 实际插入草稿的引擎语法文本 */
  insert: string;
  /** 插入后光标距插入片段起点的字符数；不填 = 放在片段末尾 */
  caret?: number;
  /** 悬停提示 */
  title?: string;
}

const fn = (name: string): KeyDef => ({
  label: name,
  insert: `${name}()`,
  caret: name.length + 1,
  title: `${name}()`,
});

const GREEK_LOWER: Array<[string, string]> = [
  ['α', 'alpha'], ['β', 'beta'], ['γ', 'gamma'], ['δ', 'delta'], ['ε', 'epsilon'],
  ['ζ', 'zeta'], ['η', 'eta'], ['θ', 'theta'], ['ι', 'iota'], ['κ', 'kappa'],
  ['λ', 'lambda'], ['μ', 'mu'], ['ν', 'nu'], ['ξ', 'xi'], ['π', 'pi'],
  ['ρ', 'rho'], ['σ', 'sigma'], ['τ', 'tau'], ['υ', 'upsilon'], ['φ', 'phi'],
  ['χ', 'chi'], ['ψ', 'psi'], ['ω', 'omega'],
];
const GREEK_UPPER: Array<[string, string]> = [
  ['Γ', 'Gamma'], ['Δ', 'Delta'], ['Θ', 'Theta'], ['Λ', 'Lambda'],
  ['Ξ', 'Xi'], ['Π', 'Pi'], ['Σ', 'Sigma'], ['Φ', 'Phi'], ['Ψ', 'Psi'], ['Ω', 'Omega'],
];

const CATEGORY_KEYS: Record<MathCategoryId, KeyDef[]> = {
  common: [
    { label: 'x²', insert: '^2', title: '平方：x^2' },
    { label: 'x³', insert: '^3', title: '立方：x^3' },
    { label: 'xⁿ', insert: '^', title: '幂：x^n' },
    { label: 'x⁻¹', insert: '^(-1)', title: '倒数：x^(-1)' },
    { label: 'eˣ', insert: 'e^()', caret: 3, title: 'e 的幂：e^()' },
    { label: '√', insert: 'sqrt()', caret: 5, title: '平方根：sqrt()' },
    { label: '∛', insert: 'cbrt()', caret: 5, title: '立方根：cbrt()' },
    { label: 'a/b', insert: '()/()', caret: 1, title: '分数：()/()，光标会落在分子里' },
    { label: '|x|', insert: 'abs()', caret: 4, title: '绝对值：abs()' },
    { label: 'π', insert: 'π', title: '圆周率 π' },
    { label: 'e', insert: 'e', title: '自然常数 e' },
    { label: '∞', insert: '∞', title: '无穷大 ∞' },
    { label: 'ln', insert: 'ln()', caret: 3, title: '自然对数：ln()' },
    { label: 'log', insert: 'log()', caret: 4, title: '常用对数：log()' },
    { label: 'sin', insert: 'sin()', caret: 4, title: '正弦：sin()' },
    { label: 'cos', insert: 'cos()', caret: 4, title: '余弦：cos()' },
    { label: '≤', insert: ' <= ', title: '小于等于：<=' },
    { label: '≥', insert: ' >= ', title: '大于等于：>=' },
    { label: '≠', insert: ' != ', title: '不等于：!=' },
    { label: '≈', insert: '≈', title: '约等于 ≈' },
  ],
  functions: [
    fn('sin'), fn('cos'), fn('tan'), fn('asin'), fn('acos'),
    fn('atan'), fn('sinh'), fn('cosh'), fn('tanh'), fn('cot'),
    fn('sec'), fn('csc'), fn('exp'), fn('ln'), fn('log'),
    fn('log10'), fn('sqrt'), fn('cbrt'), fn('abs'), fn('floor'),
    fn('ceil'), fn('round'), fn('sign'), fn('max'), fn('min'),
    fn('mod'), fn('gcd'), fn('factorial'),
  ],
  greek: [
    ...GREEK_LOWER.map(([glyph, name]) => ({ label: glyph, insert: glyph, title: `${name} (${glyph})` })),
    ...GREEK_UPPER.map(([glyph, name]) => ({ label: glyph, insert: glyph, title: `${name} (${glyph})` })),
  ],
  calculus: [
    { label: "d/dx", insert: 'diff(, x)', caret: 5, title: '求导：diff(expr, x)' },
    { label: "d²/dx²", insert: 'diff(, x, 2)', caret: 5, title: '二阶导：diff(expr, x, 2)' },
    { label: "d/dy", insert: 'diff(, y)', caret: 5, title: '对 y 求导：diff(expr, y)' },
    { label: '∫ dx', insert: 'integrate(, x)', caret: 10, title: '不定积分：integrate(expr, x)' },
    { label: '∫ᵃᵇ', insert: 'integrate(, x, 0, 1)', caret: 10, title: '定积分：integrate(expr, x, a, b)' },
    { label: '∫ dy', insert: 'integrate(, y)', caret: 10, title: '对 y 积分：integrate(expr, y)' },
    { label: 'lim', insert: 'limit(, x, 0)', caret: 6, title: '极限：limit(expr, x, 0)' },
    { label: 'Taylor', insert: 'taylor(, x, 0, 5)', caret: 8, title: '泰勒展开：taylor(expr, x, 0, 5)' },
    { label: 'simplify', insert: 'simplify()', caret: 9, title: '化简：simplify(expr)' },
    { label: 'factor', insert: 'factor()', caret: 7, title: '因式分解：factor(expr)' },
    { label: 'expand', insert: 'expand()', caret: 7, title: '展开：expand(expr)' },
    { label: 'solve', insert: 'solve(, x)', caret: 6, title: '解方程：solve(eq, x)' },
    { label: 'plot', insert: 'plot()', caret: 5, title: '2D 绘图：plot(expr)' },
    { label: 'plot3d', insert: 'plot3d()', caret: 7, title: '3D 曲面：plot3d(f(x, y))' },
  ],
  matrix: [
    { label: '[ ]', insert: '[]', caret: 1, title: '矩阵 / 向量：[]' },
    { label: '2×2', insert: '[1, 2; 3, 4]', title: '2×2 矩阵示例' },
    { label: '3×3', insert: '[1, 0, 0; 0, 1, 0; 0, 0, 1]', title: '3×3 单位矩阵示例' },
    { label: 'det', insert: 'det()', caret: 4, title: '行列式：det(A)' },
    { label: 'inv', insert: 'inv()', caret: 4, title: '逆矩阵：inv(A)' },
    { label: 'T', insert: 'transpose()', caret: 10, title: '转置：transpose(A)' },
    { label: 'I₃', insert: 'identity(3)', title: '单位矩阵：identity(3)' },
    { label: 'solve', insert: 'solve(, x)', caret: 6, title: '解方程 / 方程组：solve(eq, x)' },
    { label: '( )', insert: '()', caret: 1, title: '括号' },
    { label: ',', insert: ', ', title: '逗号（分隔参数）' },
    { label: ';', insert: '; ', title: '分号（矩阵换行）' },
    { label: '=', insert: ' = ', title: '等号' },
    { label: '≤', insert: ' <= ', title: '小于等于' },
    { label: '≥', insert: ' >= ', title: '大于等于' },
    { label: '≠', insert: ' != ', title: '不等于' },
  ],
};

/** 分类顺序与 i18n key。 */
const CATEGORY_ORDER: Array<{ id: MathCategoryId; labelKey: keyof TranslationDict['studio'] }> = [
  { id: 'common', labelKey: 'kbCommon' },
  { id: 'functions', labelKey: 'kbFunctions' },
  { id: 'greek', labelKey: 'kbGreek' },
  { id: 'calculus', labelKey: 'kbCalculus' },
  { id: 'matrix', labelKey: 'kbMatrix' },
];

/**
 * 根据当前行内容推断最可能用到的键盘分类（导出以便单测）。
 * 只做粗粒度关键词匹配：错判也不影响使用，用户随时可手动切 tab。
 */
export function inferMathCategory(text: string): MathCategoryId {
  const s = text.toLowerCase();
  if (/(diff|integrate|limit|taylor|simplify|factor|expand|∫|∂|d\/d)/.test(s)) return 'calculus';
  if (/(solve|det\b|inv\b|transpose|identity|matrix|eigen|\[)/.test(s)) return 'matrix';
  if (/(sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|ln\b|log|sqrt|cbrt|abs|exp|floor|ceil|round)/.test(s)) {
    return 'functions';
  }
  if (/[α-ωΑ-Ω]/.test(text)) return 'greek';
  return 'common';
}

interface MathKeypadProps {
  /** 当前活跃行索引（换行时用于重置手动分类） */
  activeKey: number | string;
  /** 当前活跃行的文本（用于推断分类） */
  activeText: string;
  /** 插入文本；caretFromStart 为插入后光标距片段起点的位置（缺省在末尾） */
  onInsert: (insert: string, caretFromStart?: number) => void;
}

export function MathKeypad({ activeKey, activeText, onInsert }: MathKeypadProps) {
  const t = useT();
  const [category, setCategory] = useState<MathCategoryId>(() => inferMathCategory(activeText));
  const [manual, setManual] = useState(false);
  const prevKey = useRef(activeKey);

  useEffect(() => {
    if (prevKey.current === activeKey) return;
    prevKey.current = activeKey;
    setManual(false);
    setCategory(inferMathCategory(activeText));
  }, [activeKey, activeText]);

  const keys = useMemo(() => CATEGORY_KEYS[category], [category]);
  const suggested = useMemo(() => inferMathCategory(activeText), [activeText]);

  return (
    <section
      className="omni-keypad shrink-0"
      aria-label={t('studio.mathKeyboard')}
      title={t('studio.kbHint')}
    >
      <div className="omni-kb-tabs" role="tablist" aria-label={t('studio.mathKeyboard')}>
        {CATEGORY_ORDER.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={category === c.id}
            className="omni-kb-tab"
            data-suggested={!manual && suggested === c.id ? true : undefined}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setCategory(c.id);
              // 手动点「建议分类」等价于回到自动模式
              setManual(c.id !== suggested);
            }}
          >
            {t(`studio.${c.labelKey}` as const)}
          </button>
        ))}
      </div>
      <div className="omni-kb-grid" role="group" aria-label={t(`studio.${CATEGORY_ORDER.find((c) => c.id === category)!.labelKey}` as const)}>
        {keys.map((k) => (
          <button
            key={`${k.label}-${k.insert}`}
            type="button"
            className="omni-kb-key"
            title={k.title ?? k.insert}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onInsert(k.insert, k.caret)}
          >
            {k.label}
          </button>
        ))}
      </div>
    </section>
  );
}