import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HudAction, HudPayload, HudViewState, Rect, Settings } from '@snapmate/shared';
import { HudManager, type HudSurface } from './hud';
import { DEFAULT_SETTINGS } from './settings';
import type { Shield } from './shield';
import type { InputSpec, ShieldDragZone, ShieldEvent } from './shieldProtocol';

class FakeSurface implements HudSurface {
  async prepare(): Promise<void> {}

  readonly shows: Array<{ payload: HudPayload; bounds: Rect }> = [];
  readonly states: HudViewState[] = [];
  hides = 0;
  layout: ((rect: Rect) => void) | null = null;
  action: ((action: HudAction) => void) | null = null;

  show(payload: HudPayload, bounds: Rect): Promise<void> {
    this.shows.push({ payload, bounds });
    return Promise.resolve();
  }

  hide(): Promise<void> {
    this.hides += 1;
    return Promise.resolve();
  }

  state(view: HudViewState): void {
    this.states.push(view);
  }

  onLayout(cb: (rect: Rect) => void): void {
    this.layout = cb;
  }

  onAction(cb: (action: HudAction) => void): void {
    this.action = cb;
  }
}

type DragEvent = Extract<ShieldEvent, { event: 'dragStart' | 'dragEnd' }>;

class FakeShield {
  coverResult = true;
  readonly covers: Array<{ panels: unknown[]; cursor: string }> = [];
  readonly zones: ShieldDragZone[][] = [];
  uncoverCalls = 0;
  private inputs = new Set<(tag: string, input: InputSpec) => void>();
  private drags = new Set<(event: DragEvent) => void>();

  cover(panels: unknown[], cursor: string): Promise<boolean> {
    this.covers.push({ panels, cursor });
    return Promise.resolve(this.coverResult);
  }

  uncover(): Promise<void> {
    this.uncoverCalls += 1;
    return Promise.resolve();
  }

  setDragZones(zones: ShieldDragZone[]): Promise<boolean> {
    this.zones.push(zones);
    return Promise.resolve(true);
  }

  onInput(handler: (tag: string, input: InputSpec) => void): () => void {
    this.inputs.add(handler);
    return () => this.inputs.delete(handler);
  }

  onDrag(handler: (event: DragEvent) => void): () => void {
    this.drags.add(handler);
    return () => this.drags.delete(handler);
  }

  emitInput(tag: string, input: InputSpec): void {
    for (const handler of this.inputs) handler(tag, input);
  }

  emitDrag(event: DragEvent): void {
    for (const handler of this.drags) handler(event);
  }
}

function setup(options: { autoHideMs?: number; feedbackMs?: number } = {}) {
  const surface = new FakeSurface();
  const shield = new FakeShield();
  const actions = {
    copy: vi.fn(async () => {}),
    save: vi.fn(async () => '/tmp/saved.png' as string | null),
    pin: vi.fn(async () => {}),
    edit: vi.fn(),
    ocr: vi.fn(async () => 'hello'),
    copyText: vi.fn(async () => {}),
    settings: vi.fn(),
  };
  const logs: string[] = [];
  const shortcuts = { bind: vi.fn(), unbind: vi.fn() };
  const settings: { value: Settings } = {
    value: { ...DEFAULT_SETTINGS },
  };
  const hud = new HudManager({
    settings: { get: () => ({ ...settings.value }) },
    surface,
    shield: shield as unknown as Shield,
    shortcuts,
    thumbnail: () => ({
      png: 'data:image/png;base64,x',
      width: 200,
      height: 120,
      imageWidth: 400,
      imageHeight: 240,
    }),
    workArea: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
    actions,
    log: (message) => logs.push(message),
    autoHideMs: options.autoHideMs ?? 8000,
    feedbackMs: options.feedbackMs ?? 1600,
  });
  return { hud, surface, shield, actions, logs, settings, shortcuts };
}

