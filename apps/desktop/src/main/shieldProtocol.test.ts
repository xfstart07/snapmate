import { describe, expect, it } from 'vitest';
import { parseShieldFrame, toInputSpec, type ShieldEvent } from './shieldProtocol';

describe('parseShieldFrame', () => {
  it('解析每一类事件', () => {
    expect(parseShieldFrame('{"event":"down","tag":"1","x":100,"y":200,"button":"left","clicks":1,"mods":[]}')).toEqual({
      event: 'down',
      tag: '1',
      x: 100,
      y: 200,
      button: 'left',
      clicks: 1,
      mods: [],
    });
    expect(
      parseShieldFrame('{"event":"up","tag":"2","x":1.5,"y":2.5,"button":"right","clicks":2,"mods":["shift","ctrl"]}'),
    ).toEqual({ event: 'up', tag: '2', x: 1.5, y: 2.5, button: 'right', clicks: 2, mods: ['shift', 'ctrl'] });
    expect(parseShieldFrame('{"event":"move","tag":"1","x":3,"y":4,"mods":["alt","cmd"]}')).toEqual({
      event: 'move',
      tag: '1',
      x: 3,
      y: 4,
      mods: ['alt', 'cmd'],
    });
    expect(parseShieldFrame('{"event":"drag","tag":"1","x":5,"y":6,"mods":[]}')).toEqual({
      event: 'drag',
      tag: '1',
      x: 5,
      y: 6,
      mods: [],
    });
    expect(parseShieldFrame('{"event":"enter","tag":"1"}')).toEqual({ event: 'enter', tag: '1' });
    expect(parseShieldFrame('{"event":"leave","tag":"1"}')).toEqual({ event: 'leave', tag: '1' });
    expect(parseShieldFrame('{"event":"context","tag":"1","x":7,"y":8}')).toEqual({
      event: 'context',
      tag: '1',
      x: 7,
      y: 8,
    });
  });

  it('解析应答:ok / 带 error / 带 trusted', () => {
    expect(parseShieldFrame('{"id":1,"ok":true}')).toEqual({ id: 1, ok: true });
    expect(parseShieldFrame('{"id":4,"ok":false,"error":"not-trusted"}')).toEqual({
      id: 4,
      ok: false,
      error: 'not-trusted',
    });
    expect(parseShieldFrame('{"id":5,"ok":true,"trusted":false}')).toEqual({ id: 5, ok: true, trusted: false });
  });

  it('坏行一律返回 null 且不抛', () => {
    const bad = [
      'not json',
      '',
      'null',
      '[{"event":"down"}]',
      '"hello"',
      '42',
      // 事件字段缺失或类型不对
      '{"event":"down","tag":"1","y":2,"button":"left","clicks":1,"mods":[]}',
      '{"event":"down","tag":"1","x":"100","y":2,"button":"left","clicks":1,"mods":[]}',
      '{"event":"down","tag":"1","x":1,"y":2,"button":"middle","clicks":1,"mods":[]}',
      '{"event":"down","tag":"1","x":1,"y":2,"button":"left","mods":[]}',
      '{"event":"down","tag":"1","x":1,"y":2,"button":"left","clicks":1}',
      '{"event":"move","tag":"1","x":1,"y":2,"mods":["hyper"]}',
      '{"event":"move","tag":"1","x":1,"y":2,"mods":"shift"}',
      '{"event":"enter"}',
      '{"event":"enter","tag":1}',
      '{"event":"bogus","tag":"1"}',
      '{"event":"context","tag":"1","x":1}',
      // scroll 只走 main→助手 的 post,助手不会上报它
      '{"event":"scroll","tag":"1","amount":3}',
      // 应答字段类型不对
      '{"id":"1","ok":true}',
      '{"id":1,"ok":"yes"}',
      '{"id":1,"ok":true,"error":7}',
      '{"id":1,"ok":true,"trusted":"yes"}',
      '{"ok":true}',
    ];
    for (const line of bad) {
      expect(parseShieldFrame(line), line).toBeNull();
    }
  });

  it('事件与应答混在同一行时按事件解析(判别字段是 event)', () => {
    expect(parseShieldFrame('{"event":"enter","tag":"9","id":3,"ok":true}')).toEqual({
      event: 'enter',
      tag: '9',
    });
  });
});

describe('toInputSpec', () => {
  const down: ShieldEvent = {
    event: 'down',
    tag: '1',
    x: 100.6,
    y: 200.4,
    button: 'left',
    clicks: 1,
    mods: ['shift', 'ctrl', 'alt', 'cmd'],
  };

  it('down/up:按钮、点击次数、修饰键名转换,坐标按窗口原点取整', () => {
    expect(toInputSpec(down, { x: 10, y: 20 })).toEqual({
      type: 'mouseDown',
      x: 91,
      y: 180,
      button: 'left',
      clickCount: 1,
      modifiers: ['shift', 'control', 'alt', 'meta'],
    });
    expect(toInputSpec({ ...down, event: 'up', x: 10.2, y: 20.8 }, { x: 10, y: 20 })).toEqual({
      type: 'mouseUp',
      x: 0,
      y: 1,
      button: 'left',
      clickCount: 1,
      modifiers: ['shift', 'control', 'alt', 'meta'],
    });
    expect(toInputSpec({ ...down, button: 'right' }, { x: 0, y: 0 })?.button).toBe('right');
  });

  it('move:普通移动不带按钮;drag:按住的移动带左键与 leftbuttondown', () => {
    const move: ShieldEvent = { event: 'move', tag: '1', x: 5, y: 6, mods: [] };
    expect(toInputSpec(move, { x: 0, y: 0 })).toEqual({ type: 'mouseMove', x: 5, y: 6, modifiers: [] });
    const drag: ShieldEvent = { event: 'drag', tag: '1', x: 5, y: 6, mods: ['shift'] };
    expect(toInputSpec(drag, { x: 0, y: 0 })).toEqual({
      type: 'mouseMove',
      x: 5,
      y: 6,
      button: 'left',
      modifiers: ['shift', 'leftbuttondown'],
    });
  });

  it('enter/leave 映射成进/出事件;context 映射成右键松开(实测能触发 DOM contextmenu)', () => {
    expect(toInputSpec({ event: 'enter', tag: '1' }, { x: 0, y: 0 })).toEqual({
      type: 'mouseEnter',
      x: 0,
      y: 0,
    });
    expect(toInputSpec({ event: 'leave', tag: '1' }, { x: 0, y: 0 })).toEqual({
      type: 'mouseLeave',
      x: 0,
      y: 0,
    });
    expect(toInputSpec({ event: 'context', tag: '1', x: -3.4, y: 4.6 }, { x: 0, y: 0 })).toEqual({
      type: 'mouseUp',
      x: -3,
      y: 5,
      button: 'right',
      clickCount: 1,
    });
  });
});
