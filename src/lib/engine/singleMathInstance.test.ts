import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * 单一求值实例（ratchet）。
 *
 * `src/lib/engine/mathInstance.ts` 的头注释记录过各模块自建 mathjs 实例的
 * 三类后果：语义漂移（log(100) 在控制台是 2、在图里是 4.605）、用户变量
 * 不可见、每个实例约 1 MB 的启动开销。新工作台的第一版就重蹈过一次：
 * 三个私有实例，于是同一个应用里同一个表达式有两个答案。
 *
 * 这里锁两件事：
 *  1. 引擎目录（src/lib/engine）之外不得自建实例；
 *  2. 引擎之外对 mathjs 的**值导入**文件清单只减不增（`import type` 不算）。
 * 要用数学，一律从 `@/lib/engine` 导入。
 */

const ROOT = join(process.cwd(), 'src');
const ENGINE_DIR = 'lib/engine/';

/** 引擎之外仍然直接值导入 mathjs 的文件。修掉一个就从这里删一个。 */
const KNOWN_DIRECT_MATHJS = [
  'components/workbench/linalg/EigenVisualizer.tsx',
  'components/workbench/linalg/QuadraticFormViz.tsx',
  'components/workbench/linalg/Transform2D.tsx',
  'lib/editor/syntaxCheck.ts',
];

function walk(dir: string, out: { path: string; text: string }[] = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      if (entry.includes('.test.')) continue;
      out.push({ path: relative(ROOT, full).split('\\').join('/'), text: readFileSync(full, 'utf8') });
    }
  }
  return out;
}

function stripComment(line: string): string {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//') || trimmed.startsWith('*')) return '';
  return line;
}

/** 这一行是否从 mathjs 做了「值导入」。 */
function isValueImport(line: string): boolean {
  const code = stripComment(line);
  if (!code || !code.includes('mathjs')) return false;
  if (code.trimStart().startsWith('import type')) return false;
  if (!code.trimStart().startsWith('import')) return false;
  const braceStart = code.indexOf('{');
  const braceEnd = code.indexOf('}');
  if (braceStart !== -1 && braceEnd !== -1) {
    const names = code
      .slice(braceStart + 1, braceEnd)
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.startsWith('type '));
    return names.length > 0;
  }
  return true;
}

/** 这一行是否在自建 mathjs 实例。 */
function createsInstance(line: string): boolean {
  const code = stripComment(line);
  return code.includes('create(all');
}

describe('单一求值实例', () => {
  const FILES = walk(ROOT);

  it('引擎之外不得自建 mathjs 实例', () => {
    const offenders: string[] = [];
    for (const f of FILES) {
      if (f.path.startsWith(ENGINE_DIR)) continue;
      f.text.split('\n').forEach((line, i) => {
        if (createsInstance(line)) offenders.push(`${f.path}:${i + 1}`);
      });
    }
    expect(offenders, `请改为从 @/lib/engine 导入共享实例：\n${offenders.join('\n')}`).toEqual([]);
  });

  it('引擎之外直接值导入 mathjs 的文件只减不增', () => {
    const offenders: string[] = [];
    const direct = new Set<string>();
    for (const f of FILES) {
      if (f.path.startsWith(ENGINE_DIR)) continue;
      f.text.split('\n').forEach((line, i) => {
        if (!isValueImport(line)) return;
        direct.add(f.path);
        if (!KNOWN_DIRECT_MATHJS.includes(f.path)) offenders.push(`${f.path}:${i + 1}`);
      });
    }
    expect(offenders, `请改为从 @/lib/engine 导入：\n${offenders.join('\n')}`).toEqual([]);
    const stale = KNOWN_DIRECT_MATHJS.filter((p) => !direct.has(p));
    expect(stale, `这些文件已不再直接值导入 mathjs，请从清单删除：${stale.join(', ')}`).toEqual([]);
  });

  it('共享实例本身存在，且对 log 做了以 10 为底的覆盖', () => {
    const src = readFileSync(join(ROOT, 'lib/engine/mathInstance.ts'), 'utf8');
    expect(src.includes('create(all)')).toBe(true);
    expect(src.includes('log10')).toBe(true);
  });
});
