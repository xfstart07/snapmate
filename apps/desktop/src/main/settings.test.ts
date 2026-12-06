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
    expect(sanitizeSettings({ historyDays: 7 })).toEqual({ ...DEFAULT_SETTINGS, historyDays: 7 });
    expect(sanitizeSettings({ historyDays: 90 })).toEqual({ ...DEFAULT_SETTINGS, historyDays: 90 });
    expect(sanitizeSettings({ afterCapture: 'editor', historyDays: 7 })).toEqual({
      ...DEFAULT_SETTINGS,
      afterCapture: 'editor',
      historyDays: 7,
    });
  });

  it('0 = 永久,是合法值', () => {
    expect(sanitizeSettings({ historyDays: 0 })).toEqual({ ...DEFAULT_SETTINGS, historyDays: 0 });
  });

  it('afterCapture 只认 hud / editor,其余回落默认', () => {
    for (const afterCapture of ['HUD', 'window', '', null, 3, undefined]) {
      expect(sanitizeSettings({ afterCapture })).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('录屏开关只认 boolean,其余回落 false', () => {
    const keys = ['recordMic', 'recordCamera', 'recordClicks', 'recordKeys'] as const;
    for (const key of keys) {
      expect(sanitizeSettings({ [key]: true })[key]).toBe(true);
      for (const bad of [1, 'true', null, undefined, {}]) {
        expect(sanitizeSettings({ [key]: bad })[key]).toBe(false);
      }
    }
  });

  it('导出格式只认 png / jpeg,质量只认 60–100 的整数', () => {
    expect(sanitizeSettings({ exportFormat: 'jpeg' }).exportFormat).toBe('jpeg');
    for (const bad of ['JPEG', 'jpg', '', null, 1]) {
      expect(sanitizeSettings({ exportFormat: bad }).exportFormat).toBe('png');
    }
    expect(sanitizeSettings({ exportQuality: 60 }).exportQuality).toBe(60);
    expect(sanitizeSettings({ exportQuality: 100 }).exportQuality).toBe(100);
    for (const bad of [59, 101, 90.5, '80', null, Number.NaN]) {
      expect(sanitizeSettings({ exportQuality: bad }).exportQuality).toBe(90);
    }
  });

  it('快捷键只收「修饰键 + 已知按键」,并去重修饰键', () => {
    expect(sanitizeSettings({ hotkeyRegion: 'Command+Shift+A' }).hotkeyRegion).toBe(
      'Command+Shift+A',
    );
    expect(sanitizeSettings({ hotkeyRegion: 'Shift+Command+Shift+K' }).hotkeyRegion).toBe(
      'Shift+Command+K',
    );
    for (const bad of [
      'A',
      'Shift+A',
      'Command+',
      'Command+Shift+Ö',
      'Command+Shift+NotAKey',
      '',
      null,
      42,
    ]) {
      expect(sanitizeSettings({ hotkeyRegion: bad }).hotkeyRegion).toBe(
        DEFAULT_SETTINGS.hotkeyRegion,
      );
    }
  });

  it('onboardingDone 只认 boolean', () => {
    expect(sanitizeSettings({ onboardingDone: true }).onboardingDone).toBe(true);
    for (const bad of [1, 'true', null, {}]) {
      expect(sanitizeSettings({ onboardingDone: bad }).onboardingDone).toBe(false);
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
      ...DEFAULT_SETTINGS,
      historyDays: 90,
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
    expect(first.update({ historyDays: 7 })).toEqual({ ...DEFAULT_SETTINGS, historyDays: 7 });

    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ ...DEFAULT_SETTINGS, historyDays: 7 });
    expect(readdirSync(dirname(file))).toEqual(['settings.json']); // 没有残留 .tmp

    const second = new SettingsStore({ file });
    expect(second.get()).toEqual({ ...DEFAULT_SETTINGS, historyDays: 7 });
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

    expect(store.update({})).toEqual({ ...DEFAULT_SETTINGS, historyDays: 7 });
    expect(store.update({ historyDays: -1, afterCapture: 'bogus' })).toEqual({
      ...DEFAULT_SETTINGS,
      historyDays: 7,
    });
    expect(store.update('nonsense')).toEqual({ ...DEFAULT_SETTINGS, historyDays: 7 });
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
