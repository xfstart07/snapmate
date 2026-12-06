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
      text: {
        fontSize: 48,
        fontId: 'pingfang',
        backgroundColor: '#1b1b1f',
        cornerRadius: 12,
      },
      counter: { fontSize: 20 },
      magnifier: { zoom: 3, lensShape: 'square', strokeWidth: 6 },
      spotlight: { dim: 0.45, feather: 14, strokeWidth: 2, blend: 'multiply' },
      effects: { blur: 3, pixelate: 2 },
    };
    const parsed = parseToolSettings(JSON.stringify(raw));
    expect(parsed.color).toBe('#32d74b');
    expect(parsed.strokeWidthIdx.arrow).toBe(2);
    expect(parsed.strokeWidthIdx.rect).toBe(0);
    expect(parsed.strokeWidthIdx.ellipse).toBe(1);
    expect(parsed.text).toEqual({
      fontSize: 48,
      fontId: 'pingfang',
      backgroundColor: '#1b1b1f',
      cornerRadius: 12,
    });
    expect(parsed.counter.fontSize).toBe(20);
    expect(parsed.magnifier).toEqual({ zoom: 3, lensShape: 'square', strokeWidth: 6 });
    expect(parsed.spotlight).toEqual({
      dim: 0.45,
      feather: 14,
      strokeWidth: 2,
      blend: 'multiply',
    });
    expect(parsed.effects).toEqual({ blur: 3, pixelate: 2 });
  });

  it('非法颜色/字体/背景回默认,字号与圆角钳制到范围', () => {
    const parsed = sanitizeToolSettings({
      color: '#123456',
      strokeWidthIdx: { arrow: 99, rect: -4 },
      text: {
        fontSize: 9999,
        fontId: 'comic-sans',
        backgroundColor: '#123456',
        cornerRadius: 999,
      },
      counter: { fontSize: Number.NaN },
      magnifier: { zoom: 99, lensShape: 'oval', strokeWidth: 0 },
      spotlight: { dim: 5, feather: 999, strokeWidth: -1, blend: 'xor' },
      effects: { blur: 0, pixelate: 99 },
    });
    expect(parsed.color).toBe(PALETTE[0]);
    expect(parsed.strokeWidthIdx.arrow).toBe(2);
    expect(parsed.strokeWidthIdx.rect).toBe(0);
    expect(parsed.text.fontSize).toBe(160);
    expect(parsed.text.fontId).toBe('system');
    expect(parsed.text.backgroundColor).toBeNull();
    expect(parsed.text.cornerRadius).toBe(32);
    expect(parsed.counter.fontSize).toBe(DEFAULT_COUNTER_SIZE);
    expect(parsed.magnifier).toEqual({ zoom: 4, lensShape: 'circle', strokeWidth: 1 });
    expect(parsed.spotlight).toEqual({
      dim: 0.9,
      feather: 60,
      strokeWidth: 0,
      blend: 'normal',
    });
    expect(parsed.effects).toEqual({ blur: 1, pixelate: 4 });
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
