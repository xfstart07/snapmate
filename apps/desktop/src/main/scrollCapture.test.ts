import { describe, expect, it, vi } from 'vitest';
import type { Rect, ScrollAction, ScrollViewState } from '@snapmate/shared';
import {
  ScrollController,
  scrollBarBounds,
  type ScrollConfig,
  type ScrollDeps,
  type ScrollSurface,
  type ScrollTarget,
} from './scrollCapture';
import type { PostedEvent, ShieldCursor, ShieldPanel } from './shieldProtocol';
import type { RawFrame, StitchState } from './stitch';

/**
 * 编排层的行为测试:窗口、挡板、截屏、落盘全部是假依赖,
 * 断言的是「用户能看到的状态」——控制条显示什么、最后交付了什么、挡板有没有收干净。
 */

const AREA: Rect = { x: 0, y: 0, width: 1440, height: 900 };
const TARGET: ScrollTarget = {
  id: 42,
  pid: 4242,
  bounds: { x: 100, y: 100, width: 600, height: 400 },
  displayId: 1,
};

/** 宽 2 高 12 的合成帧;每下一帧内容上移 1 行,行值差 10(> maxDiff 6)保证不会误判 */
function frame(offset: number): RawFrame {
  const width = 2;
  const height = 12;
  const data = new Uint8Array(width * height * 4);
  for (let r = 0; r < height; r += 1) {
    data.fill(((offset + r) * 10) % 256, r * width * 4, (r + 1) * width * 4);
  }
  return { data, width, height };
}

class FakeSurface implements ScrollSurface {
  readonly shows: Array<{ bounds: Rect; view: ScrollViewState }> = [];
  readonly renders: ScrollViewState[] = [];
  hides = 0;
  private handlers = new Set<(action: ScrollAction) => void>();

  show(bounds: Rect, view: ScrollViewState): Promise<void> {
    this.shows.push({ bounds, view });
    return Promise.resolve();
  }

  render(view: ScrollViewState): void {
    this.renders.push(view);
  }

  hide(): Promise<void> {
    this.hides += 1;
    return Promise.resolve();
  }

  onAction(cb: (action: ScrollAction) => void): void {
    this.handlers.add(cb);
  }

  /** 模拟用户点了控制条上的按钮 */
  fire(action: ScrollAction): void {
    for (const handler of [...this.handlers]) handler(action);
  }
}

class FakeShield {
  readonly covers: Array<{ panels: ShieldPanel[]; cursor: ShieldCursor; owner: string }> = [];
  readonly uncovers: Array<string | undefined> = [];
  readonly posts: PostedEvent[][] = [];
  coverResult = true;
  postResult: { ok: boolean; error?: string } = { ok: true };

  cover(
    panels: ShieldPanel[],
    cursor: ShieldCursor = 'crosshair',
    owner = 'anonymous',
  ): Promise<boolean> {
    this.covers.push({ panels, cursor, owner });
    return Promise.resolve(this.coverResult);
  }

  uncover(owner?: string): Promise<void> {
    this.uncovers.push(owner);
    return Promise.resolve();
  }

  post(events: PostedEvent[]): Promise<{ ok: boolean; error?: string }> {
    this.posts.push(events);
    return Promise.resolve(this.postResult);
  }
}

interface Setup {
  controller: ScrollController;
  surface: FakeSurface;
  shield: FakeShield;
  saved: StitchState[];
  finished: Array<{ path: string; displayId: number }>;
  activated: number[];
  escapes: boolean[];
  cancelPickCalls: () => number;
  sleepHook: (cb: (() => void) | null) => void;
  sleepCount: () => number;
}

function setup(
  options: {
    capture?: (call: number) => RawFrame;
    overrides?: Partial<ScrollDeps>;
    config?: Partial<ScrollConfig>;
  } = {},
): Setup {
  const surface = new FakeSurface();
  const shield = new FakeShield();
  const saved: StitchState[] = [];
  const finished: Array<{ path: string; displayId: number }> = [];
  const activated: number[] = [];
  const escapes: boolean[] = [];
  const counters = { calls: 0, sleeps: 0, cancelPicks: 0 };
  let sleepHook: (() => void) | null = null;
  const capture = options.capture ?? ((call: number) => frame(call));

  const deps: ScrollDeps = {
    surface,
    shield,
    pick: () => Promise.resolve(TARGET),
    cancelPick: () => {
      counters.cancelPicks += 1;
    },
    activate: (pid) => {
      activated.push(pid);
      return Promise.resolve();
    },
    escape: (active) => {
      escapes.push(active);
    },
    workArea: () => AREA,
    isAlive: () => true,
    boundsOf: () => Promise.resolve(TARGET.bounds),
    capture: () => Promise.resolve(capture(counters.calls++)),
    save: (canvas) => {
      saved.push(canvas);
      return Promise.resolve('/tmp/scroll.png');
    },
    onFinished: (path, displayId) => {
      finished.push({ path, displayId });
    },
    sleep: () => {
      counters.sleeps += 1;
      sleepHook?.();
      return Promise.resolve();
    },
    ...options.overrides,
  };
  const controller = new ScrollController({
    ...deps,
    ...(options.config ? { config: options.config } : {}),
  });
  return {
    controller,
    surface,
    shield,
    saved,
    finished,
    activated,
    escapes,
    cancelPickCalls: () => counters.cancelPicks,
    sleepHook: (cb) => {
      sleepHook = cb;
    },
    sleepCount: () => counters.sleeps,
  };
}

