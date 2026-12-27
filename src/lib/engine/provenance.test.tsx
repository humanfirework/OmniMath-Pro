/**
 * 可信度陈述的唯一口径。
 *
 * 这些用例守的是一条不变量：**界面不许把没复核过的东西说成「精确」**。
 * 引擎侧早就产出了三态字段（§15/§16.5/§22），但从未穿过 store 边界，
 * 于是「不足 1 位可信」与「12 位可信」同形 —— 本文件把这条边界钉住。
 */

import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describeProvenance, provenanceFromSymbolic } from './provenance';
import { ProvenanceBadge, ProvenanceDot } from '@/components/workbench/ProvenanceBadge';
import type { VerificationSummary } from './types';

const v = (over: Partial<VerificationSummary> = {}): VerificationSummary => ({
  passed: true,
  maxResidual: 1e-16,
  tolerance: 1e-9,
  checkedPoints: 8,
  skippedPoints: 0,
  method: '换途径求导回代（与被测引擎不同源）',
  ...over,
});

describe('describeProvenance', () => {
  it('没有可信度信息时不显示徽章 —— 而不是显示一个假的「精确」', () => {
    expect(describeProvenance(undefined).visible).toBe(false);
    expect(describeProvenance(null).visible).toBe(false);
    expect(describeProvenance({}).visible).toBe(false);
  });

  it('EXACT + 复核通过 → 精确 · 已复核', () => {
    const b = describeProvenance({ status: 'EXACT', verification: v() });
    expect(b.tone).toBe('exact');
    expect(b.label).toContain('已复核');
  });

  /** 本文件存在的理由：不许让被测方自己宣布精确。 */
  it('EXACT 但没有复核报告 → 必须降级成「未复核」', () => {
    const noReport = describeProvenance({ status: 'EXACT' });
    expect(noReport.tone).toBe('unverified');
    expect(noReport.label).not.toContain('已复核');

    const failed = describeProvenance({ status: 'EXACT', verification: v({ passed: false }) });
    expect(failed.tone).toBe('unverified');
  });

  it('NUMERIC 按有效位数分档，低可信要显眼', () => {
    const good = describeProvenance({ status: 'NUMERIC', significantDigits: 12, errorBound: 1e-12 });
    expect(good.tone).toBe('numeric');
    expect(good.label).toContain('12');

    const poor = describeProvenance({ status: 'NUMERIC', significantDigits: 0, errorBound: 1e-2 });
    expect(poor.tone).toBe('low-confidence');
    expect(poor.detail).toContain('请勿当作可靠数字');
  });

  it('极限「不存在」是判定，不是精度不足', () => {
    const b = describeProvenance({ status: 'NUMERIC', significantDigits: 0, messageCode: 'OMNI-LIMIT-DNE-DIVERGENCE' });
    expect(b.tone).toBe('negative');
    expect(b.label).toContain('不存在');
  });

  it('UNEVALUATED → 未算出，并带 msgID', () => {
    const b = describeProvenance({ status: 'UNEVALUATED', messageCode: 'OMNI-INTEG-VERIFY-FAILED' });
    expect(b.tone).toBe('negative');
    expect(b.label).toBe('未算出');
    expect(b.detail).toContain('OMNI-INTEG-VERIFY-FAILED');
  });
});

describe('provenanceFromSymbolic', () => {
  it('status 缺省时不编造可信度', () => {
    expect(
      provenanceFromSymbolic({
        latex: '', expression: 'x', steps: [], success: true,
      } as never),
    ).toBeUndefined();
  });
});

describe('可信度确实穿过引擎边界（此前丢在 store 之外）', () => {
  // 冷启动要动态载入 Algebrite（单独跑约 250 ms，整套并行时实测可达 6 s，
  // 机器忙时超过 20 s），这条断言量的不是它，因此显式放宽超时到 60 s；
  // 引擎自身耗时另见 §19.2 的基准。
  it('定积分给出可信度（数值途径带界与位数）', async () => {
    const { evaluateExpressionAsync } = await import('./evaluator');
    const r = await evaluateExpressionAsync('integrate(exp(-x^2), x, 0, 1)', 'simple');
    expect(r.success).toBe(true);
    expect(r.provenance).toBeTruthy();
    expect(r.provenance?.status).toBe('NUMERIC');
    expect(r.provenance?.significantDigits ?? 0).toBeGreaterThan(0);
    expect(typeof r.provenance?.errorBound).toBe('number');
  }, 60_000);

  it('极限的「不存在」判定带着 msgID 出来', async () => {
    const { evaluateExpressionAsync } = await import('./evaluator');
    const r = await evaluateExpressionAsync('limit(1/x, x, 0)', 'simple');
    expect(r.provenance?.messageCode).toMatch(/DNE/);
    expect(describeProvenance(r.provenance).tone).toBe('negative');
  });

  it('同步入口的极限同样带出可信度', async () => {
    const { evaluateExpression } = await import('./evaluator');
    const r = evaluateExpression('limit(sin(x)/x, x, 0)');
    expect(r.provenance?.status).toBe('NUMERIC');
    expect(describeProvenance(r.provenance).visible).toBe(true);
  });
});

