import { BrowserWindow } from 'electron';
import { join } from 'node:path';

let onboardingWindow: BrowserWindow | null = null;

/**
 * 首次启动的权限引导:只列真正影响核心功能的屏幕录制与辅助功能。
 * 是普通窗口而不是模态框——用户可以先去系统设置授权,回来直接关掉。
 */
export function openOnboardingWindow(): BrowserWindow {
  if (onboardingWindow && !onboardingWindow.isDestroyed()) {
    onboardingWindow.show();
    onboardingWindow.focus();
    return onboardingWindow;
  }
  const win = new BrowserWindow({
    width: 520,
    height: 560,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: '欢迎使用 SnapMate',
    backgroundColor: '#eef1f7',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
    },
  });
  win.on('closed', () => {
    onboardingWindow = null;
  });
  onboardingWindow = win;
  void win.loadFile(join(__dirname, '../renderer/onboarding/index.html'));
  win.once('ready-to-show', () => {
    win.show();
    win.focus();
  });
  return win;
}
