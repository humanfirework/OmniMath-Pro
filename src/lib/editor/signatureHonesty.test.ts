/**
 * 函数文档的诚实性（§P0，作者第 1/5/6 条）。
 *
 * 起因是实测出来的一个数字：`FUNCTIONS` 有 92 个名字，而 `MATLAB_SIGNATURES` 只有 81 个，
 * 剩下的走 `getFunctionInfo` 的兜底 —— 它会返回 `{ signature: 'name(...)', doc: 'name' }`。
 * 于是 hover `plot3d` 显示的是 `plot3d(...)`，文档栏写着 "plot3d"：
 * **一行看起来像文档、其实什么也没说的东西**，而且缺签名的恰好是最需要提示的
 * 命令族（plot3d / surface / polar / fplot）与反三角函数。
 *
 * 本文件锁三件事：
 *  1. 任何返回值都不许带 `(...)` 这种占位签名，doc 也不许等于函数名本身；
 *  2. 仍然**没有**文档的函数钉成只减不增的名单（补一个就从这里删一个，
 *     而且必须是有代码出处的才许补，见 VERIFIED_SIGNATURES 的注释）；
 *  3. 有出处的几个必须真的给出参数（否则这条测试等于零）。
 */

import { describe, it, expect } from 'vitest';
import { FUNCTIONS, getFunctionInfo } from './mathLanguage';

describe('hover / 补全不许编造签名', () => {
  it('函数表本身不为空（否则下面全是空转）', () => {
    expect(FUNCTIONS.length).toBeGreaterThan(60);
  });

  /**
   * 写在 MATLAB_SIGNATURES **里面**的占位签名。
   * `legend` 是实测出来的错配：它只出现在关键字表（`mathLanguage.ts:44`、
   * `semanticCheck.ts:39`），引擎里没有任何执行分支 —— 编辑器承诺了一个运行时
   * 不存在的命令。实现它还是把它从承诺里撤下，是功能决定，不在本轮顺手改语义；
   * 但这条判据让它不能再被当成"已有文档"。名单只减不增。
   */
  const PLACEHOLDER_SIGNATURES: string[] = ['legend'];

  it('任何签名都不许是占位符，文档不许就是函数名本身', () => {
    const offenders: string[] = [];
    for (const name of FUNCTIONS) {
      const info = getFunctionInfo(name);
      if (!info) continue; // 如实返回 null 是允许的
      const knownPlaceholder = PLACEHOLDER_SIGNATURES.includes(name);
      if (info.signature.includes('(...)') && !knownPlaceholder) {
        offenders.push(`${name} 的签名是占位符 ${info.signature}`);
      }
      if (info.doc.trim() === name) offenders.push(`${name} 的文档就是函数名本身`);
    }
    expect(offenders, offenders.join('；')).toEqual([]);
  });

  it('有出处的签名必须真的给出参数', () => {
    expect(getFunctionInfo('plot3d')?.signature).toContain('x');
    expect(getFunctionInfo('lg')?.signature).toBe('lg(x)');
    expect(getFunctionInfo('arcsin')?.signature).toBe('arcsin(x)');
    // lg 与 log 的区别是本项目最容易踩的坑之一，文档里必须说出来
    expect(getFunctionInfo('lg')?.doc).toContain('10');
  });

  /**
   * 目前仍然没有可靠文档的函数。**只能变短**：
   * 每一条都得先去代码里找到参数形态才能补进签名表，不许凭记忆写。
   */
  const DOCLESS: string[] = ['plot2d', 'polar'];

  it('未文档化函数不得超过名单，且名单不得留已补好的项', () => {
    const missing = FUNCTIONS.filter((n) => getFunctionInfo(n) === null);
    const newly = missing.filter((n) => !DOCLESS.includes(n));
    expect(newly, `这些函数没有文档也没进名单：${newly.join(', ')}`).toEqual([]);
    const stale = DOCLESS.filter((n) => !missing.includes(n) && FUNCTIONS.includes(n));
    expect(stale, `这些已经补好签名，请从 DOCLESS 删除：${stale.join(', ')}`).toEqual([]);
    // 名单本身要有东西，否则这条判据是空的
    expect(DOCLESS.length).toBeGreaterThan(0);
    const stillPlaceholder = PLACEHOLDER_SIGNATURES.filter(
      (n) => !getFunctionInfo(n)?.signature.includes('(...)'),
    );
    expect(stillPlaceholder, `这些占位签名已经不再是占位符，请从名单删除：${stillPlaceholder.join(', ')}`).toEqual([]);
  });
});
