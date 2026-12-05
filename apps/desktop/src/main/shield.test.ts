import { describe, expect, it } from 'vitest';
import { Shield, type ShieldTransport } from './shield';
import type { InputSpec, ShieldDragZone, ShieldPanel } from './shieldProtocol';

/** 假助手进程:记录发来的请求,按配置逐条应答,也能模拟崩溃 */
class FakeTransport implements ShieldTransport {
  readonly sent: Array<Record<string, unknown>> = [];
  exited = false;
  responder: ((req: Record<string, unknown>) => string | null) | null = () => null;
  private lineHandler: ((line: string) => void) | null = null;
  private closeHandler: ((code: number | null) => void) | null = null;

  send(line: string): void {
    if (this.exited) return;
    const request = JSON.parse(line) as Record<string, unknown>;
    this.sent.push(request);
    const reply = this.responder?.(request) ?? null;
    if (reply) queueMicrotask(() => this.emit(reply));
  }

  onLine(handler: (line: string) => void): void {
    this.lineHandler = handler;
  }

  onClose(handler: (code: number | null) => void): void {
    this.closeHandler = handler;
  }

  kill(): void {
    this.exit(0);
  }

  emit(line: string): void {
    this.lineHandler?.(line);
  }

  exit(code: number | null): void {
    if (this.exited) return;
    this.exited = true;
    this.closeHandler?.(code);
  }
}

const okReply = (req: Record<string, unknown>) => JSON.stringify({ id: req['id'], ok: true });

function setup(options: {
  spawn?: (transports: FakeTransport[]) => ShieldTransport;
  timeoutMs?: number;
} = {}) {
  const transports: FakeTransport[] = [];
  const logs: string[] = [];
  const custom = options.spawn;
  const shield = new Shield({
    binary: '/missing/shield',
    timeoutMs: options.timeoutMs ?? 100,
    log: (message) => logs.push(message),
    spawn: custom
      ? () => custom(transports)
      : () => spawnInto(transports, (transport) => (transport.responder = okReply)),
  });
  return { shield, transports, logs };
}

function spawnInto(list: FakeTransport[], configure: (t: FakeTransport, index: number) => void) {
  const transport = new FakeTransport();
  configure(transport, list.length);
  list.push(transport);
  return transport;
}

const primary: ShieldPanel = { tag: '1', x: 0, y: 0, width: 2560, height: 1440 };

