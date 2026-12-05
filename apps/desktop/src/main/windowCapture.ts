import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { BrowserWindow, ipcMain, screen } from 'electron';
import type {
  OverlayConfirmPayload,
  PickerPayload,
  ShotInfo,
  WindowEntry,
} from '@snapmate/shared';
import { captureDisplaysTo, captureDir } from './capture';

const exec = promisify(execFile);
const WINLIST_BIN = join(__dirname, '../../native/winlist');

interface WinlistRaw {
  id: number;
  title: string;
  owner: string;
  pid: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 截图结果:PNG 与窗口所在显示器(HUD 要放在那块屏幕的右下角) */
export interface WindowShot {
  png: Uint8Array;
  displayId: number;
}

/**
 * 窗口截图(在这版 macOS 上唯一稳定的全链路):
 * 1. `screencapture -x` 一次捕获全部显示器(已验证可靠)
 * 2. 原生 winlist 助手枚举窗口边界(JXA 桥会段崩溃,desktopCapturer
 *    的 thumbnail 为空、`-l` 截窗失效,均不可用)
 * 3. picker 内按边界就地裁剪整屏截图 → 窗口 PNG 字节回传
 */
export class WindowCaptureManager {
  private picker?: BrowserWindow;
  private pending?: (shot: WindowShot | null) => void;
  private shots: ShotInfo[] = [];

  constructor() {
    ipcMain.on('picker:ready', (event) => {
      if (event.sender.id !== this.picker?.webContents.id) return;
      void this.sendPayload();
    });
    ipcMain.on(
      'picker:confirm',
      (event, payload: OverlayConfirmPayload, png: Uint8Array) => {
        if (event.sender.id !== this.picker?.webContents.id) return;
        if (!payload || !png) {
          this.settle(null);
          return;
        }
        this.settle({ png, displayId: payload.displayId });
      },
    );
    ipcMain.on('picker:cancel', (event) => {
      if (event.sender.id !== this.picker?.webContents.id) return;
      this.settle(null);
    });
  }

  /** 是否已有窗口截图流程在进行 */
  get active(): boolean {
    return this.picker !== undefined || this.pending !== undefined;
  }

  async start(): Promise<WindowShot | null> {
    if (this.active) return null;
    if (!existsSync(WINLIST_BIN)) {
      throw new Error(
        '原生助手 winlist 未编译;请先运行 pnpm native:build(需要 Xcode CLT)',
      );
    }
    return new Promise<WindowShot | null>((resolve) => {
      this.pending = resolve;
      void this.begin();
    });
  }

  private settle(shot: WindowShot | null): void {
    const resolve = this.pending;
    this.pending = undefined;
    this.shots = [];
    this.closePicker();
    resolve?.(shot);
  }

  private closePicker(): void {
    this.picker?.destroy();
    this.picker = undefined;
  }

  private async begin(): Promise<void> {
    try {
      const displays = screen.getAllDisplays();
      const dir = await captureDir();
      const paths = displays.map((d) => join(dir, `cap-${d.id}.png`));
      await captureDisplaysTo(paths);
      this.shots = displays.map((d, i) => ({
        displayId: d.id,
        path: paths[i],
        bounds: d.bounds,
        scaleFactor: d.scaleFactor,
      }));
      await this.openPicker();
    } catch (err) {
      console.error('[snapmate] 窗口截图启动失败:', err);
      this.settle(null);
    }
  }

  private async sendPayload(): Promise<void> {
    try {
      const windows = await this.enumerateWindows();
      const payload: PickerPayload = {
        shots: this.shots,
        windows: this.assignDisplays(windows),
      };
      this.picker?.webContents.send('picker:payload', payload);
    } catch (err) {
      console.error('[snapmate] 窗口枚举失败:', err);
      this.settle(null);
    }
  }

  private async enumerateWindows(): Promise<Omit<WindowEntry, 'displayId'>[]> {
    const { stdout } = await exec(WINLIST_BIN);
    const parsed = JSON.parse(stdout) as {
      windows: WinlistRaw[];
      selfPid: number;
    };
    return parsed.windows
      .filter((w) => w.pid !== parsed.selfPid)
      .map((w) => ({
        id: w.id,
        title: w.title,
        owner: w.owner,
        bounds: { x: w.x, y: w.y, width: w.width, height: w.height },
      }))
      .sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height);
  }

  /** 按窗口中心点归属显示器 */
  private assignDisplays(
    windows: Omit<WindowEntry, 'displayId'>[],
  ): WindowEntry[] {
    const displays = screen.getAllDisplays();
    return windows.map((w) => {
      const cx = w.bounds.x + w.bounds.width / 2;
      const cy = w.bounds.y + w.bounds.height / 2;
      const display =
        displays.find(
          (d) =>
            cx >= d.bounds.x &&
            cx < d.bounds.x + d.bounds.width &&
            cy >= d.bounds.y &&
            cy < d.bounds.y + d.bounds.height,
        ) ?? displays[0];
      return { ...w, displayId: display.id };
    });
  }

  private async openPicker(): Promise<void> {
    const win = new BrowserWindow({
      width: 860,
      height: 560,
      title: '窗口截图',
      backgroundColor: '#101014',
      show: false,
      alwaysOnTop: true,
      webPreferences: {
        preload: join(__dirname, '../preload/picker.js'),
      },
    });
    win.on('closed', () => {
      if (this.picker === win) this.picker = undefined;
    });
    this.picker = win;
    await win.loadFile(join(__dirname, '../renderer/picker/index.html'));
    win.show();
    win.focus();
  }
}
