import { BrowserWindow, ipcMain, type MouseInputEvent } from 'electron';
import { join } from 'node:path';
import type { Rect, ScrollAction, ScrollViewState } from '@snapmate/shared';
import { floatOverFullscreen } from './fullscreenWindow';
import type { Shield } from './shield';
import { SCROLL_EXIT_MS, type ScrollSurface } from './scrollCapture';

/**
 * 滚动截图控制条的窗口实现。与 HUD 同款:非激活 panel、挡板转发鼠标。
 * 页面只画状态,动作经 IPC 回到 ScrollController。
 */

const ACTIONS: readonly ScrollAction[] = ['start', 'stop', 'cancel', 'close'];

function isAction(value: unknown): value is ScrollAction {
  return typeof value === 'string' && (ACTIONS as readonly string[]).includes(value);
}

export function createScrollSurface(
  options: { log?: (message: string) => void; shield?: Shield } = {},
): ScrollSurface {
  const log = options.log ?? (() => {});
  const shield = options.shield;
  let win: BrowserWindow | null = null;
  let loaded: Promise<void> | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let hideResolve: (() => void) | null = null;
  /** 迟到的收起定时器不能关掉新一轮的控制条 */
  let generation = 0;
  const actionHandlers = new Set<(action: ScrollAction) => void>();

  ipcMain.on('scroll:action', (event, action: unknown) => {
    if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
    if (!isAction(action)) return;
    for (const handler of [...actionHandlers]) handler(action);
  });

  // 挡板盖在控制条上收真实鼠标;点击必须转回页面,否则按钮只是画上去的
  shield?.onInput((tag, input) => {
    if (tag !== 'scroll' || !win || win.isDestroyed() || !win.isVisible()) return;
    win.webContents.sendInputEvent(input as MouseInputEvent);
  });

  function ensureWindow(): BrowserWindow {
    if (win && !win.isDestroyed()) return win;
    const created = new BrowserWindow({
      width: 360,
      height: 64,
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
      roundedCorners: false,
      hiddenInMissionControl: true,
      backgroundColor: '#00000000',
      ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
      webPreferences: {
        preload: join(__dirname, '../preload/scroll.js'),
        backgroundThrottling: false,
      },
    });
    win = created;
    created.setAlwaysOnTop(true, 'screen-saver');
    floatOverFullscreen(created);
    created.setHiddenInMissionControl(true);
    // 控制条悬在目标窗口上;每帧 screencapture 会把它拍进去。NSWindowSharingNone
    // 让它对所有截屏隐身,目标窗口的内容照常透出来,不用每帧藏了又显。
    created.setContentProtection(true);
    created.on('closed', () => {
      if (win === created) {
        win = null;
        loaded = null;
      }
    });
    loaded = new Promise<void>((resolve) => {
      created.webContents.once('did-finish-load', () => resolve());
      created.webContents.once('did-fail-load', (_event, code, description) => {
        log(`滚动截图控制条加载失败(${code} ${description})`);
        resolve(); // 不让 show 永远悬着;窗口照常出现,只是空白
      });
    });
    void created.loadFile(join(__dirname, '../renderer/scroll/index.html'));
    return created;
  }

  return {
    async show(bounds: Rect, view: ScrollViewState): Promise<void> {
      const target = ensureWindow();
      const gen = ++generation;
      await loaded;
      if (target.isDestroyed() || gen !== generation) return;
      if (hideTimer !== null) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
      if (hideResolve) {
        hideResolve();
        hideResolve = null;
      }
      target.setBounds({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
      });
      target.webContents.send('scroll:state', view);
      target.showInactive();
    },

    render(view: ScrollViewState): void {
      if (!win || win.isDestroyed()) return;
      win.webContents.send('scroll:state', view);
    },

    hide(): Promise<void> {
      const target = win;
      if (!target || target.isDestroyed() || !target.isVisible()) return Promise.resolve();
      const gen = ++generation;
      target.webContents.send('scroll:hide');
      return new Promise<void>((resolve) => {
        hideResolve = resolve;
        hideTimer = setTimeout(() => {
          hideTimer = null;
          hideResolve = null;
          if (gen === generation && win && !win.isDestroyed()) win.hide();
          resolve();
        }, SCROLL_EXIT_MS);
      });
    },

    onAction(cb: (action: ScrollAction) => void): void {
      actionHandlers.add(cb);
    },
  };
}
