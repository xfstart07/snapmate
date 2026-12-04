import { describe, it, expect } from 'vitest';
import {
  createDoc,
  apply,
  shapesEqual,
  EditorStore,
  normalizeRect,
  renderDoc,
  type Ctx2D,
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

/** 录制用 mock 上下文:记录方法调用序列,不真正画图 */
function mockCtx(): Ctx2D & { calls: string[] } {
  const calls: string[] = [];
  const rec = (name: string) => (...args: unknown[]) => {
    calls.push(name);
    void args;
  };
  return {
    calls,
    drawImage: rec('drawImage'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    closePath: rec('closePath'),
    rect: rec('rect'),
    quadraticCurveTo: rec('quadraticCurveTo'),
    arc: rec('arc'),
    ellipse: rec('ellipse'),
    stroke: rec('stroke'),
    fill: rec('fill'),
    fillRect: rec('fillRect'),
    fillText: rec('fillText'),
    measureText: () => ({ width: 10 }),
    save: rec('save'),
    restore: rec('restore'),
    translate: rec('translate'),
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    lineCap: 'butt',
    lineJoin: 'miter',
  };
}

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

describe('EditorStore 撤销重做', () => {
  it('commit → undo → redo 全程一致', () => {
    const doc = createDoc('k', { width: 100, height: 100 });
    const store = new EditorStore(doc);
    store.commit({ type: 'addShape', shape: arrow('s1') });
    store.commit({ type: 'addShape', shape: arrow('s2', '#00f') });
    expect(store.doc.shapes).toHaveLength(2);
    expect(store.canRedo()).toBe(false);

    store.undo();
    expect(store.doc.shapes).toHaveLength(1);
    expect(store.canUndo()).toBe(true);

    store.redo();
    expect(store.doc.shapes).toHaveLength(2);
    expect(store.canRedo()).toBe(false);
  });

  it('commit 清空重做栈', () => {
    const store = new EditorStore(createDoc('k', { width: 10, height: 10 }));
    store.commit({ type: 'addShape', shape: arrow('s1') });
    store.undo();
    expect(store.canRedo()).toBe(true);
    store.commit({ type: 'addShape', shape: arrow('s3', '#00f') });
    expect(store.canRedo()).toBe(false);
  });

  it('空栈 undo/redo 安全返回 false', () => {
    const store = new EditorStore(createDoc('k', { width: 10, height: 10 }));
    expect(store.undo()).toBe(false);
    expect(store.redo()).toBe(false);
  });
});

describe('setCrop 命令', () => {
  it('应用与撤销可逆', () => {
    const doc = createDoc('k', { width: 800, height: 600 });
    const rect = normalizeRect({ x: 100, y: 80 }, { x: 300, y: 240 });
    const applied = apply(doc, { type: 'setCrop', rect });
    expect(applied.doc.crop).toEqual({
      x: 100,
      y: 80,
      width: 200,
      height: 160,
    });
    const undone = apply(applied.doc, applied.undo);
    expect(undone.doc.crop).toBeNull();
  });
});

describe('renderDoc', () => {
  it('无 crop:画底图 + 依序画形状', () => {
    const doc = createDoc('k', { width: 800, height: 600 });
    doc.shapes.push(arrow('s1'), arrow('s2'));
    const ctx = mockCtx();
    const imageRef = { naturalWidth: 1600, width: 1600 };
    renderDoc(ctx, doc, () => imageRef);

    expect(ctx.calls[0]).toBe('save');
    expect(ctx.calls[1]).toBe('drawImage');
    expect(ctx.calls.filter((c) => c === 'save').length).toBe(
      1 + doc.shapes.length,
    );
    expect(ctx.calls[ctx.calls.length - 1]).toBe('restore');
  });

  it('有 crop:只取样裁剪区域并平移形状坐标系', () => {
    const doc = createDoc('k', { width: 800, height: 600 });
    doc.crop = { x: 100, y: 50, width: 200, height: 100 };
    doc.shapes.push(arrow('s1'));
    const ctx = mockCtx();
    const imageRef = { naturalWidth: 1600, width: 1600 };
    renderDoc(ctx, doc, () => imageRef);

    const drawIdx = ctx.calls.indexOf('drawImage');
    const transIdx = ctx.calls.indexOf('translate');
    expect(drawIdx).toBeGreaterThanOrEqual(0);
    expect(transIdx).toBe(drawIdx + 1);
  });

  it('draft 形状参与渲染但不进文档', () => {
    const doc = createDoc('k', { width: 100, height: 100 });
    const ctx = mockCtx();
    renderDoc(ctx, doc, () => ({}), { draft: arrow('draft') });
    expect(doc.shapes).toHaveLength(0);
    expect(ctx.calls.filter((c) => c === 'save').length).toBe(2); // 外层 + draft
  });
});
