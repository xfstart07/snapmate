import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { BrowserWindow, ipcMain, screen } from 'electron';
import type {
  OverlayConfirmPayload,
  PickerPayload,
  Rect,
  ShotInfo,
  WindowEntry,
} from '@snapmate/shared';
import { captureDisplaysTo, captureDir } from './capture';
import { resourcePath } from './resourcePath';

const exec = promisify(execFile);
const WINLIST_BIN = resourcePath('native', 'winlist');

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
 * 滚动截图的选窗结果:只要元数据,不要 PNG。
 * id 用来每帧核对窗口还在原处,pid 用来激活目标应用。
 */
export interface ScrollPick {
  id: number;
  pid: number;
  bounds: Rect;
  displayId: number;
}

type PickOutcome =
  | { kind: 'shot'; shot: WindowShot }
  | { kind: 'meta'; meta: ScrollPick };

/**
 * 窗口截图(在这版 macOS 上唯一稳定的全链路):
 * 1. `screencapture -x` 一次捕获全部显示器(已验证可靠)
 * 2. 原生 winlist 助手枚举窗口边界(JXA 桥会段崩溃,desktopCapturer
 *    的 thumbnail 为空、`-l` 截窗失效,均不可用)
 * 3. picker 内按边界就地裁剪整屏截图 → 窗口 PNG 字节回传
 */
export class WindowCaptureManager {
  private picker?: BrowserWindow;
  private pending?: (outcome: PickOutcome | null) => void;
  /** 同一份 picker 两用;确认时按模式决定回传 PNG 还是窗口元数据 */
  private pickMode: 'capture' | 'scroll' = 'capture';
  private shots: ShotInfo[] = [];

  constructor() {
    ipcMain.on('picker:ready', (event) => {
      if (!this.isPickerSender(event.sender)) return;
      void this.sendPayload();
    });
    ipcMain.on(
      'picker:confirm',
      (event, payload: OverlayConfirmPayload, png: Uint8Array) => {
        if (!this.isPickerSender(event.sender)) return;
        // 滚动模式的 picker 不该送裁剪 PNG;串线的消息直接忽略,别把流程搅乱
        if (this.pickMode !== 'capture') return;
        if (!payload || !png) {
          this.settle(null);
          return;
        }
        this.settle({
          kind: 'shot',
          shot: { png, displayId: payload.displayId },
        });
      },
    );
    ipcMain.on('picker:confirm-window', (event, entry: unknown) => {
      if (!this.isPickerSender(event.sender)) return;
      if (this.pickMode !== 'scroll') return;
      // picker 也是渲染进程,回传的数据按边界外输入解析
      const meta = toScrollPick(entry);
      this.settle(meta ? { kind: 'meta', meta } : null);
    });
    ipcMain.on('picker:cancel', (event) => {
      if (!this.isPickerSender(event.sender)) return;
      this.settle(null);
    });
  }

  private isPickerSender(sender: Electron.WebContents): boolean {
    return !!this.picker && sender.id === this.picker.webContents.id;
  }

  /** 是否已有窗口截图流程在进行 */
  get active(): boolean {
    return this.picker !== undefined || this.pending !== undefined;
  }

  async start(): Promise<WindowShot | null> {
    const outcome = await this.open('capture');
    return outcome?.kind === 'shot' ? outcome.shot : null;
  }

  /**
   * 滚动截图选窗:复用同一份 picker,确认时只回传元数据。
   * 捕获模式不走这里(它需要裁剪后的 PNG),保留 mode 参数是为了让调用方一眼看出分支。
   */
  async pickWindow(mode: 'capture' | 'scroll'): Promise<ScrollPick | null> {
    if (mode !== 'scroll') return null;
    const outcome = await this.open(mode);
    return outcome?.kind === 'meta' ? outcome.meta : null;
  }

  /** 退出/取消时收起 picker,让等待中的 pick 落定为 null */
  cancelPick(): void {
    if (!this.pending) return;
    this.settle(null);
  }

