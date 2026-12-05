import { BrowserWindow, ipcMain, type MouseInputEvent } from 'electron';
import { join } from 'node:path';
import type { HudAction, HudPayload, HudViewState, Rect } from '@snapmate/shared';
import { floatOverFullscreen } from './fullscreenWindow';
import { HUD_EXIT_MS, type HudSurface } from './hud';
import type { Shield } from './shield';

/**
 * HUD 的窗口实现:非激活 panel + 页面 IPC。
 * 页面只画,动作与计时都在 HudManager;这里的职责只有窗口生命周期和消息搬运。
 */

const ACTIONS: readonly HudAction[] = ['copy', 'save', 'pin', 'edit', 'ocr', 'settings', 'dismiss'];

function isAction(value: unknown): value is HudAction {
  return typeof value === 'string' && (ACTIONS as readonly string[]).includes(value);
}

function isRect(value: unknown): value is Rect {
  if (typeof value !== 'object' || value === null) return false;
  const rect = value as Record<string, unknown>;
  return ['x', 'y', 'width', 'height'].every(
    (key) => typeof rect[key] === 'number' && Number.isFinite(rect[key]),
  );
}

export function createHudSurface(
  options: { log?: (message: string) => void; shield?: Shield } = {},
): HudSurface {
  const log = options.log ?? (() => {});
  const shield = options.shield;
  let win: BrowserWindow | null = null;
  let loaded: Promise<void> | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  /** show 打断 hide 时要把它落定,否则调用方的 await 会永久悬空 */
  let hideResolve: (() => void) | null = null;
  /** 迟到的出场定时器不能把新一轮展示的窗口关掉 */
  let generation = 0;
  const layoutHandlers = new Set<(rect: Rect) => void>();
  const actionHandlers = new Set<(action: HudAction) => void>();

  ipcMain.on('hud:action', (event, action: unknown) => {
    if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
    if (!isAction(action)) return;
    for (const handler of [...actionHandlers]) handler(action);
  });
  ipcMain.on('hud:layout', (event, rect: unknown) => {
    if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
    if (!isRect(rect)) return;
    for (const handler of [...layoutHandlers]) handler(rect);
  });

  // 挡板盖在 HUD 上收真实鼠标;点击/悬停必须转回页面,否则按钮只是画上去的
  shield?.onInput((tag, input) => {
    if (tag !== 'hud' || !win || win.isDestroyed() || !win.isVisible()) return;
    win.webContents.sendInputEvent(input as MouseInputEvent);
  });

  function ensureWindow(): BrowserWindow {
    if (win && !win.isDestroyed()) return win;
    const created = new BrowserWindow({
      width: 344,
      height: 278,
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false, // 阴影走 CSS,原生窗口阴影会和设计稿的双层投影打架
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
      // panel 窗口 show 不激活应用;普通窗口的 Show() 在 macOS 上会强制激活
      ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
      webPreferences: {
        preload: join(__dirname, '../preload/hud.js'),
        // 挡板盖住时 Chromium 会认为窗口被遮挡;关掉节流,页面才继续渲染倒计时
        backgroundThrottling: false,
      },
    });
    win = created;
    created.setAlwaysOnTop(true, 'screen-saver');
    floatOverFullscreen(created);
    created.setHiddenInMissionControl(true);
    created.on('closed', () => {
      if (win === created) {
        win = null;
        loaded = null;
      }
    });
    loaded = new Promise<void>((resolve) => {
      created.webContents.once('did-finish-load', () => resolve());
      created.webContents.once('did-fail-load', (_event, code, description) => {
        log(`HUD 页面加载失败(${code} ${description})`);
        resolve(); // 不让 show 永远悬着;窗口照常出现,只是空白
      });
    });
    void created.loadFile(join(__dirname, '../renderer/hud/index.html'));
    return created;
  }

  return {
    async prepare(): Promise<void> {
      ensureWindow();
      await loaded;
    },

    async show(payload: HudPayload, bounds: Rect): Promise<void> {
      const target = ensureWindow();
      // 首次展示要等页面加载;等待期间可能已被 hide 或更新的 show 取代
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
      target.webContents.send('hud:show', payload);
      target.showInactive();
    },

    hide(): Promise<void> {
      const target = win;
      if (!target || target.isDestroyed() || !target.isVisible()) return Promise.resolve();
      const gen = ++generation;
      target.webContents.send('hud:hide');
      return new Promise<void>((resolve) => {
        hideResolve = resolve;
        hideTimer = setTimeout(() => {
          hideTimer = null;
          hideResolve = null;
          if (gen === generation && win && !win.isDestroyed()) win.hide();
          resolve();
        }, HUD_EXIT_MS);
      });
    },

    state(view: HudViewState): void {
      if (!win || win.isDestroyed()) return;
      win.webContents.send('hud:state', view);
    },

    onLayout(cb: (rect: Rect) => void): void {
      layoutHandlers.add(cb);
    },

    onAction(cb: (action: HudAction) => void): void {
      actionHandlers.add(cb);
    },
  };
}
