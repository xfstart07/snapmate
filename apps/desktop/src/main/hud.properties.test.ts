import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { HudAction, HudPayload, HudViewState, Rect } from '@snapmate/shared';
import { HudManager, type HudSurface } from './hud';
import { DEFAULT_SETTINGS } from './settings';
import type { Shield } from './shield';
import type { ShieldDragZone, ShieldPanel } from './shieldProtocol';

/**
 * HUD 状态机的模型测试。不变量:
 * 1. 窗口可见性与状态机一致:hidden ⇔ surface 已收起。
 * 2. 挡板归属一致:hidden ⇒ 挡板没有 owner(收干净了);HUD 收起不会拆别人的挡板。
 * 3. 空闲时不会留下定时器:收起后时间再走也不产生动作。
 * 4. 只有 shown 状态接受动作;busy/feedback 不受理。
 * 5. 指针进入暂停倒计时,离开恢复;拖拽期间暂停,拖完收起。
 */

const EMPTY: Rect = { x: 0, y: 0, width: 1440, height: 900 };

class Clock {
  now = 0;
  private seq = 1;
  private tasks = new Map<number, { at: number; fn: () => void }>();

  setTimeout = (fn: () => void, ms: number): ReturnType<typeof setTimeout> => {
    const id = this.seq;
    this.seq += 1;
    this.tasks.set(id, { at: this.now + Math.max(0, ms), fn });
    return id as unknown as ReturnType<typeof setTimeout>;
  };

  clearTimeout = (handle: ReturnType<typeof setTimeout>): void => {
    this.tasks.delete(handle as unknown as number);
  };

  async advance(ms: number): Promise<void> {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.tasks.entries()]
        .filter(([, task]) => task.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, task] = due;
      this.tasks.delete(id);
      this.now = task.at;
      task.fn();
      await flush();
    }
    this.now = end;
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

class FakeSurface implements HudSurface {
  shown = false;
  shows = 0;
  hides = 0;
  views: HudViewState[] = [];
  bounds: Rect | null = null;
  actionCb: ((action: HudAction) => void) | null = null;
  layoutCb: ((rect: Rect) => void) | null = null;

  prepares = 0;

  async prepare(): Promise<void> {
    this.prepares += 1;
  }

  async show(_payload: HudPayload, bounds: Rect): Promise<void> {
    this.shows += 1;
    this.shown = true;
    this.bounds = bounds;
  }

  async hide(): Promise<void> {
    this.hides += 1;
    this.shown = false;
  }

  state(view: HudViewState): void {
    this.views.push(view);
  }

  onLayout(cb: (rect: Rect) => void): void {
    this.layoutCb = cb;
  }

  onAction(cb: (action: HudAction) => void): void {
    this.actionCb = cb;
  }
}

/** 与生产实现同语义的假挡板:owner 决定 uncover 是否生效 */
class FakeShield {
  owner: string | null = null;
  covers: ShieldPanel[][] = [];
  uncovers = 0;
  zones: ShieldDragZone[] = [];
  inputCb: ((tag: string, input: { type: string }) => void) | null = null;
  dragCb: ((event: { event: 'dragStart' | 'dragEnd'; tag: string; path: string }) => void) | null =
    null;

  async cover(panels: ShieldPanel[], _cursor?: string, owner = 'anonymous'): Promise<boolean> {
    this.covers.push(panels);
    this.owner = owner;
    return true;
  }

  async uncover(owner?: string): Promise<void> {
    if (owner !== undefined && this.owner !== owner) return;
    this.owner = null;
    this.uncovers += 1;
  }

  async setDragZones(zones: ShieldDragZone[]): Promise<boolean> {
    this.zones = zones;
    return true;
  }

  onInput(cb: (tag: string, input: { type: string }) => void): () => void {
    this.inputCb = cb;
    return () => {
      this.inputCb = null;
    };
  }

  onDrag(cb: (event: { event: 'dragStart' | 'dragEnd'; tag: string; path: string }) => void): () => void {
    this.dragCb = cb;
    return () => {
      this.dragCb = null;
    };
  }
}

function setup(
  options: { autoHideMs?: number; afterCapture?: 'hud' | 'editor'; saveResult?: string | null } = {},
) {
  const clock = new Clock();
  const surface = new FakeSurface();
  const fakeShield = new FakeShield();
  const calls: string[] = [];
  const settings = {
    get: () => ({ ...DEFAULT_SETTINGS, afterCapture: options.afterCapture ?? ('hud' as const) }),
  };
  const hud = new HudManager({
    settings,
    surface,
    shield: fakeShield as unknown as Shield,
    thumbnail: () => ({
      png: 'data:image/png;base64,',
      width: 200,
      height: 120,
      imageWidth: 400,
      imageHeight: 240,
    }),
    workArea: () => EMPTY,
    timers: {
      setTimeout: clock.setTimeout as unknown as typeof setTimeout,
      clearTimeout: clock.clearTimeout as unknown as typeof clearTimeout,
    },
    autoHideMs: options.autoHideMs ?? 8000,
    feedbackMs: 1600,
    actions: {
      copy: async () => void calls.push('copy'),
      save: async () => {
        calls.push('save');
        return options.saveResult === undefined ? '/tmp/saved.png' : options.saveResult;
      },
      pin: () => void calls.push('pin'),
      edit: () => void calls.push('edit'),
      ocr: async () => {
        calls.push('ocr');
        return 'hello';
      },
      copyText: (text) => void calls.push(`copyText:${text}`),
      settings: () => void calls.push('settings'),
    },
  });
  return { hud, clock, surface, shield: fakeShield, calls };
}

