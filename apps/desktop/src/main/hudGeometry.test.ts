import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  HUD_EXIT_MS,
  PANEL_GAP,
  PANEL_PADDING_SIDE,
  TOOLBAR_HEIGHT,
  WINDOW_BOTTOM_INSET,
  WINDOW_SIDE_INSET,
} from './hud';

/**
 * HUD 的几何常量在 main(算窗口 bounds)与渲染层(CSS 画面)各有一份,
 * 没有运行时纠错回路:CSS 改一个 padding,面板就会被窗口裁掉或留死白。
 * 这里直接读 CSS 源码做 parity 校验 —— 改任何一边都会红。
 */
const css = readFileSync(new URL('../renderer/hud/src/style.css', import.meta.url), 'utf8');

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `找不到 CSS 规则 ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('}', start));
}

describe('HUD 几何:main 常量与 style.css 对齐', () => {
  it('.panel 的 inset 与窗口留白一致', () => {
    const panel = block('.panel');
    const expected =
      WINDOW_SIDE_INSET === WINDOW_BOTTOM_INSET
        ? `inset: ${WINDOW_SIDE_INSET}px`
        : `inset: ${WINDOW_SIDE_INSET}px ${WINDOW_SIDE_INSET}px ${WINDOW_BOTTOM_INSET}px`;
    expect(panel).toContain(expected);
  });

  it('.panel 的 padding 与 PANEL_PADDING_SIDE 一致', () => {
    expect(block('.panel')).toContain(`padding: ${PANEL_PADDING_SIDE}px`);
  });

  it('.panel 的缩略图与工具条间距一致', () => {
    expect(block('.panel')).toContain(`gap: ${PANEL_GAP}px`);
  });

  it('.bar 的高度与 TOOLBAR_HEIGHT 一致', () => {
    expect(block('.bar')).toContain(`height: ${TOOLBAR_HEIGHT}px`);
  });

  it('出场动画时长与 HUD_EXIT_MS 一致', () => {
    const duration = /\.hud\.out[^}]*transition-duration:\s*([\d.]+)s/s.exec(css);
    expect(duration).not.toBeNull();
    expect(Math.round(Number(duration![1]) * 1000)).toBe(HUD_EXIT_MS);
  });
});
