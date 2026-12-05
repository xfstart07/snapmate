import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  parseShieldFrame,
  toInputSpec,
  type ShieldEvent,
  type ShieldMods,
} from './shieldProtocol';

/**
 * 协议层的不变量:助手进程的 stdout 是不可信输入,
 * 任意一行都不能让主进程抛错;合法帧的解析与转发必须保坐标、保按键语义。
 */

const mods = fc.uniqueArray(fc.constantFrom<ShieldMods>('shift', 'ctrl', 'alt', 'cmd'), {
  maxLength: 4,
});
// JSON 把 -0 序列化成 0,坐标按 +0 生成,否则往返比较是在测 JSON 而不是协议
const coord = fc.double({ min: -1e5, max: 1e5, noNaN: true, noDefaultInfinity: true }).map((n) => n + 0);
const tag = fc.string({ minLength: 1, maxLength: 12 });
const button = fc.constantFrom<'left' | 'right'>('left', 'right');

const eventArb: fc.Arbitrary<ShieldEvent> = fc.oneof(
  fc.record({
    event: fc.constantFrom<'down' | 'up'>('down', 'up'),
    tag,
    x: coord,
    y: coord,
    button,
    clicks: fc.integer({ min: 1, max: 3 }),
    mods,
  }),
  fc.record({
    event: fc.constantFrom<'move' | 'drag'>('move', 'drag'),
    tag,
    x: coord,
    y: coord,
    mods,
  }),
  fc.record({ event: fc.constantFrom<'enter' | 'leave'>('enter', 'leave'), tag }),
  fc.record({ event: fc.constant<'context'>('context'), tag, x: coord, y: coord }),
  fc.record({
    event: fc.constantFrom<'dragStart' | 'dragEnd'>('dragStart', 'dragEnd'),
    tag,
    path: fc.string({ minLength: 1, maxLength: 60 }),
    operation: fc.option(fc.constantFrom('copy', 'move', 'link'), { nil: undefined }),
  }),
);

describe('parseShieldFrame', () => {
  it('合法帧原样往返', () => {
    fc.assert(
      fc.property(eventArb, (event) => {
        expect(parseShieldFrame(JSON.stringify(event))).toEqual(event);
      }),
    );
  });

  it('任意字符串都不抛,要么 null 要么结构合法', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.jsonValue().map((v) => JSON.stringify(v))), (line) => {
        const frame = parseShieldFrame(line);
        if (frame !== null) {
          expect(typeof frame).toBe('object');
        }
      }),
    );
  });

  it('拒绝缺字段、坏类型与未知事件', () => {
    const bad = [
      '{}',
      '[]',
      'null',
      '{"event":"down"}',
      '{"event":"down","tag":"t","x":1,"y":2,"button":"middle","clicks":1,"mods":[]}',
      '{"event":"down","tag":"t","x":null,"y":2,"button":"left","clicks":1,"mods":[]}',
      '{"event":"move","tag":"t","x":1,"y":2,"mods":["hyper"]}',
      '{"event":"teleport","tag":"t"}',
      '{"id":"x","ok":true}',
      '{"id":1,"ok":"yes"}',
      'not json',
    ];
    for (const line of bad) expect(parseShieldFrame(line)).toBeNull();
  });
});

describe('toInputSpec', () => {
  const origin = { x: 100, y: 50 };

  it('转发坐标 = 全局坐标减去窗口原点(四舍五入)', () => {
    fc.assert(
      fc.property(eventArb, (event) => {
        const spec = toInputSpec(event, origin);
        if (!spec) return;
        if ('x' in event && spec.type !== 'mouseEnter' && spec.type !== 'mouseLeave') {
          expect(spec.x).toBe(Math.round(event.x - origin.x) || 0);
          expect(spec.y).toBe(Math.round(event.y - origin.y) || 0);
        }
      }),
    );
  });

  it('右键松开生成 contextMenu 语义的右键 mouseUp,拖动带 leftbuttondown', () => {
    fc.assert(
      fc.property(coord, coord, mods, (x, y, list) => {
        const context = toInputSpec({ event: 'context', tag: 't', x, y }, origin)!;
        expect(context.type).toBe('mouseUp');
        expect(context.button).toBe('right');
        expect(context.clickCount).toBe(1);

        const drag = toInputSpec({ event: 'drag', tag: 't', x, y, mods: list }, origin)!;
        expect(drag.type).toBe('mouseMove');
        expect(drag.button).toBe('left');
        expect(drag.modifiers).toContain('leftbuttondown');
        // 修饰键映射:ctrl/cmd 在 Electron 里叫 control/meta
        const mapped = drag.modifiers!.filter((m) => m !== 'leftbuttondown');
        expect(mapped).toEqual(list.map((m) => ({ shift: 'shift', ctrl: 'control', alt: 'alt', cmd: 'meta' })[m]));
      }),
    );
  });

  it('down/up 保留按钮与连击数,拖拽会话事件不转发', () => {
    fc.assert(
      fc.property(button, fc.integer({ min: 1, max: 3 }), coord, coord, (b, clicks, x, y) => {
        const down = toInputSpec({ event: 'down', tag: 't', x, y, button: b, clicks, mods: [] }, origin)!;
        expect(down).toMatchObject({ type: 'mouseDown', button: b, clickCount: clicks });
        const up = toInputSpec({ event: 'up', tag: 't', x, y, button: b, clicks, mods: [] }, origin)!;
        expect(up).toMatchObject({ type: 'mouseUp', button: b, clickCount: clicks });
        expect(toInputSpec({ event: 'dragStart', tag: 't', path: '/tmp/a.png' }, origin)).toBeNull();
        expect(toInputSpec({ event: 'dragEnd', tag: 't', path: '/tmp/a.png' }, origin)).toBeNull();
      }),
    );
  });
});
