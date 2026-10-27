/**
 * 历史面板是否真的把「这个数能信几位」带到界面上。
 *
 * 为什么单独测这一段：引擎产 provenance、store 存 provenance、徽章组件也测过，
 * 但三者之间断一次就全白干 —— §23 记录过这条陈述原先正是丢在 store 边界外的。
 * 所以这里不测组件内部长相，只测「把一条带可信度的结果塞进 store，
 * 界面上到底出没出声」。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import HistoryPanel from './HistoryPanel';
import { useWorkbenchStore } from '@/lib/store/workbench';
import { describeProvenance } from '@/lib/engine/provenance';
import type { CalculationResult } from '@/lib/store/workbench';

function entry(over: Partial<CalculationResult> & { id: string }): CalculationResult {
  return {
    input: 'integrate(exp(-x^2), x, 0, 1)',
    output: '0.7468',
    timestamp: Date.now(),
    type: 'symbolic',
    latex: '',
    ...over,
  } as CalculationResult;
}

function seed(...results: CalculationResult[]) {
  useWorkbenchStore.setState({ results });
}

afterEach(cleanup);

describe('历史面板承接同一条可信度陈述', () => {
  it('低可信的那一条在折叠态就出声，且文案与引擎口径同源', () => {
    const low = { status: 'NUMERIC', significantDigits: 0, errorBound: 1e-2 } as const;
    seed(entry({ id: 'a', provenance: low }));
    render(<HistoryPanel />);

    const note = screen.getByRole('note');
    expect(note.getAttribute('aria-label')).toBe(describeProvenance(low).detail);
    expect(describeProvenance(low).visible).toBe(true);
  });

  it('已经复核过的精确结果不占位（几十行里每行一个 chip 等于全部作废）', () => {
    seed(
      entry({
        id: 'b',
        provenance: {
          status: 'EXACT',
          verification: {
            passed: true,
            maxResidual: 1e-17,
            tolerance: 1e-9,
            checkedPoints: 6,
            skippedPoints: 0,
            method: '独立求积复核',
          },
        },
      }),
    );
    render(<HistoryPanel />);
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('一条列表里只给该说话的那条发声', () => {
    seed(
      entry({
        id: 'ok',
        output: '0.7468241328124269',
        // 必须是「精确且已复核」：EXACT 不附复核会被降级成未复核，那样两条都该发声，
        // 这条用例就测不到「只有该说话的那条说话」了。
        provenance: {
          status: 'EXACT',
          verification: {
            passed: true,
            maxResidual: 1e-17,
            tolerance: 1e-9,
            checkedPoints: 6,
            skippedPoints: 0,
            method: '独立求积复核',
          },
        },
      }),
      entry({ id: 'bad', output: '0.75', provenance: { status: 'NUMERIC', significantDigits: 0 } }),
    );
    render(<HistoryPanel />);
    const notes = screen.getAllByRole('note');
    expect(notes).toHaveLength(1);
    /**
     * 断言取自 `describeProvenance` 本身，不抄 UI 文案。
     * 这一轮我已经第三次把「我以为的措辞」写进断言（前两次是 `高斯-勒让德`
     * 与 `1e-17`，实际是 `Gauss–Legendre` 与 `1.00e-17`）—— 抄文案的测试
     * 既会在改文案时假失败，也会在文案真的跑偏时假通过。
     */
    expect(notes[0]!.getAttribute('aria-label')).toBe(
      describeProvenance({ status: 'NUMERIC', significantDigits: 0 }).detail,
    );
  });
});