describe('scrollBarBounds', () => {
  it('控制条在可用区域底部居中,下边距 18', () => {
    expect(scrollBarBounds(AREA)).toEqual({ x: 540, y: 818, width: 360, height: 64 });
  });
});

describe('ScrollController 待命', () => {
  it('选窗后激活目标、控制条待命、挡板盖住控制条,Esc 同时接管', async () => {
    const { controller, surface, shield, activated, escapes } = setup();
    await controller.start();

    expect(controller.kind).toBe('armed');
    expect(escapes).toEqual([true]);
    expect(activated).toEqual([TARGET.pid]);
    expect(surface.shows).toHaveLength(1);
    expect(surface.shows[0].view).toEqual({ kind: 'armed' });
    expect(surface.shows[0].bounds).toEqual(scrollBarBounds(AREA));
    expect(shield.covers).toHaveLength(1);
    expect(shield.covers[0].owner).toBe('scroll');
    expect(shield.covers[0].cursor).toBe('arrow');
    expect(shield.covers[0].panels).toEqual([{ tag: 'scroll', ...scrollBarBounds(AREA) }]);
  });

  it('选窗取消直接回到 idle,不激活也不出控制条', async () => {
    const { controller, surface, activated } = setup({
      overrides: { pick: () => Promise.resolve(null) },
    });
    await controller.start();
    expect(controller.kind).toBe('idle');
    expect(activated).toEqual([]);
    expect(surface.shows).toEqual([]);
  });

  it('选窗失败(助手缺失等)回到 idle 而不是卡在 picking', async () => {
    const { controller } = setup({
      overrides: { pick: () => Promise.reject(new Error('winlist 未编译')) },
    });
    await controller.start();
    expect(controller.kind).toBe('idle');
  });

  it('激活失败进入错误态并给出可读文案,挡板不留在屏幕上', async () => {
    const { controller, surface, shield } = setup({
      overrides: { activate: () => Promise.reject(new Error('activate failed')) },
    });
    await controller.start();
    expect(controller.kind).toBe('error');
    expect(surface.shows.at(-1)?.view).toEqual({ kind: 'error', message: '无法激活目标窗口' });
    expect(shield.covers).toEqual([]);
    expect(shield.uncovers).toContain('scroll');
  });

  it('取消待命:收挡板、收控制条、交还 Esc、回到 idle', async () => {
    const { controller, surface, shield, escapes } = setup();
    await controller.start();
    await controller.cancel();
    expect(controller.kind).toBe('idle');
    expect(shield.uncovers).toContain('scroll');
    expect(surface.hides).toBeGreaterThanOrEqual(1);
    expect(escapes).toEqual([true, false]);
  });

  it('选窗中取消会顺手收起 picker', async () => {
    let resolvePick!: (value: ScrollTarget | null) => void;
    const pending = new Promise<ScrollTarget | null>((resolve) => {
      resolvePick = resolve;
    });
    const { controller, cancelPickCalls } = setup({
      overrides: { pick: () => pending },
    });
    const started = controller.start();
    await controller.cancel();
    expect(cancelPickCalls()).toBe(1);
    expect(controller.kind).toBe('idle');
    resolvePick(null);
    await started;
  });

  it('已在流程中时再点一次入口不会开第二条流程', async () => {
    const { controller, activated } = setup();
    await controller.start();
    await controller.start();
    expect(activated).toHaveLength(1);
    expect(controller.kind).toBe('armed');
  });
});

