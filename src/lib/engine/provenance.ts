/**
 * 结果可信度（provenance）—— 引擎与界面之间唯一的陈述口径。
 *
 * 为什么单独成文件：引擎已经产出 `status`/`errorBound`/`significantDigits`/
 * `verification`（§15、§16.5、§22），但**没有任何 UI 读取它们**，于是
 * 「0 位可信的数字」与「12 位可信的数字」在界面上长得一模一样。专业软件
 * 让用户一直在用的前提，是他能一眼看出该信到什么程度 —— MATLAB/Mathematica
 * 都靠这个（数值 vs 符号输出、精度记号）建立信任。
 *
 * 这里刻意做成纯函数 + 无 React 依赖，方便单测；组件只负责上色排版。
 */

import type { ResultProvenance } from './types';
import type { SymbolicResult } from './symbolic';
import { isIndistinguishableFromZero } from './numericAnalysis';

export type { ResultProvenance };

export type ProvenanceTone =
  /** 符号结果，且已由独立途径复核通过 */
  | 'exact'
  /** 数值结果，可信位数可接受 */
  | 'numeric'
  /** 数值结果，可信位数很少 */
  | 'low-confidence'
  /** 自称精确但没通过/没有独立复核 —— 不允许显示成「精确」 */
  | 'unverified'
  /** 判定为不存在 / 未算出 */
  | 'negative'
  /** 引擎没给可信度信息（旧路径），保持中性 */
  | 'unknown';

export interface ProvenanceBadge {
  tone: ProvenanceTone;
  /** 短标签，进徽章 */
  label: string;
  /** 完整陈述，进 title / aria-label */
  detail: string;
  /** 是否值得占一个徽章位（unknown 时不占，避免噪音） */
  visible: boolean;
}

/**
 * `EXACT` 必须兑现「已被独立途径复核」这个承诺。
 * `status === 'EXACT'` 蕴含 `verification.passed === true`（§7.3 的纪律）；
 * 若上游没附复核报告，就**降级**成 unverified，而不是照抄它自称的精确。
 * 裁判不由被测方自己出 —— 这里也不由文案自己出。
 */
export function describeProvenance(p: ResultProvenance | undefined | null): ProvenanceBadge {
  if (!p || !p.status) {
    return { tone: 'unknown', label: '', detail: '', visible: false };
  }
  const bound = p.errorBound;
  const boundText =
    typeof bound === 'number' && Number.isFinite(bound) ? `，误差 ±${bound.toExponential(2)}` : '';

  if (p.status === 'NUMERIC' && isNegativeDetermination(p.messageCode)) {
    return {
      tone: 'negative',
      label: '不存在 / 未成立',
      detail: `数值判定：该结论不成立${p.conditions?.[0] ? ` —— ${p.conditions[0]}` : ''}`,
      visible: true,
    };
  }

  if (p.status === 'EXACT') {
    if (p.verification?.passed) {
      return {
        tone: 'exact',
        label: '精确 · 已复核',
        detail: `符号结果，已由独立途径复核（${p.verification.method}；最大残差 ${p.verification.maxResidual.toExponential(2)}）`,
        visible: true,
      };
    }
    return {
      tone: 'unverified',
      label: '精确（未复核）',
      detail: '符号结果，但没有通过独立途径复核，请自行验证后再采用',
      visible: true,
    };
  }

  if (p.status === 'UNEVALUATED') {
    return {
      tone: 'negative',
      label: '未算出',
      detail: p.messageCode ? `引擎未给出结果（${p.messageCode}）` : '引擎未给出结果',
      visible: true,
    };
  }

  // NUMERIC
  if (p.indistinguishableFromZero) {
    // 「与 0 不可分辨」是一个**结论**，不是精度不足。
    // ∫₀^{2π} sin(50x)dx = 0 ± 1e-17、x·ln x → 0、奇函数对称区间积分、
    // 特征值残差 —— 这些都满足 |值| ≤ 界，相对位数按定义是 0，
    // 但把它们报成「不足 1 位可信，请勿使用」是假警报；
    // 而假警价的代价是用户开始忽略所有警报（§25.4 同一原理：告警色不能贬值）。
    return {
      tone: 'numeric',
      label: '数值 · 与 0 不可分辨',
      detail: `结果的绝对值不超过它自己的误差界（${boundText.replace(/^，误差 /, '') || '界未给出'}），因此判定为 0；` +
        `这是可靠的结论，不是「一位都不准」。相对有效位数在值与误差同量级时无定义（途径：${p.method ?? '未注明'}）。`,
      visible: true,
    };
  }
  if (p.significantDigits === undefined) {
    // 「没建立精度声明」和「建立了，结论是很糟」是两件事，不能共用同一句警告：
    // 前者要的是「别把它当结论用，可以自己复核」，后者要的是「这个数基本没用」。
    // 蓝图节点的数值全都落在这里 —— 实测整个 registry 里没有任何一处产出
    // errorBound / significantDigits，所以这里绝不替它编一个位数。
    return {
      tone: 'unverified',
      label: '数值 · 未定误差界',
      detail: `数值结果${boundText}；本次计算未建立误差界或有效位数（途径：${p.method ?? '未注明'}）。用于结论前请自行复核。`,
      visible: true,
    };
  }
  const digits = p.significantDigits;
  if (digits <= 1) {
    return {
      tone: 'low-confidence',
      label: '数值 · 不足 1 位可信',
      detail: `数值结果${boundText}；可信有效位数 ${digits}，请勿当作可靠数字使用`,
      visible: true,
    };
  }
  return {
    tone: 'numeric',
    label: `数值 · 约 ${digits} 位`,
    detail: `数值结果${boundText}；可信有效位数 ${digits}。${p.method ?? ''}`.trim(),
    visible: true,
  };
}

/** 极限「不存在」这类判定用 NUMERIC 承载（它确实是数值途径得出的结论），
 *  但徽章要能说人话：那不是"精度不足"，是"结论不成立"。 */
function isNegativeDetermination(code?: string): boolean {
  return !!code && /DNE|UNEVALUATED|NOTCONVERGED-FAIL/.test(code);
}

/** 从符号结果里摘出可信度字段，供各入口统一转换。 */
export function provenanceFromSymbolic(r: SymbolicResult): ResultProvenance | undefined {
  if (!r.status) return undefined;
  return {
    status: r.status,
    errorBound: r.errorBound,
    significantDigits: r.significantDigits,
    // 在这个**唯一**的映射点判定，产出方就不需要各自记得带标志：
    // 漏一次是一个假警报，多带一次是虚报精度 —— 两种都在这一个点上消失。
    indistinguishableFromZero:
      typeof r.numerical === 'number' && typeof r.errorBound === 'number'
        ? isIndistinguishableFromZero(r.numerical, r.errorBound)
        : undefined,
    method: r.method,
    messageCode: r.messageCode,
    verification: r.verification,
    conditions: r.conditions,
  };
}
