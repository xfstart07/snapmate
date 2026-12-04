import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { app, nativeImage, shell } from 'electron';
import { pngSize } from './png';
import type { CaptureSource, HistoryEntry } from '@snapmate/shared';

const RETAIN_DAYS = 30;
const NAME_RE = /^([a-z]+)-(\d+)\.png$/;
const SOURCES: ReadonlyArray<CaptureSource> = ['region', 'fullscreen', 'window', 'merge', 'import'];
const THUMB_EDGE = 480;

/**
 * 截图历史:文件即真相(userData/captures/<前缀>-<ts>.png),
 * 不引数据库——列表 = 目录扫描,保留 30 天滚动清理。
 * 缩略图单独放 userData/thumbs,让历史页只解码小图,不把几十张 4K 原图塞进显存。
 */
export class HistoryStore {
  private dir = '';
  private thumbDir = '';
  private lastTs = 0;

  private ensureDirs(): { dir: string; thumbs: string } {
    if (!this.dir) {
      this.dir = join(app.getPath('userData'), 'captures');
      this.thumbDir = join(app.getPath('userData'), 'thumbs');
    }
    mkdirSync(this.dir, { recursive: true });
    mkdirSync(this.thumbDir, { recursive: true });
    return { dir: this.dir, thumbs: this.thumbDir };
  }

  /** 把一张临时截图收进历史,返回历史内的新路径 */
  add(srcPath: string, source: CaptureSource): string {
    const { dir, thumbs } = this.ensureDirs();
    // 同一毫秒内连存两张(批量导出)也不能撞名
    this.lastTs = Math.max(Date.now(), this.lastTs + 1);
    const dest = join(dir, `${source}-${this.lastTs}.png`);
    try {
      renameSync(srcPath, dest);
    } catch {
      copyFileSync(srcPath, dest);
      unlinkSync(srcPath);
    }
    try {
      writeFileSync(join(thumbs, `${source}-${this.lastTs}.png`), this.thumbOf(dest));
    } catch {
      // 缩略图失败不影响主流程,列表时会再试
    }
    return dest;
  }

  list(): HistoryEntry[] {
    const { dir, thumbs } = this.ensureDirs();
    const entries: HistoryEntry[] = [];
    for (const name of readdirSync(dir)) {
      const m = NAME_RE.exec(name);
      if (!m || !SOURCES.includes(m[1] as CaptureSource)) continue;
      const full = join(dir, name);
      const size = pngSize(full);
      if (!size) continue; // 半截文件或不是 PNG
      entries.push({
        id: m[2],
        path: full,
        createdAt: Number(m[2]),
        source: m[1] as CaptureSource,
        thumb: existsSync(join(thumbs, name)) ? join(thumbs, name) : '',
        ...size,
      });
    }
    return entries.sort((a, b) => b.createdAt - a.createdAt);
  }

  /** 列表 + 补齐缺失的缩略图(逐张生成,避免同时解码几十张大图) */
  listWithThumbs(): HistoryEntry[] {
    const { thumbs } = this.ensureDirs();
    const entries = this.list();
    for (const entry of entries) {
      if (entry.thumb) continue;
      const target = join(thumbs, `${entry.source}-${entry.id}.png`);
      try {
        writeFileSync(target, this.thumbOf(entry.path));
        entry.thumb = target;
      } catch {
        // 保留空缩略图,前端回退显示占位
      }
    }
    return entries;
  }

  private thumbOf(path: string): Buffer {
    const source = nativeImage.createFromPath(path);
    const { width, height } = source.getSize();
    const scale = Math.min(1, THUMB_EDGE / Math.max(width, height, 1));
    const img =
      scale === 1
        ? source
        : source.resize({
            width: Math.max(1, Math.round(width * scale)),
            height: Math.max(1, Math.round(height * scale)),
          });
    return img.toPNG();
  }

  /** 移进废纸篓而不是直接删:误删还能找回来 */
  async delete(id: string): Promise<void> {
    const { dir, thumbs } = this.ensureDirs();
    if (!/^\d+$/.test(id)) return;
    for (const name of readdirSync(dir)) {
      const m = NAME_RE.exec(name);
      if (!m || m[2] !== id) continue;
      await shell.trashItem(join(dir, name));
      rmSync(join(thumbs, name), { force: true });
      return;
    }
  }

  /** 启动时清理超过保留期的截图,以及没有原图的孤儿缩略图 */
  sweep(): void {
    const { dir, thumbs } = this.ensureDirs();
    const cutoff = Date.now() - RETAIN_DAYS * 24 * 3600 * 1000;
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      try {
        if (statSync(full).mtimeMs < cutoff) {
          rmSync(full, { force: true });
          rmSync(join(thumbs, name), { force: true });
        }
      } catch {
        // 忽略单个文件失败
      }
    }
    for (const name of readdirSync(thumbs)) {
      if (!existsSync(join(dir, name))) rmSync(join(thumbs, name), { force: true });
    }
  }
}
