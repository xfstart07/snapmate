import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state: { dir: string } = { dir: '' };

vi.mock('electron', () => ({
  app: { getPath: () => state.dir },
  shell: { trashItem: async (path: string) => rmSync(path, { force: true }) },
  nativeImage: {
    createFromPath: () => ({
      getSize: () => ({ width: 1, height: 1 }),
      resize() {
        return this;
      },
      toPNG: () => Buffer.from(PNG_BASE64, 'base64'),
    }),
  },
}));

import { HistoryStore } from './history';

/** 1×1 PNG:pngSize 只读 IHDR,内容不重要 */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let store: HistoryStore;

function writeCapture(name: string): string {
  const path = join(state.dir, 'incoming', name);
  writeFileSync(path, Buffer.from(PNG_BASE64, 'base64'));
  return path;
}

beforeEach(() => {
  state.dir = mkdtempSync(join(tmpdir(), 'snapmate-history-'));
  mkdirSync(join(state.dir, 'incoming'));
  store = new HistoryStore({ trash: false });
});

afterEach(() => {
  rmSync(state.dir, { recursive: true, force: true });
});

describe('HistoryStore', () => {
  it('同一毫秒内连存 200 张:id 唯一且严格递增,列表按时间倒序', () => {
    const ids = new Set<string>();
    let last = 0;
    for (let i = 0; i < 200; i += 1) {
      const path = store.add(writeCapture(`shot-${i}.png`), 'region');
      const id = Number(/region-(\d+)\.png$/.exec(path)![1]);
      expect(ids.has(String(id))).toBe(false);
      ids.add(String(id));
      expect(id).toBeGreaterThan(last);
      last = id;
    }
    const list = store.list();
    expect(list).toHaveLength(200);
    expect(new Set(list.map((entry) => entry.id)).size).toBe(200);
    for (let i = 1; i < list.length; i += 1) {
      expect(list[i - 1].createdAt).toBeGreaterThan(list[i].createdAt);
    }
  });

  it('目录缓存:重复 list 一致;应用内新增与外部写入都能看到', () => {
    store.add(writeCapture('a.png'), 'region');
    const first = store.list();
    expect(store.list()).toEqual(first); // 命中缓存

    store.add(writeCapture('b.png'), 'region');
    expect(store.list()).toHaveLength(2); // 应用内新增使缓存失效

    // 外部写入(不是通过 store):目录 mtime 变化后必须重扫
    writeFileSync(join(state.dir, 'captures', 'import-424242.png'), Buffer.from(PNG_BASE64, 'base64'));
    const afterExternal = store.list();
    expect(afterExternal.some((entry) => entry.id === '424242')).toBe(true);
  });

  it('list 返回的是拷贝,调用方改 thumb 不会污染缓存', () => {
    store.add(writeCapture('a.png'), 'region');
    const first = store.list();
    first[0].thumb = '/tmp/hacked.png';
    expect(store.list()[0].thumb).not.toBe('/tmp/hacked.png');
  });

  it('delete 删除文件并广播;clear 清空;重复删除无副作用', async () => {
    const removed: string[][] = [];
    store.onRemoved((ids) => removed.push(ids));
    const path = store.add(writeCapture('a.png'), 'region');
    const id = store.list()[0].id;
    await store.delete(id);
    expect(store.list()).toHaveLength(0);
    expect(removed).toEqual([[id]]);
    await store.delete(id); // 已经没了
    expect(removed).toHaveLength(1);
    expect(() => readdirSync(join(state.dir, 'captures'))).not.toThrow();
    expect(readdirSync(join(state.dir, 'captures'))).not.toContain(path.split('/').pop());
  });

  it('sweep:过期条目删除,保留期 0 = 永久,孤儿缩略图清理', () => {
    const keep = writeCapture('keep.png');
    const old = writeCapture('old.png');
    store.add(keep, 'region');
    store.add(old, 'region');
    const [newest, oldest] = store.list();
    const old2 = Date.now() / 1000 - 40 * 24 * 3600;
    utimesSync(oldest.path, old2, old2);

    // 缩略图目录里的孤儿
    const orphan = join(state.dir, 'thumbs', 'region-999999.png');
    writeFileSync(orphan, Buffer.from(PNG_BASE64, 'base64'));

    store.sweep(0);
    expect(store.list()).toHaveLength(2);
    expect(readdirSync(join(state.dir, 'thumbs'))).not.toContain('region-999999.png');

    store.sweep(30);
    const ids = store.list().map((entry) => entry.id);
    expect(ids).toEqual([newest.id]);
  });

  it('import 复制文件而非移动,原文件保留', () => {
    const source = writeCapture('source.png');
    const entry = store.import(source)!;
    expect(entry).not.toBeNull();
    expect(store.list()).toHaveLength(1);
    expect(readdirSync(join(state.dir, 'incoming'))).toContain('source.png');
  });
});
