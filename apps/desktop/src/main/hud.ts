import type {
  HudAction,
  HudPayload,
  HudViewState,
  Rect,
  Settings,
} from '@snapmate/shared';
import type { Shield } from './shield';

/**
 * 速览 HUD 的状态 owner:展示、倒计时、动作意图与挡板协作都在这里,
 * 不 import electron —— 窗口与页面只是它的一个 HudSurface 实现,单测可注入假实现。
 */

export type HudState =
  | { kind: 'hidden' }
  | { kind: 'shown'; path: string }
  | { kind: 'busy'; path: string; action: HudAction }
  | { kind: 'feedback'; path: string; ok: boolean; text: string };

export interface HudSurface {
  /** 预建窗口并等页面加载完:首次截图不该把冷启动算进"松开→出现"的延迟 */
  prepare(): Promise<void>;
  show(payload: HudPayload, bounds: Rect): Promise<void>;
  hide(): Promise<void>;
  state(view: HudViewState): void;
  onLayout(cb: (rect: Rect) => void): void;
  onAction(cb: (action: HudAction) => void): void;
}

export interface HudDeps {
  settings: { get(): Settings };
  surface: HudSurface;
  shield?: Shield;
  /** 缩略图:png 是 2x 编码的 data URL,width/height 是它在窗口里的 CSS 尺寸 */
  thumbnail(path: string, displayId: number): {
    png: string;
    width: number;
    height: number;
    imageWidth: number;
    imageHeight: number;
  };
  /** 截图所在显示器的可用区域(不含菜单栏/Dock);hud.ts 不碰 electron 的 screen */
  workArea(displayId: number): Rect;
  actions: {
    copy(path: string): Promise<void>;
    save(path: string): Promise<string | null>; // null = 用户取消
    pin(path: string): void | Promise<void>;
    edit(path: string): void;
    ocr(path: string): Promise<string>;
    copyText(text: string): void | Promise<void>;
    settings(): void;
  };
  log?: (message: string) => void;
  /** HUD 是非激活面板,收不到键盘;展示期间由外壳临时注册 ⌘C/⌘S/Esc */
  shortcuts?: { bind(): void; unbind(): void };
  timers?: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout };
  /** 默认 8000,测试可缩短 */
  autoHideMs?: number;
  /** 默认 1600 */
  feedbackMs?: number;
}

/**
 * 与渲染层 style.css 逐项对应的几何常量(单测读 CSS 做 parity 校验):
 * .panel inset / padding、工具条高度、面板与工具条的间距。
 */
export const WINDOW_SIDE_INSET = 12;
export const WINDOW_BOTTOM_INSET = 12;
/** 面板内边距(单侧);窗口宽度 = 内宽 + 两侧 */
export const PANEL_PADDING_SIDE = 12;
/** 缩略图距窗口边缘 = 窗口 inset + 面板 padding */
const THUMB_INSET = WINDOW_SIDE_INSET + PANEL_PADDING_SIDE;
/** HUD 缩略图的上限(CSS 像素);也是面板最小内宽 */
export const HUD_THUMB_MAX = { width: 296, height: 186 } as const;
const MIN_PANEL_INNER_WIDTH = HUD_THUMB_MAX.width;
const PANEL_PADDING = PANEL_PADDING_SIDE * 2;
export const TOOLBAR_HEIGHT = 42;
export const PANEL_GAP = 10;
/** 与 style.css 的 .hud.out transition-duration 一致;等动画走完再 hide */
export const HUD_EXIT_MS = 150;
/** 窗口比面板高出的部分:上下各留一圈投影空间 */
const WINDOW_VERTICAL_CHROME = WINDOW_SIDE_INSET + WINDOW_BOTTOM_INSET;
const EDGE_MARGIN = 20;
const TICK_MS = 100;
const HUD_TAG = 'hud';

const LABELS: Record<Exclude<HudAction, 'dismiss'>, string> = {
  copy: '复制',
  save: '保存',
  pin: '贴图',
  edit: '打开编辑器',
  ocr: '识别',
  settings: '打开设置',
};

export class HudManager {
  private readonly settings: HudDeps['settings'];
  private readonly surface: HudSurface;
  private readonly shield?: Shield;
  private readonly thumbnail: HudDeps['thumbnail'];
  private readonly workArea: HudDeps['workArea'];
  private readonly actions: HudDeps['actions'];
  private readonly log: (message: string) => void;
  private readonly shortcuts?: HudDeps['shortcuts'];
  private readonly timers: NonNullable<HudDeps['timers']>;
  private readonly autoHideMs: number;
  private readonly feedbackMs: number;

