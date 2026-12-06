import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  nativeImage,
  nativeTheme,
  screen,
} from 'electron';
import { execFile } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  APP_NAME,
  type CaptureMode,
  type HudAction,
  type ProjectPayload,
  type RecordingResult,
  type ScrollAction,
} from '@snapmate/shared';
import { captureDir, captureDisplaysTo, captureTo } from './capture';
import { copyFileToClipboard, saveFileAs, writeClipboardPng } from './export';
import { HistoryStore } from './history';
import { HUD_THUMB_MAX, HudManager } from './hud';
import { createHudSurface } from './hudWindow';
import { OcrService } from './ocr';
import { openOnboardingWindow } from './onboardingWindow';
import { dragLog, registerIpc, searchHistory } from './ipc';
import { installAppMenu, resumeAppMenu, suspendAppMenu } from './menu';
import { OverlayManager } from './overlay';
import {
  openPermissionSettings,
  permissionSnapshot,
  requestMediaAccess,
  requestScreenAccess,
  screenAccessProbe,
  warnNoScreenAccess,
} from './permissions';
import { PinManager } from './pin';
import { readProject, saveProject } from './project';
import { RecorderService } from './recorder';
import { resourcePath } from './resourcePath';
import { ScrollController, type ScrollTarget } from './scrollCapture';
import { createScrollSurface } from './scrollPanelWindow';
import { SettingsStore } from './settings';
import { openSettingsWindow } from './settingsWindow';
import {
  rebindShortcuts,
  registerShortcuts,
  shortcutStatus,
  suspendShortcuts,
  unregisterShortcuts,
} from './shortcuts';
import { Shield } from './shield';
import type { PostedEvent } from './shieldProtocol';
import type { RawFrame, StitchState } from './stitch';
import { createTray } from './tray';
import {
  activateWindow,
  currentWindowBounds,
  WindowCaptureManager,
} from './windowCapture';

let editorWindow: BrowserWindow | null = null;
/** 这次编辑器是否由速览卡「标注」进入;完成时据此决定是否回到速览卡 */
let editorFromHud = false;
let historyWindow: BrowserWindow | null = null;
let quitting = false;
/** 应用未就绪时双击打开的工程路径,等到 whenReady 再处理 */
let pendingProject: string | null = null;
// 指针挡板只在 darwin 上有(非激活 NSPanel);首次选区时才拉起助手进程
const shield =
  process.platform === 'darwin'
    ? new Shield({
        binary: resourcePath('native', 'shield'),
        log: (message) => console.error(`[snapmate] ${message}`),
      })
    : undefined;
const overlayManager = new OverlayManager(shield);
const windowCapture = new WindowCaptureManager();
const isTest = process.env['SNAPMATE_TEST'] === '1';
if (isTest) {
  // e2e 没有真实摄像头:Chromium 的假设备给摄像头气泡一路可验证的视频源
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
  // e2e 用一次性的数据目录:不碰用户真实的历史/录屏,删除也不进废纸篓,每次都从干净状态开始
  const dir = join(tmpdir(), 'snapmate-e2e');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}
const history = new HistoryStore({ trash: !isTest });
// 测试数据目录已经指向 $TMPDIR/snapmate-e2e 之后再构造,设置文件也隔离在测试目录里
const settings = new SettingsStore({
  file: join(app.getPath('userData'), 'settings.json'),
  log: (message) => console.error(`[snapmate] ${message}`),
});
const recorder = new RecorderService(settings);
const ocr = new OcrService({ dir: () => join(app.getPath('userData'), 'ocr') });

// 历史是唯一的真相,OCR 文字索引只是它的派生数据:条目进来就排队识别,离开就作废。
// 截图、导入、编辑器保存……所有入口都走这两条订阅,不会漏也不会重复。
history.onAdded((entry) => ocr.enqueue(entry.id, entry.path));
history.onRemoved((ids) => {
  for (const id of ids) ocr.forget(id);
});
ocr.onIndexed((id) => {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send('ocr:indexed', id);
    } catch {
      // 窗口正在销毁
    }
  }
});
const pins = new PinManager({
  openInEditor: (path) => showInEditor(path),
  copy: copyFileToClipboard,
  saveAs: (win, path) => saveFileAs(win, path, settings.get()),
});

/**
 * 缩略图:截屏文件是物理像素,按截图所在显示器的缩放换算成 CSS 尺寸;
 * 最长边不超过 296×186 且不放大。PNG 最多按 2x 编码(≤592×372)交给页面。
 */
