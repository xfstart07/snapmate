import { app, clipboard, ClipboardItem, BrowserWindow } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { APP_NAME } from '@snapmate/shared';
import { captureDir, captureTo } from './capture';
import { registerIpc } from './ipc';
import { OverlayManager } from './overlay';
import {
  requestScreenAccess,
  screenAccessProbe,
  warnNoScreenAccess,
} from './permissions';
import { registerShortcuts, unregisterShortcuts } from './shortcuts';
import { createTray } from './tray';
import { WindowCaptureManager } from './windowCapture';

let editorWindow: BrowserWindow | null = null;
let quitting = false;
const overlayManager = new OverlayManager();
const windowCapture = new WindowCaptureManager();

function createEditorWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1000,
    height: 640,
    minWidth: 720,
    minHeight: 480,
    title: APP_NAME,
    backgroundColor: '#101014',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
    },
  });
  win.once('ready-to-show', () => void win.show());
  win.on('closed', () => {
    editorWindow = null;
  });
  void win.loadFile(join(__dirname, '../renderer/index.html'));
  return win;
}

/** 默认动作:截图即复制到剪贴板(CleanShot 行为;后续进设置可关) */
async function copyPngToClipboard(path: string): Promise<void> {
  const png = await readFile(path);
  const blob = new Blob([png], { type: 'image/png' });
  await clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

function showInEditor(path: string): void {
  copyPngToClipboard(path).catch((err) => {
    console.error('[snapmate] 复制剪贴板失败:', err);
  });
  editorWindow?.webContents.send('capture:image', path);
  editorWindow?.show();
  editorWindow?.focus();
}

/** 热键/托盘入口:全屏截图并送进编辑器 */
function captureFullscreenToEditor(): void {
  void (async () => {
    if (!(await requestScreenAccess())) {
      console.error('[snapmate] 无屏幕录制权限,取消全屏截屏');
      await warnNoScreenAccess();
      return;
    }
    try {
      const dir = await captureDir();
      const path = await captureTo(join(dir, `shot-${Date.now()}.png`));
      showInEditor(path);
    } catch (err) {
      console.error('[snapmate] 全屏截屏失败:', err);
    }
  })();
}

/** 区域截图:overlay 拖选 → 裁剪字节落盘 → 编辑器 */
async function runRegionCapture(): Promise<void> {
  const isTest = process.env['SNAPMATE_TEST'] === '1';
  // 测试环境静默探测,不弹权限框(由 e2e 决定跳过)
  const granted = isTest ? screenAccessProbe() : await requestScreenAccess();
  if (!granted) {
    console.error('[snapmate] 无屏幕录制权限,取消区域截屏');
    if (!isTest) await warnNoScreenAccess();
    return;
  }
  try {
    const outcome = await overlayManager.start();
    if (outcome.kind === 'cancel') return;
    const dir = await captureDir();
    const path = join(dir, `snap-${Date.now()}.png`);
    await writeFile(path, outcome.png);
    showInEditor(path);
  } catch (err) {
    console.error('[snapmate] 区域截屏失败:', err);
  }
}

/** 窗口截图:picker 选窗口 → getUserMedia 抓帧 → 编辑器 */
async function runWindowCapture(): Promise<void> {
  const isTest = process.env['SNAPMATE_TEST'] === '1';
  const granted = isTest ? screenAccessProbe() : await requestScreenAccess();
  if (!granted) {
    console.error('[snapmate] 无屏幕录制权限,取消窗口截屏');
    if (!isTest) await warnNoScreenAccess();
    return;
  }
  try {
    const png = await windowCapture.start();
    if (!png) return; // 取消或无窗口
    const dir = await captureDir();
    const path = join(dir, `win-${Date.now()}.png`);
    await writeFile(path, png);
    showInEditor(path);
  } catch (err) {
    console.error('[snapmate] 窗口截屏失败:', err);
  }
}

app.setName(APP_NAME);

app.whenReady().then(() => {
  editorWindow = createEditorWindow();
  createTray(runRegionCapture, captureFullscreenToEditor, runWindowCapture);
  registerShortcuts(runRegionCapture, runWindowCapture);
  registerIpc(() => editorWindow);

  // e2e 钩子:仅测试环境暴露触发入口,避免 e2e 依赖全局热键
  if (process.env['SNAPMATE_TEST'] === '1') {
    (globalThis as Record<string, unknown>)['__snapmateTest'] = {
      runRegionCapture: () => void runRegionCapture(),
      captureFullscreenToEditor: () => void captureFullscreenToEditor(),
      runWindowCapture: () => void runWindowCapture(),
      screenAccessGranted: () => screenAccessProbe(),
    };
  }
});

app.on('before-quit', () => {
  quitting = true;
});
app.on('will-quit', () => {
  unregisterShortcuts();
});
app.on('window-all-closed', () => {
  // 菜单栏常驻应用:平时关窗不退出,只有显式退出(托盘退出 / e2e close)才结束
  if (quitting || process.platform !== 'darwin') app.quit();
});
