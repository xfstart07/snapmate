/** 编辑器工具默认值:颜色、各形状工具的线宽槽位、文字/计数器字号与字体。 */

import type { SpotlightBlend } from '@snapmate/annotator';

export const PALETTE = [
  '#ff453a',
  '#ff9f0a',
  '#ffd60a',
  '#32d74b',
  '#64d2ff',
  '#bf5af2',
  '#ffffff',
] as const;

export type ShapeTool = 'arrow' | 'rect' | 'ellipse' | 'line' | 'pencil' | 'highlighter';
export const SHAPE_TOOLS: readonly ShapeTool[] = [
  'arrow',
  'rect',
  'ellipse',
  'line',
  'pencil',
  'highlighter',
];

export const FONT_CHOICES = [
  { id: 'system', label: '系统默认', stack: '-apple-system, BlinkMacSystemFont, sans-serif' },
  { id: 'pingfang', label: '苹方', stack: '"PingFang SC", sans-serif' },
  { id: 'songti', label: '宋体', stack: '"Songti SC", serif' },
  { id: 'kaiti', label: '楷体', stack: '"Kaiti SC", serif' },
  { id: 'menlo', label: 'Menlo', stack: 'Menlo, monospace' },
] as const;
export type FontId = (typeof FONT_CHOICES)[number]['id'];

export function fontStack(id: FontId): string {
  return FONT_CHOICES.find((f) => f.id === id)?.stack ?? FONT_CHOICES[0].stack;
}

/** 文字背景:只给中性底色,避免和文字颜色互相吃掉 */
export const TEXT_BACKGROUNDS = [
  { id: 'none', label: '无背景', color: null },
  { id: 'white', label: '白底', color: '#ffffff' },
  { id: 'dark', label: '黑底', color: '#1b1b1f' },
  { id: 'yellow', label: '黄底', color: '#ffd60a' },
] as const;
export type TextBackgroundId = (typeof TEXT_BACKGROUNDS)[number]['id'];
export type LensShape = 'circle' | 'square';

export const STROKE_WIDTH_COUNT = 3;
export const DEFAULT_TEXT_SIZE = 32;
export const DEFAULT_COUNTER_SIZE = 24;
export const DEFAULT_TEXT_RADIUS = 8;
export const MIN_FONT_SIZE = 10;
export const MAX_FONT_SIZE = 160;
export const MAX_TEXT_RADIUS = 32;
export const MIN_MAG_ZOOM = 1;
export const MAX_MAG_ZOOM = 4;
export const DEFAULT_MAG_ZOOM = 2;
export const DEFAULT_MAG_STROKE = 3;
export const MAX_MAG_STROKE = 12;

export const SPOTLIGHT_BLENDS: readonly SpotlightBlend[] = [
  'normal',
  'multiply',
  'soft-light',
  'screen',
];
export const DEFAULT_SPOTLIGHT_DIM = 0.6;
export const MIN_SPOTLIGHT_DIM = 0.2;
export const MAX_SPOTLIGHT_DIM = 0.9;
export const MAX_SPOTLIGHT_FEATHER = 60;
export const MAX_SPOTLIGHT_STROKE = 12;
export const MIN_EFFECT_STRENGTH = 1;
export const MAX_EFFECT_STRENGTH = 4;

export interface ToolSettings {
  /** 全工具共享上一次颜色(与视频里「同步属性」一致) */
  color: string;
  /** 每个形状工具记住自己的线宽槽位(工具槽位记忆) */
  strokeWidthIdx: Record<ShapeTool, number>;
  text: {
    fontSize: number;
    fontId: FontId;
    backgroundColor: string | null;
    cornerRadius: number;
  };
  counter: { fontSize: number };
  magnifier: { zoom: number; lensShape: LensShape; strokeWidth: number };
  spotlight: { dim: number; feather: number; strokeWidth: number; blend: SpotlightBlend };
  /** 模糊/像素化的强度倍数,按工具分别记忆 */
  effects: { blur: number; pixelate: number };
}