function hudThumbnail(
  path: string,
  displayId: number,
): { png: string; width: number; height: number; imageWidth: number; imageHeight: number } {
  const image = nativeImage.createFromPath(path);
  if (image.isEmpty()) throw new Error('无法读取截图');
  const pixel = image.getSize();
  const display =
    screen.getAllDisplays().find((item) => item.id === displayId) ?? screen.getPrimaryDisplay();
  const scale = display.scaleFactor > 0 ? display.scaleFactor : 1;
  const logicalWidth = pixel.width / scale;
  const logicalHeight = pixel.height / scale;
  const fit = Math.min(
    1,
    HUD_THUMB_MAX.width / logicalWidth,
    HUD_THUMB_MAX.height / logicalHeight,
  );
  const width = Math.max(1, Math.round(logicalWidth * fit));
  const height = Math.max(1, Math.round(logicalHeight * fit));
  const outScale = Math.min(1, (width * 2) / pixel.width, (height * 2) / pixel.height);
  const encoded =
    outScale < 1
      ? image.resize({ width: Math.max(1, Math.round(pixel.width * outScale)), quality: 'good' })
      : image;
  return { png: encoded.toDataURL(), width, height, imageWidth: pixel.width, imageHeight: pixel.height };
}

/** 打开 .snapmate 工程:解包 → 编辑器载入底图与整份文档 */
async function openProjectFile(path: string): Promise<void> {
  const result = await readProject(path);
  if (!result.ok) {
    await dialog.showMessageBox({
      type: 'error',
      title: '无法打开工程',
      message: '这个文件不是有效的 SnapMate 工程',
      detail: result.error,
      buttons: ['好'],
      noLink: true,
    });
    return;
  }
  editorFromHud = false;
  const payload: ProjectPayload = { imagePath: result.imagePath, docJson: result.docJson };
  openEditor(undefined, (win) => win.webContents.send('editor:project', payload));
}

/** 系统打开对话框;取消什么也不做 */
async function pickProject(): Promise<void> {
  const options: Electron.OpenDialogOptions = {
    title: '打开 SnapMate 工程',
    properties: ['openFile'],
    filters: [{ name: 'SnapMate 工程', extensions: ['snapmate'] }],
  };
  const owner = editorWindow && !editorWindow.isDestroyed() ? editorWindow : null;
  const picked = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
  if (!picked.canceled && picked.filePaths[0]) await openProjectFile(picked.filePaths[0]);
}

/**
 * 录制新快捷键时,应用菜单(⌘Q/⌘O/⌘W)和五组全局热键必须先让位,
 * 否则用户按下想录入的组合会直接触发对应功能。菜单整份摘下再挂回。
 */
let shortcutCaptureActive = false;
function setShortcutCapture(active: boolean): void {
  if (active === shortcutCaptureActive) return;
  shortcutCaptureActive = active;
  if (active) {
    suspendAppMenu();
    suspendShortcuts();
    return;
  }
  resumeAppMenu();
  rebindShortcuts(settings.get());
}

/** 菜单「保存工程…」:文档在 renderer,主进程只能发请求 */
function requestSaveProject(): void {
  const win = editorWindow && !editorWindow.isDestroyed() ? editorWindow : null;
  win?.webContents.send('editor:save-project');
}

/** 显示器可用区域(不含菜单栏/Dock);找不到指定 id 就退回主屏 */
function workAreaOf(displayId: number): Electron.Rectangle {
  const display =
    screen.getAllDisplays().find((item) => item.id === displayId) ?? screen.getPrimaryDisplay();
  return display.workArea;
}

/**
 * HUD 是非激活面板,键盘永远进不来。展示期间临时占用 ⌘C/⌘S/Esc,
 * 让"截完直接 ⌘C"的肌肉记忆成立;HUD 一收起就注销,不长期霸占系统热键。
 */
const hudShortcuts = {
  bound: false,
  bind(): void {
    if (this.bound) return;
    this.bound = true;
    const bindings: Array<[string, () => void]> = [
      ['CommandOrControl+C', () => void hud.action('copy')],
      ['CommandOrControl+S', () => void hud.action('save')],
      ['Escape', () => void hud.hide()],
    ];
    for (const [accelerator, handler] of bindings) {
      // 被别的应用占用时 register 只返回 false;不记下来,真机上只会表现为"⌘C 没反应"
      if (!globalShortcut.register(accelerator, handler)) {
        console.error(`[snapmate] HUD 快捷键 ${accelerator} 注册失败(已被其他应用占用)`);
      }
    }
  },
  unbind(): void {
    if (!this.bound) return;
    this.bound = false;
    for (const accelerator of ['CommandOrControl+C', 'CommandOrControl+S', 'Escape']) {
      globalShortcut.unregister(accelerator);
    }
  },
};

