import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AppInfo,
  CaptureResult,
  CaptureSource,
  PermissionKind,
  PermissionStatus,
  ProjectPayload,
  RecordingResult,
  Settings,
  ShortcutStatus,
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
  onOcrRequest: (cb: () => void): (() => void) => {
    const handler = (): void => cb();
    ipcRenderer.on('editor:ocr', handler);
    return () => {
      ipcRenderer.removeListener('editor:ocr', handler);
    };
  },
  exportCopy: (png: Uint8Array): Promise<void> => ipcRenderer.invoke('export:copy', png),
  exportSave: (png: Uint8Array, source: CaptureSource): Promise<CaptureResult> =>
    ipcRenderer.invoke('export:save', png, source),
  exportSaveAs: (png: Uint8Array): Promise<string | null> =>
    ipcRenderer.invoke('export:save-as', png),
  finishEditor: (png: Uint8Array): Promise<void> => ipcRenderer.invoke('editor:finish', png),
  stageFile: (png: Uint8Array, name?: string): Promise<string> => ipcRenderer.invoke('file:stage', png, name),
  openHistory: () => ipcRenderer.send('history:open'),
  openSettings: () => ipcRenderer.send('settings:open'),
  capture: (mode) => ipcRenderer.send('capture:start', mode),
  historyList: () => ipcRenderer.invoke('history:list'),
  historyDelete: (id: string) => ipcRenderer.invoke('history:delete', id),
  historyClear: () => ipcRenderer.invoke('history:clear'),
  historyDirectory: (): Promise<string> => ipcRenderer.invoke('history:directory'),
  openHistoryFolder: (): Promise<void> => ipcRenderer.invoke('history:open-folder'),
  onOcrIndexed: (cb: (id: string) => void): (() => void) => {
    const handler = (_: unknown, id: string): void => cb(id);
    ipcRenderer.on('ocr:indexed', handler);
    return () => {
      ipcRenderer.removeListener('ocr:indexed', handler);
    };
  },
  ocrPending: () => ipcRenderer.invoke('ocr:pending'),
  openInEditor: (path: string) => ipcRenderer.invoke('editor:open', path),
  pin: (path: string) => ipcRenderer.invoke('pin:create', path),
  pinRendered: (png: Uint8Array): Promise<void> => ipcRenderer.invoke('pin:rendered', png),
  dragOut: (path: string) => ipcRenderer.invoke('drag:start', path),
  copyFile: (path: string) => ipcRenderer.invoke('file:copy', path),
  saveFileAs: (path: string) => ipcRenderer.invoke('file:save-as', path),
  saveBytesAs: (bytes: Uint8Array, name: string): Promise<string | null> =>
    ipcRenderer.invoke('file:save-bytes-as', bytes, name),
  reveal: (path: string) => ipcRenderer.invoke('shell:reveal', path),
  ocr: (path: string): Promise<string> => ipcRenderer.invoke('ocr:recognize', path),
  historySearch: (q: string) => ipcRenderer.invoke('history:search', q),
  importToHistory: (path: string) => ipcRenderer.invoke('import:history', path),
  importImages: () => ipcRenderer.invoke('import:pick'),
  // File 能跨 contextBridge(结构化克隆),磁盘路径只能在主进程侧解析
  pathForFile: (file: unknown): string => {
    try {
      return webUtils.getPathForFile(file as File);
    } catch {
      return '';
    }
  },
  stopRecording: (): Promise<RecordingResult> => ipcRenderer.invoke('recording:stop'),
  getSettings: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
  setSettings: (patch: Partial<Settings>): Promise<Settings> => ipcRenderer.invoke('settings:set', patch),
  onSettingsChanged: (cb: (settings: Settings) => void): (() => void) => {
    const handler = (_: unknown, settings: Settings): void => cb(settings);
    ipcRenderer.on('settings:changed', handler);
    return () => {
      ipcRenderer.removeListener('settings:changed', handler);
    };
  },
  hotkeyStatus: (): Promise<ShortcutStatus[]> => ipcRenderer.invoke('settings:hotkeys'),
  permissionsStatus: (): Promise<PermissionStatus[]> => ipcRenderer.invoke('permissions:status'),
  openPermissionSettings: (kind: PermissionKind): void => {
    ipcRenderer.send('permissions:open', kind);
  },
  requestMediaAccess: (kind: 'microphone' | 'camera'): Promise<boolean> =>
    ipcRenderer.invoke('permissions:request', kind),
  saveProject: (docJson: string, imagePath: string): Promise<string | null> =>
    ipcRenderer.invoke('project:save', docJson, imagePath),
  pickProject: (): Promise<void> => ipcRenderer.invoke('project:pick'),
  openProject: (path: string): Promise<void> => ipcRenderer.invoke('project:open', path),
  onProject: (cb: (payload: ProjectPayload) => void): (() => void) => {
    const handler = (_: unknown, payload: ProjectPayload): void => cb(payload);
    ipcRenderer.on('editor:project', handler);
    return () => {
      ipcRenderer.removeListener('editor:project', handler);
    };
  },
  onSaveProjectRequest: (cb: () => void): (() => void) => {
    const handler = (): void => cb();
    ipcRenderer.on('editor:save-project', handler);
    return () => {
      ipcRenderer.removeListener('editor:save-project', handler);
    };
  },
  setShortcutCapture: (active: boolean): void => {
    ipcRenderer.send('settings:capture-shortcut', active);
  },
};

contextBridge.exposeInMainWorld('snapmate', bridge);
