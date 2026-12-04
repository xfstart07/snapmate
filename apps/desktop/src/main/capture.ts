import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/** macOS 内置截屏 CLI 的标准路径 */
export const SCREENCAPTURE_BIN = '/usr/sbin/screencapture';

export interface RegionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CaptureOptions {
  outPath: string;
  /** 全局坐标系下的区域;缺省为整屏 */
  region?: RegionRect;
  /** 静默(无快门声),默认 true */
  silent?: boolean;
}

export function buildScreencaptureArgs(opts: CaptureOptions): string[] {
  const args: string[] = [];
  if (opts.silent !== false) args.push('-x');
  if (opts.region) {
    args.push(
      '-R',
      `${opts.region.x},${opts.region.y},${opts.region.width},${opts.region.height}`,
    );
  }
  args.push(opts.outPath);
  return args;
}

/** 调用系统 screencapture 写出 PNG。仅 macOS 运行时调用。 */
export async function captureTo(outPath: string, region?: RegionRect): Promise<string> {
  await exec(SCREENCAPTURE_BIN, buildScreencaptureArgs({ outPath, region }));
  return outPath;
}

/** 截图临时目录(编辑器工作副本都在这里,历史另存于应用数据目录) */
export async function captureDir(): Promise<string> {
  const dir = join(tmpdir(), 'snapmate');
  await mkdir(dir, { recursive: true });
  return dir;
}
