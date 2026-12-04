import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { APP_NAME } from '@snapmate/shared';
import { captureDir, captureTo } from './capture';
import { registerIpc } from './ipc';
import { registerShortcuts, unregisterShortcuts } from './shortcuts';
import { createTray } from './tray';

let editorWindow: BrowserWindow | null = null;
let quitting = false;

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

/** 热键/托盘入口:全屏截图并送进编辑器(区域 overlay 在 M0 后续替换此路径) */
function captureFullscreenToEditor(): void {
  void (async () => {
    try {
      const dir = await captureDir();
      const path = await captureTo(join(dir, `shot-${Date.now()}.png`));
      editorWindow?.webContents.send('capture:image', path);
      editorWindow?.show();
    } catch (err) {
      console.error('[snapmate] 截屏失败:', err);
    }
  })();
}

app.setName(APP_NAME);

app.whenReady().then(() => {
  editorWindow = createEditorWindow();
  createTray(captureFullscreenToEditor);
  registerShortcuts(captureFullscreenToEditor);
  registerIpc(() => editorWindow);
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