const shown = (surface: FakeSurface): Extract<HudViewState, { kind: 'shown' }> => {
  const last = surface.states.at(-1);
  if (!last || last.kind !== 'shown') throw new Error('最后一次状态不是 shown');
  return last;
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('HudManager 展示', () => {
  it('show → shown:窗口收到 payload 与右下角几何,挡板盖住整窗并设置缩略图拖拽区', async () => {
    const { hud, surface, shield } = setup();
    await hud.show('/tmp/a.png', 7);

    expect(hud.visible).toBe(true);
    expect(hud.kind).toBe('shown');
    expect(surface.shows).toHaveLength(1);
    expect(surface.shows[0].payload).toEqual({
      path: '/tmp/a.png',
      png: 'data:image/png;base64,x',
      width: 200,
      height: 120,
      imageWidth: 400,
      imageHeight: 240,
      copied: true,
    });
    // 344 = max(200,296) + 24 padding + 24 inset;220 = 120 + 10 + 42 + 24 + 24
    expect(surface.shows[0].bounds).toEqual({ x: 1088, y: 672, width: 344, height: 220 });
    expect(shown(surface).remainingMs).toBe(8000);

    expect(shield.covers[0].cursor).toBe('arrow');
    expect(shield.covers[0].panels).toEqual([
      { tag: 'hud', x: 1088, y: 672, width: 344, height: 220 },
    ]);
    expect(shield.zones.at(-1)).toEqual([
      { tag: 'hud', x: 1112, y: 696, width: 200, height: 120, path: '/tmp/a.png' },
    ]);
    expect(hud.payloadInfo()).toEqual({ path: '/tmp/a.png', width: 200, height: 120 });
  });

  it('渲染层报告缩略图矩形后,拖拽区按窗口原点换算成全局坐标', async () => {
    const { hud, surface, shield } = setup();
    await hud.show('/tmp/a.png', 7);

    surface.layout?.({ x: 22, y: 24, width: 180, height: 110 });
    await vi.advanceTimersByTimeAsync(0);

    expect(shield.zones.at(-1)).toEqual([
      { tag: 'hud', x: 1110, y: 696, width: 180, height: 110, path: '/tmp/a.png' },
    ]);
  });

  it('倒计时到点自动收起并撤掉挡板', async () => {
    const { hud, surface, shield } = setup();
    await hud.show('/tmp/a.png', 7);

    await vi.advanceTimersByTimeAsync(7900);
    expect(hud.visible).toBe(true);
    expect(shown(surface).remainingMs).toBe(100);

    await vi.advanceTimersByTimeAsync(100);
    expect(hud.visible).toBe(false);
    expect(hud.kind).toBe('hidden');
    expect(surface.hides).toBe(1);
    expect(shield.uncoverCalls).toBeGreaterThan(0);
  });

  it('指针进入暂停、离开继续;暂停期间剩余时间不变', async () => {
    const { hud, surface, shield } = setup();
    await hud.show('/tmp/a.png', 7);

    await vi.advanceTimersByTimeAsync(2000);
    expect(shown(surface).remainingMs).toBe(6000);

    shield.emitInput('hud', { type: 'mouseEnter', x: 0, y: 0 });
    const statesAtPause = surface.states.length;
    await vi.advanceTimersByTimeAsync(4000);
    expect(hud.visible).toBe(true);
    expect(surface.states.length).toBe(statesAtPause);

    shield.emitInput('hud', { type: 'mouseLeave', x: 0, y: 0 });
    expect(shown(surface).remainingMs).toBe(6000);
    await vi.advanceTimersByTimeAsync(6000);
    expect(hud.visible).toBe(false);
  });

  it('已在 shown 时再 show:先收起旧的(含挡板),再展示新的', async () => {
    const { hud, surface, shield } = setup();
    await hud.show('/tmp/a.png', 7);
    await hud.show('/tmp/b.png', 7);

    expect(surface.shows.map((item) => item.payload.path)).toEqual(['/tmp/a.png', '/tmp/b.png']);
    expect(surface.hides).toBe(1);
    expect(shield.uncoverCalls).toBeGreaterThan(0);
    expect(hud.payloadInfo()?.path).toBe('/tmp/b.png');
  });

  it('展示期间绑定 ⌘C/⌘S/Esc,收起后注销;非 HUD 模式不占用', async () => {
    const first = setup();
    await first.hud.show('/tmp/a.png', 7);
    expect(first.shortcuts.bind).toHaveBeenCalledTimes(1);
    expect(first.shortcuts.unbind).not.toHaveBeenCalled();
    await first.hud.hide();
    expect(first.shortcuts.unbind).toHaveBeenCalledTimes(1);

    const second = setup();
    second.settings.value.afterCapture = 'editor';
    await second.hud.show('/tmp/a.png', 7);
    expect(second.shortcuts.bind).not.toHaveBeenCalled();
  });

  it('挡板 cover 失败仍展示(降级),并记一次日志', async () => {
    const { hud, surface, shield, logs } = setup();
    shield.coverResult = false;
    await hud.show('/tmp/a.png', 7);

    expect(hud.visible).toBe(true);
    expect(surface.shows).toHaveLength(1);
    expect(logs.some((line) => line.includes('挡板不可用'))).toBe(true);
  });

  it('afterCapture 不是 hud 时不展示', async () => {
    const { hud, surface, settings } = setup();
    settings.value = { ...DEFAULT_SETTINGS, afterCapture: 'editor' };
    await hud.show('/tmp/a.png', 7);
    expect(hud.visible).toBe(false);
    expect(surface.shows).toHaveLength(0);
  });
});

describe('HudManager 动作', () => {
  it('复制成功 → feedback → 1.6s 后收起', async () => {
    const { hud, surface, actions } = setup();
    await hud.show('/tmp/a.png', 7);
    await hud.action('copy');

    expect(actions.copy).toHaveBeenCalledWith('/tmp/a.png');
    expect(surface.states.at(-1)).toEqual({
      kind: 'feedback',
      ok: true,
      text: '已复制到剪贴板',
    });
    await vi.advanceTimersByTimeAsync(1600);
    expect(hud.visible).toBe(false);
  });

  it('复制抛错 → feedback ok:false,不把失败说成成功', async () => {
    const { hud, surface, actions } = setup();
    actions.copy.mockRejectedValueOnce(new Error('clipboard busy'));
    await hud.show('/tmp/a.png', 7);
    await hud.action('copy');

    const last = surface.states.at(-1);
    expect(last?.kind).toBe('feedback');
    expect(last).toMatchObject({ kind: 'feedback', ok: false, text: '复制失败' });
  });

  it('保存被取消 → 留在 shown,倒计时继续', async () => {
    const { hud, surface, actions } = setup();
    actions.save.mockResolvedValueOnce(null);
    await hud.show('/tmp/a.png', 7);
    await hud.action('save');

    expect(hud.visible).toBe(true);
    expect(surface.states.at(-1)?.kind).toBe('shown');
    const remaining = shown(surface).remainingMs;
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown(surface).remainingMs).toBe(remaining - 1000);
  });

  it('提取文字为空 → 「没有检测到文字」;非空 → 进剪贴板并报字数', async () => {
    const { hud, surface, actions } = setup();
    await hud.show('/tmp/a.png', 7);
    actions.ocr.mockResolvedValueOnce('   ');
    await hud.action('ocr');
    expect(surface.states.at(-1)).toEqual({
      kind: 'feedback',
      ok: false,
      text: '没有检测到文字',
    });

    // feedback 里再点 OCR 不会执行;等它收起后重新展示再测成功路径
    await vi.advanceTimersByTimeAsync(1600);
    await hud.show('/tmp/b.png', 7);
    actions.ocr.mockResolvedValueOnce('你好 world\n第二行');
    await hud.action('ocr');
    expect(actions.copyText).toHaveBeenCalledWith('你好 world\n第二行');
    expect(surface.states.at(-1)).toEqual({
      kind: 'feedback',
      ok: true,
      text: '已复制 10 个字',
    });
  });

  it('贴图 / 编辑 / 设置 → 完成后立即收起', async () => {
    for (const action of ['pin', 'edit', 'settings'] as const) {
      const { hud, surface, actions } = setup();
      await hud.show('/tmp/a.png', 7);
      await hud.action(action);
      expect(hud.visible).toBe(false);
      expect(surface.hides).toBe(1);
      if (action === 'settings') expect(actions.settings).toHaveBeenCalledWith();
      else expect(actions[action]).toHaveBeenCalledWith('/tmp/a.png');
    }
  });

  it('关闭动作直接收起;feedback 期间的动作被忽略', async () => {
    const { hud, surface, actions } = setup();
    await hud.show('/tmp/a.png', 7);
    await hud.action('copy');
    const states = surface.states.length;
    await hud.action('pin');
    expect(actions.pin).not.toHaveBeenCalled();
    expect(surface.states.length).toBe(states);

    await hud.action('dismiss');
    expect(hud.visible).toBe(false);
  });
});

