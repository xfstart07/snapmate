import { app, BrowserWindow, ipcMain } from 'electron';
import { join } from 'node:path';
import type { AppInfo, CaptureResult } from '@snapmate/shared';
import { captureDir, captureTo } from './capture';

export function registerIpc(getEditorWindow: () => BrowserWindow | null): void {
  ipcMain.handle('app:info', (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
  }));

  ipcMain.handle('capture:fullscreen', async (): Promise<CaptureResult> => {
    const dir = await captureDir();
    const path = await captureTo(join(dir, `shot-${Date.now()}.png`));
    getEditorWindow()?.webContents.send('capture:image', path);
    return { path };
  });
}
