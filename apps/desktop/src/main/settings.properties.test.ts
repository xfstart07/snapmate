import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, sanitizeSettings } from './settings';

/**
 * 设置是磁盘与 renderer 两路不可信输入的汇聚点。不变量:
 * 1. 输出永远是合法 Settings(磁盘里写出什么都不会让状态非法)。
 * 2. 幂等:再洗一遍不变。
 * 3. 未知键一律不进入结果。
 */

const valid = (s: {
  afterCapture: string;
  historyDays: number;
  recordMic: boolean;
  recordCamera: boolean;
  recordClicks: boolean;
  recordKeys: boolean;
  exportFormat: string;
  exportQuality: number;
  hotkeyRegion: string;
  hotkeyWindow: string;
  hotkeyScroll: string;
  hotkeyRecording: string;
  hotkeyHistory: string;
  onboardingDone: boolean;
}): boolean =>
  (s.afterCapture === 'hud' || s.afterCapture === 'editor') &&
  Number.isInteger(s.historyDays) &&
  s.historyDays >= 0 &&
  [s.recordMic, s.recordCamera, s.recordClicks, s.recordKeys].every(
    (value) => typeof value === 'boolean',
  ) &&
  (s.exportFormat === 'png' || s.exportFormat === 'jpeg') &&
  Number.isInteger(s.exportQuality) &&
  s.exportQuality >= 60 &&
  s.exportQuality <= 100 &&
  [s.hotkeyRegion, s.hotkeyWindow, s.hotkeyScroll, s.hotkeyRecording, s.hotkeyHistory].every(
    (value) => typeof value === 'string' && value.includes('+'),
  ) &&
  typeof s.onboardingDone === 'boolean';

describe('sanitizeSettings', () => {
  it('任意 JSON 输入 → 永远合法且幂等', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (raw) => {
        const once = sanitizeSettings(raw);
        expect(valid(once)).toBe(true);
        expect(sanitizeSettings(once)).toEqual(once);
      }),
    );
  });

  it('合法字段透传,非法字段回落默认值', () => {
    fc.assert(
      fc.property(
        fc.option(fc.constantFrom('hud', 'editor'), { nil: undefined }),
        fc.option(fc.integer({ min: 0, max: 3650 }), { nil: undefined }),
        (afterCapture, historyDays) => {
          const raw: Record<string, unknown> = {};
          if (afterCapture !== undefined) raw['afterCapture'] = afterCapture;
          if (historyDays !== undefined) raw['historyDays'] = historyDays;
          expect(sanitizeSettings(raw)).toEqual({
            ...DEFAULT_SETTINGS,
            afterCapture: afterCapture ?? DEFAULT_SETTINGS.afterCapture,
            historyDays: historyDays ?? DEFAULT_SETTINGS.historyDays,
          });
        },
      ),
    );
  });

  it('未知键不会泄漏到结果里', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string({ minLength: 1 }), fc.jsonValue()), (extra) => {
        const cleaned = sanitizeSettings(extra) as unknown as Record<string, unknown>;
        expect(Object.keys(cleaned).sort()).toEqual([
          'afterCapture',
          'exportFormat',
          'exportQuality',
          'historyDays',
          'hotkeyHistory',
          'hotkeyRecording',
          'hotkeyRegion',
          'hotkeyScroll',
          'hotkeyWindow',
          'onboardingDone',
          'recordCamera',
          'recordClicks',
          'recordKeys',
          'recordMic',
        ]);
      }),
    );
  });

  it('非整数 / 负数 / 非数字 historyDays 一律回落', () => {
    const bad = [-1, 1.5, Number.NaN, Infinity, '30', null, true, [], {}, -0.1];
    for (const value of bad) {
      expect(sanitizeSettings({ historyDays: value }).historyDays).toBe(
        DEFAULT_SETTINGS.historyDays,
      );
    }
  });
});