export function defaultToolSettings(): ToolSettings {
  return {
    color: PALETTE[0],
    strokeWidthIdx: { arrow: 1, rect: 1, ellipse: 1, line: 1, pencil: 1, highlighter: 1 },
    text: {
      fontSize: DEFAULT_TEXT_SIZE,
      fontId: 'system',
      backgroundColor: null,
      cornerRadius: DEFAULT_TEXT_RADIUS,
    },
    counter: { fontSize: DEFAULT_COUNTER_SIZE },
    magnifier: {
      zoom: DEFAULT_MAG_ZOOM,
      lensShape: 'circle',
      strokeWidth: DEFAULT_MAG_STROKE,
    },
    spotlight: {
      dim: DEFAULT_SPOTLIGHT_DIM,
      feather: 0,
      strokeWidth: 0,
      blend: 'normal',
    },
    effects: { blur: 1, pixelate: 1 },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function intIn(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function numIn(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/** 磁盘/ localStorage 里的值不可信:逐字段校验,坏字段回默认,不整体丢弃。 */
export function sanitizeToolSettings(raw: unknown): ToolSettings {
  const d = defaultToolSettings();
  if (!isRecord(raw)) return d;

  const color =
    typeof raw.color === 'string' && (PALETTE as readonly string[]).includes(raw.color)
      ? raw.color
      : d.color;

  const widths = isRecord(raw.strokeWidthIdx) ? raw.strokeWidthIdx : {};
  const strokeWidthIdx = { ...d.strokeWidthIdx };
  for (const t of SHAPE_TOOLS) {
    strokeWidthIdx[t] = intIn(widths[t], 0, STROKE_WIDTH_COUNT - 1, d.strokeWidthIdx[t]);
  }

  const text = isRecord(raw.text) ? raw.text : {};
  const fontId =
    typeof text.fontId === 'string' && FONT_CHOICES.some((f) => f.id === text.fontId)
      ? (text.fontId as FontId)
      : d.text.fontId;
  const background =
    typeof text.backgroundColor === 'string' &&
    TEXT_BACKGROUNDS.some((item) => item.color === text.backgroundColor)
      ? text.backgroundColor
      : d.text.backgroundColor;

  const counter = isRecord(raw.counter) ? raw.counter : {};
  const magnifier = isRecord(raw.magnifier) ? raw.magnifier : {};
  const spotlight = isRecord(raw.spotlight) ? raw.spotlight : {};
  const effects = isRecord(raw.effects) ? raw.effects : {};
  const blend =
    typeof spotlight.blend === 'string' &&
    (SPOTLIGHT_BLENDS as readonly string[]).includes(spotlight.blend)
      ? (spotlight.blend as SpotlightBlend)
      : d.spotlight.blend;

  return {
    color,
    strokeWidthIdx,
    text: {
      fontSize: intIn(text.fontSize, MIN_FONT_SIZE, MAX_FONT_SIZE, d.text.fontSize),
      fontId,
      backgroundColor: background,
      cornerRadius: intIn(text.cornerRadius, 0, MAX_TEXT_RADIUS, d.text.cornerRadius),
    },
    counter: {
      fontSize: intIn(counter.fontSize, MIN_FONT_SIZE, MAX_FONT_SIZE, d.counter.fontSize),
    },
    magnifier: {
      zoom: intIn(magnifier.zoom, MIN_MAG_ZOOM, MAX_MAG_ZOOM, d.magnifier.zoom),
      lensShape: magnifier.lensShape === 'square' ? 'square' : d.magnifier.lensShape,
      strokeWidth: intIn(magnifier.strokeWidth, 1, MAX_MAG_STROKE, d.magnifier.strokeWidth),
    },
    spotlight: {
      dim: numIn(spotlight.dim, MIN_SPOTLIGHT_DIM, MAX_SPOTLIGHT_DIM, d.spotlight.dim),
      feather: intIn(spotlight.feather, 0, MAX_SPOTLIGHT_FEATHER, d.spotlight.feather),
      strokeWidth: intIn(spotlight.strokeWidth, 0, MAX_SPOTLIGHT_STROKE, d.spotlight.strokeWidth),
      blend,
    },
    effects: {
      blur: intIn(effects.blur, MIN_EFFECT_STRENGTH, MAX_EFFECT_STRENGTH, d.effects.blur),
      pixelate: intIn(
        effects.pixelate,
        MIN_EFFECT_STRENGTH,
        MAX_EFFECT_STRENGTH,
        d.effects.pixelate,
      ),
    },
  };
}

export const TOOL_SETTINGS_KEY = 'snapmate.editor.tools.v1';

export function parseToolSettings(json: string | null): ToolSettings {
  if (!json) return defaultToolSettings();
  try {
    return sanitizeToolSettings(JSON.parse(json));
  } catch {
    return defaultToolSettings();
  }
}

export function serializeToolSettings(settings: ToolSettings): string {
  return JSON.stringify(settings);
}
