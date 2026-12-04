import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/** macOS 内置截屏 CLI 的标准路径 */
export const SCREENCAPTURE_BIN = '/usr/sbin/screencapture';

export interface CaptureOptions {
  outPath: string;
  /** 静默(无快门声),默认 true */
  silent?: boolean;
}

export function buildScreencaptureArgs(opts: CaptureOptions): string[] {
  const args: string[] = [];
  if (opts.silent !== false) args.push('-x');
  args.push(opts.outPath);
  return args;
}

/**
 * 多显示器捕获:一次调用,每个显示器一个输出路径,顺序一一对应。
 * 不用 -R/-D:前者坐标语义随 macOS 版本漂移(HiDPI 上实测报
 * "could not create image from rect"),后者部分版本只认序号不认
 * display ID。按路径数对应显示器数是 CLI 的原生契约,最稳。
 */
export function buildMultiDisplayArgs(paths: string[], silent = true): string[] {
  const args: string[] = [];
  if (silent) args.push('-x');
  args.push(...paths);
  return args;
}

/** 调用系统 screencapture 写出 PNG(主显示器)。仅 macOS 运行时调用。 */
export async function captureTo(outPath: string): Promise<string> {
  await exec(SCREENCAPTURE_BIN, buildScreencaptureArgs({ outPath }));
  return outPath;
}

/** 多显示器一次捕获,paths[i] ↔ 第 i 个显示器 */
export async function captureDisplaysTo(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  await exec(SCREENCAPTURE_BIN, buildMultiDisplayArgs(paths));
}

/** 截图临时目录(编辑器工作副本都在这里,历史另存于应用数据目录) */
export async function captureDir(): Promise<string> {
  const dir = join(tmpdir(), 'snapmate');
  await mkdir(dir, { recursive: true });
  return dir;
}
