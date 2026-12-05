import type { Rect, ScrollAction, ScrollViewState } from '@snapmate/shared';
import type { Shield } from './shield';
import type { PostedEvent } from './shieldProtocol';
import { stitchAppend, stitchInit, type RawFrame, type StitchState } from './stitch';

/**
 * 滚动截图编排:选窗 → 激活目标 → 控制条待命 → 逐帧截取/拼接 → 交付。
 *
 * 这里不 import electron:窗口、挡板、screencapture、PNG 编码都由注入的依赖完成,
 * 状态机本身可以用假依赖单测。状态用判别联合而非若干布尔量,
 * 非法组合(比如同时 armed 和 running)在类型层面就不存在。
 */

export interface ScrollTarget {
  /** CGWindowID;每帧核对窗口没挪窝 */
  id: number;
  /** 目标进程;激活应用与存活检查 */
  pid: number;
  /** 全局点坐标 */
  bounds: Rect;
  displayId: number;
}

export interface ScrollSurface {
  /** 窗口首次出现:定 bounds、推状态、非激活显示 */
  show(bounds: Rect, view: ScrollViewState): Promise<void>;
  /** 运行中只更新页面,不碰窗口 */
  render(view: ScrollViewState): void;
  hide(): Promise<void>;
  onAction(cb: (action: ScrollAction) => void): void;
}

export type ScrollState =
  | { kind: 'idle' }
  | { kind: 'picking' }
  | { kind: 'armed'; target: ScrollTarget }
  | { kind: 'running'; target: ScrollTarget; frames: number; height: number }
  | { kind: 'stitching'; target: ScrollTarget; frames: number; height: number }
  | { kind: 'error'; message: string };

export interface ScrollConfig {
  /** 每步滚动行数;8 行足够让内容位移,又不至于跨过整屏内容 */
  step: number;
  /** 帧间隔:给目标应用滚完、重绘完的时间 */
  frameDelayMs: number;
  maxFrames: number;
  maxCanvasHeight: number;
  /** 连续多少帧没有新增行判定到底 */
  stallFrames: number;
}

const DEFAULT_CONFIG: ScrollConfig = {
  step: 8,
  frameDelayMs: 380,
  maxFrames: 60,
  maxCanvasHeight: 30000,
  stallFrames: 2,
};

export interface ScrollDeps {
  surface: ScrollSurface;
  shield?: Pick<Shield, 'cover' | 'uncover' | 'post'>;
  /** 打开 picker;取消返回 null */
  pick(): Promise<ScrollTarget | null>;
  /** 退出/取消时收起还开着的 picker */
  cancelPick?(): void;
  /** winlist activate <pid>;失败抛错(退出码非 0 / ENOENT) */
  activate(pid: number): Promise<void>;
  /** 控制条显示期间接管 Esc(非激活面板收不到键盘,只能走全局热键);false = 交还 */
  escape?(active: boolean): void;
  /** 目标显示器的可用区域(不含菜单栏/Dock) */
  workArea(displayId: number): Rect;
  /** 目标进程是否还在 */
  isAlive(pid: number): boolean;
  /** 按 CGWindowID 查当前 bounds;窗口没了返回 null */
  boundsOf(id: number): Promise<Rect | null>;
  /** 捕获目标显示器并裁出窗口像素 */
  capture(target: ScrollTarget): Promise<RawFrame>;
  /** 把画布编码成 PNG 临时文件,返回路径 */
  save(state: StitchState): Promise<string>;
  /** 交付:进历史并按设置去 HUD/编辑器 */
  onFinished(path: string, displayId: number): void | Promise<void>;
  sleep(ms: number): Promise<void>;
  log?(message: string): void;
  config?: Partial<ScrollConfig>;
}

/** 控制条几何:目标显示器 workArea 底部居中,宽 360 高 64,下边距 18 */
export const SCROLL_BAR_WIDTH = 360;
export const SCROLL_BAR_HEIGHT = 64;
export const SCROLL_BAR_BOTTOM_INSET = 18;
/** 与 renderer/scroll/src/style.css 的 .bar.out transition-duration 一致 */
export const SCROLL_EXIT_MS = 140;

