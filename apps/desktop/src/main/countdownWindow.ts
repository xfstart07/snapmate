import { BrowserWindow, type Display } from 'electron';
import { join } from 'node:path';
import { floatOverFullscreen } from './fullscreenWindow';

/**
 * 自拍倒计时:非激活、鼠标穿透的小窗,浮在目标显示器上方。
 * 倒计时结束先真正撤下窗口再让调用方开始截屏,避免把倒计时本身拍进去。
 */
export class CountdownWindow {
  private win: BrowserWindow | null = null;

  get active(): boolean {
    return this.win !== null;
  }

  async run(seconds: number, display: Display): Promise<void> {
    if (seconds <= 0 || this.win) return;
    const width = 220;
    const height = 200;
    const win = new BrowserWindow({
      width,
      height,
      x: Math.round(display.workArea.x + (display.workArea.width - width) / 2),
      y: Math.round(display.workArea.y + display.workArea.height * 0.16),
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      alwaysOnTop: true,
      backgroundColor: '#00000000',
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    floatOverFullscreen(win);
    win.setIgnoreMouseEvents(true);
    this.win = win;
    try {
      await win.loadFile(join(__dirname, '../renderer/countdown/index.html'), {
        query: { seconds: String(seconds) },
      });
      if (win.isDestroyed()) return;
      win.showInactive();
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    } finally {
      if (!win.isDestroyed()) win.destroy();
      if (this.win === win) this.win = null;
    }
    // 窗口服务器撤下窗口有一两帧延迟;不等这一下,截图可能带上倒计时
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
}