  private state: HudState = { kind: 'hidden' };
  /** 当前展示的截图与几何;state 里已经有 path,这里是 payload 与窗口位置 */
  private payload: HudPayload | null = null;
  private bounds: Rect | null = null;
  private remainingMs = 0;
  private paused = false;
  private tickTimer: ReturnType<typeof setTimeout> | null = null;
  private feedbackTimer: ReturnType<typeof setTimeout> | null = null;
  /** show/hide 互相打断时,迟到的异步操作不能覆盖新状态 */
  private showSeq = 0;
  private hidePromise: Promise<void> | null = null;
  private readonly dragPaths: string[] = [];
  /** 渲染层上报的缩略图矩形(窗口内坐标);挡板重盖后用它恢复拖拽区 */
  private dragRect: Rect | null = null;
  private offInput: (() => void) | null = null;
  private offDrag: (() => void) | null = null;

  constructor(deps: HudDeps) {
    this.settings = deps.settings;
    this.surface = deps.surface;
    this.shield = deps.shield;
    this.thumbnail = deps.thumbnail;
    this.workArea = deps.workArea;
    this.actions = deps.actions;
    this.log = deps.log ?? (() => {});
    this.shortcuts = deps.shortcuts;
    this.timers = deps.timers ?? { setTimeout, clearTimeout };
    this.autoHideMs = deps.autoHideMs ?? 8000;
    this.feedbackMs = deps.feedbackMs ?? 1600;

    this.surface.onAction((action) => void this.action(action));
    this.surface.onLayout((rect) => this.updateDragZone(rect));

    this.offInput =
      this.shield?.onInput((tag, input) => {
        if (tag !== HUD_TAG) return;
        // 指针在 HUD 上时暂停倒计时;离开继续
        if (input.type === 'mouseEnter') this.pause();
        else if (input.type === 'mouseLeave') this.resume();
      }) ?? null;
    this.offDrag =
      this.shield?.onDrag((event) => {
        if (event.tag !== HUD_TAG) return;
        if (event.event === 'dragStart') {
          // 挡板会话在跑,别 uncover;倒计时也停住
          this.dragPaths.push(event.path);
          if (this.dragPaths.length > 20) this.dragPaths.shift(); // e2e 日志别无限长
          this.pause();
        } else {
          void this.hide();
        }
      }) ?? null;
  }

