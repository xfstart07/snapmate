import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import {
  parseShieldFrame,
  toInputSpec,
  type InputSpec,
  type PostedEvent,
  type ShieldCursor,
  type ShieldDragZone,
  type ShieldEvent,
  type ShieldPanel,
  type ShieldReply,
} from './shieldProtocol';

export interface ShieldTransport {
  send(line: string): void;
  onLine(handler: (line: string) => void): void;
  onClose(handler: (code: number | null) => void): void;
  kill(): void;
  readonly exited: boolean;
}

export interface ShieldOptions {
  binary: string;
  spawn?: () => ShieldTransport;
  log?: (message: string) => void;
  timeoutMs?: number;
}

interface Pending {
  resolve: (reply: ShieldReply | null) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** 默认 transport:子进程 + 逐行读取 stdout;助手退出/启动失败都归到 onClose */
class ProcessTransport implements ShieldTransport {
  private readonly child: ReturnType<typeof spawn>;
  private lineHandler: ((line: string) => void) | null = null;
  private closeHandler: ((code: number | null) => void) | null = null;
  private closed = false;

  constructor(binary: string) {
    this.child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    if (this.child.stdout) {
      createInterface({ input: this.child.stdout }).on('line', (line) => this.lineHandler?.(line));
    }
    this.child.on('exit', (code) => this.close(code));
    // ENOENT 等启动失败走 'error',和退出一样让调用方拿到落定的 Promise
    this.child.on('error', () => this.close(null));
    // 助手已退出后继续写入会触发 EPIPE;这里吞掉,别变成主进程未处理异常
    this.child.stdin?.on('error', () => {});
  }

  get exited(): boolean {
    return this.closed;
  }

  send(line: string): void {
    if (this.closed) return;
    this.child.stdin?.write(`${line}\n`);
  }

  onLine(handler: (line: string) => void): void {
    this.lineHandler = handler;
  }

  onClose(handler: (code: number | null) => void): void {
    this.closeHandler = handler;
  }

  kill(): void {
    this.child.kill();
  }

  private close(code: number | null): void {
    if (this.closed) return;
    this.closed = true;
    this.closeHandler?.(code);
  }
}

/**
 * 挡板助手客户端:常驻子进程,首次 cover 时拉起;每个请求带 id 与超时,
 * 任何失败都落定为 false/null,调用方(选区 overlay)照常工作。
 */
export class Shield {
  private readonly binary: string;
  private readonly spawnTransport: () => ShieldTransport;
  private readonly log: (message: string) => void;
  private readonly timeoutMs: number;
  private transport: ShieldTransport | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  /** 多个窗口(选区 + 速览 HUD)可以同时关心挡板事件,全部订阅者都收到 */
  private inputHandlers = new Set<(tag: string, input: InputSpec) => void>();
  private dragHandlers = new Set<
    (event: Extract<ShieldEvent, { event: 'dragStart' | 'dragEnd' }>) => void
  >();
  /** 每个 panel tag 的全局原点:事件坐标减去它才是窗口内的坐标 */
  private origins = new Map<string, { x: number; y: number }>();
  private coveredFlag = false;
  private disposed = false;
  /**
   * 当前挡住屏幕的 owner('overlay' / 'hud')。后发起的 cover 接管挡板,
   * 之前 owner 的 uncover 变成无操作 —— 否则 HUD 自动收起会拆掉新一轮选区刚盖上的挡板,
   * 选区失去保护后真实点击会激活应用(2026-12-05 真机复现)。
   */
  private owner: string | null = null;
  /** 每次 cover/uncover/dispose 自增;在飞的旧请求回来时不能改写新状态 */
  private epoch = 0;

  constructor(options: ShieldOptions) {
    this.binary = options.binary;
    this.spawnTransport = options.spawn ?? (() => new ProcessTransport(this.binary));
    this.log = options.log ?? (() => {});
    this.timeoutMs = options.timeoutMs ?? 2000;
  }

