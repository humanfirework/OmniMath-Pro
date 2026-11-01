import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * 设计令牌棘轮（ratchet）—— 只许降，不许升。
 *
 * 为什么需要这个测试：界面的「不统一」不是一次性问题，是每次加功能时
 * 顺手多写一个 `text-primary`、多写一档 `bg-xxx/17` 累积出来的。
 * 上一轮做过一次大收敛（142 种底色、274 处强调色），但没有任何机制
 * 阻止它在三个月后长回去。
 *
 * 规则：数字只能往下改。若某个改动确实需要新增（比如新的语义色），
 * 必须同时修改这里的常量 —— 让「又多了一个」变成一次显式决定，
 * 而不是一次无意识的复制粘贴。
 */

const ROOT = join(process.cwd(), 'src');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === '__tests__') continue;
      walk(full, out);
    } else if (entry.endsWith('.tsx') || entry.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

const FILES = walk(ROOT).map((path) => ({
  path: relative(ROOT, path).replace(/\\/g, '/'),
  text: readFileSync(path, 'utf8'),
}));

/** 统计所有 tsx 里某个子串出现的总次数。 */
function countAll(needle: string): number {
  let n = 0;
  for (const f of FILES) {
    if (!f.path.endsWith('.tsx')) continue;
    n += f.text.split(needle).length - 1;
  }
  return n;
}

/** 收集所有 bg-* 工具类的去重取值。 */
function distinctBackgrounds(): string[] {
  const set = new Set<string>();
  const re = /\bbg-[a-z0-9-]+(?:\/[0-9]+)?/g;
  for (const f of FILES) {
    if (!f.path.endsWith('.tsx')) continue;
    for (const m of f.text.matchAll(re)) set.add(m[0]);
  }
  return [...set].sort();
}

/** 组件内自建的色板数组（应当只有一个来源：lib/theme/series.ts）。 */
function paletteArrays(): string[] {
  const hits: string[] = [];
  const re = /(?:const|export const)\s+([A-Za-z_]*(?:COLOR|PALETTE)[A-Za-z_]*)\s*=\s*\[/g;
  for (const f of FILES) {
    for (const m of f.text.matchAll(re)) hits.push(`${f.path}:${m[1]}`);
  }
  return hits.sort();
}

/**
 * 基线。改动这些数字必须是有意识的决定。
 * 目标值写在注释里，方便下一轮知道要往哪收。
 */
const BASELINE = {
  /** 目标 ≤120：只保留主按钮 / 当前 tab / 选中态 / 焦点环。 */
  textPrimary: 268,
  /** 目标 ≤20：收敛到 surface-0..3 + sunken 五层。 */
  backgrounds: 144,
  /** 目标 1：全部走 lib/theme/series.ts。 */
  palettes: 8,
};

describe('设计令牌棘轮', () => {
  it('强调色（text-primary）不再增加', () => {
    const n = countAll('text-primary');
    expect(n, `text-primary 从 ${BASELINE.textPrimary} 涨到 ${n}，请改用 muted-foreground`).toBeLessThanOrEqual(
      BASELINE.textPrimary,
    );
  });

  it('背景取值数量不再增加', () => {
    const list = distinctBackgrounds();
    expect(
      list.length,
      `bg-* 取值从 ${BASELINE.backgrounds} 涨到 ${list.length}：\n${list.join(' ')}`,
    ).toBeLessThanOrEqual(BASELINE.backgrounds);
  });

  it('色板数组只有一个来源', () => {
    const list = paletteArrays();
    expect(
      list.length,
      `组件内自建色板从 ${BASELINE.palettes} 涨到 ${list.length}，请改用 lib/theme/series.ts：\n${list.join('\n')}`,
    ).toBeLessThanOrEqual(BASELINE.palettes);
  });
});
