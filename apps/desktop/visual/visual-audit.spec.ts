import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  canvasDrag,
  editorPage,
  editorHook,
  editorWithRegionCapture,
  expect,
  hook,
  pageWithUrl,
  skipWithoutScreenAccess,
  test,
  type Page,
} from '../e2e/harness';

/**
 * 视觉审计截图:九个界面各留一张,产物在 docs/visual-audit/<日期>/(本地忽略)。
 * 与常规 e2e 分开跑:`pnpm --filter snapmate-desktop visual:audit`,避免每次全量。
 */
test('视觉审计:九个界面', async ({ app }) => {
  const out = join(__dirname, '../../../docs/visual-audit', new Date().toISOString().slice(0, 10));
  await mkdir(out, { recursive: true });
  const shot = (page: Page, name: string) => page.screenshot({ path: join(out, `${name}.png`) });

  const editor = await editorPage(app);
  await shot(editor, 'capture-center');

  await skipWithoutScreenAccess(app);
  await editorWithRegionCapture(app);

  await editor.click('#tb-rect');
  await canvasDrag(editor, 0.2, 0.25, 0.55, 0.55);
  await shot(editor, 'editor');

  // 选择工具属性条:选中对象后的层级 + 颜色/线宽
  await editor.keyboard.press('v');
  await canvasDrag(editor, 0.38, 0.4, 0.38, 0.4);
  await shot(editor, 'editor-selection');

  // 文字属性条:字体/字号/背景/圆角 + 颜色
  await editor.click('#tb-text');
  await canvasDrag(editor, 0.22, 0.72, 0.22, 0.72);
  await editor.keyboard.type('SnapMate');
  await editor.keyboard.press('Enter');
  await editor.keyboard.press('v');
  await canvasDrag(editor, 0.24, 0.74, 0.24, 0.74);
  await shot(editor, 'editor-text-selection');

  await editor.click('#tb-bg');
  await editor.click('#bg-tab-wallpaper');
  await editor.click('#bg-aurora');
  await shot(editor, 'background');
  await editor.keyboard.press('Escape');

  await editor.click('#tb-ocr');
  await editor.waitForSelector('#ocrPanel:not([hidden])');
  // 视觉审计不判断识别结果,只等它离开 busy(Ocr 行为由 ocr.spec 覆盖)
  for (let i = 0; i < 15; i += 1) {
    const state = await editorHook(editor, 'ocrState');
    if (state !== 'busy') break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  await shot(editor, 'ocr');
  await editor.click('#ocr-close');

  // HUD:切到速览模式再截一张
  await hook(app, 'setSettings', { afterCapture: 'hud' });
  await hook(app, 'runRegionCapture');
  const overlay = await app.waitForEvent('window');
  await overlay.waitForSelector('#bg');
  await overlay.mouse.move(80, 60);
  await overlay.mouse.down();
  await overlay.mouse.move(560, 420, { steps: 6 });
  await overlay.mouse.up();
  await expect.poll(() => hook(app, 'hudVisible'), { timeout: 12000 }).toBe(true);
  const hud = await pageWithUrl(app, '/renderer/hud/', 12000);
  await hud.waitForSelector('[data-action="copy"]');
  await shot(hud, 'hud');

  await hook(app, 'openHistory');
  const history = await pageWithUrl(app, '/renderer/history/');
  await history.waitForSelector('#grid .card');
  await shot(history, 'history');

  await hook(app, 'pinLastCapture');
  const pin = await pageWithUrl(app, '/renderer/pin/');
  await pin.waitForLoadState('domcontentloaded');
  await shot(pin, 'pin');

  expect(true).toBe(true);
});