describe('Shield 进程生命周期', () => {
  it('cover 成功:发出一条带 id/panels/cursor 的请求,covered 为真', async () => {
    const { shield, transports } = setup({
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });

    await expect(shield.cover([primary], 'crosshair')).resolves.toBe(true);
    expect(transports).toHaveLength(1);
    expect(transports[0].sent[0]).toEqual({
      id: 1,
      cmd: 'cover',
      panels: [primary],
      cursor: 'crosshair',
    });
    expect(shield.covered).toBe(true);
  });

  it('助手应答失败:cover 返回 false,covered 为假', async () => {
    const { shield } = setup({
      spawn: (list) =>
        spawnInto(list, (t) => {
          t.responder = (req) => JSON.stringify({ id: req['id'], ok: false, error: 'bad-request' });
        }),
    });
    await expect(shield.cover([primary])).resolves.toBe(false);
    expect(shield.covered).toBe(false);
  });

  it('应答超时:Promise 落定成 false,不会悬空', async () => {
    const { shield, logs } = setup({
      timeoutMs: 25,
      spawn: (list) => spawnInto(list, () => {}), // 从不回应
    });
    const started = Date.now();
    await expect(shield.cover([primary])).resolves.toBe(false);
    expect(Date.now() - started).toBeGreaterThanOrEqual(20);
    expect(shield.covered).toBe(false);
    expect(logs.some((line) => line.includes('超时'))).toBe(true);
  });

  it('进程中途退出:在途请求落定为 false;下一次 cover 重新拉起助手', async () => {
    const { shield, transports } = setup({
      spawn: (list) =>
        spawnInto(list, (t, index) => {
          // 第一个进程收下请求后崩掉,第二个正常应答
          t.responder = index === 0 ? () => null : okReply;
        }),
    });
    const first = shield.cover([primary]);
    transports[0].exit(1);
    await expect(first).resolves.toBe(false);
    expect(shield.covered).toBe(false);

    await expect(shield.cover([primary])).resolves.toBe(true);
    expect(transports).toHaveLength(2);
    expect(shield.covered).toBe(true);
  });

  it('二进制不存在(启动抛错):cover 返回 false 并记日志', async () => {
    const { shield, logs } = setup({
      spawn: () => {
        throw new Error('spawn ENOENT');
      },
    });
    await expect(shield.cover([primary])).resolves.toBe(false);
    expect(logs.some((line) => line.includes('启动失败'))).toBe(true);
  });

  it('uncover 幂等:没盖着也能调用,两次都落定', async () => {
    const { shield, transports } = setup({
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });
    await shield.cover([primary]);
    await expect(shield.uncover()).resolves.toBeUndefined();
    expect(shield.covered).toBe(false);
    await expect(shield.uncover()).resolves.toBeUndefined();
    expect(transports[0].sent.filter((line) => line.cmd === 'uncover')).toHaveLength(2);
    // 正常应答的收起不杀助手:下一次选区还要用它
    expect(transports[0].exited).toBe(false);
  });

  it('uncover 没有应答:结束助手进程(面板不能留成透明黑幕),下一次 cover 重新拉起', async () => {
    const { shield, transports } = setup({
      timeoutMs: 25,
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });
    await shield.cover([primary]);
    transports[0].responder = (req) => (req['cmd'] === 'uncover' ? null : okReply(req));

    await expect(shield.uncover()).resolves.toBeUndefined();
    expect(transports[0].exited).toBe(true);
    expect(shield.covered).toBe(false);

    await expect(shield.cover([primary])).resolves.toBe(true);
    expect(transports).toHaveLength(2);
    expect(shield.covered).toBe(true);
  });

  it('uncover 没有应答:杀掉助手,透明面板不会留在屏幕上', async () => {
    const { shield, transports, logs } = setup({
      timeoutMs: 25,
      spawn: (list) =>
        spawnInto(list, (t) => {
          t.responder = (request) => (request['cmd'] === 'cover' ? okReply(request) : null);
        }),
    });
    await expect(shield.cover([primary])).resolves.toBe(true);
    await shield.uncover();
    expect(transports[0].exited).toBe(true);
    expect(logs.some((line) => line.includes('结束进程'))).toBe(true);
    expect(shield.covered).toBe(false);
  });

  it('dispose:同步结束进程,重复调用与后续调用都不抛', async () => {
    const { shield, transports } = setup({
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });
    await shield.cover([primary]);
    expect(() => shield.dispose()).not.toThrow();
    expect(() => shield.dispose()).not.toThrow();
    expect(transports[0].exited).toBe(true);
    expect(shield.covered).toBe(false);

    await expect(shield.cover([primary])).resolves.toBe(false);
    await expect(shield.uncover()).resolves.toBeUndefined();
    await expect(shield.post([])).resolves.toEqual({ ok: false, error: 'unavailable' });
    await expect(shield.axTrusted()).resolves.toBeNull();
  });

  it('崩溃后 covered 立即变假(挡板窗口随进程消失)', async () => {
    const { shield, transports } = setup({
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });
    await shield.cover([primary]);
    expect(shield.covered).toBe(true);
    transports[0].exit(0);
    expect(shield.covered).toBe(false);
  });

  it('cover 在飞时 uncover:迟到的成功应答不会把 covered 重新点亮', async () => {
    const { shield, transports } = setup({
      spawn: (list) =>
        spawnInto(list, (t) => {
          t.responder = (req) => (req['cmd'] === 'uncover' ? okReply(req) : null); // cover 的应答先压着
        }),
    });
    const covering = shield.cover([primary]);
    await shield.uncover();
    expect(shield.covered).toBe(false);

    transports[0].emit(JSON.stringify({ id: 1, ok: true }));
    await expect(covering).resolves.toBe(true);
    expect(shield.covered).toBe(false);
  });
});

