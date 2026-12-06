import { describe, it, expect } from 'vitest';
import {
  createDoc,
  apply,
  hitTest,
  shapeBounds,
  shapesEqual,
  EditorStore,
  normalizeRect,
  outputSize,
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
function mockCtx(): Ctx2D & { calls: string[]; args: unknown[][] } {
  const calls: string[] = [];
  const args: unknown[][] = [];
  const rec = (name: string) => (...a: unknown[]) => {
    calls.push(name);
    args.push([name, ...a]);
  };
  return {
    calls,
    args,
    canvas: { width: 100, height: 100 },
    drawImage: rec('drawImage'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    closePath: rec('closePath'),
    rect: rec('rect'),
    strokeRect: rec('strokeRect'),
    roundRect: rec('roundRect'),
    quadraticCurveTo: rec('quadraticCurveTo'),
    arc: rec('arc'),
    ellipse: rec('ellipse'),
    stroke: rec('stroke'),
    clip: rec('clip'),
    fill: rec('fill'),
    fillRect: rec('fillRect'),
    fillText: rec('fillText'),
    measureText: () => ({ width: 10 }),
    setLineDash: rec('setLineDash'),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: (...args) => {
      calls.push('createRadialGradient');
      void args;
      return { addColorStop: () => {} };
    },
    save: rec('save'),
    restore: rec('restore'),
    translate: rec('translate'),
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    filter: 'none',
    imageSmoothingEnabled: true,
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0,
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

  it('moveShape → undo 还原 z 序', () => {
    let doc = createDoc('k', { width: 100, height: 100 });
    for (const id of ['s1', 's2', 's3']) {
      doc = apply(doc, { type: 'addShape', shape: arrow(id) }).doc;
    }
    const moved = apply(doc, { type: 'moveShape', id: 's1', index: 2 });
    expect(moved.doc.shapes.map((s) => s.id)).toEqual(['s2', 's3', 's1']);
    const undone = apply(moved.doc, moved.undo);
    expect(undone.doc.shapes.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
  });

  it('作用于不存在的 shape 抛错', () => {
    const doc = createDoc('k', { width: 10, height: 10 });
    expect(() =>
      apply(doc, { type: 'updateShape', id: 'nope', patch: { color: '#fff' } }),
    ).toThrow(/不存在/);
  });
});

describe('hitTest', () => {
  const rect = (id: string, x: number, y: number): Shape => ({
    id,
    kind: 'rect',
    points: [
      { x, y },
      { x: x + 40, y: y + 30 },
    ],
  });
  const line: Shape = {
    id: 'l1',
    kind: 'line',
    points: [
      { x: 0, y: 80 },
      { x: 100, y: 80 },
    ],
    strokeWidth: 3,
  };

  it('从最上层往下命中', () => {
    const doc = createDoc('k', { width: 100, height: 100 });
    doc.shapes = [rect('under', 10, 10), rect('over', 20, 15)];
    expect(hitTest(doc, { x: 25, y: 20 })).toBe('over');
    expect(hitTest(doc, { x: 12, y: 12 })).toBe('under');
    expect(hitTest(doc, { x: 90, y: 90 })).toBeNull();
  });

  it('线条按距离命中,不按包围盒', () => {
    const doc = createDoc('k', { width: 100, height: 100 });
    doc.shapes = [line];
    expect(hitTest(doc, { x: 50, y: 82 })).toBe('l1');
    expect(hitTest(doc, { x: 50, y: 40 })).toBeNull();
  });

  it('文字按字号估算包围盒', () => {
    const doc = createDoc('k', { width: 400, height: 200 });
    doc.shapes = [
      { id: 't1', kind: 'text', points: [{ x: 20, y: 30 }], text: 'hello', fontSize: 40 },
    ];
    expect(hitTest(doc, { x: 60, y: 50 })).toBe('t1');
    expect(shapeBounds(doc.shapes[0])!.width).toBeGreaterThan(60);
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

    expect(ctx.calls.filter((c) => c === 'save').length).toBe(
      2 + doc.shapes.length, // 外层 + 平移层 + 每个形状
    );
    expect(ctx.calls.indexOf('drawImage')).toBeGreaterThan(0);
    expect(ctx.calls[ctx.calls.length - 1]).toBe('restore');
  });

  it('有 crop:只取样裁剪区域并平移形状坐标系', () => {
    const doc = createDoc('k', { width: 800, height: 600 });
    doc.crop = { x: 100, y: 50, width: 200, height: 100 };
    doc.shapes.push(arrow('s1'));
    const ctx = mockCtx();
    const imageRef = { naturalWidth: 1600, width: 1600 };
    renderDoc(ctx, doc, () => imageRef);

    // 底图按 crop 区域取样,坐标平移进入图像坐标系
    expect(ctx.calls.filter((c) => c === 'translate').length).toBe(2);
    expect(ctx.calls.indexOf('drawImage')).toBeGreaterThan(0);
  });

  it('draft 形状参与渲染但不进文档', () => {
    const doc = createDoc('k', { width: 100, height: 100 });
    const ctx = mockCtx();
    renderDoc(ctx, doc, () => ({}), { draft: arrow('draft') });
    expect(doc.shapes).toHaveLength(0);
    expect(ctx.calls.filter((c) => c === 'save').length).toBe(3); // 外层 + 平移层 + draft
  });
});

describe('M2:区域效果与背景', () => {
  const region = (id: string, kind: 'blur' | 'pixelate' | 'spotlight'): Shape => ({
    id,
    kind,
    points: [
      { x: 20, y: 20 },
      { x: 120, y: 90 },
    ],
  });

  it('setBackground 可逆', () => {
    const doc = createDoc('k', { width: 100, height: 100 });
    const bg = {
      colors: ['#4d9fff', '#bf5af2'] as [string, string],
      padding: 40,
      radius: 12,
      shadow: true,
    };
    const applied = apply(doc, { type: 'setBackground', background: bg });
    expect(applied.doc.background).toEqual(bg);
    const undone = apply(applied.doc, applied.undo);
    expect(undone.doc.background).toBeNull();
  });

  it('outputSize 计入背景留白与裁剪', () => {
    let doc = createDoc('k', { width: 800, height: 600 });
    expect(outputSize(doc)).toEqual({ width: 800, height: 600 });
    doc.crop = { x: 0, y: 0, width: 400, height: 300 };
    expect(outputSize(doc)).toEqual({ width: 400, height: 300 });
    doc.background = { colors: ['#fff', '#fff'], padding: 40, radius: 10, shadow: true };
    expect(outputSize(doc)).toEqual({ width: 480, height: 380 });
  });

  it('blur 形状走滤镜路径(不进入普通形状绘制)', () => {
    const doc = createDoc('k', { width: 800, height: 600 });
    doc.shapes.push(region('s1', 'blur'));
    const ctx = mockCtx();
    renderDoc(ctx, doc, () => ({ naturalWidth: 800, width: 800 }));
    expect(ctx.calls.some((c) => c === 'setLineDash')).toBe(false); // 非草稿态不画虚线框
  });

  it('spotlight:视口裁剪 + 外矩形 + 挖洞,一次 evenodd 填充', () => {
    const doc = createDoc('k', { width: 800, height: 600 });
    doc.shapes.push(region('s1', 'spotlight'));
    const ctx = mockCtx();
    renderDoc(ctx, doc, () => ({}));
    const fillIdx = ctx.calls.indexOf('fill');
    expect(fillIdx).toBeGreaterThan(ctx.calls.indexOf('drawImage'));
    // rect ×3:视口裁剪 + 外框 + 挖洞
    expect(ctx.calls.slice(0, fillIdx).filter((c) => c === 'rect').length).toBe(3);
  });

  it('像素化:背景留白/裁剪下从主画布采样时补偏移', () => {
    const doc = createDoc('k', { width: 800, height: 600 });
    doc.crop = { x: 100, y: 50, width: 400, height: 300 };
    doc.background = { colors: ['#ffffff', '#ffffff'], padding: 20, radius: 10, shadow: false };
    doc.shapes.push({
      id: 'p1',
      kind: 'pixelate',
      points: [
        { x: 150, y: 100 },
        { x: 250, y: 180 },
      ],
    });
    const ctx = mockCtx();
    renderDoc(ctx, doc, () => ({ naturalWidth: 800, width: 800 }));

    // 最后一次 drawImage 是从主画布采样马赛克;源坐标必须是 文档坐标 + pad - crop
    const draws = ctx.args.filter(([name]) => name === 'drawImage');
    const last = draws[draws.length - 1];
    expect(last[1]).toBe(ctx.canvas); // 从主画布采样
    expect(last[2]).toBe(150 + 20 - 100);
    expect(last[3]).toBe(100 + 20 - 50);
  });

  it('普通形状在 spotlight 之后绘制(z 序)', () => {
    const doc = createDoc('k', { width: 800, height: 600 });
    doc.shapes.push(region('s1', 'spotlight'), arrow('a1'));
    const ctx = mockCtx();
    renderDoc(ctx, doc, () => ({}));
    expect(ctx.calls.indexOf('fill')).toBeLessThan(ctx.calls.indexOf('stroke'));
  });

  it('背景衬底:先画背景圆角矩形,再画底图', () => {
    const doc = createDoc('k', { width: 800, height: 600 });
    doc.background = { colors: ['#fff', '#eee'], padding: 30, radius: 10, shadow: true };
    const ctx = mockCtx();
    renderDoc(ctx, doc, () => ({ naturalWidth: 800, width: 800 }));
    expect(ctx.calls.indexOf('roundRect')).toBeLessThan(ctx.calls.indexOf('drawImage'));
    // roundRect ×3:外框投影 + 外框裁剪 + 底图圆角 clip
    expect(ctx.calls.filter((c) => c === 'roundRect').length).toBe(3);
  });

  it('壁纸背景:径向光斑绘制,不受 colors 为空影响', () => {
    const doc = createDoc('k', { width: 800, height: 600 });
    doc.background = {
      colors: null,
      wallpaper: 'aurora',
      padding: 30,
      radius: 10,
      outerRadius: 0,
      shadow: false,
    };
    const ctx = mockCtx();
    renderDoc(ctx, doc, () => ({}));
    expect(ctx.calls.filter((c) => c === 'createRadialGradient').length).toBe(3);
  });

  it('模糊背景:底图 cover 铺满衬底,再画一次前景底图', () => {
    const doc = createDoc('k', { width: 800, height: 600 });
    doc.background = { colors: null, blur: 2, padding: 30, radius: 10, shadow: true };
    const ctx = mockCtx();
    renderDoc(ctx, doc, () => ({ naturalWidth: 800, width: 800 }));
    expect(ctx.calls.filter((c) => c === 'drawImage').length).toBe(2);
  });
});