const hud = new HudManager({
  settings,
  surface: createHudSurface({
    shield,
    log: (message) => console.error(`[snapmate] ${message}`),
  }),
  shield,
  thumbnail: hudThumbnail,
  workArea: workAreaOf,
  shortcuts: hudShortcuts,
  actions: {
    copy: copyFileToClipboard,
    save: (path) => saveFileAs(null, path, settings.get()),
    pin: async (path) => {
      await pins.pin(path);
    },
    edit: (path) => showInEditor(path, true),
    ocr: (path) => ocr.recognize(path),
    copyText: (text) => clipboard.writeText(text),
    settings: () => void openSettingsWindow(),
  },
  log: (message) => console.error(`[snapmate] ${message}`),
});

/**
 * 滚动截图逐帧捕获:一次 screencapture 覆盖全部显示器(N 路径 ↔ N 屏,顺序对应),
 * 再从目标屏的整屏图里按 (窗口 bounds − 显示器 bounds) × scaleFactor 裁出窗口。
 * 不用 -R:这台机器 HiDPI 上实测 "could not create image from rect"。
 */
async function captureScrollFrame(target: ScrollTarget): Promise<RawFrame> {
  const displays = screen.getAllDisplays();
  const display =
    displays.find((item) => item.id === target.displayId) ?? screen.getPrimaryDisplay();
  const dir = await captureDir();
  const paths = displays.map((item) => join(dir, `scroll-${item.id}.png`));
  await captureDisplaysTo(paths);
  const index = Math.max(
    0,
    displays.findIndex((item) => item.id === display.id),
  );
  const image = nativeImage.createFromPath(paths[index]);
  if (image.isEmpty()) throw new Error('无法读取截屏');
  const scale = display.scaleFactor > 0 ? display.scaleFactor : 1;
  const size = image.getSize();
  // 夹进图像边界:窗口探出屏幕时只取可见部分,宽度骤变会让拼接层判 0 后自然收尾
  const x = Math.max(
    0,
    Math.min(Math.round((target.bounds.x - display.bounds.x) * scale), size.width - 1),
  );
  const y = Math.max(
    0,
    Math.min(Math.round((target.bounds.y - display.bounds.y) * scale), size.height - 1),
  );
  const width = Math.min(Math.round(target.bounds.width * scale), size.width - x);
  const height = Math.min(Math.round(target.bounds.height * scale), size.height - y);
  if (width <= 0 || height <= 0) throw new Error('目标窗口不在屏幕内');
  const bitmap = image.crop({ x, y, width, height }).toBitmap();
  // 窗口底角是圆角,圆角外是桌面像素;拼接时这些底行会被追加到画布中段,
  // 在接缝处留下黑块。用圆角上方的干净行填掉两个小方块(12pt 见方)。
  const corner = Math.min(
    Math.round(12 * scale),
    Math.floor(height / 4),
    Math.floor(width / 4),
  );
  if (corner > 0) {
    const bytesPerRow = width * 4;
    const src = (height - corner - 1) * bytesPerRow;
    for (let y = height - corner; y < height; y++) {
      const dst = y * bytesPerRow;
      bitmap.copyWithin(dst, src, src + corner * 4);
      bitmap.copyWithin(
        dst + (width - corner) * 4,
        src + (width - corner) * 4,
        src + width * 4,
      );
    }
  }
  return {
    data: new Uint8Array(bitmap.buffer, bitmap.byteOffset, bitmap.byteLength),
    width,
    height,
  };
}

/** 拼接画布编码 PNG:画布就是 getBitmap 同款 BGRA 原始字节,可直接交给 nativeImage */
async function saveScrollCanvas(state: StitchState): Promise<string> {
  const dir = await captureDir();
  const path = join(dir, `scroll-${Date.now()}.png`);
  const buffer = Buffer.from(state.data.buffer, state.data.byteOffset, state.data.byteLength);
  const image = nativeImage.createFromBuffer(buffer, {
    width: state.width,
    height: state.height,
    scaleFactor: 1,
  });
  if (image.isEmpty()) throw new Error('拼接画布为空');
  await writeFile(path, image.toPNG());
  return path;
}

/** 目标进程是否还活着;EPERM 说明进程在,只是不归我们管 */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