describe('Shield 挡板所有权', () => {
  it('后发起的 cover 接管;旧 owner 的 uncover 不会拆掉新挡板', async () => {
    const { shield, transports } = setup();
    await expect(shield.cover([primary], 'crosshair', 'overlay')).resolves.toBe(true);
    await expect(shield.cover([primary], 'arrow', 'hud')).resolves.toBe(true);

    // HUD 自动收起晚到:此时挡板归新一轮选区,uncover 必须是无操作
    await shield.uncover('overlay');
    expect(transports[0].sent.map((request) => request['cmd'])).toEqual(['cover', 'cover']);
    expect(shield.covered).toBe(true);

    await shield.uncover('hud');
    expect(transports[0].sent.at(-1)?.['cmd']).toBe('uncover');
    expect(shield.covered).toBe(false);
  });

  it('cover 在飞时被新的 cover 接管:迟到的旧应答不改状态', async () => {
    let respond = false;
    const { shield } = setup({
      spawn: (list) =>
        spawnInto(list, (t) => {
          t.responder = (request) =>
            respond && request['cmd'] === 'cover'
              ? JSON.stringify({ id: request['id'], ok: true })
              : null;
        }),
    });
    const stale = shield.cover([primary], 'crosshair', 'overlay');
    await new Promise((resolve) => setTimeout(resolve, 10));
    respond = true;
    await expect(shield.cover([primary], 'arrow', 'hud')).resolves.toBe(true);
    await expect(stale).resolves.toBe(false); // 超时落定,但不把新挡板的状态改掉
    expect(shield.covered).toBe(true);
  });

  it('不传 owner 的 uncover 是强制收起,对任何 owner 都生效', async () => {
    const { shield } = setup();
    await shield.cover([primary], 'crosshair', 'overlay');
    await shield.uncover();
    expect(shield.covered).toBe(false);
    // 已被强制收起,旧 owner 再收一次也没有副作用
    await shield.uncover('overlay');
  });
});

describe('Shield 输入分发', () => {
  function dispatched(shield: Shield) {
    const received: Array<{ tag: string; input: InputSpec }> = [];
    shield.onInput((tag, input) => received.push({ tag, input }));
    return received;
  }

  it('事件按 cover 时的 panel 原点换算后交给 onInput;未知 tag 丢弃', async () => {
    const { shield } = setup({
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });
    await shield.cover([{ tag: '1', x: 100, y: 50, width: 800, height: 600 }]);
    const received = dispatched(shield);

    expect(
      shield.ingestLine(
        '{"event":"down","tag":"1","x":130,"y":80,"button":"left","clicks":1,"mods":["shift"]}',
      ),
    ).toBe(1);
    expect(received).toEqual([
      {
        tag: '1',
        input: { type: 'mouseDown', x: 30, y: 30, button: 'left', clickCount: 1, modifiers: ['shift'] },
      },
    ]);

    expect(shield.ingestLine('{"event":"move","tag":"2","x":1,"y":2,"mods":[]}')).toBe(1);
    expect(received).toHaveLength(1);
  });

  it('交付给 transport 的坏行被忽略,不抛也不分发', async () => {
    const { shield, transports } = setup({
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });
    await shield.cover([primary]);
    const received = dispatched(shield);
    expect(() => transports[0].emit('not json')).not.toThrow();
    expect(() => transports[0].emit('{"event":"down","tag":"1"}')).not.toThrow();
    expect(received).toHaveLength(0);
  });

  it('处理函数抛错被吞下并记日志,不影响后续事件', async () => {
    const { shield, logs } = setup({
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });
    await shield.cover([primary]);
    let calls = 0;
    shield.onInput(() => {
      calls += 1;
      throw new Error('renderer gone');
    });
    expect(shield.ingestLine('{"event":"enter","tag":"1"}')).toBe(1);
    expect(shield.ingestLine('{"event":"leave","tag":"1"}')).toBe(1);
    expect(calls).toBe(2);
    expect(logs.some((line) => line.includes('分发失败'))).toBe(true);
  });

  it('ingestLine 返回接受的帧数:坏行 0,事件与应答各 1', async () => {
    const { shield } = setup();
    expect(shield.ingestLine('oops')).toBe(0);
    expect(shield.ingestLine('{"id":99,"ok":true}')).toBe(1);
    expect(shield.ingestLine('{"event":"enter","tag":"nobody"}')).toBe(1);
  });
});

