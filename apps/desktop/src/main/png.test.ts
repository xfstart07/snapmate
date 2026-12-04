import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pngSize } from './png';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** 拼一个只有签名的最小 PNG 头 */
function pngHeader(width: number, height: number, type = 'IHDR'): string {
  const dir = mkdtempSync(join(tmpdir(), 'snapmate-png-'));
  dirs.push(dir);
  const buf = Buffer.alloc(33);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  buf.writeUInt32BE(13, 8);
  buf.write(type, 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  const path = join(dir, `${width}x${height}-${type}.png`);
  writeFileSync(path, buf);
  return path;
}

describe('pngSize', () => {
  it('读出 IHDR 里的宽高', () => {
    expect(pngSize(pngHeader(3840, 2160))).toEqual({ width: 3840, height: 2160 });
    expect(pngSize(pngHeader(1, 1))).toEqual({ width: 1, height: 1 });
  });

  it('不是 PNG 的文件返回 null,不抛异常', () => {
    expect(pngSize(pngHeader(10, 10, 'XXXX'))).toBeNull();
  });

  it('文件不存在返回 null', () => {
    expect(pngSize(join(tmpdir(), 'snapmate-not-exist.png'))).toBeNull();
  });
});
