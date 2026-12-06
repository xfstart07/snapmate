import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, SettingsStore, sanitizeSettings } from './settings';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** 临时目录里的一个 settings.json 路径(目录尚可不存在,由 store 自己建) */
function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'snapmate-settings-'));
  dirs.push(dir);
  return join(dir, 'settings.json');
}

describe('sanitizeSettings', () => {
  it('合法值透传', () => {
    expect(sanitizeSettings({ historyDays: 7 })).toEqual({ afterCapture: 'hud', historyDays: 7, captureTimer: 0 });
    expect(sanitizeSettings({ historyDays: 90 })).toEqual({ afterCapture: 'hud', historyDays: 90, captureTimer: 0 });
    expect(sanitizeSettings({ afterCapture: 'editor', historyDays: 7 })).toEqual({
      afterCapture: 'editor',
      historyDays: 7,
      captureTimer: 0,
    });
  });

  it('0 = 永久,是合法值', () => {
    expect(sanitizeSettings({ historyDays: 0 })).toEqual({ afterCapture: 'hud', historyDays: 0, captureTimer: 0 });
  });

  it('afterCapture 只认 hud / editor,其余回落默认', () => {
    for (const afterCapture of ['HUD', 'window', '', null, 3, undefined]) {
      expect(sanitizeSettings({ afterCapture })).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('captureTimer 只认 0 / 3 / 5 / 10,其余回落立即拍摄', () => {
    for (const captureTimer of [0, 3, 5, 10]) {
      expect(sanitizeSettings({ captureTimer }).captureTimer).toBe(captureTimer);
    }
    for (const captureTimer of [1, 30, -3, 3.5, '3', null, Number.NaN]) {
      expect(sanitizeSettings({ captureTimer }).captureTimer).toBe(0);
    }
  });

  it('负数 / 小数 / 字符串 / NaN 各自回落默认', () => {
    for (const raw of [
      { historyDays: -1 },
      { historyDays: 7.5 },
      { historyDays: '7' },
      { historyDays: Number.NaN },
      { historyDays: null },
      { historyDays: undefined },
    ]) {
      expect(sanitizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('缺失字段回落默认,未知字段直接丢弃', () => {
    expect(sanitizeSettings({})).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ historyDays: 90, afterCapture: 'hud', nope: true })).toEqual({
      afterCapture: 'hud',
      historyDays: 90,
      captureTimer: 0,
    });
  });

  it('非对象一律回落默认,不抛', () => {
    for (const raw of [null, undefined, 'settings', 42, [], true]) {
      expect(sanitizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
    }
  });
});

describe('SettingsStore', () => {
  it('文件不存在时读默认值', () => {
    const store = new SettingsStore({ file: tempFile() });
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
  });

  it('update 落盘 + 原子替换;新实例读同一文件得到一致结果', () => {
    const file = tempFile();
    const first = new SettingsStore({ file });
    expect(first.update({ historyDays: 7 })).toEqual({ afterCapture: 'hud', historyDays: 7, captureTimer: 0 });

    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ afterCapture: 'hud', historyDays: 7, captureTimer: 0 });
    expect(readdirSync(dirname(file))).toEqual(['settings.json']); // 没有残留 .tmp

    const second = new SettingsStore({ file });
    expect(second.get()).toEqual({ afterCapture: 'hud', historyDays: 7, captureTimer: 0 });
  });

  it('坏 JSON 用默认值,且不清空、不覆盖用户文件', () => {
    const file = tempFile();
    writeFileSync(file, '{ not json');
    const logs: string[] = [];
    const store = new SettingsStore({ file, log: (message) => logs.push(message) });

    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(readFileSync(file, 'utf8')).toBe('{ not json');
    expect(logs.length).toBeGreaterThan(0);
  });

  it('结构不对(数组)同样回落默认', () => {
    const file = tempFile();
    writeFileSync(file, '[1,2,3]');
    expect(new SettingsStore({ file }).get()).toEqual(DEFAULT_SETTINGS);
  });

  it('update({}) 与全程非法补丁都不改变值', () => {
    const file = tempFile();
    const store = new SettingsStore({ file });
    store.update({ historyDays: 7 });

    expect(store.update({})).toEqual({ afterCapture: 'hud', historyDays: 7, captureTimer: 0 });
    expect(store.update({ historyDays: -1, afterCapture: 'bogus' })).toEqual({
      afterCapture: 'hud',
      historyDays: 7,
      captureTimer: 0,
    });
    expect(store.update('nonsense')).toEqual({ afterCapture: 'hud', historyDays: 7, captureTimer: 0 });
  });

  it('get 返回快照,调用方改了不影响 store', () => {
    const store = new SettingsStore({ file: tempFile() });
    const snapshot = store.get();
    snapshot.historyDays = 7;
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
  });

  it('监听者在 update 后被通知且拿到新值;取消订阅后不再通知', () => {
    const store = new SettingsStore({ file: tempFile() });
    const seen: number[] = [];
    const unsubscribe = store.onChange((settings) => seen.push(settings.historyDays));

    store.update({ historyDays: 7 });
    expect(seen).toEqual([7]);

    unsubscribe();
    store.update({ historyDays: 90 });
    expect(seen).toEqual([7]);
  });
});
