import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppInfo,
  CaptureResult,
  CaptureSource,
  RecordingResult,
  SnapmateBridge,
} from '@snapmate/shared';

const bridge: SnapmateBridge = {
  testMode: process.env['SNAPMATE_TEST'] === '1',
  getInfo: (): Promise<AppInfo> => ipcRenderer.invoke('app:info'),
  onImage: (cb: (path: string) => void): (() => void) => {
    const handler = (_: unknown, path: string): void => cb(path);
    ipcRenderer.on('capture:image', handler);
    return () => {
      ipcRenderer.removeListener('capture:image', handler);
    };
  },
  exportCopy: (png: Uint8Array): Promise<void> => ipcRenderer.invoke('export:copy', png),
  exportSave: (png: Uint8Array, source: CaptureSource): Promise<CaptureResult> =>
    ipcRenderer.invoke('export:save', png, source),
  exportSaveAs: (png: Uint8Array): Promise<string | null> =>
    ipcRenderer.invoke('export:save-as', png),
  stageFile: (png: Uint8Array): Promise<string> => ipcRenderer.invoke('file:stage', png),
  historyList: () => ipcRenderer.invoke('history:list'),
  historyDelete: (id: string) => ipcRenderer.invoke('history:delete', id),
  openInEditor: (path: string) => ipcRenderer.invoke('editor:open', path),
  pin: (path: string) => ipcRenderer.invoke('pin:create', path),
  pinRendered: (png: Uint8Array): Promise<void> => ipcRenderer.invoke('pin:rendered', png),
  dragOut: (path: string) => ipcRenderer.invoke('drag:start', path),
  copyFile: (path: string) => ipcRenderer.invoke('file:copy', path),
  saveFileAs: (path: string) => ipcRenderer.invoke('file:save-as', path),
  saveBytesAs: (bytes: Uint8Array, name: string): Promise<string | null> =>
    ipcRenderer.invoke('file:save-bytes-as', bytes, name),
  reveal: (path: string) => ipcRenderer.invoke('shell:reveal', path),
  stopRecording: (): Promise<RecordingResult> => ipcRenderer.invoke('recording:stop'),
};

contextBridge.exposeInMainWorld('snapmate', bridge);
