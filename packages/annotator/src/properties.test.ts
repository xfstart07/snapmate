import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  apply,
  createDoc,
  normalizeRect,
  renderDoc,
  type BgStyle,
  type Command,
  type Ctx2D,
  type Doc,
  type Rect,
  type Shape,
  type ShapeKind,
} from './index';
import { EditorStore } from './history';

/**
 * 引擎的不变量(属性测试):
 * 1. 每条命令的 undo 必须把文档还原成应用前的结构(AGENTS: 可逆命令)。
 * 2. 撤销栈:提交 N 次 → 撤销 N 次 = 初始文档;重做 N 次 = 提交后的文档。
 * 3. 渲染同源:同一文档两次渲染的调用序列完全一致。
 */

const KINDS: ShapeKind[] = [
  'arrow',
  'rect',
  'ellipse',
  'line',
  'pencil',
  'highlighter',
  'text',
  'counter',
  'blur',
  'pixelate',
  'spotlight',
  'magnifier',
];

const point = fc.record({
  x: fc.double({ min: -1e4, max: 1e4, noNaN: true }),
  y: fc.double({ min: -1e4, max: 1e4, noNaN: true }),
});

const rect = fc.record({
  x: fc.double({ min: 0, max: 1e4, noNaN: true }),
  y: fc.double({ min: 0, max: 1e4, noNaN: true }),
  width: fc.double({ min: 0, max: 1e4, noNaN: true }),
  height: fc.double({ min: 0, max: 1e4, noNaN: true }),
});

const bgStyle = fc.record({
  colors: fc.option(fc.tuple(fc.constant('#101014'), fc.constant('#303040')), { nil: null }),
  blur: fc.option(fc.integer({ min: 1, max: 4 }), { nil: undefined }),
  padding: fc.nat({ max: 200 }),
  radius: fc.nat({ max: 60 }),
  shadow: fc.boolean(),
});

const shape = fc.record({
  id: fc.uuid(),
  kind: fc.constantFrom(...KINDS),
  points: fc.array(point, { maxLength: 6 }),
  text: fc.option(fc.string({ maxLength: 40 }), { nil: undefined }),
  fontSize: fc.option(fc.integer({ min: 1, max: 300 }), { nil: undefined }),
  color: fc.option(fc.constantFrom('#ffffff', '#ff5f57', '#2ea44f'), { nil: undefined }),
  strokeWidth: fc.option(fc.integer({ min: 1, max: 40 }), { nil: undefined }),
  counterValue: fc.option(fc.integer({ min: 1, max: 99 }), { nil: undefined }),
  zoom: fc.option(fc.double({ min: 1, max: 4, noNaN: true }), { nil: undefined }),
  lensShape: fc.option(fc.constantFrom('circle', 'square'), { nil: undefined }),
  dim: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined }),
  feather: fc.option(fc.integer({ min: 0, max: 60 }), { nil: undefined }),
  blend: fc.option(fc.constantFrom('normal', 'multiply', 'soft-light', 'screen'), {
    nil: undefined,
  }),
  strength: fc.option(fc.integer({ min: 1, max: 4 }), { nil: undefined }),
});

