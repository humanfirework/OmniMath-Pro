'use client';

/**
 * 起始页 —— 画布上还什么都没有的时候，这里是一张「可以马上动笔的纸」。
 *
 * 设计原则：
 *  - 不是卡片墙、不是功能列表：只有一行标题、一句说明、一张短例子表。
 *  - 每一条例子都真的能点：写进草稿 → 自动运行 → 结果立刻出现在画布上。
 *    例子本身就是教程，不需要另外的引导层。
 *  - 2D 页只列 2D 例子，3D 页只列 3D 例子；点了就能在当前舞台看到图。
 */

import { useCallback } from 'react';
import { useT } from '@/lib/i18n';
import { useFileSystemStore } from '@/lib/store/fileSystemStore';
import { useStudioStore } from '@/lib/store/studioStore';

type ExampleKey = 'sine' | 'tan' | 'circle' | 'solve' | 'integral' | 'matrix' | 'saddle' | 'parab' | 'wave' | 'ripple';

interface Example {
  key: ExampleKey;
  expr: string;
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

export function StartPage() {
  const t = useT();
  const tool = useStudioStore((s) => s.tool);

  const insert = useCallback((ex: Example) => {
    // 写进当前文档 → useSheetRun 的防抖会自动重算，结果和手输完全一致。
    useFileSystemStore.getState().appendToActiveDoc(ex.expr);
  }, []);

  const list = EXAMPLES.filter((ex) => ex.tool === tool);

  return (
    <section className="omni-start" aria-label={t('studio.startEyebrow')}>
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
    </section>
  );
}