export function scrollBarBounds(area: Rect): Rect {
  return {
    x: Math.round(area.x + (area.width - SCROLL_BAR_WIDTH) / 2),
    y: Math.round(area.y + area.height - SCROLL_BAR_BOTTOM_INSET - SCROLL_BAR_HEIGHT),
    width: SCROLL_BAR_WIDTH,
    height: SCROLL_BAR_HEIGHT,
  };
}

export class ScrollController {
  private readonly deps: ScrollDeps;
  private readonly config: ScrollConfig;
  private state: ScrollState = { kind: 'idle' };
  /** 每次开跑/取消自增;await 回来的旧循环凭 token 失效 */
  private token = 0;
  private stopRequested = false;
  private disposed = false;

  constructor(deps: ScrollDeps) {
    this.deps = deps;
    this.config = { ...DEFAULT_CONFIG, ...deps.config };
    deps.surface.onAction((action) => void this.action(action));
  }

  get kind(): ScrollState['kind'] {
    return this.state.kind;
  }

  /** 含错误态:错误面板还开着时,别的截图入口不该并进来 */
  get active(): boolean {
    return this.state.kind !== 'idle';
  }

  /** e2e 钩子:当前状态与进度 */
  get progress(): { kind: ScrollState['kind']; frames: number; height: number } {
    const state = this.state;
    if (state.kind === 'running' || state.kind === 'stitching') {
      return { kind: state.kind, frames: state.frames, height: state.height };
    }
    return { kind: state.kind, frames: 0, height: 0 };
  }

  /** 托盘入口:选窗后进入待命 */
  async start(): Promise<void> {
    if (this.disposed || this.state.kind !== 'idle') return;
    const token = ++this.token;
    this.state = { kind: 'picking' };

    let target: ScrollTarget | null;
    try {
      target = await this.deps.pick();
    } catch (err) {
      if (this.stale(token)) return;
      this.deps.log?.(`滚动截图选择窗口失败: ${messageOf(err)}`);
      await this.toIdle();
      return;
    }
    if (this.stale(token)) return;
    if (!target) {
      await this.toIdle();
      return;
    }
    await this.enterArmed(target, token);
  }

  /** e2e/内部:跳过 picker 直接用已知窗口进入待命 */
  async arm(target: ScrollTarget): Promise<void> {
    if (this.disposed || this.state.kind !== 'idle') return;
    const token = ++this.token;
    await this.enterArmed(target, token);
  }

  /** 控制条动作的唯一入口 */
  async action(action: ScrollAction): Promise<void> {
    if (this.disposed) return;
    switch (action) {
      case 'start':
        if (this.state.kind === 'armed') await this.run(this.state.target);
        return;
      case 'stop':
        // 停止只置标记,循环在下一个检查点带着已有画布收尾
        if (this.state.kind === 'running') this.stopRequested = true;
        return;
      case 'cancel':
        await this.cancel();
        return;
      case 'close':
        if (this.state.kind === 'error') await this.dismissError();
        return;
    }
  }

  async cancel(): Promise<void> {
    if (this.disposed) return;
    switch (this.state.kind) {
      case 'idle':
      case 'stitching':
        return;
      case 'picking':
        this.deps.cancelPick?.();
        await this.toIdle();
        return;
      case 'armed':
      case 'running':
        await this.toIdle();
        return;
      case 'error':
        await this.dismissError();
        return;
    }
  }

  /** 退出安全:同步断开状态,异步收挡板/收窗口 */
  dispose(): void {
    this.disposed = true;
    this.token += 1;
    this.stopRequested = false;
    this.state = { kind: 'idle' };
    this.deps.escape?.(false);
    try {
      this.deps.cancelPick?.();
    } catch {
      // picker 已随应用退出销毁
    }
    void this.releaseShield();
    void this.hideSurface();
  }