function docArb(): fc.Arbitrary<Doc> {
  return fc
    .uniqueArray(shape, { maxLength: 8, selector: (s) => s.id })
    .map((shapes) => ({ ...createDoc('img', { width: 1280, height: 720 }), shapes }));
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

describe('可逆命令', () => {
  it('addShape 的 undo 还原文档', () => {
    fc.assert(
      fc.property(docArb(), shape, fc.nat({ max: 10 }), (doc, s, index) => {
        const { doc: next, undo } = apply(doc, { type: 'addShape', shape: s, index });
        expect(same(apply(next, undo).doc, doc)).toBe(true);
      }),
    );
  });

  it('removeShape 的 undo 还原文档(位置也还原)', () => {
    fc.assert(
      fc.property(
        docArb().filter((doc) => doc.shapes.length > 0),
        fc.nat({ max: 7 }),
        (doc, i) => {
          const id = doc.shapes[i % doc.shapes.length].id;
          const { doc: next, undo } = apply(doc, { type: 'removeShape', id });
          expect(same(apply(next, undo).doc, doc)).toBe(true);
        },
      ),
    );
  });

  it('updateShape 的 undo 还原文档', () => {
    const patch = fc.record(
      {
        text: fc.string({ maxLength: 20 }),
        color: fc.constantFrom('#ffffff', '#000000'),
        strokeWidth: fc.integer({ min: 1, max: 30 }),
        points: fc.array(point, { maxLength: 4 }),
      },
      { requiredKeys: [] },
    );
    fc.assert(
      fc.property(
        docArb().filter((doc) => doc.shapes.length > 0),
        fc.nat({ max: 7 }),
        patch,
        (doc, i, p) => {
          const id = doc.shapes[i % doc.shapes.length].id;
          const { doc: next, undo } = apply(doc, { type: 'updateShape', id, patch: p });
          expect(same(apply(next, undo).doc, doc)).toBe(true);
        },
      ),
    );
  });

  it('setCrop 的 undo 还原文档', () => {
    fc.assert(
      fc.property(docArb(), fc.option(rect, { nil: null }), (doc, r) => {
        const { doc: next, undo } = apply(doc, { type: 'setCrop', rect: r });
        expect(same(apply(next, undo).doc, doc)).toBe(true);
      }),
    );
  });

  it('setBackground 的 undo 还原文档', () => {
    fc.assert(
      fc.property(docArb(), fc.option(bgStyle, { nil: null }), (doc, bg) => {
        const { doc: next, undo } = apply(doc, { type: 'setBackground', background: bg });
        expect(same(apply(next, undo).doc, doc)).toBe(true);
      }),
    );
  });
});

describe('撤销栈', () => {
  type Op =
    | { kind: 'add'; shape: Shape }
    | { kind: 'remove' }
    | { kind: 'move'; index: number }
    | { kind: 'crop'; rect: Rect | null }
    | { kind: 'background'; background: BgStyle | null };

  const opArb: fc.Arbitrary<Op> = fc.oneof(
    shape.map((s) => ({ kind: 'add' as const, shape: s })),
    fc.constant({ kind: 'remove' as const }),
    fc.nat({ max: 9 }).map((index) => ({ kind: 'move' as const, index })),
    rect.map((r) => ({ kind: 'crop' as const, rect: r })),
    fc.option(bgStyle, { nil: null }).map((bg) => ({ kind: 'background' as const, background: bg })),
  );

  /** 把与当前文档无关的操作翻译成当前一定合法的命令 */
  function toCommand(doc: Doc, op: Op): Command {
    if ((op.kind === 'remove' || op.kind === 'move') && doc.shapes.length === 0) {
      return { type: 'addShape', shape: opAsShape(op) };
    }
    switch (op.kind) {
      case 'add':
        return { type: 'addShape', shape: op.shape };
      case 'remove':
        return { type: 'removeShape', id: doc.shapes[0].id };
      case 'move':
        return { type: 'moveShape', id: doc.shapes[0].id, index: op.index };
      case 'crop':
        return { type: 'setCrop', rect: op.rect };
      case 'background':
        return { type: 'setBackground', background: op.background };
    }
  }

  function opAsShape(op: Op): Shape {
    return op.kind === 'add'
      ? op.shape
      : { id: 'fallback', kind: 'rect', points: [] };
  }

  it('提交 N 次 → 撤销 N 次回到初始,重做 N 次回到提交后', () => {
    fc.assert(
      fc.property(docArb(), fc.array(opArb, { maxLength: 20 }), (initial, ops) => {
        const store = new EditorStore(initial);
        const seen: Doc[] = [initial];
        for (const op of ops) {
          store.commit(toCommand(store.doc, op));
          seen.push(store.doc);
        }
        const finalDoc = store.doc;

        for (let i = ops.length - 1; i >= 0; i -= 1) {
          expect(store.undo()).toBe(true);
          expect(same(store.doc, seen[i])).toBe(true);
        }
        expect(store.undo()).toBe(false);
        expect(same(store.doc, initial)).toBe(true);

        for (let i = 1; i <= ops.length; i += 1) {
          expect(store.redo()).toBe(true);
          expect(same(store.doc, seen[i])).toBe(true);
        }
        expect(store.redo()).toBe(false);
        expect(same(store.doc, finalDoc)).toBe(true);
      }),
    );
  });

  it('提交新命令清空重做栈', () => {
    fc.assert(
      fc.property(docArb(), opArb, opArb, (initial, first, second) => {
        const store = new EditorStore(initial);
        store.commit(toCommand(store.doc, first));
        store.undo();
        expect(store.canRedo()).toBe(true);
        store.commit(toCommand(store.doc, second));
        expect(store.canRedo()).toBe(false);
      }),
    );
  });
});

/** 记录所有绘制调用的假 ctx:渲染同源 = 两次调用序列一致 */
function recorder(): { ctx: Ctx2D; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const methods = [
    'save',
    'restore',
    'beginPath',
    'closePath',
    'moveTo',
    'lineTo',
    'quadraticCurveTo',
    'bezierCurveTo',
    'arc',
    'rect',
    'ellipse',
    'fill',
    'stroke',
    'clip',
    'fillRect',
    'strokeRect',
    'roundRect',
    'clearRect',
    'translate',
    'scale',
    'rotate',
    'setLineDash',
    'fillText',
    'measureText',
    'drawImage',
    'createLinearGradient',
    'createRadialGradient',
    'createPattern',
  ] as const;
  const ctx = { canvas: { width: 1280, height: 720 } } as unknown as Record<string, unknown>;
  for (const name of methods) {
    ctx[name] = (...args: unknown[]) => {
      calls.push([name, ...args]);
      if (
        name === 'createLinearGradient' ||
        name === 'createRadialGradient' ||
        name === 'createPattern'
      ) {
        return { addColorStop: () => {} };
      }
      if (name === 'measureText') return { width: String(args[0] ?? '').length * 8 };
      return undefined;
    };
  }
  const props = ['fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'globalAlpha', 'font', 'textAlign', 'textBaseline', 'shadowBlur', 'shadowColor', 'shadowOffsetY', 'globalCompositeOperation', 'filter', 'imageSmoothingEnabled'] as const;
  for (const prop of props) {
    let value: unknown;
    Object.defineProperty(ctx, prop, {
      get: () => value,
      set: (next) => {
        value = next;
        calls.push([`set:${prop}`, next]);
      },
    });
  }
  return { ctx: ctx as unknown as Ctx2D, calls };
}

describe('渲染同源', () => {
  it('同一文档两次渲染产生完全相同的调用序列', () => {
    fc.assert(
      fc.property(
        docArb(),
        fc.option(shape, { nil: null }),
        fc.option(rect, { nil: null }),
        (doc, draft, crop) => {
          const target = { ...doc, crop, background: null };
          const image = { width: target.size.width, height: target.size.height };
          const a = recorder();
          const b = recorder();
          renderDoc(a.ctx, target, () => image, { draft });
          renderDoc(b.ctx, target, () => image, { draft });
          expect(a.calls).toEqual(b.calls);
        },
      ),
    );
  });
});

describe('normalizeRect', () => {
  it('包含两个输入点,宽高非负,与点的顺序无关', () => {
    // 浮点:r.x + r.width 与 p.x 可能差一个 ulp,比较留一点余量
    const EPS = 1e-6;
    fc.assert(
      fc.property(point, point, (a, b) => {
        const r = normalizeRect(a, b);
        expect(r.width).toBeGreaterThanOrEqual(0);
        expect(r.height).toBeGreaterThanOrEqual(0);
        for (const p of [a, b]) {
          expect(p.x).toBeGreaterThanOrEqual(r.x - EPS);
          expect(p.x).toBeLessThanOrEqual(r.x + r.width + EPS);
          expect(p.y).toBeGreaterThanOrEqual(r.y - EPS);
          expect(p.y).toBeLessThanOrEqual(r.y + r.height + EPS);
        }
        expect(normalizeRect(b, a)).toEqual(r);
      }),
    );
  });
});
