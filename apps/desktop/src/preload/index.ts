import { contextBridge, ipcRenderer } from 'electron';
import type { AppInfo, CaptureResult, SnapmateBridge } from '@snapmate/shared';

const bridge: SnapmateBridge = {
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
};

contextBridge.exposeInMainWorld('snapmate', bridge);
