import { mkdir, writeFile } from 'node:fs/promises';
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

  // 设置窗口的四类面板:不依赖屏幕权限,锁屏时也能留档
  await hook(app, 'openSettings');
  const settings = await pageWithUrl(app, '/renderer/settings/');
  await settings.waitForSelector('.tab');
  await shot(settings, 'settings-capture');
  for (const tab of ['recording', 'hotkeys', 'permissions'] as const) {
    await settings.click(`.tab[data-tab="${tab}"]`);
    // 侧栏选中态有 120ms 颜色过渡,等它落定再截图
    await settings.waitForTimeout(200);
    await shot(settings, `settings-${tab}`);
  }
  await settings.evaluate(() => window.close());

  await hook(app, 'openOnboarding');
  const onboarding = await pageWithUrl(app, '/renderer/onboarding/');
  await onboarding.waitForSelector('[data-permission]');
  await shot(onboarding, 'onboarding');
  await onboarding.evaluate(() => window.close());

  await skipWithoutScreenAccess(app);

  await editorWithRegionCapture(app);

  await editor.click('#tb-bg');
  await editor.click('#bg-tab-wallpaper');
  await editor.click('#bg-aurora');
  await shot(editor, 'background');

  // M-91:六张背景样张(渐变/壁纸/模糊/纯色),本地留存做视觉对照
  const sampleDir = join(out, 'bg-samples');
  await mkdir(sampleDir, { recursive: true });
  const samples: Array<[string, string, string]> = [
    ['gradient', 'bg-g-4', '01-blue-purple.png'],
    ['gradient', 'bg-g-13', '02-warm-orange.png'],
    ['wallpaper', 'bg-aurora', '03-aurora.png'],
    ['wallpaper', 'bg-candy', '04-candy.png'],
    ['blur', 'bg-bl-2', '05-blur-standard.png'],
    ['solid', 'bg-s-2', '06-solid-ink.png'],
  ];
  for (const [tab, id, file] of samples) {
    await editor.click(`#bg-tab-${tab}`);
    await editor.waitForSelector(`#${id}`);
    await editor.click(`#${id}`);
    const png = await editor.evaluate(() =>
      (
        window as unknown as { __snapmateEditor: { renderPngBase64(): Promise<string> } }
      ).__snapmateEditor.renderPngBase64(),
    );
    await writeFile(join(sampleDir, file), Buffer.from(png, 'base64'));
  }
  // 样张拍完后恢复原图,后续截图不被背景干扰
  await editor.click('#bg-reset');
  await editor.keyboard.press('Escape');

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
  // 贴图的工具坞只在悬停时出现:先悬停再截,审计看到的才是真实交互态
  const pinBox = await pin.locator('#img').boundingBox();
  if (pinBox) await pin.mouse.move(pinBox.x + pinBox.width / 2, pinBox.y + pinBox.height / 2);
  await pin.waitForTimeout(250);
  await shot(pin, 'pin');

  expect(true).toBe(true);
});
