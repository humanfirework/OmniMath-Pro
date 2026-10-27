/**
 * 行级意图分类的黄金用例。
 *
 * 这张表的意义：以后任何「为什么这行没画出来 / 为什么这行被当成图」的
 * 疑问，都能在这里指到一行规则，而不是去翻散落的 regex。
 */
import { describe, it, expect } from 'vitest';
import { classifyLine, splitTopLevelArgs, parseParamDirective } from '../classify';
import type { SourceSpan } from '../ids';

function spanOf(line: string, startLine = 1): SourceSpan {
  return {
    docId: 'd1',
    blockId: `d1:b${startLine}`,
    startLine,
    endLine: startLine,
    startCol: 1,
    endCol: line.length + 1,
    from: 0,
    to: line.length,
  };
}

function classify(line: string, autoPlot = true) {
  return classifyLine(line, spanOf(line), { autoPlot });
}

describe('classifyLine — 结构性行', () => {
  it('空行与注释', () => {
    expect(classify('').intent).toBe('comment');
    expect(classify('   ').intent).toBe('comment');
    expect(classify('# 说明').intent).toBe('comment');
    expect(classify('// note').intent).toBe('comment');
  });

  it('--- / %%% 是分节（重置作用域）', () => {
    expect(classify('---').intent).toBe('section');
    expect(classify('%%%').intent).toBe('section');
  });

  it('#@param 解析出取值范围与播放模式', () => {
    const c = classify('#@param A = 2.4 min=0 max=4 step=0.02 play=bounce');
    expect(c.intent).toBe('param');
    if (c.intent !== 'param') return;
    expect(c.params).toHaveLength(1);
    expect(c.params[0]).toMatchObject({
      name: 'A',
      value: 2.4,
      min: 0,
      max: 4,
      step: 0.02,
      play: 'bounce',
    });
  });

  it('#@param 缺省范围时给出围绕默认值的区间', () => {
    const p = parseParamDirective('#@param k = 1', spanOf('#@param k = 1'));
    expect(p).not.toBeNull();
    expect(p!.min).toBeLessThan(1);
    expect(p!.max).toBeGreaterThan(1);
  });
});

describe('classifyLine — 显式绘图命令', () => {
  it('plot 使用默认定义域', () => {
    const c = classify('plot(sin(x))');
    expect(c.intent).toBe('figure');
    if (c.intent !== 'figure') return;
    expect(c.inferred).toBe(false);
    expect(c.spec).toEqual({
      kind: 'cartesian',
      expr: 'sin(x)',
      domain: { variable: 'x', min: -10, max: 10 },
    });
  });

  it('plot 的显式范围被采用', () => {
    const c = classify('plot(sin(x), 0, 6)');
    if (c.intent !== 'figure' || c.spec.kind !== 'cartesian') throw new Error('not a cartesian figure');
    expect(c.spec.domain).toEqual({ variable: 'x', min: 0, max: 6 });
  });

  it('polar / plot3d 各自映射到对应图元', () => {
    const polar = classify('polar(1+cos(theta))');
    if (polar.intent !== 'figure') throw new Error('not figure');
    expect(polar.spec.kind).toBe('polar');

    const surface = classify('plot3d(sin(x)*cos(y), -3, 3, -4, 4)');
    if (surface.intent !== 'figure' || surface.spec.kind !== 'surface3d') throw new Error('not surface');
    expect(surface.spec.domain.x).toEqual({ variable: 'x', min: -3, max: 3 });
    expect(surface.spec.domain.y).toEqual({ variable: 'y', min: -4, max: 4 });
  });

  it('嵌套括号的参数不会被错误切分', () => {
    expect(splitTopLevelArgs('sin(x), max(1, 2), 3')).toEqual(['sin(x)', 'max(1, 2)', '3']);
  });
});

describe('classifyLine — 声明式', () => {
  it('f(x) = … 永远是函数定义，不画图', () => {
    const c = classify('f(x) = x^2');
    expect(c.intent).toBe('statement');
  });

  it('y = … 推断为笛卡尔图', () => {
    const c = classify('y = x^2');
    expect(c.intent).toBe('figure');
    if (c.intent !== 'figure') return;
    expect(c.inferred).toBe(true);
    expect(c.spec.kind).toBe('cartesian');
  });

  it('r = … 推断为极坐标图', () => {
    const c = classify('r = sin(6*theta)');
    if (c.intent !== 'figure') throw new Error('not figure');
    expect(c.spec.kind).toBe('polar');
  });

  it('z = …（同时含 x 与 y）推断为曲面', () => {
    const c = classify('z = x^2 + y^2');
    if (c.intent !== 'figure') throw new Error('not figure');
    expect(c.spec.kind).toBe('surface3d');
  });

  it('z = 只含 x 时是普通赋值，不是曲面', () => {
    expect(classify('z = x^2').intent).toBe('statement');
  });

  it('普通赋值保持 statement', () => {
    expect(classify('a = 3').intent).toBe('statement');
    expect(classify('M = [1,2;3,4]').intent).toBe('statement');
    expect(classify('a == b').intent).toBe('statement');
  });
});

describe('classifyLine — 裸表达式与 autoPlot 开关', () => {
  it('含自由 x 的裸表达式在 autoPlot 开时成图（标记为推断）', () => {
    const c = classify('sin(x)');
    if (c.intent !== 'figure') throw new Error('not figure');
    expect(c.inferred).toBe(true);
    expect(c.spec.kind).toBe('cartesian');
  });

  it('autoPlot 关时降级为 statement', () => {
    expect(classify('sin(x)', false).intent).toBe('statement');
  });

  it('不含 x 的表达式是 statement', () => {
    expect(classify('2+2').intent).toBe('statement');
    expect(classify('max(1,2)').intent).toBe('statement');
  });

  it('不要把 exp / max 里的字母误判成变量 x', () => {
    expect(classify('exp(2)').intent).toBe('statement');
    expect(classify('max(3,4)').intent).toBe('statement');
  });
});