  private async enterArmed(target: ScrollTarget, token: number): Promise<void> {
    // 正在把目标带回前台;控制条还没出现
    this.state = { kind: 'picking' };
    try {
      await this.deps.activate(target.pid);
    } catch (err) {
      if (!this.stale(token)) await this.fail('无法激活目标窗口', err, target);
      return;
    }
    if (this.stale(token)) return;

    const bounds = scrollBarBounds(this.deps.workArea(target.displayId));
    this.state = { kind: 'armed', target };
    try {
      await this.deps.surface.show(bounds, { kind: 'armed' });
    } catch (err) {
      if (!this.stale(token)) await this.fail('控制条显示失败', err, target);
      return;
    }
    if (this.stale(token)) return;
    // 控制条上没有键盘焦点,「取消(Esc)」只能靠全局热键兑现
    this.deps.escape?.(true);

    if (this.deps.shield) {
      try {
        const covered = await this.deps.shield.cover(
          [{ tag: 'scroll', ...bounds }],
          'arrow',
          'scroll',
        );
        if (!covered) {
          this.deps.log?.('滚动截图挡板不可用,控制条按钮可能收不到鼠标');
        }
      } catch (err) {
        this.deps.log?.(`滚动截图挡板覆盖失败: ${messageOf(err)}`);
      }
    }
  }

  private async run(target: ScrollTarget): Promise<void> {
    const token = ++this.token;
    this.stopRequested = false;
    let stitch: StitchState | null = null;
    let frames = 0;
    let stalls = 0;

    const push = (): void => {
      if (!stitch) return;
      this.state = { kind: 'running', target, frames, height: stitch.height };
      this.deps.surface.render({ kind: 'running', frames, height: stitch.height });
    };
    this.state = { kind: 'running', target, frames: 0, height: 0 };
    this.deps.surface.render({ kind: 'running', frames: 0, height: 0 });

    while (!this.stale(token)) {
      if (this.stopRequested) break;

      if (!this.deps.isAlive(target.pid)) {
        await this.fail('目标应用已退出', undefined, target);
        return;
      }

      let bounds: Rect | null;
      try {
        bounds = await this.deps.boundsOf(target.id);
      } catch (err) {
        if (!this.stale(token)) await this.fail('无法读取窗口位置', err, target);
        return;
      }
      if (this.stale(token)) return;
      if (!bounds || !sameRect(bounds, target.bounds)) {
        await this.fail('目标窗口位置或大小已变化', undefined, target);
        return;
      }

      let frame: RawFrame;
      try {
        frame = await this.deps.capture(target);
      } catch (err) {
        if (!this.stale(token)) await this.fail('截屏失败', err, target);
        return;
      }
      if (this.stale(token)) return;

      let appended: number;
      if (stitch === null) {
        stitch = stitchInit(frame);
        frames = 1;
        appended = frame.height;
      } else {
        const next = stitchAppend(stitch, frame, {
          maxCanvasHeight: this.config.maxCanvasHeight,
        });
        stitch = next.state;
        appended = next.appended;
        frames += 1;
      }
      stalls = appended === 0 ? stalls + 1 : 0;
      push();

      if (
        this.stopRequested ||
        stalls >= this.config.stallFrames ||
        frames >= this.config.maxFrames ||
        stitch.height >= this.config.maxCanvasHeight
      ) {
        break;
      }

      // 滚轮事件落在鼠标所在窗口;挡板盖着控制条,先把指针挪到目标窗口再滚,
      // 否则事件会被挡板吞掉。助手在整串事件结束后会把光标挪回原位。
      const center = {
        x: Math.round(target.bounds.x + target.bounds.width / 2),
        y: Math.round(target.bounds.y + target.bounds.height / 2),
      };
      // 窗口中心恰好被控制条盖住时(小窗口贴着屏幕底部),滚轮会被挡板吃掉:
      // 沿同一竖线挪到条上方,滚动目标仍是这个窗口。
      const bar = scrollBarBounds(this.deps.workArea(target.displayId));
      if (
        center.x >= bar.x &&
        center.x < bar.x + bar.width &&
        center.y >= bar.y &&
        center.y < bar.y + bar.height
      ) {
        center.y = Math.max(target.bounds.y + 8, bar.y - 24);
      }
      let posted: { ok: boolean; error?: string };
      try {
        const events: PostedEvent[] = [
          { type: 'move', x: center.x, y: center.y },
          { type: 'scroll', amount: this.config.step },
        ];
        posted = (await this.deps.shield?.post(events)) ?? { ok: true };
      } catch (err) {
        if (!this.stale(token)) await this.fail('滚动命令发送失败', err, target);
        return;
      }
      if (this.stale(token)) return;
      if (!posted.ok) {
        await this.fail(
          posted.error === 'not-trusted'
            ? '未获得辅助功能权限,无法自动滚动'
            : '滚动命令发送失败',
          undefined,
          target,
        );
        return;
      }
      await this.deps.sleep(this.config.frameDelayMs);
    }

    if (this.stale(token)) return;
    if (!stitch) {
      await this.toIdle();
      return;
    }
    await this.finish(token, target, stitch, frames);
  }