  /** 最近一次 cover 成功且尚未 uncover;选区收尾前 e2e 用它断言挡板真的盖上了 */
  get covered(): boolean {
    return this.coveredFlag;
  }

  private ensure(): ShieldTransport | null {
    if (this.disposed) return null;
    if (this.transport && !this.transport.exited) return this.transport;
    let transport: ShieldTransport;
    try {
      transport = this.spawnTransport();
    } catch (err) {
      this.log(`挡板助手启动失败: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
    transport.onLine((line) => this.ingestLine(line));
    transport.onClose((code) => this.onClose(transport, code));
    this.transport = transport;
    return transport;
  }

  private onClose(transport: ShieldTransport, code: number | null): void {
    if (this.transport !== transport) return;
    this.transport = null;
    // 进程没了,它的窗口也一起没了;下一次 cover 会重新拉起
    this.coveredFlag = false;
    this.owner = null;
    this.settle(null);
    this.log(`挡板助手已退出(code ${code ?? '?'})`);
  }

  private settle(reply: ShieldReply | null): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.resolve(reply);
    }
    this.pending.clear();
  }

  private request(line: (id: number) => string): Promise<ShieldReply | null> {
    const transport = this.ensure();
    if (!transport) return Promise.resolve(null);
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        this.log(`挡板助手应答超时(cmd id ${id})`);
        resolve(null);
      }, this.timeoutMs);
      this.pending.set(id, { resolve, timer });
      try {
        transport.send(line(id));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        this.log(`挡板助手写入失败: ${err instanceof Error ? err.message : String(err)}`);
        resolve(null);
      }
    });
  }

  /** 助手缺失、启动失败、超时、应答失败都返回 false;成功返回 true */
  async cover(
    panels: ShieldPanel[],
    cursor: ShieldCursor = 'crosshair',
    owner = 'anonymous',
  ): Promise<boolean> {
    // 后发起的 cover 立刻接管:在飞的旧 cover 应答靠 epoch 失效,旧 owner 的 uncover 也会被忽略
    this.owner = owner;
    const epoch = ++this.epoch;
    const reply = await this.request((id) => JSON.stringify({ id, cmd: 'cover', panels, cursor }));
    const ok = reply?.ok === true;
    if (epoch !== this.epoch) return ok; // 请求在飞时已被新的 cover/uncover/dispose 接管
    this.coveredFlag = ok;
    // 明确失败(助手回了 ok:false)才清 owner;没应答 / 超时状态未知,
    // 保留 owner 让匹配的 uncover 仍能发出去收拾可能已经建好的透明面板
    if (reply !== null && !ok && this.owner === owner) this.owner = null;
    if (ok) {
      this.origins.clear();
      for (const panel of panels) this.origins.set(panel.tag, { x: panel.x, y: panel.y });
    }
    return ok;
  }

  async setCursor(name: ShieldCursor): Promise<boolean> {
    const reply = await this.request((id) => JSON.stringify({ id, cmd: 'cursor', name }));
    return reply?.ok === true;
  }

  /** 设置原生拖拽区域(全局点坐标);cover 重建面板后区域清空,需要重新设置 */
  async setDragZones(zones: ShieldDragZone[]): Promise<boolean> {
    const reply = await this.request((id) => JSON.stringify({ id, cmd: 'drag', zones }));
    return reply?.ok === true;
  }

  /**
   * 收起挡板。传 owner 时只在它仍是当前拥有者时生效;不传是强制收起(展示前清场、退出)。
   * 幂等;没盖着时直接结束。失败也不抛:助手不在时挡板已随进程消失。
   */
  async uncover(owner?: string): Promise<void> {
    if (owner !== undefined && this.owner !== owner) return;
    this.epoch += 1;
    this.owner = null;
    this.coveredFlag = false;
    this.origins.clear();
    const transport = this.transport;
    if (!transport || transport.exited) return;
    // 即使以为没盖着也发一次:上次 cover 可能应答丢失但助手其实已建好挡板,
    // 多收起一次没有代价(助手侧幂等)
    const reply = await this.request((id) => JSON.stringify({ id, cmd: 'uncover' }));
    // 没拿到应答:助手可能仍盖着全透明的面板,整块屏幕都会收不到鼠标。
    // 杀掉助手让面板随进程消失,是这种情况唯一可靠的收尾。
    if (!reply && this.transport === transport && !transport.exited) {
      this.log('挡板助手没有应答收起请求,结束进程');
      this.killTransport();
    }
  }

  /** 订阅鼠标/进出事件;返回取消订阅。选区与 HUD 各订阅一份,互不覆盖 */
  onInput(handler: (tag: string, input: InputSpec) => void): () => void {
    this.inputHandlers.add(handler);
    return () => {
      this.inputHandlers.delete(handler);
    };
  }

  /** 订阅原生拖拽的开始/结束;返回取消订阅 */
  onDrag(
    handler: (event: Extract<ShieldEvent, { event: 'dragStart' | 'dragEnd' }>) => void,
  ): () => void {
    this.dragHandlers.add(handler);
    return () => {
      this.dragHandlers.delete(handler);
    };
  }

  /** 测试用:把一行当助手输出喂进同一条解析与分发路径,返回接受的帧数 */
  ingestLine(line: string): number {
    const frame = parseShieldFrame(line);
    if (!frame) return 0;
    if (isShieldEvent(frame)) {
      if (frame.event === 'dragStart' || frame.event === 'dragEnd') {
        // 拖拽事件不带坐标,不依赖 panel 原点表
        for (const handler of [...this.dragHandlers]) {
          try {
            handler(frame);
          } catch (err) {
            this.log(`拖拽事件分发失败: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
        return 1;
      }
      const origin = this.origins.get(frame.tag);
      if (origin) {
        const input = toInputSpec(frame, origin);
        if (input) {
          for (const handler of [...this.inputHandlers]) {
            try {
              handler(frame.tag, input);
            } catch (err) {
              this.log(`挡板事件分发失败: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
        }
      }
      return 1;
    }
    const pending = this.pending.get(frame.id);
    if (pending) {
      this.pending.delete(frame.id);
      clearTimeout(pending.timer);
      pending.resolve(frame);
    }
    return 1;
  }

  async post(events: PostedEvent[]): Promise<{ ok: boolean; error?: string }> {
    const reply = await this.request((id) => JSON.stringify({ id, cmd: 'post', events }));
    if (!reply) return { ok: false, error: 'unavailable' };
    return reply.error === undefined ? { ok: reply.ok } : { ok: reply.ok, error: reply.error };
  }

  /**
   * 仅测试:让助手在指定坐标投一次真实点击,再回答挡板自己有没有收到它。
   * 面板收不到点击时功能会静默退化(点击穿到下层窗口),e2e 靠这条自检抓回归。
   */
  async selfTest(tag: string, x: number, y: number): Promise<{ ok: boolean; down: boolean; up: boolean } | null> {
    const reply = await this.request((id) => JSON.stringify({ id, cmd: 'selftest', tag, x, y }));
    if (!reply) return null;
    return { ok: reply.ok, down: reply.down === true, up: reply.up === true };
  }

  /** null = 助手不可用(没拉起、超时、没报告) */
  async axTrusted(): Promise<boolean | null> {
    const reply = await this.request((id) => JSON.stringify({ id, cmd: 'ax' }));
    return typeof reply?.trusted === 'boolean' ? reply.trusted : null;
  }

  /** 同步结束进程:挡板面板随进程消失。可重复调用,永不抛出 */
  private killTransport(): void {
    const transport = this.transport;
    this.transport = null;
    this.coveredFlag = false;
    this.owner = null;
    this.origins.clear();
    this.settle(null);
    if (!transport || transport.exited) return;
    try {
      transport.kill();
    } catch {
      // 进程已经不在,没什么可收拾的
    }
  }

  dispose(): void {
    this.disposed = true;
    this.epoch += 1;
    this.killTransport();
  }
}

function isShieldEvent(frame: ShieldEvent | ShieldReply): frame is ShieldEvent {
  return 'event' in frame;
}
