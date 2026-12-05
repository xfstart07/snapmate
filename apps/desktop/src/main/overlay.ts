import { BrowserWindow, ipcMain, screen, type MouseInputEvent } from 'electron';
import { join } from 'node:path';
import type { OverlayConfirmPayload, Rect } from '@snapmate/shared';
import { captureDisplaysTo, captureDir } from './capture';
import { floatOverFullscreen } from './fullscreenWindow';
import type { Shield } from './shield';

export type OverlayOutcome =
  | { kind: 'confirm'; displayId: number; rect: Rect; png: Uint8Array }
  | { kind: 'cancel' };

/**
 * 区域截图 overlay:
 * 一次 `screencapture` 冻结每个显示器的底图,各盖一个全屏窗口,
 * 用户在其上拖选;确认时由 overlay 渲染层就地裁剪 PNG 字节回传。
 *
 * darwin 下窗口是 `panel`:出现时不激活应用;指针挡板盖在它上面收鼠标,
 * 整个选区过程不抢前台应用的焦点。挡板不可用时退回普通路径(功能完整,但会抢焦点)。
 */
export class OverlayManager {
  private windows: BrowserWindow[] = [];
  /** 显示器 id(挡板 tag)→ 窗口,挡板事件按它找目标窗口 */
  private windowsByTag = new Map<string, BrowserWindow>();
  private pending?: (outcome: OverlayOutcome) => void;

  /** 选区是否进行中:别的截图入口据此避免同时开第二条流程 */
  get active(): boolean {
    return this.pending !== undefined;
  }
  private readonly shield?: Shield;

  constructor(shield?: Shield) {
    this.shield = shield;
    // 挡板事件是全局坐标,换成窗口内坐标由客户端的原点表完成;这里只负责投递
    shield?.onInput((tag, input) => {
      const win = this.windowsByTag.get(tag);
      if (!win || win.isDestroyed()) return;
      win.webContents.sendInputEvent(input as MouseInputEvent);
    });
    ipcMain.on(
      'overlay:confirm',
      (event, payload: OverlayConfirmPayload, png: Uint8Array) => {
        if (!this.isOverlaySender(event.sender) || !payload || !png) {
          return;
        }
        this.finish({
          kind: 'confirm',
          displayId: payload.displayId,
          rect: payload.rect,
          png,
        });
      },
    );
    ipcMain.on('overlay:cancel', (event) => {
      if (!this.isOverlaySender(event.sender)) {
        return;
      }
      this.finish({ kind: 'cancel' });
    });
  }

  private isOverlaySender(sender: Electron.WebContents): boolean {
    return this.windows.some((w) => w.webContents.id === sender.id);
  }

  private finish(outcome: OverlayOutcome): void {
    const resolve = this.pending;
    if (!resolve) {
      return;
    }
    // 先摘除 pending,防止 closeAll 触发 'closed' 处理器把结果级联覆盖成 cancel
    this.pending = undefined;
    this.closeAll();
    resolve(outcome);
  }

  private closeAll(): void {
    // 挡板先收:它的面板必须和选区窗口一起消失,否则会变成挡在别的窗口上的透明黑幕。
    // 不等应答:助手侧 uncover 幂等,进程没了面板也随进程消失
    void this.shield?.uncover('overlay').catch((err: unknown) => {
      console.error('[snapmate] 收起挡板失败:', err);
    });
    for (const w of this.windows) w.destroy();
    this.windows = [];
    this.windowsByTag.clear();
    this.pending = undefined;
  }

  async start(): Promise<OverlayOutcome> {
    if (this.pending) {
      return { kind: 'cancel' }; // 已有 overlay 在进行
    }
    const dir = await captureDir();
    const displays = screen.getAllDisplays();
    const outcome = new Promise<OverlayOutcome>((resolve) => {
      this.pending = resolve;
    });
    try {
      // 一次 CLI 调用捕获全部显示器,paths[i] ↔ displays[i]
      const paths = displays.map((d) => join(dir, `bg-${d.id}.png`));
      await captureDisplaysTo(paths);
      for (let i = 0; i < displays.length; i += 1) {
        const display = displays[i];
        const bgPath = paths[i];
        const win = new BrowserWindow({
          x: display.bounds.x,
          y: display.bounds.y,
          width: display.bounds.width,
          height: display.bounds.height,
          show: false,
          frame: false,
          resizable: false,
          movable: false,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
          enableLargerThanScreen: true,
          hasShadow: false,
          roundedCorners: false,
          skipTaskbar: true,
          backgroundColor: '#000000',
          // panel 窗口 show/focus 不激活应用,键盘(Esc)照常;其他平台没有这个语义
          ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
          webPreferences: {
            preload: join(__dirname, '../preload/overlay.js'),
            // 确认时的 toBlob 编码必须即时完成;节流会让 confirm 迟到秒级
            backgroundThrottling: false,
          },
        });
        win.setAlwaysOnTop(true, 'screen-saver');
        floatOverFullscreen(win);
        win.on('closed', () => {
          this.windowsByTag.delete(String(display.id));
          if (this.windows.includes(win)) {
            this.windows = this.windows.filter((x) => x !== win);
            if (this.pending && this.windows.length === 0) {
              this.finish({ kind: 'cancel' });
            }
          }
        });
        const query = new URLSearchParams({
          image: bgPath,
          displayId: String(display.id),
        });
        await win.loadFile(join(__dirname, '../renderer/overlay/index.html'), {
          search: `?${query.toString()}`,
        });
        win.show();
        win.focus();
        this.windows.push(win);
        this.windowsByTag.set(String(display.id), win);
      }
      // 全部窗口就位后一起盖上挡板:窗口逐个出现时,先出现的那个已经能收到真实鼠标
      if (this.shield) {
        const panels = displays.map((d) => ({ tag: String(d.id), ...d.bounds }));
        const covered = await this.shield.cover(panels, 'crosshair', 'overlay');
        // 还在等 cover 时用户就按了 Esc:那不算挡板失败,不用吓唬人
        if (!covered && this.pending) {
          console.error(
            '[snapmate] 指针挡板不可用,本次选区会抢走前台应用的焦点;运行 pnpm build:native 后重试',
          );
        }
      }
    } catch (err) {
      this.closeAll();
      throw err;
    }
    return outcome;
  }
}