  private async finish(
    token: number,
    target: ScrollTarget,
    stitch: StitchState,
    frames: number,
  ): Promise<void> {
    this.state = { kind: 'stitching', target, frames, height: stitch.height };
    this.deps.surface.render({ kind: 'stitching' });

    let path: string;
    try {
      path = await this.deps.save(stitch);
    } catch (err) {
      if (!this.stale(token)) await this.fail('拼接结果保存失败', err, target);
      return;
    }
    if (this.stale(token)) return;

    try {
      await this.deps.onFinished(path, target.displayId);
    } catch (err) {
      // 交付失败(比如编辑器窗口坏了)不该把已经截好的图卡在错误态
      this.deps.log?.(`滚动截图交付失败: ${messageOf(err)}`);
    }
    if (this.stale(token)) return;
    await this.toIdle();
  }

  private async fail(message: string, err: unknown, target: ScrollTarget): Promise<void> {
    if (this.disposed) return;
    // 让在飞的循环立刻失效,错误态是这一段会话的终点
    this.token += 1;
    this.stopRequested = false;
    this.state = { kind: 'error', message };
    if (err !== undefined) this.deps.log?.(`${message}: ${messageOf(err)}`);

    // 错误也要有人告诉用户:控制条切到错误文案,挡板撤掉(按约定不占着鼠标)
    try {
      await this.deps.surface.show(scrollBarBounds(this.deps.workArea(target.displayId)), {
        kind: 'error',
        message,
      });
    } catch (showErr) {
      // 连错误提示都显示不出来就没有可关闭的面板了;停在 error 会把所有截图入口锁死
      this.deps.log?.(`滚动截图错误提示显示失败: ${messageOf(showErr)}`);
      await this.toIdle();
      return;
    }
    await this.releaseShield();
  }

  private async dismissError(): Promise<void> {
    this.token += 1;
    this.state = { kind: 'idle' };
    this.deps.escape?.(false);
    await this.releaseShield();
    await this.hideSurface();
  }

  private async toIdle(): Promise<void> {
    this.token += 1;
    this.stopRequested = false;
    this.state = { kind: 'idle' };
    this.deps.escape?.(false);
    await this.releaseShield();
    await this.hideSurface();
  }

  private async releaseShield(): Promise<void> {
    try {
      await this.deps.shield?.uncover('scroll');
    } catch (err) {
      this.deps.log?.(`滚动截图挡板收起失败: ${messageOf(err)}`);
    }
  }

  private async hideSurface(): Promise<void> {
    try {
      await this.deps.surface.hide();
    } catch (err) {
      this.deps.log?.(`滚动截图控制条收起失败: ${messageOf(err)}`);
    }
  }

  private stale(token: number): boolean {
    return this.disposed || token !== this.token;
  }
}

function sameRect(a: Rect, b: Rect): boolean {
  // 同一来源的浮点 bounds 偶尔有小于 1px 的抖动;真挪了窗口不会只有 0.5px
  return (
    Math.abs(a.x - b.x) <= 0.5 &&
    Math.abs(a.y - b.y) <= 0.5 &&
    Math.abs(a.width - b.width) <= 0.5 &&
    Math.abs(a.height - b.height) <= 0.5
  );
}

function messageOf(err: unknown): string {
  return err instanceof Error ? (err.stack ?? err.message) : String(err);
}
