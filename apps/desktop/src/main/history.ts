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

const NAME_RE = /^([a-z]+)-(\d+)\.png$/;
const SOURCES: ReadonlyArray<CaptureSource> = ['region', 'fullscreen', 'window', 'merge', 'import'];
const THUMB_EDGE = 480;

/**
 * 截图历史:文件即真相(userData/captures/<前缀>-<ts>.png),
 * 不引数据库——列表 = 目录扫描,保留期由设置决定并滚动清理。
 * 缩略图单独放 userData/thumbs,让历史页只解码小图,不把几十张 4K 原图塞进显存。
 */
export class HistoryStore {
  private dir = '';
  private thumbDir = '';
  private lastTs = 0;
  /** false = 直接删。e2e 用它:测试截图不该进用户的废纸篓 */
  private trash: boolean;

  constructor(options: { trash?: boolean } = {}) {
    this.trash = options.trash ?? true;
  }
  private added = new Set<(entry: HistoryEntry) => void>();
  private removed = new Set<(ids: string[]) => void>();

  /** 订阅"有条目进入历史":派生数据(OCR 文字索引)靠它与历史保持一致 */
  onAdded(listener: (entry: HistoryEntry) => void): void {
    this.added.add(listener);
  }

  /** 订阅"条目离开历史"(删除 / 过期清理):派生数据随之作废 */
  onRemoved(listener: (ids: string[]) => void): void {
    this.removed.add(listener);
  }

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
    const name = `${source}-${this.lastTs}.png`;
    let hasThumb = false;
    try {
      writeFileSync(join(thumbs, name), this.thumbOf(dest));
      hasThumb = true;
    } catch {
      // 缩略图失败不影响主流程,列表时会再试
    }
    const size = pngSize(dest);
    if (size) {
      for (const fn of this.added) {
        fn({ id: String(this.lastTs), path: dest, createdAt: this.lastTs, source, thumb: hasThumb ? join(thumbs, name) : '', ...size });
      }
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

  /** 导入一张已有 PNG(复制,不动原文件);返回新条目 */
  import(srcPath: string): HistoryEntry | null {
    const { dir, thumbs } = this.ensureDirs();
    const size = pngSize(srcPath);
    if (!size) return null;
    this.lastTs = Math.max(Date.now(), this.lastTs + 1);
    const name = `import-${this.lastTs}.png`;
    copyFileSync(srcPath, join(dir, name));
    let hasThumb = false;
    try {
      writeFileSync(join(thumbs, name), this.thumbOf(srcPath));
      hasThumb = true;
    } catch {
      // 缩略图失败不影响导入,列表时会再试
    }
    const entry: HistoryEntry = {
      id: String(this.lastTs),
      path: join(dir, name),
      createdAt: this.lastTs,
      source: 'import',
      thumb: hasThumb ? join(thumbs, name) : '',
      ...size,
    };
    for (const fn of this.added) fn(entry);
    return entry;
  }

  /** 移进废纸篓而不是直接删:误删还能找回来 */
  async delete(id: string): Promise<void> {
    const { dir, thumbs } = this.ensureDirs();
    if (!/^\d+$/.test(id)) return;
    for (const name of readdirSync(dir)) {
      const m = NAME_RE.exec(name);
      if (!m || m[2] !== id) continue;
      await this.discard(join(dir, name), join(thumbs, name));
      for (const fn of this.removed) fn([id]);
      return;
    }
  }

  /** 清空全部历史(同样进废纸篓),返回清掉的条数 */
  async clear(): Promise<number> {
    const { dir, thumbs } = this.ensureDirs();
    const ids: string[] = [];
    for (const name of readdirSync(dir)) {
      const m = NAME_RE.exec(name);
      if (!m || !SOURCES.includes(m[1] as CaptureSource)) continue;
      await this.discard(join(dir, name), join(thumbs, name));
      ids.push(m[2]);
    }
    if (ids.length > 0) for (const fn of this.removed) fn(ids);
    return ids.length;
  }

  private async discard(full: string, thumb: string): Promise<void> {
    if (this.trash) await shell.trashItem(full);
    else rmSync(full, { force: true });
    rmSync(thumb, { force: true });
  }

  /**
   * 清理超过保留期的截图,以及没有原图的孤儿缩略图。
   * retainDays = 0 表示永久:不清用户内容,孤儿缩略图仍顺手清掉(它们不是历史记录)。
   */
  sweep(retainDays: number): void {
    const { dir, thumbs } = this.ensureDirs();
    const expired: string[] = [];
    if (retainDays > 0) {
      const cutoff = Date.now() - retainDays * 24 * 3600 * 1000;
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        try {
          if (statSync(full).mtimeMs < cutoff) {
            rmSync(full, { force: true });
            rmSync(join(thumbs, name), { force: true });
            expired.push(NAME_RE.exec(name)?.[2] ?? '');
          }
        } catch {
          // 忽略单个文件失败
        }
      }
    }
    const ids = expired.filter(Boolean);
    if (ids.length > 0) for (const fn of this.removed) fn(ids);
    for (const name of readdirSync(thumbs)) {
      if (!existsSync(join(dir, name))) rmSync(join(thumbs, name), { force: true });
    }
  }
}