  /** 应用启动时预加载;失败不影响功能,show 时会再试 */
  async prepare(): Promise<void> {
    try {
      await this.surface.prepare();
    } catch (err) {
      this.log(`HUD 预加载失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  get visible(): boolean {
    return this.state.kind !== 'hidden';
  }

  get kind(): HudState['kind'] {
    return this.state.kind;
  }

  payloadInfo(): { path: string; width: number; height: number } | null {
    if (this.state.kind === 'hidden' || !this.payload) return null;
    const { path } = this.state;
    return { path, width: this.payload.width, height: this.payload.height };
  }

  dragLog(): string[] {
    return [...this.dragPaths];
  }

  /**
   * 展示一张截图。上一张还开着就先收起;cover 自己会替换残留面板,
   * 这里不能强制 uncover —— 选区进行中它会把选区的挡板一起拆掉(焦点被抢)。
   * force:编辑器"完成"回到速览卡时用——即使用户设置了截图后直接进编辑器,也要回到 hub。
   */
  async show(
    path: string,
    displayId: number,
    opts?: { force?: boolean; copied?: boolean },
  ): Promise<void> {
    if (this.state.kind !== 'hidden' || this.hidePromise) {
      await this.hide();
    }
    if (!opts?.force && this.settings.get().afterCapture !== 'hud') return;
    const seq = ++this.showSeq;

    let thumb: {
      png: string;
      width: number;
      height: number;
      imageWidth: number;
      imageHeight: number;
    };
    try {
      thumb = this.thumbnail(path, displayId);
    } catch (err) {
      this.log(`缩略图生成失败: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }

    const innerWidth = Math.max(thumb.width, MIN_PANEL_INNER_WIDTH);
    const panelWidth = innerWidth + PANEL_PADDING;
    const panelHeight = thumb.height + PANEL_GAP + TOOLBAR_HEIGHT + PANEL_PADDING;
    const width = panelWidth + WINDOW_SIDE_INSET * 2;
    const height = panelHeight + WINDOW_VERTICAL_CHROME;
    const area = this.workArea(displayId);
    // 玻璃面板边缘距可用区 16px;窗口比面板多出左右 inset 与底部留白
    const bounds: Rect = {
      x: area.x + area.width - width + WINDOW_SIDE_INSET - EDGE_MARGIN,
      y: area.y + area.height - height + WINDOW_BOTTOM_INSET - EDGE_MARGIN,
      width,
      height,
    };
    const payload: HudPayload = {
      path,
      png: thumb.png,
      width: thumb.width,
      height: thumb.height,
      imageWidth: thumb.imageWidth,
      imageHeight: thumb.imageHeight,
      copied: opts?.copied ?? true,
    };

    try {
      await this.surface.show(payload, bounds);
    } catch (err) {
      this.log(`HUD 窗口显示失败: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (seq !== this.showSeq) return; // 展示期间被新的 show/hide 打断

    this.payload = payload;
    this.bounds = bounds;
    this.remainingMs = this.autoHideMs;
    this.paused = false;
    this.state = { kind: 'shown', path };
    this.push();
    this.scheduleTick();
    // 展示期间才占用系统热键:⌘C 复制、⌘S 保存、Esc 关闭
    this.shortcuts?.bind();

    let covered = false;
    try {
      covered = (await this.shield?.cover([{ tag: HUD_TAG, ...bounds }], 'arrow', HUD_TAG)) ?? false;
    } catch (err) {
      this.log(`HUD 挡板覆盖失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (seq !== this.showSeq) return;
    if (!covered && this.shield) {
      this.log('指针挡板不可用,HUD 会抢走前台应用的焦点;运行 pnpm build:native 后重试');
    }
    // 缩略图区域 = 原生拖拽会话的起点;渲染层稍后会用 layout 报告真实矩形再校正
    await this.setDragZone({
      x: THUMB_INSET,
      y: THUMB_INSET,
      width: thumb.width,
      height: thumb.height,
    });
  }

  /** 页面点击与测试钩子共用的唯一动作入口 */
  async action(action: HudAction): Promise<void> {
    if (action === 'dismiss') {
      if (this.state.kind !== 'hidden') await this.hide();
      return;
    }
    if (this.state.kind !== 'shown') return;
    const { path } = this.state;
    this.clearTick();
    this.state = { kind: 'busy', path, action };
    this.push();

    try {
      switch (action) {
        case 'copy':
          await this.actions.copy(path);
          this.feedback(path, true, '已复制到剪贴板');
          return;
        case 'save': {
          // 系统保存面板是普通窗口,挡板(level screenSaver+1)会盖在它上面吞点击:
          // 保存期间先撤掉挡板,取消时再盖回来
          await this.shield?.uncover(HUD_TAG);
          const saved = await this.actions.save(path);
          if (saved === null) {
            // 用户取消:留在 HUD 上,倒计时从暂停处继续
            this.state = { kind: 'shown', path };
            this.push();
            this.scheduleTick();
            await this.recover();
            return;
          }
          this.feedback(path, true, '已保存');
          return;
        }
        case 'pin':
          await this.actions.pin(path);
          await this.hide();
          return;
        case 'edit':
          this.actions.edit(path);
          await this.hide();
          return;
        case 'settings':
          this.actions.settings();
          await this.hide();
          return;
        case 'ocr': {
          const text = await this.actions.ocr(path);
          if (text.trim() === '') {
            this.feedback(path, false, '没有检测到文字');
            return;
          }
          await this.actions.copyText(text);
          const count = Array.from(text.replace(/\s/g, '')).length;
          this.feedback(path, true, `已复制 ${count} 个字`);
          return;
        }
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.log(`${LABELS[action]}失败: ${detail}`);
      this.feedback(path, false, `${LABELS[action]}失败`);
    }
  }

  /**
   * 收起 HUD 并撤掉挡板。动作收尾、拖出结束、自动消失、应用退出都走这里。
   * 幂等:并发调用共享同一个 Promise,不会二次 uncover。
   */
  async hide(): Promise<void> {
    if (this.hidePromise) return this.hidePromise;
    this.showSeq += 1;
    this.shortcuts?.unbind();
    this.clearTick();
    this.clearFeedback();
    this.state = { kind: 'hidden' };
    this.payload = null;
    this.bounds = null;
    this.remainingMs = 0;
    this.paused = false;
    const promise = (async () => {
      try {
        await this.surface.hide();
      } catch (err) {
        this.log(`HUD 窗口收起失败: ${err instanceof Error ? err.message : String(err)}`);
      }
      try {
        await this.shield?.uncover(HUD_TAG);
      } catch (err) {
        this.log(`HUD 挡板收起失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
    this.hidePromise = promise;
    try {
      await promise;
    } finally {
      if (this.hidePromise === promise) this.hidePromise = null;
    }
  }

  /** 退出时同步清理:不等动画,也不让定时器在进程收尾时再触发动作 */
  dispose(): void {
    this.showSeq += 1;
    this.shortcuts?.unbind();
    this.clearTick();
    this.clearFeedback();
    this.offInput?.();
    this.offDrag?.();
    this.offInput = null;
    this.offDrag = null;
    this.state = { kind: 'hidden' };
    this.payload = null;
    this.bounds = null;
    void this.surface.hide().catch(() => {});
    void this.shield?.uncover().catch(() => {});
  }

  private pause(): void {
    if (this.state.kind !== 'shown' || this.paused) return;
    this.paused = true;
    this.clearTick();
  }

  private resume(): void {
    if (this.state.kind !== 'shown' || !this.paused) return;
    this.paused = false;
    this.push();
    this.scheduleTick();
  }

  private scheduleTick(): void {
    this.clearTick();
    if (this.state.kind !== 'shown' || this.paused) return;
    this.tickTimer = this.timers.setTimeout(() => this.tick(), TICK_MS);
  }

  private tick(): void {
    this.tickTimer = null;
    if (this.state.kind !== 'shown' || this.paused) return;
    this.remainingMs = Math.max(0, this.remainingMs - TICK_MS);
    if (this.remainingMs === 0) {
      void this.hide();
      return;
    }
    this.push();
    this.scheduleTick();
  }

  private feedback(path: string, ok: boolean, text: string): void {
    this.clearTick();
    this.clearFeedback();
    this.state = { kind: 'feedback', path, ok, text };
    this.push();
    this.feedbackTimer = this.timers.setTimeout(() => {
      this.feedbackTimer = null;
      void this.hide();
    }, this.feedbackMs);
  }

  private push(): void {
    switch (this.state.kind) {
      case 'shown':
        this.surface.state({ kind: 'shown', remainingMs: this.remainingMs });
        break;
      case 'busy':
        this.surface.state({ kind: 'busy', action: this.state.action });
        break;
      case 'feedback':
        this.surface.state({ kind: 'feedback', ok: this.state.ok, text: this.state.text });
        break;
      case 'hidden':
        break;
    }
  }

  /** 渲染层报告缩略图真实矩形;挡住面板的挡板用同一组全局坐标做拖拽区 */
  private updateDragZone(rect: Rect): void {
    if (this.state.kind === 'hidden' || !this.bounds) return;
    void this.setDragZone(rect);
  }

  private async setDragZone(rect: Rect): Promise<void> {
    if (!this.bounds || this.state.kind === 'hidden') return;
    this.dragRect = rect;
    const { path } = this.state;
    try {
      await this.shield?.setDragZones([
        {
          tag: HUD_TAG,
          x: Math.round(this.bounds.x + rect.x),
          y: Math.round(this.bounds.y + rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          path,
        },
      ]);
    } catch (err) {
      this.log(`HUD 拖拽区设置失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** 保存对话框关闭后把挡板盖回去(取消保存时 HUD 还在) */
  private async recover(): Promise<void> {
    if (!this.bounds || this.state.kind === 'hidden') return;
    try {
      await this.shield?.cover([{ tag: HUD_TAG, ...this.bounds }], 'arrow', HUD_TAG);
      if (this.dragRect) await this.setDragZone(this.dragRect);
    } catch (err) {
      this.log(`HUD 挡板恢复失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private clearTick(): void {
    if (this.tickTimer !== null) {
      this.timers.clearTimeout(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private clearFeedback(): void {
    if (this.feedbackTimer !== null) {
      this.timers.clearTimeout(this.feedbackTimer);
      this.feedbackTimer = null;
    }
  }
}