const opArb = fc.constantFrom(
  'show',
  'hide',
  'copy',
  'save',
  'pin',
  'edit',
  'ocr',
  'settings',
  'enter',
  'leave',
  'dragStart',
  'dragEnd',
  'advance',
);

async function runOp(
  op: string,
  ctx: ReturnType<typeof setup>,
  span: number,
): Promise<void> {
  const { hud, clock, shield } = ctx;
  switch (op) {
    case 'show':
      await hud.show('/tmp/a.png', 1);
      return;
    case 'hide':
      await hud.hide();
      return;
    case 'copy':
    case 'save':
    case 'pin':
    case 'edit':
    case 'ocr':
    case 'settings':
      await hud.action(op as HudAction);
      return;
    case 'enter':
      shield.inputCb?.('hud', { type: 'mouseEnter' });
      return;
    case 'leave':
      shield.inputCb?.('hud', { type: 'mouseLeave' });
      return;
    case 'dragStart':
      shield.dragCb?.({ event: 'dragStart', tag: 'hud', path: '/tmp/a.png' });
      return;
    case 'dragEnd':
      shield.dragCb?.({ event: 'dragEnd', tag: 'hud', path: '/tmp/a.png' });
      await flush();
      return;
    case 'advance':
      await clock.advance(span);
      return;
  }
}

describe('HUD 状态机不变量', () => {
  it('任意操作序列:窗口可见性与状态一致,收起后挡板收干净', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { maxLength: 25 }), fc.array(fc.nat({ max: 9000 }), { maxLength: 25 }), async (ops, spans) => {
        const ctx = setup();
        try {
          for (let i = 0; i < ops.length; i += 1) {
            await runOp(ops[i], ctx, spans[i] ?? 0);
            expect(ctx.surface.shown).toBe(ctx.hud.visible);
            if (!ctx.hud.visible) {
              expect(ctx.shield.owner).toBeNull();
            }
          }
        } finally {
          ctx.hud.dispose();
        }
      }),
      { numRuns: 40 },
    );
  });

  it('收起后时间再走:不会重新弹出,也不会残留定时器副作用', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 20000 }), async (ms) => {
        const { hud, clock, surface, shield } = setup();
        await hud.show('/tmp/a.png', 1);
        await hud.hide();
        const shows = surface.shows;
        const views = surface.views.length;
        await clock.advance(ms);
        expect(surface.shows).toBe(shows);
        expect(surface.views.length).toBe(views);
        expect(hud.visible).toBe(false);
        expect(shield.owner).toBeNull();
        hud.dispose();
      }),
      { numRuns: 20 },
    );
  });

  it('自动消失恰好发生在 autoHideMs 之后(包括跨 tick)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 10, max: 150 }).map((n) => n * 100),
        async (autoHideMs) => {
        const { hud, clock } = setup({ autoHideMs });
        await hud.show('/tmp/a.png', 1);
        await clock.advance(autoHideMs - 101);
        expect(hud.visible).toBe(true);
        await clock.advance(101);
        expect(hud.visible).toBe(false);
        hud.dispose();
      }),
      { numRuns: 10 },
    );
  });

  it('指针进入暂停,离开恢复;拖拽期间暂停,拖拽结束收起', async () => {
    const { hud, clock, shield } = setup();
    await hud.show('/tmp/a.png', 1);
    await clock.advance(4000);
    shield.inputCb?.('hud', { type: 'mouseEnter' });
    await clock.advance(30000);
    expect(hud.visible).toBe(true); // 暂停期间不会自动消失
    shield.inputCb?.('hud', { type: 'mouseLeave' });
    await clock.advance(4100);
    expect(hud.visible).toBe(false);

    await hud.show('/tmp/a.png', 1);
    shield.dragCb?.({ event: 'dragStart', tag: 'hud', path: '/tmp/a.png' });
    await clock.advance(30000);
    expect(hud.visible).toBe(true);
    shield.dragCb?.({ event: 'dragEnd', tag: 'hud', path: '/tmp/a.png' });
    await flush();
    expect(hud.visible).toBe(false);
    hud.dispose();
  });

  it('只有 shown 状态受理动作;hidden 时动作是空操作', async () => {
    const { hud, calls } = setup();
    await hud.action('copy');
    expect(calls).toEqual([]);
    await hud.show('/tmp/a.png', 1);
    await hud.action('copy');
    expect(calls).toEqual(['copy']);
    hud.dispose();
  });

  it('show 不强制收起别人的挡板(选区进行中不能失去保护)', async () => {
    const { hud, shield } = setup();
    shield.owner = 'overlay'; // 模拟选区正盖着
    await hud.show('/tmp/a.png', 1);
    expect(shield.uncovers).toBe(0);
    expect(shield.owner).toBe('hud'); // cover 接管,而不是先拆后盖
    hud.dispose();
  });

  it('保存对话框期间撤掉挡板,取消后重新盖上并恢复拖拽区', async () => {
    const ctx = setup({ saveResult: null });
    await ctx.hud.show('/tmp/a.png', 1);
    expect(ctx.shield.covers).toHaveLength(1);
    await ctx.hud.action('save');
    expect(ctx.calls).toContain('save');
    expect(ctx.shield.covers).toHaveLength(2); // 取消保存 → 挡板盖回来
    expect(ctx.shield.owner).toBe('hud');
    expect(ctx.shield.zones).toHaveLength(1);
    ctx.hud.dispose();
  });

  it('afterCapture=editor 时不展示,也不碰挡板', async () => {
    const { hud, surface, shield } = setup({ afterCapture: 'editor' });
    await hud.show('/tmp/a.png', 1);
    expect(hud.visible).toBe(false);
    expect(surface.shows).toBe(0);
    expect(shield.covers.length).toBe(0);
    hud.dispose();
  });
});
