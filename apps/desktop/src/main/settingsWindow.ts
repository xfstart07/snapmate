import { BrowserWindow } from 'electron';
import { join } from 'node:path';

let settingsWindow: BrowserWindow | null = null;

/**
 * 设置窗口单例:已开着就抬到最前,不再开第二个。
 * 用户是显式点托盘/HUD 进来的,激活应用是预期行为。
 */
export function openSettingsWindow(): BrowserWindow {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return settingsWindow;
  }
  const win = new BrowserWindow({
    width: 720,
    height: 580,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: 'SnapMate 设置',
    backgroundColor: '#eef1f7',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
    },
  });
  win.on('closed', () => {
    settingsWindow = null;
  });
  settingsWindow = win;
  void win.loadFile(join(__dirname, '../renderer/settings/index.html'));
  win.once('ready-to-show', () => {
    win.show();
    win.focus();
  });
  return win;
}
