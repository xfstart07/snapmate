import { describe, it, expect } from 'vitest';
import {
  createDoc,
  apply,
  shapesEqual,
  normalizeRect,
  type Shape,
} from './index';

const arrow = (id: string, color = '#ff3b30'): Shape => ({
  id,
  kind: 'arrow',
  points: [
    { x: 10, y: 10 },
    { x: 80, y: 60 },
  ],
  color,
  strokeWidth: 2,
});

describe('createDoc', () => {
  it('建立空文档', () => {
    const doc = createDoc('img://a', { width: 800, height: 600 });
    expect(doc.shapes).toEqual([]);
    expect(doc.size).toEqual({ width: 800, height: 600 });
    expect(doc.imageKey).toBe('img://a');
  });
});

describe('命令可逆性', () => {
  it('addShape → undo 还原为空文档', () => {
    const doc = createDoc('k', { width: 100, height: 100 });
    const added = apply(doc, { type: 'addShape', shape: arrow('s1') });
    expect(added.doc.shapes).toHaveLength(1);

    const undone = apply(added.doc, added.undo);
    expect(undone.doc.shapes).toEqual([]);
  });

  it('updateShape → undo 还原属性', () => {
    let doc = createDoc('k', { width: 100, height: 100 });
    doc = apply(doc, { type: 'addShape', shape: arrow('s1') }).doc;

    const updated = apply(doc, {
      type: 'updateShape',
      id: 's1',
      patch: { color: '#00ff00', strokeWidth: 5 },
    });
    expect(updated.doc.shapes[0].color).toBe('#00ff00');
    expect(updated.doc.shapes[0].strokeWidth).toBe(5);

    const undone = apply(updated.doc, updated.undo);
    expect(shapesEqual(undone.doc.shapes[0], arrow('s1'))).toBe(true);
  });

  it('removeShape → undo 放回并保持 z 序', () => {
    let doc = createDoc('k', { width: 100, height: 100 });
    doc = apply(doc, { type: 'addShape', shape: arrow('s1') }).doc;
    doc = apply(doc, {
      type: 'addShape',
      shape: arrow('s2', '#0000ff'),
    }).doc;
    const before = doc.shapes;

    const removed = apply(doc, { type: 'removeShape', id: 's1' });
    expect(removed.doc.shapes.map((s) => s.id)).toEqual(['s2']);

    const undone = apply(removed.doc, removed.undo);
    expect(undone.doc.shapes.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(JSON.stringify(undone.doc.shapes)).toBe(JSON.stringify(before));
  });

  it('连续 undo 链可逐级回退', () => {
    let doc = createDoc('k', { width: 100, height: 100 });
    doc = apply(doc, { type: 'addShape', shape: arrow('s1') }).doc;
    const step2 = apply(doc, { type: 'addShape', shape: arrow('s2', '#00f') });
    const step3 = apply(step2.doc, {
      type: 'updateShape',
      id: 's2',
      patch: { strokeWidth: 9 },
    });

    const back2 = apply(step3.doc, step3.undo);
    expect(back2.doc.shapes[1].strokeWidth).toBe(2);
    const back1 = apply(back2.doc, step2.undo);
    expect(back1.doc.shapes.map((s) => s.id)).toEqual(['s1']);
  });
});

describe('updateShape 边界', () => {
  it('作用于不存在的 shape 抛错', () => {
    const doc = createDoc('k', { width: 10, height: 10 });
    expect(() =>
      apply(doc, { type: 'updateShape', id: 'nope', patch: { color: '#fff' } }),
    ).toThrow(/不存在/);
  });
});

describe('normalizeRect', () => {
  it('任意方向拖选都归一化为左上角矩形', () => {
    expect(normalizeRect({ x: 30, y: 40 }, { x: 10, y: 20 })).toEqual({
      x: 10,
      y: 20,
      width: 20,
      height: 20,
    });
  });
});
