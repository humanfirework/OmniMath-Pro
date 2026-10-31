import { beforeEach, describe, expect, it } from 'vitest';
import { useBoardStore } from './boardStore';
import type { BoardObject } from '@/lib/board/types';

/**
 * 撤销/重做从「整包快照数组」换成了 store 里的 patch。
 * 这里锁住四条最容易回归的语义：
 *   1) 一次动作 = 一条撤销
 *   2) 撤销后能原样重做
 *   3) 删除会连带清理选中态
 *   4) 新动作清空重做栈
 */

const stroke = (id: string): BoardObject => ({
  id,
  kind: 'stroke',
  style: { color: '#000', width: 2 },
  points: [{ x: 0, y: 0 }],
  mode: 'pen',
});

beforeEach(() => {
  useBoardStore.setState({
    doc: { version: 2, objects: [], view: { k: 1, x: 0, y: 0 }, background: 'dot' },
    selection: [],
    undo: [],
    redo: [],
    hydrated: true,
    skippedOnLoad: 0,
    persistError: null,
  });
});

describe('boardStore 撤销/重做', () => {
  it('一次 add 产生一条撤销，撤销后能重做回来', () => {
    const s = useBoardStore.getState();
    s.addObject(stroke('a'));
    s.addObject(stroke('b'));
    expect(useBoardStore.getState().doc.objects).toHaveLength(2);
    expect(useBoardStore.getState().undo).toHaveLength(2);

    useBoardStore.getState().undoStep();
    expect(useBoardStore.getState().doc.objects.map((o) => o.id)).toEqual(['a']);
    expect(useBoardStore.getState().redo).toHaveLength(1);

    useBoardStore.getState().redoStep();
    expect(useBoardStore.getState().doc.objects.map((o) => o.id)).toEqual(['a', 'b']);
  });

  it('新动作会清空重做栈（分支后不能再重做旧分支）', () => {
    const s = useBoardStore.getState();
    s.addObject(stroke('a'));
    useBoardStore.getState().undoStep();
    expect(useBoardStore.getState().redo).toHaveLength(1);

    useBoardStore.getState().addObject(stroke('c'));
    expect(useBoardStore.getState().redo).toHaveLength(0);
    expect(useBoardStore.getState().doc.objects.map((o) => o.id)).toEqual(['c']);
  });

  it('删除会从选中态里剔除，且可撤销', () => {
    const s = useBoardStore.getState();
    s.addObject(stroke('a'));
    s.addObject(stroke('b'));
    useBoardStore.getState().setSelection(['a', 'b']);

    useBoardStore.getState().removeObjects(['a']);
    expect(useBoardStore.getState().doc.objects.map((o) => o.id)).toEqual(['b']);
    expect(useBoardStore.getState().selection).toEqual(['b']);

    useBoardStore.getState().undoStep();
    expect(useBoardStore.getState().doc.objects.map((o) => o.id)).toEqual(['a', 'b']);
  });

  it('整表替换只记一条撤销（绘制完成的提交路径）', () => {
    useBoardStore.getState().addObject(stroke('a'));
    const before = useBoardStore.getState().undo.length;

    useBoardStore.getState().replaceAll([stroke('a'), stroke('b')]);
    expect(useBoardStore.getState().undo.length).toBe(before + 1);
    expect(useBoardStore.getState().doc.objects).toHaveLength(2);
  });

  it('撤销栈有上限，不会无限增长', () => {
    for (let i = 0; i < 60; i++) {
      useBoardStore.getState().addObject(stroke(`s${i}`));
    }
    expect(useBoardStore.getState().undo).toHaveLength(50);
  });
});
