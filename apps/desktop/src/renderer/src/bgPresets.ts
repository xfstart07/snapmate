/** 背景预设库:渐变/壁纸/模糊/纯色四组网格,以及「最近 / 保存」的本地记录。 */

import { WALLPAPERS, type BgStyle } from '@snapmate/annotator';

export type BgKind = 'gradient' | 'wallpaper' | 'blur' | 'solid';

export interface BgPreset {
  id: string;
  label: string;
  kind: BgKind;
  colors: [string, string] | null;
  wallpaper?: string;
  /** 模糊强度 1~4,仅 kind === 'blur' */
  blur?: number;
}

/** 最近/保存里记录的是「外观 + 参数」快照,一键复用整张成品风格 */
export interface BgRecipe {
  label: string;
  kind: BgKind;
  colors: [string, string] | null;
  wallpaper?: string;
  blur?: number;
  padding: number;
  radius: number;
  outerRadius: number;
  shadow: boolean;
}

export interface BgLibrary {
  recent: BgRecipe[];
  saved: BgRecipe[];
  autoFrame: boolean;
  autoBalance: boolean;
  last: BgRecipe | null;
}

const FAMILIES = ['蓝紫', '青绿', '暖橙', '玫红', '中性'] as const;
const GRADIENT_PAIRS: Array<[string, string]> = [
  ['#dbeafe', '#93c5fd'],
  ['#bfdbfe', '#60a5fa'],
  ['#93c5fd', '#4d9fff'],
  ['#6366f1', '#a855f7'],
  ['#4d9fff', '#bf5af2'],
  ['#d1fae5', '#6ee7b7'],
  ['#a7f3d0', '#34d399'],
  ['#5eead4', '#14b8a6'],
  ['#67e8f9', '#0891b2'],
  ['#34d399', '#0f766e'],
  ['#ffedd5', '#fdba74'],
  ['#fed7aa', '#fb923c'],
  ['#fdba74', '#f97316'],
  ['#ff9f0a', '#ff453a'],
  ['#fbbf24', '#ef4444'],
  ['#fce7f3', '#f9a8d4'],
  ['#fbcfe8', '#f472b6'],
  ['#f9a8d4', '#ec4899'],
  ['#f472b6', '#db2777'],
  ['#fb7185', '#be123c'],
  ['#f8fafc', '#e2e8f0'],
  ['#f5f5f7', '#d8dde5'],
  ['#e5e7eb', '#9ca3af'],
  ['#6b7280', '#1f2937'],
  ['#1d1d24', '#3a3a4a'],
];

const GRADIENT_PRESETS: BgPreset[] = GRADIENT_PAIRS.map((colors, i) => ({
  id: `g-${i}`,
  label: `${FAMILIES[Math.floor(i / 5)]} ${(i % 5) + 1}`,
  kind: 'gradient',
  colors,
}));

const WALLPAPER_PRESETS: BgPreset[] = Object.entries(WALLPAPERS).map(([id, def]) => ({
  id,
  label: def.label,
  kind: 'wallpaper',
  colors: null,
  wallpaper: id,
}));

const BLUR_PRESETS: BgPreset[] = [
  { id: 'bl-1', label: '轻柔模糊', kind: 'blur', colors: null, blur: 1 },
  { id: 'bl-2', label: '标准模糊', kind: 'blur', colors: null, blur: 2 },
  { id: 'bl-3', label: '强模糊', kind: 'blur', colors: null, blur: 3 },
  { id: 'bl-4', label: '极致模糊', kind: 'blur', colors: null, blur: 4 },
];

const SOLID_COLORS: Array<[string, string]> = [
  ['#f5f5f7', '纯白'],
  ['#ffffff', '亮白'],
  ['#101014', '墨黑'],
  ['#1d1d24', '石墨'],
  ['#e2e8f0', '雾灰'],
  ['#f5efe6', '米色'],
  ['#e0f2fe', '天蓝'],
  ['#e6f7ee', '薄荷'],
  ['#fdeef3', '樱粉'],
];

const SOLID_PRESETS: BgPreset[] = SOLID_COLORS.map(([color, label], i) => ({
  id: `s-${i}`,
  label,
  kind: 'solid',
  colors: [color, color],
}));

