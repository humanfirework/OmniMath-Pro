/**
 * 蓝图结果窗口的「数字来路」不能在这一跳丢掉。
 *
 * §30 给每个节点算出了 `PipelineNode.provenance`（精确 / 数值带界 / 未算出），
 * 预览面板有徽章、节点卡片有小圆点，但蓝图自己的**结果浮窗**没有 ——
 * 因为浮窗面板是 `pushRunResults` 里**新建的对象**，字段在这个跳点被静默丢弃。
 * 这是本项目反复出现的一类缺陷（§34 的"引擎读的键面板不写"、§39 的"桥被删了注释还在"）：
 * 数据在源头是对的，在换形状的那一步丢掉，而类型是可选的，所以没有任何地方报错。
 *
 * 这里锁两层：
 *  1) 存储层：`addRunResult` 必须原样保留 provenance（不丢、不改写）；
 *  2) 结构层：`pushRunResults` 里每一个新建结果面板的 `add({ ... })` 都必须带 provenance。
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useRunResultsStore } from '@/lib/store/runResultsStore';
import type { ResultProvenance } from '@/lib/engine/provenance';
import { describeProvenance } from '@/lib/engine/provenance';

const NUMERIC: ResultProvenance = {
  status: 'NUMERIC',
  significantDigits: 7,
  errorBound: 1e-9,
  method: '自适应 Gauss-Legendre',
};

describe('运行结果面板携带数字来路', () => {
  beforeEach(() => {
    useRunResultsStore.getState().clearPanels();
  });

  it('addRunResult 原样保留 provenance（存储层不丢字段）', () => {
    const p = useRunResultsStore.getState().addRunResult({
      title: '∫₀¹ x² dx',
      kind: 'plot',
      curves: [{ id: 'c1', color: '#fff', width: 2, points: [[0, 0], [1, 1]] }],
      provenance: NUMERIC,
    });
    const stored = useRunResultsStore.getState().panels.find((x) => x.id === p.id);
    expect(stored?.provenance).toEqual(NUMERIC);
    // 徽章文案与存储字段同源：断言的是**用户会看到的那句话**，不是内部枚举
    const badge = describeProvenance(stored?.provenance);
    expect(badge.visible).toBe(true);
    expect(badge.label).toContain('数值');
    expect(badge.detail).toContain('7');
  });

  it('没有来路可说时留空，而不是补一个假的「已验证」', () => {
    const p = useRunResultsStore.getState().addRunResult({
      title: '示意图',
      kind: 'curves',
      curves: [{ id: 'c1', color: '#fff', width: 2 }],
    });
    expect(useRunResultsStore.getState().panels[0].provenance).toBeUndefined();
    expect(describeProvenance(p.provenance).visible).toBe(false);
  });
});

describe('蓝图 → 结果浮窗的每个构造点都转发 provenance', () => {
  const src = readFileSync(
    join(process.cwd(), 'src/components/workbench/nodes/NodePipeline.tsx'),
    'utf8',
  );

  /** 抓出 `pushRunResults` / `pushTransferResults` 里每个 `add({ ... })` 的参数体。 */
  function addCallBodies(text: string): string[] {
    const out: string[] = [];
    const re = /\badd\(\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      let i = re.lastIndex - 1; // 指向 `{`
      let depth = 0;
      const from = i;
      for (; i < text.length; i++) {
        const ch = text[i];
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) break;
        }
      }
      out.push(text.slice(from, i + 1));
    }
    return out;
  }

  const bodies = addCallBodies(src);

  it('扫描本身要有东西可扫（否则这条会空转变绿）', () => {
    expect(bodies.length).toBeGreaterThanOrEqual(5);
  });

  it('每个结果面板构造点都带 provenance', () => {
    const missing = bodies
      .map((b, i) => ({ b, i }))
      .filter(({ b }) => !/\bprovenance:/.test(b))
      .map(({ b }) => b.replace(/\s+/g, ' ').slice(0, 90));
    expect(missing, `这些结果面板没有数字来路：${JSON.stringify(missing)}`).toEqual([]);
  });
});