describe('ScrollController 运行', () => {
  it('内容到底(连续无新行)自动收尾:交付拼接结果并清理现场', async () => {
    // 第 2 帧起内容不再移动:拼进 1 行后连续两帧无新增 → 判定到底
    const { controller, surface, shield, saved, finished } = setup({
      capture: (call) => frame(Math.min(call, 1)),
    });
    await controller.start();
    await controller.action('start');

    expect(controller.kind).toBe('idle');
    expect(saved).toHaveLength(1);
    expect(saved[0].width).toBe(2);
    expect(saved[0].height).toBe(13); // 首帧 12 行 + 第 2 帧新增 1 行
    expect(finished).toEqual([{ path: '/tmp/scroll.png', displayId: TARGET.displayId }]);
    expect(shield.uncovers).toContain('scroll');
    expect(surface.hides).toBeGreaterThanOrEqual(1);
  });

  it('停止:带着已拼到的画布收尾,不再滚动', async () => {
    const { controller, saved, finished, sleepHook, sleepCount } = setup();
    sleepHook(() => void controller.action('stop'));
    await controller.start();
    await controller.action('start');

    expect(controller.kind).toBe('idle');
    expect(saved).toHaveLength(1);
    expect(saved[0].height).toBe(12); // 只拼了首帧
    expect(finished).toHaveLength(1);
    expect(sleepCount()).toBe(1); // 第一次滚动后就被叫停,没有第二次
  });

  it('达到帧数上限自动收尾', async () => {
    const { controller, saved } = setup({ config: { maxFrames: 2 } });
    await controller.start();
    await controller.action('start');
    expect(controller.kind).toBe('idle');
    expect(saved).toHaveLength(1);
    expect(saved[0].height).toBe(13); // 两帧:12 + 1
  });

  it('控制条按钮经 surface 进入控制器', async () => {
    const { controller, surface } = setup({ capture: () => frame(0) });
    await controller.start();
    surface.fire('start');
    await vi.waitFor(() => expect(controller.kind).toBe('idle'));
  });

  it('辅助功能未授权:给出针对性错误,不保存半成品', async () => {
    const ctx = setup();
    ctx.shield.postResult = { ok: false, error: 'not-trusted' };
    await ctx.controller.start();
    await ctx.controller.action('start');
    expect(ctx.controller.kind).toBe('error');
    expect(ctx.surface.shows.at(-1)?.view).toEqual({
      kind: 'error',
      message: '未获得辅助功能权限,无法自动滚动',
    });
    expect(ctx.saved).toEqual([]);
    expect(ctx.finished).toEqual([]);
  });

  it('目标窗口被挪动或改变大小:停止并报错', async () => {
    let calls = 0;
    const { controller, surface } = setup({
      overrides: {
        boundsOf: () => {
          calls += 1;
          return Promise.resolve(
            calls === 1 ? TARGET.bounds : { ...TARGET.bounds, x: TARGET.bounds.x + 40 },
          );
        },
      },
    });
    await controller.start();
    await controller.action('start');
    expect(controller.kind).toBe('error');
    expect(surface.shows.at(-1)?.view).toEqual({
      kind: 'error',
      message: '目标窗口位置或大小已变化',
    });
  });

  it('目标应用退出:停止并报错', async () => {
    const { controller, surface } = setup({ overrides: { isAlive: () => false } });
    await controller.start();
    await controller.action('start');
    expect(controller.kind).toBe('error');
    expect(surface.shows.at(-1)?.view).toEqual({ kind: 'error', message: '目标应用已退出' });
  });

  it('窗口中心被控制条盖住时,滚动点挪到条上方,避免滚轮被挡板吞掉', async () => {
    const bar = scrollBarBounds(AREA);
    const covered: ScrollTarget = {
      id: 7,
      pid: 777,
      bounds: { x: 500, y: 700, width: 400, height: 300 }, // 中心 (700, 850) 落在控制条里
      displayId: 1,
    };
    const { controller, shield } = setup({
      capture: () => frame(0),
      overrides: {
        pick: () => Promise.resolve(covered),
        boundsOf: () => Promise.resolve(covered.bounds),
      },
    });
    await controller.start();
    await controller.action('start');

    const move = shield.posts[0][0];
    expect(move).toEqual({ type: 'move', x: 700, y: Math.max(covered.bounds.y + 8, bar.y - 24) });
    expect(shield.posts[0][1]).toEqual({ type: 'scroll', amount: 8 });
    expect(bar.y - 24).toBeLessThan(bar.y);
  });

  it('运行中退出应用:不再保存或交付,状态立即归 idle', async () => {
    const { controller, saved, finished, sleepHook } = setup();
    sleepHook(() => controller.dispose());
    await controller.start();
    await controller.action('start');
    await Promise.resolve();
    expect(controller.kind).toBe('idle');
    expect(saved).toEqual([]);
    expect(finished).toEqual([]);
  });
});
