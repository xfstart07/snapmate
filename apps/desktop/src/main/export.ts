import { app, BrowserWindow, clipboard, ClipboardItem, dialog, nativeImage } from 'electron';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { CaptureResult, CaptureSource, Settings } from '@snapmate/shared';
import { captureDir } from './capture';
import type { HistoryStore } from './history';

/** Electron 45 的剪贴板走 Async Clipboard API:Blob → ClipboardItem */
export async function writeClipboardPng(bytes: Uint8Array): Promise<void> {
  // IPC 反序列化的 buffer 类型不定,复制进 ArrayBuffer 后再入 Blob
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([copy], { type: 'image/png' }) })]);
}

/** 把磁盘上的一张 PNG 复制到剪贴板 */
export async function copyFileToClipboard(path: string): Promise<void> {
  const png = await readFile(path);
  await writeClipboardPng(new Uint8Array(png.buffer, png.byteOffset, png.byteLength));
}

/** 保存到截图目录并收进历史 */
export async function saveCapture(
  png: Uint8Array,
  history: HistoryStore,
  source: CaptureSource,
): Promise<CaptureResult> {
  const dir = await captureDir();
  const tmp = join(dir, `${source}-tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`);
  await writeFile(tmp, png);
  return { path: history.add(tmp, source) };
}

/** 默认落盘文件名:SnapMate-时间戳.扩展名 */
function suggestedName(ext = 'png'): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `SnapMate-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`;
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg']);

function extensionOf(path: string): string {
  return extname(path).slice(1).toLowerCase();
}

/** 保存对话框的默认落点:桌面,文件名带时间戳 */
export function defaultSavePath(name = suggestedName()): string {
  return join(app.getPath('desktop'), name);
}

/**
 * 系统保存对话框 → 写到用户选的位置;取消返回 null。
 * 图片按设置里的格式编码 JPEG/PNG;非图片(录屏 MP4、GIF)原样复制。
 * e2e 无法操作原生对话框,测试环境下直接落到截图目录(被测的是写文件链路)。
 */
export async function saveFileAs(
  win: BrowserWindow | null,
  sourcePath: string,
  prefs: Pick<Settings, 'exportFormat' | 'exportQuality'>,
  name?: string,
): Promise<string | null> {
  const sourceExt = extensionOf(sourcePath);
  const isImage = IMAGE_EXTS.has(sourceExt);
  const imageExt = prefs.exportFormat === 'jpeg' ? 'jpg' : 'png';
  // 显式给了名字(GIF/录屏)就以名字的扩展名为准,不把 MP4 改名成 PNG
  const ext = name ? extensionOf(name) || imageExt : isImage ? imageExt : sourceExt || 'png';
  const fileName = name ?? suggestedName(ext);
  const defaultPath = defaultSavePath(fileName);
  let target = defaultPath;
  if (process.env['SNAPMATE_TEST'] !== '1') {
    const options = { defaultPath, filters: [{ name: `${ext.toUpperCase()} 文件`, extensions: [ext] }] };
    const picked = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return null;
    target = picked.filePath;
  } else {
    target = join(await captureDir(), fileName);
  }

  const convert =
    isImage && (ext === 'jpg' || ext === 'jpeg') && sourceExt === 'png'
      ? 'jpeg'
      : isImage && ext === 'png' && sourceExt !== 'png'
        ? 'png'
        : null;
  if (convert) {
    const image = nativeImage.createFromPath(sourcePath);
    if (!image.isEmpty()) {
      await writeFile(target, convert === 'jpeg' ? image.toJPEG(prefs.exportQuality) : image.toPNG());
      return target;
    }
  }
  await copyFile(sourcePath, target);
  return target;
}