describe('ProvenanceBadge 确实渲染出来（不是只有类型通）', () => {
  it('可信数字显示位数，低可信显示警告，缺信息时不占位', () => {
    const { rerender } = render(<ProvenanceBadge provenance={{ status: 'NUMERIC', significantDigits: 9, errorBound: 1e-9 }} />);
    expect(screen.getByRole('note').textContent).toContain('9');

    rerender(<ProvenanceBadge provenance={{ status: 'NUMERIC', significantDigits: 0, errorBound: 1e-2 }} />);
    expect(screen.getByRole('note').textContent).toContain('不足 1 位');

    rerender(<ProvenanceBadge provenance={undefined} />);
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('读屏器能拿到完整陈述（误差界 + 复核途径），而不只看到一个词', () => {
    render(<ProvenanceBadge provenance={{
      status: 'EXACT',
      verification: { passed: true, maxResidual: 1e-17, tolerance: 1e-9, checkedPoints: 6, skippedPoints: 0, method: '求导回代' },
    }} />);
    const n = screen.getByRole('note');
    expect(n.getAttribute('aria-label')).toContain('求导回代');
    expect(n.getAttribute('aria-label')).toContain('1.00e-17');
  });

  it('「未建立精度声明」与「声明了、结论是不足 1 位」必须是两句话', () => {
    // 前者要的是「别当结论用，可以自行复核」，后者要的是「这个数基本没用」。
    // 合成同一句警告会让用户分不清该做什么。
    const neverEstablished = describeProvenance({ status: 'NUMERIC', method: '蓝图节点 number-input' });
    const measuredBad = describeProvenance({ status: 'NUMERIC', significantDigits: 0, errorBound: 1e-2 });

    expect(neverEstablished.visible).toBe(true);
    expect(neverEstablished.tone).toBe('unverified');
    expect(neverEstablished.label).toBe('数值 · 未定误差界');
    expect(neverEstablished.detail).toContain('蓝图节点 number-input');
    // 绝不出现「可信 0 位」这种把「不知道」说成「已知很差」的措辞
    expect(neverEstablished.detail).not.toContain('可信有效位数 0');

    expect(measuredBad.tone).toBe('low-confidence');
    expect(measuredBad.label).toContain('不足 1 位');
    expect(neverEstablished.label).not.toBe(measuredBad.label);
  });
});

/**
 * 历史列表用的紧凑形态。它的价值全在「什么时候**不**出现」：
 * 几十行每次都挂一个彩色 chip，等于把所有行都变成异常，点就不值钱了。
 */
describe('ProvenanceDot 只在需要留意时出现，且陈述与徽章同源', () => {
  const ATTN = { status: 'NUMERIC', significantDigits: 0, errorBound: 1e-2 } as const;

  it('正常结果不出声：精确已复核、位数充足的数值、无信息', () => {
    const quiet: Array<Parameters<typeof ProvenanceDot>[0]['provenance']> = [
      {
        status: 'EXACT',
        verification: { passed: true, maxResidual: 1e-17, tolerance: 1e-9, checkedPoints: 6, skippedPoints: 0, method: '求导回代' },
      },
      { status: 'NUMERIC', significantDigits: 12, errorBound: 1e-12 },
      undefined,
    ];
    for (const p of quiet) {
      const { unmount } = render(<ProvenanceDot provenance={p} />);
      expect(screen.queryByRole('note')).toBeNull();
      unmount();
    }
  });

  it('低可信 / 未复核 / 未算出 各出一个点', () => {
    const cases: Array<Parameters<typeof ProvenanceDot>[0]['provenance']> = [
      ATTN,
      { status: 'EXACT' }, // 自称精确但没附复核 → 降级为需留意
      { status: 'UNEVALUATED', significantDigits: 0, messageCode: 'OMNI-DEFINT-UNEVALUATED' },
    ];
    for (const p of cases) {
      const { unmount } = render(<ProvenanceDot provenance={p} />);
      expect(screen.getByRole('note')).toBeTruthy();
      unmount();
    }
  });

  it('「与 0 不可分辨」必须被说成可靠结论，而不是精度不足', () => {
    // ∫₀^{2π} sin(50x)dx = 0 ± 1e-17 这类结果，相对位数按定义是 0。
    // 若照 digits<=1 走，界面对一个精确正确的答案喊「请勿当作可靠数字使用」——
    // 假警报的代价是用户开始忽略所有真警报。
    const p = {
      status: 'NUMERIC',
      significantDigits: 0,
      errorBound: 1e-17,
      indistinguishableFromZero: true,
      method: '自适应 8 点复合高斯-勒让德',
    } as const;
    const d = describeProvenance(p);
    expect(d.visible).toBe(true);
    expect(d.tone).toBe('numeric');
    expect(d.label).toContain('与 0 不可分辨');
    expect(d.detail).not.toContain('请勿当作可靠数字使用');
    // 同一条 provenance 去掉标志后，必须立刻回到「精度不足」的警告语气 ——
    // 说明这条陈述真的是由标志驱动的，而不是我把文案写死了。
    const { indistinguishableFromZero: _drop, ...without } = p;
    expect(describeProvenance(without).tone).toBe('low-confidence');
  });

  it('点的 aria-label 与徽章用的是同一条 detail（不允许两套说法）', () => {
    // 本仓库没有配 RTL 的全局 cleanup，所以每次 render 都必须手动 unmount，
    // 否则两个 role="note" 叠在一起，getByRole 会因「找到多个」而失败。
    const first = render(<ProvenanceDot provenance={ATTN} />);
    const dotLabel = screen.getByRole('note').getAttribute('aria-label');
    first.unmount();

    const second = render(<ProvenanceBadge provenance={ATTN} />);
    const badge = screen.getByRole('note');
    expect(dotLabel).toBe(badge.getAttribute('aria-label'));
    expect(badge.textContent).toBeTruthy(); // 徽章有文字，点没有 —— 只有陈述同源
    second.unmount();
  });
});
