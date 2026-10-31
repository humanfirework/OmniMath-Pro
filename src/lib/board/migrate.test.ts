import { describe, expect, it } from 'vitest';
import { migrateV1ToV2 } from './migrate';

/**
 * 迁移是这次改数据结构的唯一风险点：老用户的板子存在 localStorage 里，
 * 迁错了就是「打开白板发现画没了」。所以每条规则都钉一个用例。
 */
describe('白板 v1 → v2 迁移', () => {
  it('普通笔迹变成 stroke 对象，点与颜色宽度逐项保留', () => {
    const { doc, migrated, fromLegacy } = migrateV1ToV2({
      strokes: [
        {
          id: 's1',
          points: [
            { x: 1, y: 2, w: 4 },
            { x: 3, y: 4 },
          ],
          color: '#123456',
          width: 6,
          style: 'pen',
        },
      ],
      background: 'grid',
    });

    expect(fromLegacy).toBe(true);
    expect(migrated).toBe(1);
    expect(doc.background).toBe('grid');
    expect(doc.objects[0]).toMatchObject({
      id: 's1',
      kind: 'stroke',
      mode: 'pen',
      style: { color: '#123456', width: 6 },
    });
    const stroke = doc.objects[0];
    expect(stroke.kind === 'stroke' && stroke.points[1]).toEqual({ x: 3, y: 4 });
  });

  it('橡皮笔迹保留，不会被丢掉（丢掉会让擦掉的内容重新出现）', () => {
    const { doc } = migrateV1ToV2({
      strokes: [{ id: 'e1', points: [{ x: 0, y: 0 }], color: '#fff', width: 8, style: 'eraser' }],
    });
    const obj = doc.objects[0];
    expect(obj.kind).toBe('stroke');
    expect(obj.kind === 'stroke' && obj.mode).toBe('eraser');
  });

  it('图形工具画的东西变成 shape，端点取首尾两点', () => {
    const { doc } = migrateV1ToV2({
      strokes: [
        {
          id: 'r1',
          points: [
            { x: 10, y: 20 },
            { x: 30, y: 40 },
          ],
          color: '#000',
          width: 2,
          style: 'pen',
          shape: 'rect',
        },
      ],
    });
    const obj = doc.objects[0];
    expect(obj.kind).toBe('shape');
    if (obj.kind === 'shape') {
      expect(obj.shape).toBe('rect');
      expect(obj.a).toEqual({ x: 10, y: 20 });
      expect(obj.b).toEqual({ x: 30, y: 40 });
    }
  });

  it('旧坐标轴标记为「未标定」——它的刻度是固定值，不可信', () => {
    const { doc } = migrateV1ToV2({
      strokes: [
        {
          id: 'ax',
          points: [
            { x: 0, y: 0 },
            { x: 100, y: 100 },
          ],
          color: '#000',
          width: 1,
          style: 'pen',
          shape: 'axes',
        },
      ],
    });
    const obj = doc.objects[0];
    expect(obj.kind).toBe('axes');
    expect(obj.kind === 'axes' && obj.uncalibrated).toBe(true);
  });

  it('像素画与手绘识别结果都保留为标记', () => {
    const { doc } = migrateV1ToV2({
      strokes: [
        { id: 'p', points: [{ x: 1, y: 1 }], color: '#000', width: 4, style: 'pen', pixel: true },
        { id: 'c', points: [{ x: 1, y: 1 }], color: '#000', width: 4, style: 'pen', recognized: 'circle' },
      ],
    });
    expect(doc.objects[0].kind === 'stroke' && doc.objects[0].pixel).toBe(true);
    expect(doc.objects[1].kind === 'stroke' && doc.objects[1].legacyHint).toBe('circle');
  });

  it('坏数据被跳过并计数，好数据照常迁移', () => {
    const { doc, migrated, skipped } = migrateV1ToV2({
      strokes: [
        { id: 'ok', points: [{ x: 0, y: 0 }], color: '#000', width: 1, style: 'pen' },
        { id: 'bad', points: 'nope' },
        { id: 'bad2' },
        null,
      ],
    });
    expect(migrated).toBe(1);
    expect(skipped).toBe(3);
    expect(doc.objects).toHaveLength(1);
  });

  it('没有旧数据时返回空板，不报错', () => {
    expect(migrateV1ToV2(null).fromLegacy).toBe(false);
    expect(migrateV1ToV2(undefined).doc.objects).toEqual([]);
    expect(migrateV1ToV2({}).fromLegacy).toBe(false);
    expect(migrateV1ToV2({ strokes: 'x' }).doc.objects).toEqual([]);
  });
});