const scrollCapture = new ScrollController({
  surface: createScrollSurface({
    shield,
    log: (message) => console.error(`[snapmate] ${message}`),
  }),
  shield,
  pick: () => windowCapture.pickWindow('scroll'),
  cancelPick: () => windowCapture.cancelPick(),
  activate: activateWindow,
  workArea: workAreaOf,
  // 控制条是非激活面板,收不到键盘;待命/错误面板显示期间用全局 Esc 兑现「取消(Esc)」
  escape: (active) => {
    if (active) {
      const ok = globalShortcut.register('Escape', () => void scrollCapture.action('cancel'));
      if (!ok) console.error('[snapmate] Esc 热键注册失败,滚动截图控制条只能用按钮取消');
    } else {
      globalShortcut.unregister('Escape');
    }
  },
  isAlive,
  boundsOf: currentWindowBounds,
  capture: captureScrollFrame,
  save: saveScrollCanvas,
  onFinished: async (path, displayId) => {
    const saved = history.add(path, 'scroll');
    await deliver(saved, displayId);
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log: (message) => console.error(`[snapmate] ${message}`),
});

// Electron 对主进程未捕获异常的默认处理是弹模态错误框:事件循环被阻塞,
// 截图/热键全部卡死。改为记录 + 打日志让应用继续可用;e2e 结束时断言此列表为空。
const mainErrors: string[] = [];
function recordMainError(label: string, err: unknown): void {
  mainErrors.push(`${label}: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
  console.error(`[snapmate] ${label}:`, err);
}
process.on('uncaughtException', (err) => recordMainError('主进程未捕获异常', err));
process.on('unhandledRejection', (reason) => recordMainError('主进程未处理的 Promise 拒绝', reason));

const execFileAsync = promisify(execFile);

/**
 * 真正的前台应用。app.isActive() 在 panel 窗口为 key 时也报 true,不能用来判断
 * "谁在前台";lsappinfo 给出的是窗口服务器层面的结论(e2e 焦点用例靠它断言)。
 */
async function frontApplication(): Promise<{ pid: number | null; name: string | null }> {
  if (process.platform !== 'darwin') return { pid: null, name: null };
  try {
    const { stdout: front } = await execFileAsync('/usr/bin/lsappinfo', ['front']);
    const asn = front.trim();
    if (!asn) return { pid: null, name: null };
    const [name, pid] = await Promise.all([
      execFileAsync('/usr/bin/lsappinfo', ['info', '-only', 'name', asn]),
      execFileAsync('/usr/bin/lsappinfo', ['info', '-only', 'pid', asn]),
    ]);
    const nameMatch = /^\s*(?:"([^"]+)"|([^\s]+))/.exec(name.stdout);
    const pidMatch = /\bpid = (\d+)/.exec(pid.stdout);
    return {
      pid: pidMatch ? Number(pidMatch[1]) : null,
      // 名字带空格时 lsappinfo 会给引号,优先取引号内的完整名字
      name: nameMatch ? (nameMatch[1] ?? nameMatch[2]) : null,
    };
  } catch {
    return { pid: null, name: null };
  }
}

function createEditorWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1000,
    height: 640,
    minWidth: 720,
    minHeight: 480,
    title: APP_NAME,
    backgroundColor: '#eef1f7',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
    },
  });
  win.on('closed', () => {
    if (editorWindow === win) editorWindow = null;
    editorFromHud = false;
  });
  void win.loadFile(join(__dirname, '../renderer/index.html'));
  return win;
}

/**
 * 打开编辑器窗口;被关掉后按需重建(启动、Dock 图标、托盘「打开编辑器」与截图投递共用)。
 * 新建窗口要等页面就绪再 show/send,否则投递的截图会丢。
 */
function openEditor(imagePath?: string, afterReveal?: (win: BrowserWindow) => void): void {
  const existing = editorWindow && !editorWindow.isDestroyed() ? editorWindow : null;
  const win = existing ?? createEditorWindow();
  editorWindow = win;
  const reveal = (): void => {
    if (imagePath) win.webContents.send('capture:image', imagePath);
    afterReveal?.(win);
    win.show();
    win.focus();
  };
  if (!existing || win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', reveal);
  } else {
    reveal();
  }
}

function showInEditor(path: string, fromHud = false): void {
  editorFromHud = fromHud;
  openEditor(path);
  notifyHistory(path);
}

/** 历史页若开着,同步刷新(同一个事件名,两种视图各自响应) */
function notifyHistory(path: string): void {
  if (historyWindow && !historyWindow.isDestroyed()) {
    historyWindow.webContents.send('capture:image', path);
  }
}

/**
 * 编辑器「完成」:成品进剪贴板并收起编辑器。
 * 从速览卡进入的,把成品作为新缩略图回到速览卡(CleanShot 的 hub 语义);
 * 直接进编辑器的,关掉就回桌面。
 */
async function finishEditor(png: Uint8Array): Promise<void> {
  if (!(png instanceof Uint8Array)) return;
  const win = editorWindow && !editorWindow.isDestroyed() ? editorWindow : null;
  const display = win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
  const fromHud = editorFromHud;
  editorFromHud = false;
  let stagedPath: string | null = null;
  let copied = false;
  try {
    await writeClipboardPng(png);
    copied = true;
    if (fromHud) {
      stagedPath = join(await captureDir(), `finished-${Date.now()}.png`);
      await writeFile(stagedPath, png);
    }
  } catch (err) {
    console.error('[snapmate] 完成导出失败:', err instanceof Error ? err.message : String(err));
  }
  win?.close();
  if (fromHud && stagedPath) await hud.show(stagedPath, display.id, { force: true, copied });
}

/**
 * 截图开始前前台是本应用的哪个窗口。HUD 的非激活 panel 出现时 AppKit 可能让应用失活;
 * 只有本来就是我们在前台时才还回去,用户主动切走的应用不能被抢回来。
 */
let focusBeforeCapture: BrowserWindow | null = null;
let appWasActiveBeforeCapture = false;
function rememberCaptureFocus(): void {
  focusBeforeCapture = BrowserWindow.getFocusedWindow();
  appWasActiveBeforeCapture = app.isActive();
}
function restoreFocusAfterHud(): void {
  const wasActive = appWasActiveBeforeCapture;
  const win = focusBeforeCapture ?? (wasActive ? editorWindow : null);
  focusBeforeCapture = null;
  appWasActiveBeforeCapture = false;
  if (!win && !wasActive) return;
  if (win && !win.isDestroyed()) {
    win.show();
    win.focus();
  }
  // 实测:仅 win.focus() 不足以让 lsappinfo 的前台从别的应用切回来(应用自己仍以为 active),
  // 截图前本来就在前台时才补一次应用级聚焦。
  if (process.platform === 'darwin' && wasActive) {
    app.focus({ steal: true });
    if (win && !win.isDestroyed()) win.focus();
  }
}

/** 开始截屏前收起自己的窗口:否则命令中心会出现在冻结的底图里 */
async function hideEditorForCapture(): Promise<void> {
  const win = editorWindow;
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  win.hide();
  // 窗口服务器真正撤下有延迟;不等这一下,冻结底图可能还带着命令中心
  await new Promise((resolve) => setTimeout(resolve, 120));
}

/** 取消截图/录屏后把窗口放回来,别让应用变成"没有窗口"的状态 */
function showEditorAfterCancel(): void {
  const win = editorWindow;
  if (win && !win.isDestroyed()) win.show();
}

/** 截图后的唯一去向:自动复制到剪贴板,再按设置进速览 HUD 或编辑器 */async function deliver(path: string, displayId: number): Promise<void> {
  // 截图完成即复制,用户可以直接 ⌘V,不必先点 HUD 的复制按钮。
  // 剪贴板失败不影响后续交付,用户仍可在 HUD/编辑器里手动复制。
  let copied = false;
  try {
    await copyFileToClipboard(path);
    copied = true;
  } catch (err) {
    console.error('[snapmate] 自动复制到剪贴板失败:', err);
  }
  if (settings.get().afterCapture !== 'hud') {
    focusBeforeCapture = null;
    appWasActiveBeforeCapture = false;
    showInEditor(path);
    return;
  }
  try {
    // 历史页开着时也要看到新截图;HUD 不经过编辑器,别让它停在旧列表上
    notifyHistory(path);
    await hud.show(path, displayId, { copied });
  } finally {
    restoreFocusAfterHud();
  }
}

function openHistory(): void {
  if (historyWindow && !historyWindow.isDestroyed()) {
    historyWindow.show();
    historyWindow.focus();
    historyWindow.webContents.send('history:refresh');
    return;
  }
  const win = new BrowserWindow({
    width: 960,
    height: 640,
    minWidth: 640,
    minHeight: 420,
    title: '历史记录',
    backgroundColor: '#eef1f7',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
    },
  });
  win.on('closed', () => {
    historyWindow = null;
  });
  historyWindow = win;
  void win.loadFile(join(__dirname, '../renderer/history/index.html'));
  win.once('ready-to-show', () => void win.show());
}

/** 录屏结果窗口:预览 + 保存 / 导出 GIF / Reveal */
function openRecording(path: string): void {
  const win = new BrowserWindow({
    width: 900,
    height: 640,
    minWidth: 560,
    minHeight: 380,
    title: '录屏结果',
    backgroundColor: '#eef1f7',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
    },
  });
  win.once('ready-to-show', () => void win.show());
  const query = new URLSearchParams({ file: path });
  void win.loadFile(join(__dirname, '../renderer/recording/index.html'), {
    search: `?${query.toString()}`,
  });
}

/** 录屏:overlay 选区 → 原生助手开录 → 顶部控制条 */
async function runRegionRecording(): Promise<void> {
  // 滚动截图待命/运行中也是模态流程,别用选区把它的挡板抢走
  if (scrollCapture.active) return;
  const granted = isTest ? screenAccessProbe() : await requestScreenAccess();
  if (!granted) {
    console.error('[snapmate] 无屏幕录制权限,取消录屏');
    if (!isTest) await warnNoScreenAccess();
    return;
  }
  try {
    await hideEditorForCapture();
    const outcome = await overlayManager.start();
    if (outcome.kind === 'cancel') {
      showEditorAfterCancel();
      return;
    }
    const result = await recorder.start(outcome.rect, outcome.displayId);
    if (!result.ok) {
      showEditorAfterCancel();
      const { dialog } = await import('electron');
      await dialog.showMessageBox({
        type: 'error',
        message: '无法开始录制',
        detail: result.error,
      });
    }
  } catch (err) {
    showEditorAfterCancel();
    console.error('[snapmate] 录屏失败:', err);
  }
}

async function stopRecording(): Promise<RecordingResult> {
  const result = await recorder.stop();
  if (result.ok) openRecording(result.path);
  return result;
}

function pinLastCapture(): void {
  const last = history.list()[0];
  if (!last) return;
  void pins.pin(last.path);
}

// 历史名字保留:托盘与 e2e 钩子都叫它,行为已由 deliver() 按设置决定去向
function captureFullscreenToEditor(): void {
  void (async () => {
    // 选区/滚动截图进行中不再开第二条截图流程(否则 HUD 会接管挡板,选区裸奔)
    if (overlayManager.active || scrollCapture.active) return;
    void hud.hide();
    rememberCaptureFocus();
    if (!(await requestScreenAccess())) {
      console.error('[snapmate] 无屏幕录制权限,取消全屏截屏');
      await warnNoScreenAccess();
      return;
    }
    await hideEditorForCapture();
    try {
      const dir = await captureDir();
      const tmp = await captureTo(join(dir, `shot-${Date.now()}.png`));
      const path = history.add(tmp, 'fullscreen');
      await deliver(path, screen.getPrimaryDisplay().id);
    } catch (err) {
      console.error('[snapmate] 全屏截屏失败:', err);
    }
  })();
}

/**
 * 区域截图:overlay 拖选 → 裁剪字节落盘 → 编辑器。
 * ocr 模式走同一条选区,但产物直接开进编辑器并自动识别文字(不自动复制图片)。
 */
async function runRegionCapture(options: { ocr?: boolean } = {}): Promise<void> {
  // 任何一条截图流程进行中都不再开第二条:滚动截图的控制条还占着挡板
  if (overlayManager.active || windowCapture.active || scrollCapture.active) {
    return;
  }
  // 旧 HUD 立即让位;它的挡板归属('hud')不会拆掉接下来选区盖上的挡板
  void hud.hide();
  rememberCaptureFocus();
  // 测试环境静默探测,不弹权限框(由 e2e 决定跳过)
  const granted = isTest ? screenAccessProbe() : await requestScreenAccess();
  if (!granted) {
    console.error('[snapmate] 无屏幕录制权限,取消区域截屏');
    if (!isTest) await warnNoScreenAccess();
    return;
  }
  try {
    await hideEditorForCapture();
    const outcome = await overlayManager.start();
    if (outcome.kind === 'cancel') {
      showEditorAfterCancel();
      return;
    }
    const dir = await captureDir();
    const tmp = join(dir, `snap-${Date.now()}.png`);
    await writeFile(tmp, outcome.png);
    const path = history.add(tmp, 'region');
    if (options.ocr) {
      openEditor(path, (win) => win.webContents.send('editor:ocr'));
      notifyHistory(path);
      return;
    }
    await deliver(path, outcome.displayId);
  } catch (err) {
    showEditorAfterCancel();
    console.error('[snapmate] 区域截屏失败:', err);
  }
}

/** 窗口截图:picker 选窗口 → 整屏裁剪 → 编辑器 */
async function runWindowCapture(): Promise<void> {
  if (overlayManager.active || scrollCapture.active) return;
  void hud.hide();
  rememberCaptureFocus();
  const granted = isTest ? screenAccessProbe() : await requestScreenAccess();
  if (!granted) {
    console.error('[snapmate] 无屏幕录制权限,取消窗口截图');
    if (!isTest) await warnNoScreenAccess();
    return;
  }
  try {
    await hideEditorForCapture();
    const shot = await windowCapture.start();
    if (!shot) {
      showEditorAfterCancel(); // 取消或无窗口
      return;
    }
    const dir = await captureDir();
    const tmp = join(dir, `win-${Date.now()}.png`);
    await writeFile(tmp, shot.png);
    const path = history.add(tmp, 'window');
    await deliver(path, shot.displayId);
  } catch (err) {
    showEditorAfterCancel();
    console.error('[snapmate] 窗口截图失败:', err);
  }
}

/** 滚动截图:选窗 → 目标回到前台 → 控制条待命 → 自动滚动逐帧拼接 → 交付 */
function runScrollCapture(): void {
  void (async () => {
    // 错误态的控制条还占着屏幕,也算进行中;并进来会拆掉它的挡板
    if (overlayManager.active || windowCapture.active || scrollCapture.active) return;
    void hud.hide();
    // 不记/还原前台:目标窗口是流程刻意激活的,结束后它该继续留在前台
    const granted = isTest ? screenAccessProbe() : await requestScreenAccess();
    if (!granted) {
      console.error('[snapmate] 无屏幕录制权限,取消滚动截图');
      if (!isTest) await warnNoScreenAccess();
      return;
    }
    try {
      await scrollCapture.start();
    } catch (err) {
      console.error('[snapmate] 滚动截图失败:', err);
    }
  })();
}

app.setName(APP_NAME);

// Finder 里双击 / 右键「打开方式」送来的工程文件;iPad 式文件关联在 electron-builder 里声明
app.on('open-file', (event, path) => {
  event.preventDefault();
  if (app.isReady()) void openProjectFile(path);
  else pendingProject = path;
});

/** 截图中心的模式表:新增入口 = shared 的 CAPTURE_MODES 加一项 + 这里接一个 handler */
const captureActions: Record<CaptureMode, () => void> = {
  region: () => void runRegionCapture(),
  window: () => void runWindowCapture(),
  scroll: runScrollCapture,
  fullscreen: captureFullscreenToEditor,
  recording: () => void runRegionRecording(),
  ocr: () => void runRegionCapture({ ocr: true }),
};

app.whenReady().then(() => {
  // 应用是浅色 Aurora 单主题:系统深色时也要让原生标题栏/菜单跟内容一致
  nativeTheme.themeSource = 'light';
  installAppMenu({
    openSettings: () => void openSettingsWindow(),
    openProject: () => void pickProject(),
    saveProject: requestSaveProject,
  });
  // 开发期 Dock 里是 Electron 默认图标,换成 SnapMate 自己的;打包后图标来自 .app 里的 icns
  if (process.platform === 'darwin' && !app.isPackaged) {
    const dockIcon = nativeImage.createFromPath(join(__dirname, '../../resources/icon.png'));
    if (!dockIcon.isEmpty()) app.dock?.setIcon(dockIcon);
  }
  history.sweep(settings.get().historyDays);
  // 保留期改完立即生效:store 是唯一出口,这里只跟着最新的天数清理
  settings.onChange(() => {
    history.sweep(settings.get().historyDays);
    // 快捷键改完立即生效;冲突只反映在设置页的状态里,不打断保存
    rebindShortcuts(settings.get());
  });
  // 旧截图的 OCR 索引只补最近 50 张,更老的等搜索命中时再看需求
  for (const entry of history.list().slice(0, 50)) ocr.enqueue(entry.id, entry.path);
  // 启动即打开编辑器:应用有 Dock 图标,启动后什么都不出现会被当成"打不开"。
  // 以后做登录项后台自启时,再给那条路径加"静默启动"的开关
  openEditor();
  // HUD 模式下预建窗口:第一次截图不再等窗口创建与页面加载。
  // 不能等截图开始才建 —— 那会让 HUD 窗口抢在选区窗口之前出现
  if (settings.get().afterCapture === 'hud') void hud.prepare();
  createTray({
    regionCapture: () => void runRegionCapture(),
    windowCapture: () => void runWindowCapture(),
    scrollCapture: runScrollCapture,
    fullscreenCapture: captureFullscreenToEditor,
    regionRecording: () => void runRegionRecording(),
    stopRecording: () => void stopRecording(),
    openLastRecording: () => {
      const last = recorder.lastRecording();
      if (last) openRecording(last);
    },
    openEditor: () => openEditor(),
    openHistory,
    pinLastCapture,
    openSettings: () => void openSettingsWindow(),
  });
  registerShortcuts(
    {
      regionCapture: () => void runRegionCapture(),
      windowCapture: () => void runWindowCapture(),
      scrollCapture: runScrollCapture,
      regionRecording: () => void runRegionRecording(),
      openHistory,
    },
    settings.get(),
  );
  registerIpc({
    history,
    pins,
    ocr,
    settings,
    showInEditor,
    finishEditor,
    openHistory,
    openSettings: () => openSettingsWindow(),
    capture: (mode) => captureActions[mode](),
    stopRecording,
    shortcutStatus,
    permissionStatus: permissionSnapshot,
    openPermissionSettings,
    requestMediaAccess,
    saveProject,
    pickProject,
    openProject: openProjectFile,
    setShortcutCapture,
  });

  // 首次启动的权限引导:只弹一次;测试环境跳过,免得每个用例都被欢迎窗口干扰
  if (!isTest && !settings.get().onboardingDone) {
    settings.update({ onboardingDone: true });
    const missing = permissionSnapshot().some(
      (item) =>
        (item.kind === 'screen' || item.kind === 'accessibility') && item.state !== 'granted',
    );
    if (missing) openOnboardingWindow();
  }
  if (pendingProject) {
    const path = pendingProject;
    pendingProject = null;
    void openProjectFile(path);
  }

  // e2e 钩子:仅测试环境暴露触发入口,避免 e2e 依赖全局热键
  if (isTest) {
    (globalThis as Record<string, unknown>)['__snapmateTest'] = {
      runRegionCapture: () => void runRegionCapture(),
      captureFullscreenToEditor: () => void captureFullscreenToEditor(),
      runWindowCapture: () => void runWindowCapture(),
      runScrollCapture: () => runScrollCapture(),
      scrollState: () => scrollCapture.progress,
      scrollArm: (target: ScrollTarget) => scrollCapture.arm(target),
      scrollAction: (action: ScrollAction) => scrollCapture.action(action),
      scrollCancel: () => scrollCapture.cancel(),
      openHistory: () => openHistory(),
      openSettings: () => void openSettingsWindow(),
      openOnboarding: () => void openOnboardingWindow(),
      getSettings: () => settings.get(),
      setSettings: (patch: unknown) => settings.update(patch),
      pinLastCapture: () => pinLastCapture(),
      screenAccessGranted: () => screenAccessProbe(),
      // HUD/滚动控制条常驻(预热),不计入内容窗口数;e2e 用它断言选区/贴图清理干净
      mainWindowCount: () =>
        BrowserWindow.getAllWindows().filter(
          (item) =>
            !item.webContents.getURL().includes('/renderer/hud/') &&
            !item.webContents.getURL().includes('/renderer/scroll/'),
        ).length,
      mainErrors: () => [...mainErrors],
      pinStates: () => pins.states(),
      pinMenuLabels: () => pins.menuLabels(),
      dragLog: () => dragLog(),
      recordRegion: () => void runRegionRecording(),
      stopRecording: () => stopRecording(),
      recordingActive: () => recorder.active,
      ocrText: (p: string) => ocr.recognize(p).then((t) => t.split('\n')),
      ocrPending: () => ocr.pendingCount(),
      historySearch: (q: string) =>
        searchHistory(history, ocr, q).map((e) => ({ id: e.id, snippet: e.snippet })),
      historyList: () =>
        history.list().map((e) => ({
          id: e.id,
          path: e.path,
          source: e.source,
          width: e.width,
          height: e.height,
        })),
      importIntoHistory: (p: string) => {
        const entry = history.import(p);
        return entry ? { id: entry.id } : null;
      },
      clearHistory: () => history.clear(),
      historyDelete: (id: string) => history.delete(id),
      shieldCovered: () => shield?.covered ?? false,
      shieldInject: (lines: string[]) => {
        let accepted = 0;
        for (const line of lines) accepted += shield?.ingestLine(line) ?? 0;
        return accepted;
      },
      shieldPost: (events: PostedEvent[]) =>
        shield ? shield.post(events) : Promise.resolve({ ok: false, error: 'unavailable' }),
      shieldAxTrusted: () => (shield ? shield.axTrusted() : Promise.resolve(null)),
      shieldClickSelfTest: (tag: string, x: number, y: number) =>
        shield ? shield.selfTest(tag, x, y) : Promise.resolve(null),
      hudVisible: () => hud.visible,
      hudState: () => hud.kind,
      hudPayload: () => hud.payloadInfo(),
      hudDragLog: () => hud.dragLog(),
      hudAction: (action: HudAction) => hud.action(action),
      appActive: () => app.isActive(),
      frontApp: () => frontApplication(),
      resignActive: async () => {
        // hide 让出前台;show 只把窗口放回来而不聚焦。hide 到前台切换完成有几十毫秒
        // 延迟(实测约 60ms),等窗口服务器真的换了前台再 show,返回时"已让出"才成立
        app.hide();
        for (let i = 0; i < 40; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 25));
          if ((await frontApplication()).pid !== process.pid) break;
        }
        app.show();
      },
    };
  }
});

app.on('before-quit', () => {
  quitting = true;
});
app.on('will-quit', () => {
  // 退出中注销热键偶发抛错,不能让它中断 quit 流程(否则窗口关不掉,e2e 收尾挂死)
  try {
    unregisterShortcuts();
  } catch (err) {
    console.error('[snapmate] 注销全局热键失败:', err);
  }
  hud.dispose();
  scrollCapture.dispose();
  shield?.dispose();
});
app.on('window-all-closed', () => {
  // 菜单栏常驻应用:平时关窗不退出,只有显式退出(托盘退出 / e2e close)才结束
  if (quitting || process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  // 点 Dock 图标 / ⌘Tab 切回来时编辑器没开着就打开它(macOS 惯例);
  // 已经可见时只激活应用,不去抢走设置、历史等窗口的位置
  if (!editorWindow || editorWindow.isDestroyed() || !editorWindow.isVisible()) openEditor();
});