describe('Shield 拖拽与多订阅', () => {
  it('setDragZones 发 drag 请求并带回成功', async () => {
    const { shield, transports } = setup({
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });
    await shield.cover([primary]);
    const zones: ShieldDragZone[] = [
      { tag: '1', x: 10, y: 20, width: 200, height: 100, path: '/tmp/a.png' },
    ];
    await expect(shield.setDragZones(zones)).resolves.toBe(true);
    expect(transports[0].sent.at(-1)).toEqual({ id: 2, cmd: 'drag', zones });
  });

  it('多个订阅者都收到输入;取消订阅后不再收到', async () => {
    const { shield } = setup({
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });
    await shield.cover([primary]);
    const first: string[] = [];
    const second: string[] = [];
    const offFirst = shield.onInput((tag, input) => first.push(`${tag}:${input.type}`));
    shield.onInput((tag, input) => second.push(`${tag}:${input.type}`));

    shield.ingestLine('{"event":"down","tag":"1","x":1,"y":2,"button":"left","clicks":1,"mods":[]}');
    expect(first).toEqual(['1:mouseDown']);
    expect(second).toEqual(['1:mouseDown']);

    offFirst();
    shield.ingestLine('{"event":"up","tag":"1","x":1,"y":2,"button":"left","clicks":1,"mods":[]}');
    expect(first).toEqual(['1:mouseDown']);
    expect(second).toEqual(['1:mouseDown', '1:mouseUp']);
  });

  it('dragStart / dragEnd 走 onDrag,不混进鼠标事件', async () => {
    const { shield } = setup({
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });
    await shield.cover([primary]);
    const drags: string[] = [];
    const inputs: string[] = [];
    shield.onDrag((event) => drags.push(`${event.event}:${event.path}:${event.operation ?? ''}`));
    shield.onInput((_, input) => inputs.push(input.type));

    expect(shield.ingestLine('{"event":"dragStart","tag":"1","path":"/tmp/a.png"}')).toBe(1);
    expect(
      shield.ingestLine('{"event":"dragEnd","tag":"1","path":"/tmp/a.png","operation":"1"}'),
    ).toBe(1);
    expect(drags).toEqual(['dragStart:/tmp/a.png:', 'dragEnd:/tmp/a.png:1']);
    expect(inputs).toEqual([]);
  });

  it('坏拖拽帧被丢弃', async () => {
    const { shield } = setup();
    expect(shield.ingestLine('{"event":"dragStart","tag":"1"}')).toBe(0);
    expect(shield.ingestLine('{"event":"dragEnd","tag":"1","path":3}')).toBe(0);
    expect(shield.ingestLine('{"event":"dragEnd","tag":"1","path":"/a","operation":2}')).toBe(0);
  });
});

describe('Shield 测试通道', () => {
  it('ax 应答带 trusted:true/false;不带 trusted 时为 null', async () => {
    const readings: Array<boolean | null> = [];
    const { shield } = setup({
      spawn: (list) =>
        spawnInto(list, (t) => {
          t.responder = (req) =>
            req['cmd'] === 'ax'
              ? JSON.stringify({ id: req['id'], ok: true, trusted: req['id'] === 1 })
              : okReply(req);
        }),
    });
    readings.push(await shield.axTrusted());
    readings.push(await shield.axTrusted());
    expect(readings).toEqual([true, false]);
  });

  it('ax 应答缺 trusted 字段时返回 null', async () => {
    const { shield } = setup({
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });
    await expect(shield.axTrusted()).resolves.toBeNull();
  });

  it('selftest 带回答"挡板有没有收到点击";助手不可用时为 null', async () => {
    const { shield } = setup({
      spawn: (list) =>
        spawnInto(list, (t) => {
          t.responder = (req) => {
            if (req['cmd'] !== 'selftest') return okReply(req);
            const down = (req['id'] as number) === 1; // 第一次收到,第二次没收到
            return JSON.stringify({ id: req['id'], ok: true, down, up: false });
          };
        }),
    });
    await expect(shield.selfTest('1', 960, 540)).resolves.toEqual({ ok: true, down: true, up: false });
    await expect(shield.selfTest('1', 960, 540)).resolves.toEqual({ ok: true, down: false, up: false });
    shield.dispose();
    await expect(shield.selfTest('1', 1, 2)).resolves.toBeNull();
  });

  it('post 原样带回助手的失败原因', async () => {
    const { shield } = setup({
      spawn: (list) =>
        spawnInto(list, (t) => {
          t.responder = (req) =>
            req['cmd'] === 'post'
              ? JSON.stringify({ id: req['id'], ok: false, error: 'not-trusted' })
              : okReply(req);
        }),
    });
    await expect(
      shield.post([{ type: 'down', x: 1, y: 2 }]),
    ).resolves.toEqual({ ok: false, error: 'not-trusted' });

    const second = setup({
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });
    await expect(second.shield.post([{ type: 'move', x: 3, y: 4 }])).resolves.toEqual({ ok: true });
  });

  it('post 接受 scroll 事件:JSON 原样透传给助手,应答落定 ok', async () => {
    const { shield, transports } = setup({
      spawn: (list) => spawnInto(list, (t) => (t.responder = okReply)),
    });
    await expect(shield.post([{ type: 'scroll', amount: 3 }])).resolves.toEqual({ ok: true });
    expect(transports[0].sent.at(-1)).toEqual({
      id: 1,
      cmd: 'post',
      events: [{ type: 'scroll', amount: 3 }],
    });
  });
});
