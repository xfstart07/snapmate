import { app, BrowserWindow, clipboard, ClipboardItem, ipcMain } from 'electron';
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

  ipcMain.handle('export:copy', async (_e, png: Uint8Array): Promise<void> => {
    // IPC 反序列化的 buffer 类型不定,复制进 ArrayBuffer 后再入 Blob
    const bytes = new Uint8Array(png.byteLength);
    bytes.set(png);
    const blob = new Blob([bytes], { type: 'image/png' });
    await clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  });

  ipcMain.handle(
    'export:save',
    async (_e, png: Uint8Array): Promise<CaptureResult> => {
      const dir = await captureDir();
      const path = join(dir, `snap-${Date.now()}.png`);
      await import('node:fs/promises').then((fs) => fs.writeFile(path, png));
      return { path };
    },
  );
}
