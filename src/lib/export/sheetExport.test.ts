import { describe, expect, it } from 'vitest';
import type { EvalResult } from '@/lib/engine/types';
import { resultDisplay, resultsToCsv, resultsToMarkdown } from './sheetExport';

const ok = (partial: Partial<EvalResult>): EvalResult => ({
  success: true,
  result: '42',
  latex: '42',
  type: 'number',
  ...partial,
});

describe('sheetExport', () => {
  it('resultDisplay prefers latex, falls back to plain text', () => {
    expect(resultDisplay(ok({ latex: 'x^{2}', result: 'x^2' }))).toBe('$x^{2}$');
    expect(resultDisplay(ok({ latex: '', result: 'x^2' }))).toBe('x^2');
    expect(resultDisplay(ok({ plotExpression: 'sin(x)', latex: '' }))).toBe('（图形）');
    expect(resultDisplay({ success: false, result: '', latex: '', type: 'error', error: 'boom' })).toBe('\u26a0 boom');
  });

  it('markdown: table with escaped pipes and blank lines skipped', () => {
    const md = resultsToMarkdown([
      { line: 'integrate(x^2, x)', result: ok({ latex: '\\frac{x^{3}}{3}', result: 'x^3/3', type: 'symbolic' }) },
      { line: '', result: undefined },
      { line: 'a | b', result: ok({ latex: '', result: '1' }) },
    ]);
    expect(md).toContain('| # | 输入 | 结果 |');
    expect(md).toContain('| 1 | `integrate(x^2, x)` | $\\frac{x^{3}}{3}$ |');
    expect(md).toContain('| 2 | `a \\| b` | 1 |');
    expect(md.split('\n').filter((l) => l.startsWith('| ')).length).toBe(4); // header + separator + 2 rows
  });

  it('csv: quotes commas / quotes, keeps a header', () => {
    const csv = resultsToCsv([
      { line: 'sin(x)', result: ok({ plotExpression: 'sin(x)', latex: '', result: '' }) },
      { line: 'solve(x^2 - 1 = 0, x)', result: ok({ latex: 'x = \\pm 1', result: 'x = -1, 1', type: 'equation' }) },
    ]);
    const rows = csv.trim().split('\n');
    expect(rows[0]).toBe('line,input,result,latex');
    expect(rows[1]).toBe('1,sin(x),（图形）,');
    expect(rows[2]).toBe('2,"solve(x^2 - 1 = 0, x)","x = -1, 1",x = \\pm 1');
  });

  it('csv: doubles embedded quotes', () => {
    const csv = resultsToCsv([{ line: 'x', result: ok({ latex: '', result: 'say "hi"' }) }]);
    expect(csv).toContain('"say ""hi"""');
  });
});