describe('HudManager 拖出与生命周期', () => {
  it('dragStart 暂停倒计时并记录路径;dragEnd 收起并撤挡板', async () => {
    const { hud, shield } = setup();
    await hud.show('/tmp/a.png', 7);

    shield.emitDrag({ event: 'dragStart', tag: 'hud', path: '/tmp/a.png' });
    expect(hud.dragLog()).toEqual(['/tmp/a.png']);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(hud.visible).toBe(true);

    shield.emitDrag({ event: 'dragEnd', tag: 'hud', path: '/tmp/a.png', operation: '1' });
    await vi.advanceTimersByTimeAsync(0);
    expect(hud.visible).toBe(false);
    expect(shield.uncoverCalls).toBeGreaterThan(0);
  });

  it('hide 幂等,隐藏状态下调用不抛', async () => {
    const { hud } = setup();
    await hud.hide();
    await expect(hud.hide()).resolves.toBeUndefined();
    expect(hud.kind).toBe('hidden');
  });

  it('dispose 清掉定时器与订阅,之后的 tick 不再触发窗口操作', async () => {
    const { hud, surface, shield } = setup();
    await hud.show('/tmp/a.png', 7);
    hud.dispose();
    const hides = surface.hides;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(surface.hides).toBe(hides);
    expect(shield.uncoverCalls).toBeGreaterThan(0);
  });
});
