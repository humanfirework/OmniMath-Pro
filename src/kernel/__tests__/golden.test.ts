/**
 * OmniMath Kernel — golden corpus 测试
 *
 * 基准文件：bench/golden/corpus.json
 * 更新基准：GENERATE_GOLDEN=1 npx vitest run src/kernel/__tests__/golden.test.ts
 *
 * 为什么需要它：P1 把旧引擎包进能力层，最怕的是「看起来一样、数值悄悄
 * 变了」（log 底数、断点处理、复数符号）。golden 把当前行为冻结成指纹，
 * 任何变化都会在 CI 里变成显式 diff，而不是用户侧的口碑问题。
 */

import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { capabilities } from '../capabilities';
import { GOLDEN_CASES } from './golden-cases';
import { nearlyEqual, signatureOf, type GoldenSignature } from './signature';

const CORPUS_PATH = resolve(process.cwd(), 'bench/golden/corpus.json');
const REGENERATE = process.env.GENERATE_GOLDEN === '1';

interface CorpusEntry {
  id: string;
  capability: string;
  input: unknown;
  note?: string;
  signature: GoldenSignature;
}

async function computeEntries(): Promise<CorpusEntry[]> {
  const entries: CorpusEntry[] = [];
  for (const goldenCase of GOLDEN_CASES) {
    const result = await capabilities.invoke(goldenCase.capability, goldenCase.input);
    entries.push({
      id: goldenCase.id,
      capability: goldenCase.capability,
      input: goldenCase.input,
      note: goldenCase.note,
      signature: signatureOf(result),
    });
  }
  return entries;
}

/** 带浮点容差的签名比较，返回差异说明（空数组 = 一致）。 */
export function diffSignature(expected: GoldenSignature, actual: GoldenSignature): string[] {
  const issues: string[] = [];
  const keys: Array<keyof GoldenSignature> = ['ok', 'kind', 'display', 'source', 'latex'];
  for (const key of keys) {
    if (JSON.stringify(expected[key] ?? null) !== JSON.stringify(actual[key] ?? null)) {
      issues.push(`${key}: 期望 ${JSON.stringify(expected[key])}，实际 ${JSON.stringify(actual[key])}`);
    }
  }
  if (expected.shape || actual.shape) {
    if (JSON.stringify(expected.shape) !== JSON.stringify(actual.shape)) {
      issues.push(`shape: 期望 ${JSON.stringify(expected.shape)}，实际 ${JSON.stringify(actual.shape)}`);
    }
  }
  if (expected.number !== undefined || actual.number !== undefined) {
    if (expected.number === undefined || actual.number === undefined) {
      issues.push(`number: 期望 ${expected.number}，实际 ${actual.number}`);
    } else if (!nearlyEqual(expected.number, actual.number)) {
      issues.push(`number: 期望 ${expected.number}，实际 ${actual.number}`);
    }
  }
  if (expected.im !== undefined || actual.im !== undefined) {
    if (expected.im === undefined || actual.im === undefined) {
      issues.push(`im: 期望 ${expected.im}，实际 ${actual.im}`);
    } else if (!nearlyEqual(expected.im, actual.im)) {
      issues.push(`im: 期望 ${expected.im}，实际 ${actual.im}`);
    }
  }
  if (expected.curve || actual.curve) {
    const e = expected.curve;
    const a = actual.curve;
    if (!e || !a) {
      issues.push('curve: 一侧缺失');
    } else {
      if (e.count !== a.count) issues.push(`curve.count: 期望 ${e.count}，实际 ${a.count}`);
      if (e.finite !== a.finite) issues.push(`curve.finite: 期望 ${e.finite}，实际 ${a.finite}`);
      if (e.nan !== a.nan) issues.push(`curve.nan: 期望 ${e.nan}，实际 ${a.nan}`);
      if (!nearlyEqual(e.checksum, a.checksum, 1e-9)) {
        issues.push(`curve.checksum: 期望 ${e.checksum}，实际 ${a.checksum}`);
      }
      if (JSON.stringify(e.head) !== JSON.stringify(a.head)) {
        issues.push(`curve.head: 期望 ${JSON.stringify(e.head)}，实际 ${JSON.stringify(a.head)}`);
      }
    }
  }
  return issues;
}

describe('kernel golden corpus', () => {
  it('输出与基准指纹一致', async () => {
    const entries = await computeEntries();

    if (REGENERATE || !existsSync(CORPUS_PATH)) {
      mkdirSync(dirname(CORPUS_PATH), { recursive: true });
      writeFileSync(
        CORPUS_PATH,
        `${JSON.stringify(
          {
            version: 1,
            note: '由 GOLDEN_CORPUS 测试生成；更新需显式 GENERATE_GOLDEN=1 并在 PR 里说明原因。',
            entries,
          },
          null,
          2,
        )}\n`,
        'utf8',
      );
      if (REGENERATE) return;
    }

    const corpus = JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as {
      entries: CorpusEntry[];
    };
    expect(corpus.entries.length).toBe(GOLDEN_CASES.length);

    const expectedById = new Map(corpus.entries.map((entry) => [entry.id, entry.signature]));
    const mismatches: string[] = [];
    for (const entry of entries) {
      const expected = expectedById.get(entry.id);
      if (!expected) {
        mismatches.push(`${entry.id}: 基准缺少该用例`);
        continue;
      }
      const issues = diffSignature(expected, entry.signature);
      if (issues.length > 0) mismatches.push(`${entry.id} -> ${issues.join(' | ')}`);
    }
    expect(mismatches).toEqual([]);
  });
});
