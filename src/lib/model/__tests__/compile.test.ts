/**
 * 编译层：源码位置必须准确，语法错误必须带行号。
 *
 * 「点击诊断跳到第 N 行」完全依赖这里的 `from/to`，所以偏移量要单独锁死。
 */
import { describe, it, expect } from 'vitest';
import { compileDocument } from '../compile';
import { DIAGNOSTIC_CODE } from '../diagnostic';

describe('compileDocument — 源码位置', () => {
  it('每行的 from/to 与拼接偏移一致', () => {
    const source = 'a = 1\nplot(sin(x))';
    const doc = compileDocument(source, { docId: 'doc', mode: 'simple' });
    expect(doc.lines).toHaveLength(2);
    expect(doc.lines[0].span).toMatchObject({ startLine: 1, from: 0, to: 5 });
    // "a = 1\n" 占 6 个字符，第二行从 6 开始
    expect(doc.lines[1].span).toMatchObject({ startLine: 2, from: 6, to: 18 });
    expect(doc.lines[1].raw).toBe('plot(sin(x))');
  });

  it('切片回原文可以还原该行', () => {
    const source = 'x = 1\n\ny = 2';
    const doc = compileDocument(source, { docId: 'doc', mode: 'simple' });
    for (const line of doc.lines) {
      expect(source.slice(line.span.from, line.span.to)).toBe(line.raw);
    }
  });
});

describe('compileDocument — 静态诊断', () => {
  it('语法错误产出一条 OM1001，并指向出错行', () => {
    const doc = compileDocument('a = 1\nsin(x', { docId: 'doc', mode: 'simple' });
    expect(doc.diagnostics).toHaveLength(1);
    const d = doc.diagnostics[0];
    expect(d.code).toBe(DIAGNOSTIC_CODE.parseError);
    expect(d.severity).toBe('error');
    expect(d.stage).toBe('compile');
    expect(d.span.startLine).toBe(2);
    expect(String(d.params.detail ?? '')).not.toBe('');
  });

  it('注释、分节、参数指令不参与语法检查', () => {
    const doc = compileDocument(
      ['# 这是说明', '---', '#@param A = 1 min=0 max=2', ''].join('\n'),
      { docId: 'doc', mode: 'simple' },
    );
    expect(doc.diagnostics).toHaveLength(0);
  });

  it('合法脚本没有诊断', () => {
    const doc = compileDocument(
      ['plot(sin(x))', 'y = x^2', 'f(x) = x^3', 'solve(x^2 = 4, x)'].join('\n'),
      { docId: 'doc', mode: 'simple' },
    );
    expect(doc.diagnostics).toHaveLength(0);
  });

  it('宽松语法（2x、sin x）不产生假报错', () => {
    const doc = compileDocument('plot(2x)\nplot(sin x)', { docId: 'doc', mode: 'simple' });
    expect(doc.diagnostics).toHaveLength(0);
  });
});

describe('compileDocument — 参数收集', () => {
  it('把 #@param 汇总到文档级 params', () => {
    const doc = compileDocument(
      ['#@param A = 1 min=0 max=2 step=0.1', '#@param n = 4 min=1 max=9 step=1', 'r = A*cos(n*theta)'].join(
        '\n',
      ),
      { docId: 'doc', mode: 'simple' },
    );
    expect(doc.params.map((p) => p.name)).toEqual(['A', 'n']);
    expect(doc.params[1]).toMatchObject({ value: 4, min: 1, max: 9, step: 1 });
  });
});
