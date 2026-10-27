/**
 * 执行层：逐行结果、分节重置、失败必须带行号。
 *
 * 这一层是「脚本写了但什么都没发生」的最后一道防线 —— 任何一行失败
 * 都必须留下一条诊断，而且诊断要指到具体行。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { resetScope } from '@/lib/engine';
import { compileDocument } from '../compile';
import { runCompiled } from '../run';
import { DIAGNOSTIC_CODE } from '../diagnostic';

async function run(source: string) {
  const compiled = compileDocument(source, { docId: 'doc', mode: 'simple' });
  const output = await runCompiled(compiled, { mode: 'simple' });
  return { compiled, ...output };
}

beforeEach(() => {
  resetScope();
});

describe('runCompiled — 正常脚本', () => {
  it('逐行产出 outcomes，顺序与源码一致', async () => {
    const { outcomes } = await run('a = 2\nplot(a*x)');
    expect(outcomes).toHaveLength(2);
    expect(outcomes[0].line.span.startLine).toBe(1);
    expect(outcomes[1].line.span.startLine).toBe(2);
    expect(outcomes[0].diagnostic).toBeNull();
    expect(outcomes[1].diagnostic).toBeNull();
  });

  it('plot(...) 把 plotExpression 带到结果里', async () => {
    const { outcomes } = await run('plot(sin(x))');
    expect(outcomes[0].result.plotExpression).toBeTruthy();
    expect(outcomes[0].result.plotType).toBe('cartesian');
  });
});

describe('runCompiled — 分节', () => {
  it('--- 记入 sectionStarts 且重置作用域', async () => {
    const { outcomes, sectionStarts } = await run('a = 1\n---\na + 1');
    expect(sectionStarts).toEqual([2]);
    // `---` 本身不产出结果行
    expect(outcomes).toHaveLength(2);
    // 重置之后 a 不再存在 → 第三行必须报错，而不是悄悄用旧值算出 2
    const last = outcomes[outcomes.length - 1];
    expect(last.result.success).toBe(false);
    expect(last.diagnostic?.code).toBe(DIAGNOSTIC_CODE.undefinedVariable);
  });
});

describe('runCompiled — 失败必须可定位', () => {
  it('未定义变量 → OM2002，带行号', async () => {
    const { outcomes, diagnostics } = await run('a = 1\nsin(y)');
    expect(diagnostics).toHaveLength(1);
    const d = diagnostics[0];
    expect(d.code).toBe(DIAGNOSTIC_CODE.undefinedVariable);
    expect(d.span.startLine).toBe(2);
    expect(d.messageKey).toBe('diagUndefinedVariable');
    expect(outcomes[1].diagnostic?.id).toBe(d.id);
  });

  it('一行失败不影响后续行继续执行（与 MATLAB 脚本一致）', async () => {
    const { outcomes } = await run('sin(y)\nplot(cos(x))');
    expect(outcomes).toHaveLength(2);
    expect(outcomes[0].result.success).toBe(false);
    expect(outcomes[1].result.success).toBe(true);
    expect(outcomes[1].result.plotExpression).toBeTruthy();
  });

  it('注释与参数指令不产出结果行', async () => {
    const { outcomes } = await run('# 说明\n#@param A = 2 min=0 max=4\nA + 1');
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].line.span.startLine).toBe(3);
  });
});
