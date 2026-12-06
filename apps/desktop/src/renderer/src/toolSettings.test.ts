import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COUNTER_SIZE,
  DEFAULT_TEXT_SIZE,
  PALETTE,
  defaultToolSettings,
  parseToolSettings,
  sanitizeToolSettings,
  serializeToolSettings,
} from './toolSettings';

describe('toolSettings', () => {
  it('空值与坏 JSON 回默认', () => {
    expect(parseToolSettings(null)).toEqual(defaultToolSettings());
    expect(parseToolSettings('{oops')).toEqual(defaultToolSettings());
  });

  it('合法值原样保留', () => {
    const raw = {
      color: '#32d74b',
      strokeWidthIdx: { arrow: 2, rect: 0 },
      text: { fontSize: 48, fontId: 'pingfang' },
      counter: { fontSize: 20 },
    };
    const parsed = parseToolSettings(JSON.stringify(raw));
    expect(parsed.color).toBe('#32d74b');
    expect(parsed.strokeWidthIdx.arrow).toBe(2);
    expect(parsed.strokeWidthIdx.rect).toBe(0);
    expect(parsed.strokeWidthIdx.ellipse).toBe(1);
    expect(parsed.text).toEqual({ fontSize: 48, fontId: 'pingfang' });
    expect(parsed.counter.fontSize).toBe(20);
  });

  it('非法颜色/字体回默认,字号钳制到范围', () => {
    const parsed = sanitizeToolSettings({
      color: '#123456',
      strokeWidthIdx: { arrow: 99, rect: -4 },
      text: { fontSize: 9999, fontId: 'comic-sans' },
      counter: { fontSize: Number.NaN },
    });
    expect(parsed.color).toBe(PALETTE[0]);
    expect(parsed.strokeWidthIdx.arrow).toBe(2);
    expect(parsed.strokeWidthIdx.rect).toBe(0);
    expect(parsed.text.fontSize).toBe(160);
    expect(parsed.text.fontId).toBe('system');
    expect(parsed.counter.fontSize).toBe(DEFAULT_COUNTER_SIZE);
  });

  it('序列化后可再次解析', () => {
    const settings = defaultToolSettings();
    settings.text.fontSize = 64;
    expect(parseToolSettings(serializeToolSettings(settings))).toEqual(settings);
  });

  it('默认字号是可用值', () => {
    expect(defaultToolSettings().text.fontSize).toBe(DEFAULT_TEXT_SIZE);
  });
});
