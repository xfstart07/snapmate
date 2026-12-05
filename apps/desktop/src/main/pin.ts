import { BrowserWindow, ipcMain, Menu, nativeImage, screen } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import { join } from 'node:path';
import type { PinState } from '@snapmate/shared';
import { floatOverFullscreen } from './fullscreenWindow';

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 4;

export interface PinDeps {
  openInEditor(path: string): void;
  copy(path: string): Promise<void>;
  saveAs(win: BrowserWindow, path: string): Promise<string | null>;
}

interface PinEntry {
  win: BrowserWindow;
  path: string;
  /** 逻辑原始尺寸(像素 ÷ 屏幕缩放);zoom = 1 时窗口就是它,和截图时所见尺寸一致 */
  base: { width: number; height: number };
  zoom: number;
  opacity: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const sizeFor = (base: { width: number; height: number }, zoom: number) => [
  Math.max(60, Math.round(base.width * zoom)),
  Math.max(40, Math.round(base.height * zoom)),
] as const;

/**
 * 贴图 Pin:每张图一个无边框置顶窗口,窗口尺寸 = 图片显示尺寸(永不变形)。
 * 整窗可拖动(css app-region: drag);缩放走滚轮 / 快捷键 / 悬停工具条 / 右键菜单,全部收敛到 setZoom。
 */
export class PinManager {
  private pins = new Map<number, PinEntry>();
  /** 最近一次右键菜单的条目(e2e 断言用;测试环境不真的弹出原生菜单) */
  private lastMenu: string[] = [];

  constructor(private deps: PinDeps) {
    const entryOf = (event: Electron.IpcMainEvent) => this.pins.get(event.sender.id);

    // 只负责发起关闭;从 pins 移除统一交给 closed 事件(单一出口)
    ipcMain.on('pin:close', (event) => entryOf(event)?.win.close());
    ipcMain.on('pin:opacity', (event, v: unknown) => {
      const entry = entryOf(event);
      if (entry && typeof v === 'number' && Number.isFinite(v)) this.setOpacity(entry, v);
    });
    ipcMain.on('pin:zoom', (event, spec: unknown) => {
      const entry = entryOf(event);
      if (!entry || typeof spec !== 'object' || spec === null) return;
      const { by, to } = spec as { by?: unknown; to?: unknown };
      if (typeof by === 'number' && by > 0) this.setZoom(entry, entry.zoom * by);
      else if (typeof to === 'number' && to > 0) this.setZoom(entry, to);
    });
    ipcMain.on('pin:nudge', (event, d: unknown) => {
      const entry = entryOf(event);
      if (!entry || typeof d !== 'object' || d === null) return;
      const { x, y } = d as { x?: unknown; y?: unknown };
      if (typeof x !== 'number' || typeof y !== 'number') return;
      const [px, py] = entry.win.getPosition();
      entry.win.setPosition(Math.round(px + x), Math.round(py + y));
    });
    ipcMain.on('pin:copy', (event) => {
      const entry = entryOf(event);
      if (entry) deps.copy(entry.path).catch((err) => console.error('[snapmate] 贴图复制失败:', err));
    });
    ipcMain.on('pin:save', (event) => {
      const entry = entryOf(event);
      if (entry) deps.saveAs(entry.win, entry.path).catch((err) => console.error('[snapmate] 贴图另存失败:', err));
    });
    ipcMain.on('pin:editor', (event) => {
      const entry = entryOf(event);
      if (entry) deps.openInEditor(entry.path);
    });
  }

  async pin(path: string): Promise<BrowserWindow> {
    const size = nativeImage.createFromPath(path).getSize();
    const scale = screen.getPrimaryDisplay().scaleFactor;
    const base = {
      width: Math.max(1, size.width / scale),
      height: Math.max(1, size.height / scale),
    };
    const zoom = this.fitZoom(base);
    const [width, height] = sizeFor(base, zoom);

    const win = new BrowserWindow({
      width,
      height,
      minWidth: 60,
      minHeight: 40,
      frame: false,
      resizable: false,
      alwaysOnTop: true,
      hasShadow: true,
      show: false,
      skipTaskbar: true,
      backgroundColor: '#0d0d11',
      webPreferences: {
        preload: join(__dirname, '../preload/pin.js'),
      },
    });
    const entry: PinEntry = { win, path, base, zoom, opacity: 1 };

    // 新贴图落在主屏右下角,逐张错开,避免盖住刚截的区域
    const work = screen.getPrimaryDisplay().workArea;
    const step = 24 * (this.pins.size % 8);
    win.setPosition(
      Math.max(work.x, work.x + work.width - width - 28 - step),
      Math.max(work.y, work.y + work.height - height - 28 - step),
    );
    win.setAlwaysOnTop(true, 'screen-saver');
    floatOverFullscreen(win);

    const key = win.webContents.id; // closed 时再读 webContents 会抛 "Object has been destroyed"
    this.pins.set(key, entry);
    win.on('closed', () => this.pins.delete(key));
    win.webContents.on('context-menu', () => this.popupMenu(key));

    const query = new URLSearchParams({ image: path });
    await win.loadFile(join(__dirname, '../renderer/pin/index.html'), {
      search: `?${query.toString()}`,
    });
    win.show();
    win.webContents.send('pin:state', this.stateOf(entry));
    return win;
  }

