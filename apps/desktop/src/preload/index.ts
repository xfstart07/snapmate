import { contextBridge, ipcRenderer } from 'electron';
import type { AppInfo, CaptureResult, SnapmateBridge } from '@snapmate/shared';

const bridge: SnapmateBridge = {
  testMode: process.env['SNAPMATE_TEST'] === '1',
  getInfo: (): Promise<AppInfo> => ipcRenderer.invoke('app:info'),
  captureFullscreen: (): Promise<CaptureResult> =>
    ipcRenderer.invoke('capture:fullscreen'),
  onImage: (cb: (path: string) => void): (() => void) => {
    const handler = (_: unknown, path: string): void => cb(path);
    ipcRenderer.on('capture:image', handler);
    return () => {
      ipcRenderer.removeListener('capture:image', handler);
    };
  },
  exportCopy: (png: Uint8Array): Promise<void> =>
    ipcRenderer.invoke('export:copy', png),
  exportSave: (png: Uint8Array): Promise<CaptureResult> =>
    ipcRenderer.invoke('export:save', png),
};

contextBridge.exposeInMainWorld('snapmate', bridge);
