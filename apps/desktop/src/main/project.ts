import { app, BrowserWindow, dialog, nativeImage } from 'electron';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { PROJECT_DOC, PROJECT_IMAGE } from '@snapmate/annotator';
import { captureDir } from './capture';

export interface ProjectReadOk {
  ok: true;
  imagePath: string;
  docJson: string;
}
export type ProjectRead = ProjectReadOk | { ok: false; error: string };

const ZIP = '/usr/bin/zip';
const UNZIP = '/usr/bin/unzip';
/** 工程包成员上限:底图给足 300MB,doc.json 8MB 已经远超正常标注量 */
const MAX_IMAGE_BYTES = 300 * 1024 * 1024;
const MAX_DOC_BYTES = 8 * 1024 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function stamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** 跑系统 zip/unzip,stdout 有上限;错误信息取 stderr 的前 2KB */
function run(file: string, args: string[], maxStdout: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxStdout) {
        child.kill('SIGKILL');
        reject(new Error('工程文件过大'));
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 2000) stderr += chunk.toString();
    });
    child.on('error', (err) => reject(new Error(`无法运行 ${file}:${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(stderr.trim() || `${file} 退出(code ${code})`));
    });
  });
}

/**
 * 保存工程:userData 里先拼出包(zip -j 把两个成员放在根),再复制/移到用户选的位置。
 * 底图统一转成 PNG:工程包不依赖原文件路径,换机器也能打开。
 */
export async function saveProject(
  win: BrowserWindow | null,
  imagePath: string,
  docJson: string,
): Promise<string | null> {
  if (typeof imagePath !== 'string' || !imagePath) throw new Error('没有可保存的底图');
  if (typeof docJson !== 'string' || docJson.length === 0) throw new Error('工程数据为空');
  if (docJson.length > MAX_DOC_BYTES) throw new Error('工程数据过大');

  const dir = join(app.getPath('userData'), 'projects', `save-${Date.now()}`);
  await mkdir(dir, { recursive: true });
  try {
    const targetImage = join(dir, PROJECT_IMAGE);
    if (extname(imagePath).toLowerCase() === '.png') {
      await copyFile(imagePath, targetImage);
    } else {
      const image = nativeImage.createFromPath(imagePath);
      if (image.isEmpty()) throw new Error('底图无法读取');
      await writeFile(targetImage, image.toPNG());
    }
    const targetDoc = join(dir, PROJECT_DOC);
    await writeFile(targetDoc, docJson);
    const archive = join(dir, 'project.snapmate');
    await run(ZIP, ['-j', '-q', '-X', archive, targetImage, targetDoc], 1024 * 1024);

    const name = `SnapMate-${stamp()}.snapmate`;
    let target: string | null = null;
    if (process.env['SNAPMATE_TEST'] === '1') {
      target = join(await captureDir(), name);
    } else {
      const options: Electron.SaveDialogOptions = {
        title: '保存 SnapMate 工程',
        defaultPath: join(app.getPath('desktop'), name),
        filters: [{ name: 'SnapMate 工程', extensions: ['snapmate'] }],
      };
      const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (!picked.canceled && picked.filePath) target = picked.filePath;
    }
    if (!target) return null;
    await copyFile(archive, target);
    return target;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * 打开工程:只从包里读固定的两个成员,不把 zip 里的其他路径写到磁盘
 * (避免 ../ 之类路径逃逸);底图落进 userData 的 projects/<id> 供编辑器解码。
 */
export async function readProject(archivePath: string): Promise<ProjectRead> {
  if (typeof archivePath !== 'string' || !archivePath) {
    return { ok: false, error: '没有选择文件' };
  }
  try {
    const image = await run(UNZIP, ['-p', archivePath, PROJECT_IMAGE], MAX_IMAGE_BYTES);
    const doc = await run(UNZIP, ['-p', archivePath, PROJECT_DOC], MAX_DOC_BYTES);
    if (!image.subarray(0, 8).equals(PNG_MAGIC)) {
      return { ok: false, error: '工程包里的 image.png 不是有效 PNG' };
    }
    const docJson = doc.toString('utf8');
    try {
      JSON.parse(docJson);
    } catch {
      return { ok: false, error: '工程包里的 doc.json 不是合法 JSON' };
    }
    const dir = join(app.getPath('userData'), 'projects', `open-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    await mkdir(dir, { recursive: true });
    const imagePath = join(dir, PROJECT_IMAGE);
    await writeFile(imagePath, image);
    return { ok: true, imagePath, docJson };
  } catch (err) {
    return {
      ok: false,
      error: `不是有效的 SnapMate 工程:${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
