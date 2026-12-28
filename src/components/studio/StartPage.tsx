'use client';

/**
 * 起始页 —— 画布上还什么都没有的时候，这里是一张「可以马上动笔的纸」。
 *
 * 设计原则：
 *  - 不是卡片墙、不是功能列表：只有一行标题、一句说明、一张短例子表。
 *  - 每一条例子都真的能点：写进草稿 → 自动运行 → 结果立刻出现在画布上。
 *    例子本身就是教程，不需要另外的引导层。
 *  - 2D 页只列 2D 例子，3D 页只列 3D 例子；点了就能在当前舞台看到图。
 *  - 另有三份内置示例文档：一次把整份草稿写好，省去从零敲。
 */

import { useCallback } from 'react';
import { OmniMark } from '@/components/BrandMark';
import { useT } from '@/lib/i18n';
import { useFileSystemStore } from '@/lib/store/fileSystemStore';
import { useStudioStore } from '@/lib/store/studioStore';

type ExampleKey = 'sine' | 'tan' | 'circle' | 'solve' | 'integral' | 'matrix' | 'saddle' | 'parab' | 'wave' | 'ripple';
type DocKey = 'calculus' | 'algebra' | 'surfaces';

interface Example {
  key: ExampleKey;
  expr: string;
  tool: 'plot2d' | 'plot3d';
}

interface SampleDoc {
  key: DocKey;
  lines: string[];
  tool: 'plot2d' | 'plot3d';
}

const EXAMPLES: Example[] = [
  { key: 'sine', expr: 'sin(x)', tool: 'plot2d' },
  { key: 'tan', expr: 'tan(x)', tool: 'plot2d' },
  { key: 'circle', expr: 'sqrt(1 - x^2)', tool: 'plot2d' },
  { key: 'solve', expr: 'solve(x^2 - 5*x + 6, x)', tool: 'plot2d' },
  { key: 'integral', expr: 'integrate(x^2, x)', tool: 'plot2d' },
  { key: 'matrix', expr: 'A = [1, 2; 3, 4]', tool: 'plot2d' },
  { key: 'saddle', expr: 'plot3d(x^2 - y^2)', tool: 'plot3d' },
  { key: 'parab', expr: 'plot3d(x^2 + y^2)', tool: 'plot3d' },
  { key: 'wave', expr: 'plot3d(sin(x) * cos(y))', tool: 'plot3d' },
  { key: 'ripple', expr: 'plot3d(sin(sqrt(x^2 + y^2)))', tool: 'plot3d' },
];

/** 内置示例文档：每份都是可以直接跑通的草稿。 */
const SAMPLE_DOCS: SampleDoc[] = [
  {
    key: 'calculus',
    tool: 'plot2d',
    lines: ['sin(x)', 'diff(sin(x), x)', 'integrate(x^2, x)', 'limit(sin(x)/x, x, 0)'],
  },
  {
    key: 'algebra',
    tool: 'plot2d',
    lines: ['solve(x^2 - 5*x + 6, x)', 'A = [1, 2; 3, 4]', 'det(A)', 'inv(A)'],
  },
  {
    key: 'surfaces',
    tool: 'plot3d',
    lines: ['plot3d(x^2 - y^2)', 'plot3d(sin(x) * cos(y))'],
  },
];

export function StartPage() {
  const t = useT();
  const tool = useStudioStore((s) => s.tool);

  const insert = useCallback((ex: Example) => {
    // 写进当前文档 → useSheetRun 的防抖会自动重算，结果和手输完全一致。
    useFileSystemStore.getState().appendToActiveDoc(ex.expr);
  }, []);

  const loadDoc = useCallback((doc: SampleDoc) => {
    const fs = useFileSystemStore.getState();
    const id = fs.activeFileId ?? fs.ensureDraft();
    fs.updateDocText(id, doc.lines.join('\n'));
  }, []);

  const list = EXAMPLES.filter((ex) => ex.tool === tool);
  const docs = SAMPLE_DOCS.filter((d) => d.tool === tool);

  return (
    <section className="omni-start" aria-label={t('studio.startEyebrow')}>
      <OmniMark className="omni-start-mark omni-accent" />
      <p className="omni-start-eyebrow">{t('studio.startEyebrow')}</p>
      <h2 className="omni-start-title">{t('studio.startTitle')}</h2>
      <p className="omni-start-lead">{tool === 'plot3d' ? t('studio.startLead3d') : t('studio.startLead')}</p>

      <ul className="omni-start-list" aria-label={t('studio.startTry')}>
        {list.map((ex) => (
          <li key={ex.key}>
            <button type="button" className="omni-start-item" onClick={() => insert(ex)}>
              <span className="omni-start-expr">{ex.expr}</span>
              <span className="omni-start-cap">{t(`studio.startExamples.${ex.key}`)}</span>
            </button>
          </li>
        ))}
      </ul>

      <p className="omni-start-hint">{t('studio.startHint')}</p>

      {docs.length > 0 && (
        <div className="omni-start-docs">
          <span>{t('studio.startDocs')}</span>
          {docs.map((d) => (
            <button key={d.key} type="button" className="omni-start-doc" onClick={() => loadDoc(d)}>
              {t(`studio.startDoc${d.key[0].toUpperCase()}${d.key.slice(1)}` as 'studio.startDocCalculus')}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}