export const BG_PRESETS: Record<BgKind, BgPreset[]> = {
  gradient: GRADIENT_PRESETS,
  wallpaper: WALLPAPER_PRESETS,
  blur: BLUR_PRESETS,
  solid: SOLID_PRESETS,
};

export const BG_LIBRARY_KEY = 'snapmate.editor.bg.v1';
export const MAX_RECENT = 6;
export const MAX_SAVED = 8;

export function emptyBgLibrary(): BgLibrary {
  return { recent: [], saved: [], autoFrame: false, autoBalance: false, last: null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function intIn(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function sanitizeRecipe(raw: unknown): BgRecipe | null {
  if (!isRecord(raw)) return null;
  const colors =
    Array.isArray(raw.colors) &&
    raw.colors.length === 2 &&
    raw.colors.every((c) => typeof c === 'string')
      ? ([raw.colors[0], raw.colors[1]] as [string, string])
      : null;
  const wallpaper =
    typeof raw.wallpaper === 'string' && raw.wallpaper in WALLPAPERS
      ? raw.wallpaper
      : undefined;
  const blur =
    typeof raw.blur === 'number' && Number.isFinite(raw.blur) && raw.blur > 0
      ? intIn(raw.blur, 1, 4, 1)
      : undefined;
  if (!colors && !wallpaper && !blur) return null;
  const kind =
    raw.kind === 'wallpaper' || raw.kind === 'solid' || raw.kind === 'blur'
      ? raw.kind
      : blur
        ? 'blur'
        : 'gradient';
  return {
    label: typeof raw.label === 'string' ? raw.label.slice(0, 24) : '背景',
    kind,
    colors,
    wallpaper,
    blur,
    padding: intIn(raw.padding, 0, 200, 48),
    radius: intIn(raw.radius, 0, 80, 12),
    outerRadius: intIn(raw.outerRadius, 0, 120, 22),
    shadow: raw.shadow !== false,
  };
}

function sanitizeRecipes(raw: unknown, max: number): BgRecipe[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(sanitizeRecipe)
    .filter((r): r is BgRecipe => r !== null)
    .slice(0, max);
}

export function parseBgLibrary(json: string | null): BgLibrary {
  if (!json) return emptyBgLibrary();
  try {
    const raw: unknown = JSON.parse(json);
    if (!isRecord(raw)) return emptyBgLibrary();
    return {
      recent: sanitizeRecipes(raw.recent, MAX_RECENT),
      saved: sanitizeRecipes(raw.saved, MAX_SAVED),
      autoFrame: raw.autoFrame === true,
      autoBalance: raw.autoBalance === true,
      last: sanitizeRecipe(raw.last),
    };
  } catch {
    return emptyBgLibrary();
  }
}

export function serializeBgLibrary(library: BgLibrary): string {
  return JSON.stringify(library);
}

export function styleOf(recipe: BgRecipe): BgStyle {
  return {
    colors: recipe.colors,
    wallpaper: recipe.wallpaper,
    blur: recipe.blur,
    padding: recipe.padding,
    radius: recipe.radius,
    outerRadius: recipe.outerRadius,
    shadow: recipe.shadow,
  };
}

export function recipeOf(style: BgStyle, label: string, kind: BgKind): BgRecipe {
  return {
    label,
    kind,
    colors: style.colors,
    wallpaper: style.wallpaper,
    blur: style.blur,
    padding: style.padding,
    radius: style.radius,
    outerRadius: style.outerRadius ?? Math.max(16, style.radius + 10),
    shadow: style.shadow,
  };
}

/** 同一外观(底色/壁纸/模糊档位)视为同一条记录,参数以最新一次为准 */
export function sameLook(a: BgRecipe, b: BgRecipe): boolean {
  if (a.blur || b.blur) return a.blur === b.blur;
  if (a.wallpaper || b.wallpaper) return a.wallpaper === b.wallpaper;
  return !!a.colors && !!b.colors && a.colors[0] === b.colors[0] && a.colors[1] === b.colors[1];
}

export function kindOfStyle(style: BgStyle): BgKind {
  if (style.blur) return 'blur';
  if (style.wallpaper) return 'wallpaper';
  return style.colors && style.colors[0] === style.colors[1] ? 'solid' : 'gradient';
}
