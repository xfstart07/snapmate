import { app, BrowserWindow, dialog, ipcMain, nativeImage, shell } from 'electron';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  AppInfo,
  CaptureMode,
  CaptureResult,
  CaptureSource,
  HistoryEntry,
  HistoryHit,
  PermissionKind,
  PermissionStatus,
  RecordingResult,
  Settings,
  ShortcutStatus,
} from '@snapmate/shared';
import { CAPTURE_MODES } from '@snapmate/shared';
import { captureDir } from './capture';
import { copyFileToClipboard, saveCapture, saveFileAs, writeClipboardPng } from './export';
import type { HistoryStore } from './history';
import type { OcrService } from './ocr';
import type { PinManager } from './pin';
import type { SettingsStore } from './settings';
import { foldQuery, matchesFolded, parseQuery, snippetOf } from './textSearch';
import { foldSearchText } from '@snapmate/shared';

export interface IpcDeps {
  history: HistoryStore;
  pins: PinManager;
  ocr: OcrService;
  settings: SettingsStore;
  showInEditor: (path: string) => void;
  finishEditor: (png: Uint8Array) => Promise<void>;
  openHistory: () => void;
  openSettings: () => void;
  capture: (mode: CaptureMode) => void;
  stopRecording: () => Promise<RecordingResult>;
  shortcutStatus: () => ShortcutStatus[];
  permissionStatus: () => PermissionStatus[];
  openPermissionSettings: (kind: PermissionKind) => void;
  requestMediaAccess: (kind: 'microphone' | 'camera') => Promise<boolean>;
  saveProject: (
    win: BrowserWindow | null,
    imagePath: string,
    docJson: string,
  ) => Promise<string | null>;
  pickProject: () => Promise<void>;
  openProject: (path: string) => Promise<void>;
  setShortcutCapture: (active: boolean) => void;
}

/** e2e 观察 Quick Access:原生拖拽落点无法在测试里模拟,验证"确实把哪个文件交给了系统拖拽" */
const drags: string[] = [];

/**
 * 按图内文字搜历史,多个词用空格隔开 = 都要出现;命中条目带命中处的摘要。
 * 比较前两边都归一(大小写、全角半角、空白不计),见 @snapmate/shared 的 foldSearchText。
 * 只命中已索引的条目;还没索引的顺手排进后台队列,结果随 ocr:indexed 推送补上。
 * 启动只预热最近 50 张,更老的靠这里按需补。
 */
/** 归一后的文本按 id 缓存:每次按键重新 fold 2000 条是另一笔肉眼可见的开销 */
const foldedTexts = new Map<string, { text: string; folded: string }>();

export function searchHistory(history: HistoryStore, ocr: OcrService, q: string): HistoryHit[] {
  const tokens = parseQuery(q);
  const entries = history.listWithThumbs();
  if (tokens.length === 0) return entries;
  const needles = foldQuery(tokens);
  const hits: HistoryHit[] = [];
  for (const entry of entries) {
    const text = ocr.cachedText(entry.id);
    if (text === null) {
      ocr.enqueue(entry.id, entry.path);
      continue;
    }
    let folded = foldedTexts.get(entry.id);
    if (!folded || folded.text !== text) {
      folded = { text, folded: foldSearchText(text) };
      foldedTexts.set(entry.id, folded);
    }
    if (matchesFolded(folded.folded, needles)) {
      hits.push({ ...entry, snippet: snippetOf(text, tokens) });
    }
  }
  // 历史清空/大量删除后别让缓存无限长大
  if (foldedTexts.size > Math.max(4000, entries.length * 2)) foldedTexts.clear();
  return hits;
}

