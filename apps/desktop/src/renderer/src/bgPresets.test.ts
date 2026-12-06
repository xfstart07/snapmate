import { describe, expect, it } from 'vitest';
import {
  MAX_RECENT,
  MAX_SAVED,
  emptyBgLibrary,
  kindOfStyle,
  parseBgLibrary,
  recipeOf,
  sameLook,
  serializeBgLibrary,
  styleOf,
  type BgRecipe,
} from './bgPresets';

const recipe: BgRecipe = {
  label: '极光',
  kind: 'wallpaper',
  colors: null,
  wallpaper: 'aurora',
  padding: 48,
  radius: 12,
  outerRadius: 22,
  shadow: true,
};

describe('bgPresets', () => {
  it('空值与坏 JSON 回空库', () => {
    expect(parseBgLibrary(null)).toEqual(emptyBgLibrary());
    expect(parseBgLibrary('{oops')).toEqual(emptyBgLibrary());
    expect(parseBgLibrary('[]')).toEqual(emptyBgLibrary());
  });

  it('记录可序列化后再次解析', () => {
    const library = {
      recent: [recipe],
      saved: [{ ...recipe, label: '我的背景' }],
      autoFrame: true,
      autoBalance: true,
      last: recipe,
    };
    expect(parseBgLibrary(serializeBgLibrary(library))).toEqual(library);
  });

  it('坏记录被丢弃,数值钳制,未知壁纸忽略', () => {
    const parsed = parseBgLibrary(
      JSON.stringify({
        recent: [
          { colors: null },
          { colors: ['#fff', '#000'], wallpaper: 'not-a-wallpaper' },
          { colors: ['#fff', '#000'], padding: 9999, radius: -5, outerRadius: 999, shadow: false },
        ],
        saved: [{ wallpaper: 'dusk', colors: null }, { colors: 'nope' }],
        autoFrame: 'yes',
      }),
    );
    expect(parsed.recent).toHaveLength(2);
    expect(parsed.recent[0].colors).toEqual(['#fff', '#000']);
    expect(parsed.recent[0].wallpaper).toBeUndefined();
    expect(parsed.recent[1]).toMatchObject({
      padding: 200,
      radius: 0,
      outerRadius: 120,
      shadow: false,
      kind: 'gradient',
    });
    expect(parsed.saved).toHaveLength(1);
    expect(parsed.saved[0].wallpaper).toBe('dusk');
    expect(parsed.autoFrame).toBe(false);
    expect(parsed.last).toBeNull();
  });

  it('最近/保存条数有上限', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({
      ...recipe,
      label: `r${i}`,
      colors: ['#ffffff', '#000000'],
      wallpaper: undefined,
    }));
    const parsed = parseBgLibrary(JSON.stringify({ recent: many, saved: many }));
    expect(parsed.recent).toHaveLength(MAX_RECENT);
    expect(parsed.saved).toHaveLength(MAX_SAVED);
  });

  it('styleOf/recipeOf 往返保留外观与参数', () => {
    const round = recipeOf(styleOf(recipe), recipe.label, recipe.kind);
    expect(round).toEqual(recipe);
    expect(kindOfStyle(styleOf(recipe))).toBe('wallpaper');
    expect(kindOfStyle({ ...styleOf(recipe), wallpaper: undefined })).toBe('gradient');
  });

  it('模糊背景:记录可往返,档位钳制在 1~4', () => {
    const blurRecipe = {
      ...recipe,
      kind: 'blur' as const,
      colors: null,
      wallpaper: undefined,
      blur: 3,
    };
    expect(recipeOf(styleOf(blurRecipe), blurRecipe.label, 'blur')).toEqual(blurRecipe);
    expect(kindOfStyle(styleOf(blurRecipe))).toBe('blur');

    const parsed = parseBgLibrary(
      JSON.stringify({ saved: [{ blur: 9 }, { blur: 0 }] }),
    );
    expect(parsed.saved).toHaveLength(1);
    expect(parsed.saved[0].blur).toBe(4);
    expect(parsed.saved[0].kind).toBe('blur');
  });

  it('sameLook 只比较外观,参数变化仍算同一条', () => {
    expect(sameLook(recipe, { ...recipe, padding: 90 })).toBe(true);
    expect(
      sameLook(recipe, { ...recipe, wallpaper: 'dusk' }),
    ).toBe(false);
    expect(
      sameLook(
        { ...recipe, wallpaper: undefined, colors: ['#fff', '#fff'] },
        { ...recipe, wallpaper: undefined, colors: ['#fff', '#fff'], radius: 30 },
      ),
    ).toBe(true);
    const blur2 = { ...recipe, kind: 'blur' as const, colors: null, wallpaper: undefined, blur: 2 };
    expect(sameLook(blur2, { ...blur2, padding: 90 })).toBe(true);
    expect(sameLook(blur2, { ...blur2, blur: 3 })).toBe(false);
  });
});