  private async open(mode: 'capture' | 'scroll'): Promise<PickOutcome | null> {
    if (this.active) return null;
    if (!existsSync(WINLIST_BIN)) {
      throw new Error(
        '原生助手 winlist 未编译;请先运行 pnpm native:build(需要 Xcode CLT)',
      );
    }
    this.pickMode = mode;
    return new Promise<PickOutcome | null>((resolve) => {
      this.pending = resolve;
      void this.begin();
    });
  }

  private settle(outcome: PickOutcome | null): void {
    const resolve = this.pending;
    this.pending = undefined;
    this.shots = [];
    this.closePicker();
    resolve?.(outcome);
  }

  private closePicker(): void {
    this.picker?.destroy();
    this.picker = undefined;
  }

  private async begin(): Promise<void> {
    try {
      // 两种模式都先截整屏:picker 的窗口缩略图靠它裁出来,
      // 滚动模式只是确认时不回传 PNG,选窗体验保持一致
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
      // winlist 报的 selfPid 是助手自己的 pid;SnapMate 的窗口要按 Electron 主进程过滤
      .filter((w) => w.pid !== parsed.selfPid && w.pid !== process.pid)
      .map((w) => ({
        id: w.id,
        title: w.title,
        owner: w.owner,
        pid: w.pid,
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
    // 同一份页面靠 query 分支:滚动模式不裁剪 PNG,确认只回传窗口元数据
    const scroll = this.pickMode === 'scroll';
    const win = new BrowserWindow({
      width: 860,
      height: 560,
      title: scroll ? '滚动截图' : '窗口截图',
      backgroundColor: '#101014',
      show: false,
      alwaysOnTop: true,
      webPreferences: {
        preload: join(__dirname, '../preload/picker.js'),
      },
    });
    win.on('closed', () => {
      if (this.picker !== win) return;
      this.picker = undefined;
      // 用户用窗口的关闭按钮退出:等待中的 pick 必须落定为取消,
      // 否则 active 永远为 true,之后所有截图入口都会被守卫挡掉
      this.settle(null);
    });
    this.picker = win;
    await win.loadFile(join(__dirname, '../renderer/picker/index.html'), {
      search: scroll ? '?mode=scroll' : '',
    });
    win.show();
    win.focus();
  }
}

const num = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** picker 回传的窗口元数据:只取滚动截图真正需要的字段,坏数据返回 null */
function toScrollPick(value: unknown): ScrollPick | null {
  if (typeof value !== 'object' || value === null) return null;
  const entry = value as Record<string, unknown>;
  const { id, pid, displayId, bounds } = entry;
  if (!num(id) || !num(pid) || !num(displayId)) return null;
  if (typeof bounds !== 'object' || bounds === null) return null;
  const rect = bounds as Record<string, unknown>;
  const x = rect['x'];
  const y = rect['y'];
  const width = rect['width'];
  const height = rect['height'];
  if (!num(x) || !num(y) || !num(width) || !num(height)) return null;
  if (width <= 0 || height <= 0) return null;
  return { id, pid, displayId, bounds: { x, y, width, height } };
}

/** 滚动截图开拍前把目标应用带回前台;activate 失败(exit≠0 / ENOENT)直接抛给编排层 */
export async function activateWindow(pid: number): Promise<void> {
  if (!existsSync(WINLIST_BIN)) {
    throw new Error('原生助手 winlist 未编译;请先运行 pnpm native:build(需要 Xcode CLT)');
  }
  await exec(WINLIST_BIN, ['activate', String(pid)]);
}

/** 按 CGWindowID 查当前 bounds;窗口已关闭返回 null。滚动循环每帧核对用 */
export async function currentWindowBounds(id: number): Promise<Rect | null> {
  const { stdout } = await exec(WINLIST_BIN);
  const parsed = JSON.parse(stdout) as { windows: WinlistRaw[] };
  const hit = parsed.windows.find((w) => w.id === id);
  return hit ? { x: hit.x, y: hit.y, width: hit.width, height: hit.height } : null;
}
