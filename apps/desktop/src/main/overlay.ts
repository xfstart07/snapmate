import { BrowserWindow, ipcMain, screen } from 'electron';
import { join } from 'node:path';
import type { OverlayConfirmPayload, Rect } from '@snapmate/shared';
import { captureDisplaysTo, captureDir } from './capture';

export type OverlayOutcome =
  | { kind: 'confirm'; displayId: number; rect: Rect; png: Uint8Array }
  | { kind: 'cancel' };

/** 选区小于该尺寸(纯点击)视为取消 */
export const MIN_SELECTION_PX = 4;

/**
 * 区域截图 overlay:
 * 一次 `screencapture` 冻结每个显示器的底图,各盖一个全屏窗口,
 * 用户在其上拖选;确认时由 overlay 渲染层就地裁剪 PNG 字节回传。
 */
export class OverlayManager {
  private windows: BrowserWindow[] = [];
  private pending?: (outcome: OverlayOutcome) => void;

  constructor() {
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
    for (const w of this.windows) w.destroy();
    this.windows = [];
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
          webPreferences: {
            preload: join(__dirname, '../preload/overlay.js'),
            // 确认时的 toBlob 编码必须即时完成;节流会让 confirm 迟到秒级
            backgroundThrottling: false,
          },
        });
        win.setAlwaysOnTop(true, 'screen-saver');
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        win.on('closed', () => {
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
      }
    } catch (err) {
      this.closeAll();
      throw err;
    }
    return outcome;
  }
}