  get count(): number {
    return this.pins.size;
  }

  /** e2e:所有贴图的状态与窗口尺寸 */
  states(): Array<PinState & { width: number; height: number }> {
    return [...this.pins.values()].map((entry) => {
      const [width, height] = entry.win.getSize();
      return { ...this.stateOf(entry), width, height };
    });
  }

  menuLabels(): string[] {
    return [...this.lastMenu];
  }

  private fitZoom(base: { width: number; height: number }): number {
    const work = screen.getPrimaryDisplay().workArea;
    return clamp(
      Math.min(1, (work.width * 0.6) / base.width, (work.height * 0.7) / base.height),
      MIN_ZOOM,
      MAX_ZOOM,
    );
  }

  private stateOf(entry: PinEntry): PinState {
    return { zoom: entry.zoom, opacity: entry.opacity };
  }

  private emitState(entry: PinEntry): void {
    if (!entry.win.isDestroyed()) entry.win.webContents.send('pin:state', this.stateOf(entry));
  }

  private setOpacity(entry: PinEntry, v: number): void {
    entry.opacity = clamp(v, 0.2, 1);
    entry.win.setOpacity(entry.opacity);
    this.emitState(entry);
  }

  /** 以中心为锚缩放,并留在当前显示器的工作区内 */
  private setZoom(entry: PinEntry, zoom: number): void {
    const next = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    if (next === entry.zoom) {
      this.emitState(entry);
      return;
    }
    const [w0, h0] = entry.win.getSize();
    const [x0, y0] = entry.win.getPosition();
    const [width, height] = sizeFor(entry.base, next);
    const cx = x0 + w0 / 2;
    const cy = y0 + h0 / 2;
    const work = screen.getDisplayNearestPoint({
      x: Math.round(cx),
      y: Math.round(cy),
    }).workArea;
    entry.win.setBounds({
      x: clamp(Math.round(cx - width / 2), work.x, work.x + work.width - width),
      y: clamp(Math.round(cy - height / 2), work.y, work.y + work.height - height),
      width,
      height,
    });
    entry.zoom = next;
    this.emitState(entry);
  }

  private popupMenu(key: number): void {
    const entry = this.pins.get(key);
    if (!entry) return;
    const percent = (v: number) => `${Math.round(v * 100)}%`;
    const run = (p: Promise<unknown>) => void p.catch((err) => console.error('[snapmate] 贴图菜单操作失败:', err));
    const template: MenuItemConstructorOptions[] = [
      { label: '复制', accelerator: 'CmdOrCtrl+C', click: () => run(this.deps.copy(entry.path)) },
      { label: '另存为…', accelerator: 'CmdOrCtrl+S', click: () => run(this.deps.saveAs(entry.win, entry.path)) },
      { label: '在编辑器中打开', accelerator: 'CmdOrCtrl+E', click: () => this.deps.openInEditor(entry.path) },
      { type: 'separator' },
      {
        label: '透明度',
        submenu: [0.25, 0.5, 0.75, 1].map((v) => ({
          label: percent(v),
          type: 'radio' as const,
          checked: Math.abs(entry.opacity - v) < 0.01,
          click: () => this.setOpacity(entry, v),
        })),
      },
      {
        label: '缩放',
        submenu: [
          { label: '放大', accelerator: 'CmdOrCtrl+=', click: () => this.setZoom(entry, entry.zoom * 1.25) },
          { label: '缩小', accelerator: 'CmdOrCtrl+-', click: () => this.setZoom(entry, entry.zoom / 1.25) },
          { label: '实际大小', accelerator: 'CmdOrCtrl+0', click: () => this.setZoom(entry, 1) },
          { type: 'separator' },
          ...[0.25, 0.5, 1, 2].map((v) => ({
            label: percent(v),
            type: 'radio' as const,
            checked: Math.abs(entry.zoom - v) < 0.005,
            click: () => this.setZoom(entry, v),
          })),
        ],
      },
      { type: 'separator' },
      { label: '关闭贴图', accelerator: 'Escape', click: () => entry.win.close() },
    ];
    this.lastMenu = [];
    const walk = (items: MenuItemConstructorOptions[], prefix = '') => {
      for (const item of items) {
        if (!item.label) continue;
        const label = prefix + item.label;
        if (item.submenu && Array.isArray(item.submenu)) walk(item.submenu, `${label} ▸ `);
        else this.lastMenu.push(label);
      }
    };
    walk(template);
    if (process.env['SNAPMATE_TEST'] === '1') return; // 原生菜单会挡住 e2e,只验证结构
    Menu.buildFromTemplate(template).popup({ window: entry.win });
  }
}