export function registerIpc(deps: IpcDeps): void {
  const {
    history,
    pins,
    ocr,
    settings,
    showInEditor,
    finishEditor,
    openHistory,
    openSettings,
    capture,
    stopRecording,
    shortcutStatus,
    permissionStatus,
    openPermissionSettings,
    requestMediaAccess,
    saveProject,
    pickProject,
    openProject,
    setShortcutCapture,
  } = deps;

  ipcMain.handle('app:info', (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
  }));

  ipcMain.handle('export:copy', (_e, png: Uint8Array): Promise<void> => writeClipboardPng(png));

  ipcMain.handle(
    'export:save',
    (_e, png: Uint8Array, source: CaptureSource): Promise<CaptureResult> =>
      saveCapture(png, history, source),
  );

  /** 编辑器另存为:先落临时文件,再走系统保存对话框 */
  ipcMain.handle('export:save-as', async (event, png: Uint8Array): Promise<string | null> => {
    const tmp = join(await captureDir(), `export-${Date.now()}.png`);
    await writeFile(tmp, png);
    return saveFileAs(BrowserWindow.fromWebContents(event.sender), tmp, settings.get());
  });

  ipcMain.handle('editor:finish', (_e, png: Uint8Array): Promise<void> => finishEditor(png));

  ipcMain.on('history:open', () => openHistory());
  ipcMain.on('settings:open', () => openSettings());
  ipcMain.on('capture:start', (_e, mode: unknown) => {
    if (typeof mode === 'string' && (CAPTURE_MODES as readonly string[]).includes(mode)) {
      capture(mode as CaptureMode);
    }
  });
  ipcMain.handle('history:list', (): HistoryEntry[] => history.listWithThumbs());
  ipcMain.handle('history:delete', (_e, id: string): Promise<void> => {
    return typeof id === 'string' ? history.delete(id) : Promise.resolve();
  });
  ipcMain.handle('history:clear', (): Promise<number> => history.clear());
  ipcMain.handle('history:directory', (): string => {
    const dir = history.directory();
    const home = app.getPath('home');
    return dir.startsWith(`${home}/`) ? `~${dir.slice(home.length)}` : dir;
  });
  ipcMain.handle('history:open-folder', async (): Promise<void> => {
    await shell.openPath(history.directory());
  });

  ipcMain.handle('editor:open', (_e, path: string) => {
    if (typeof path === 'string' && path) showInEditor(path);
  });

  ipcMain.handle('pin:create', async (_e, path: string) => {
    if (typeof path === 'string' && path) await pins.pin(path);
  });

  // Quick Access 暂存与 OCR 输入各用各的文件:边识别边改图时不会互相覆盖
  ipcMain.handle('file:stage', async (_e, png: Uint8Array, name?: string): Promise<string> => {
    const safe = typeof name === 'string' && /^[a-z-]{1,24}$/.test(name) ? name : 'staged';
    const target = join(await captureDir(), `${safe}.png`);
    await writeFile(target, png);
    return target;
  });

  ipcMain.handle('pin:rendered', async (_e, png: Uint8Array): Promise<void> => {
    const target = join(await captureDir(), `pin-${Date.now()}.png`);
    await writeFile(target, png);
    await pins.pin(target);
  });

  ipcMain.handle('file:copy', (_e, path: string): Promise<void> => {
    return typeof path === 'string' && path ? copyFileToClipboard(path) : Promise.resolve();
  });

  ipcMain.handle('file:save-as', (event, path: string): Promise<string | null> => {
    if (typeof path !== 'string' || !path) return Promise.resolve(null);
    return saveFileAs(BrowserWindow.fromWebContents(event.sender), path, settings.get());
  });

  ipcMain.handle(
    'file:save-bytes-as',
    async (event, bytes: Uint8Array, name: string): Promise<string | null> => {
      if (!(bytes instanceof Uint8Array) || typeof name !== 'string' || !name) return null;
      const tmp = join(await captureDir(), `export-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
      await writeFile(tmp, bytes);
      return saveFileAs(BrowserWindow.fromWebContents(event.sender), tmp, settings.get(), name);
    },
  );

  ipcMain.handle('shell:reveal', (_e, path: string) => {
    if (typeof path === 'string' && path) shell.showItemInFolder(path);
  });

  ipcMain.handle('recording:stop', (): Promise<RecordingResult> => stopRecording());

  ipcMain.handle('settings:hotkeys', (): ShortcutStatus[] => shortcutStatus());
  ipcMain.handle('permissions:status', (): PermissionStatus[] => permissionStatus());
  ipcMain.on('permissions:open', (_e, kind: unknown) => {
    if (kind === 'screen' || kind === 'accessibility' || kind === 'microphone' || kind === 'camera') {
      openPermissionSettings(kind);
    }
  });
  ipcMain.handle('permissions:request', (_e, kind: unknown): Promise<boolean> => {
    return kind === 'microphone' || kind === 'camera'
      ? requestMediaAccess(kind)
      : Promise.resolve(false);
  });

  ipcMain.handle('project:save', (event, docJson: unknown, imagePath: unknown): Promise<string | null> => {
    if (typeof docJson !== 'string' || typeof imagePath !== 'string') return Promise.resolve(null);
    return saveProject(BrowserWindow.fromWebContents(event.sender), imagePath, docJson);
  });
  ipcMain.handle('project:pick', (): Promise<void> => pickProject());
  ipcMain.on('settings:capture-shortcut', (_e, active: unknown) => {
    if (typeof active === 'boolean') setShortcutCapture(active);
  });
  ipcMain.handle('project:open', (_e, path: unknown): Promise<void> => {
    return typeof path === 'string' && path ? openProject(path) : Promise.resolve();
  });

  ipcMain.handle('ocr:recognize', (_e, path: string): Promise<string> => {
    return typeof path === 'string' && path ? ocr.recognize(path) : Promise.resolve('');
  });

  ipcMain.handle('ocr:pending', (): number => ocr.pendingCount());
  ipcMain.handle('history:search', (_e, q: string): HistoryEntry[] =>
    typeof q === 'string' ? searchHistory(history, ocr, q) : [],
  );

  // 设置广播的唯一出口:store 落盘成功后通知所有窗口,handler 里不再重复发
  settings.onChange((next) => {
    for (const win of BrowserWindow.getAllWindows()) {
      try {
        if (!win.isDestroyed()) win.webContents.send('settings:changed', next);
      } catch {
        // 窗口正在销毁
      }
    }
  });
  ipcMain.handle('settings:get', (): Settings => settings.get());
  ipcMain.handle('settings:set', (_e, patch: unknown): Settings => settings.update(patch));

  ipcMain.handle('import:history', (_e, path: string): HistoryEntry | null => {
    if (typeof path !== 'string' || !path) return null;
    return history.import(path); // 进历史即排队索引(onAdded)
  });

  // 历史工作台的「导入图片」:系统选择器一次可多选,逐张复制进历史
  ipcMain.handle('import:pick', async (event): Promise<number> => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: '导入图片到历史',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'heic', 'tiff', 'webp', 'gif'] },
      ],
    };
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled) return 0;
    let imported = 0;
    for (const path of result.filePaths) {
      if (history.import(path)) imported += 1;
    }
    return imported;
  });

  // Quick Access:从发起窗口把文件拖到任意 app
  ipcMain.handle('drag:start', (event, path: string) => {
    if (typeof path !== 'string' || !path) return;
    drags.push(path);
    // 合成鼠标事件撑不起系统拖拽会话(会留下卡死状态),测试环境只验证"交出了哪个文件"
    if (process.env['SNAPMATE_TEST'] === '1') return;
    const icon = nativeImage.createFromPath(path).resize({ width: 64, height: 64 });
    event.sender.startDrag({ file: path, icon: icon.isEmpty() ? nativeImage.createEmpty() : icon });
  });
}

export function dragLog(): string[] {
  return [...drags];
}
