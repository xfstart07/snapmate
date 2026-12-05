import { expect, test } from './harness';
import {
  canvasSize,
  editorPage,
  expectClipboardPng,
  hook,
  skipWithoutScreenAccess,
  useEditorDelivery,
  waitForEditorDoc,
} from './harness';

test('区域截图:拖选 → 编辑器打开裁剪结果', async ({ app }) => {
  const editor = await editorPage(app);
  await useEditorDelivery(app);
  await skipWithoutScreenAccess(app);

  await hook(app, 'runRegionCapture');
  const overlay = await app.waitForEvent('window');
  await overlay.waitForSelector('#bg');
  await overlay.mouse.move(120, 90);
  await overlay.mouse.down();
  await overlay.mouse.move(340, 260, { steps: 6 });
  // 拖拽过程中选区框实时可见
  expect(await overlay.isVisible('#sel')).toBe(true);
  await overlay.mouse.up();
  await waitForEditorDoc(editor);

  const dims = await canvasSize(editor);
  expect(dims.w).toBeGreaterThan(0);
  expect(dims.h).toBeGreaterThan(0);

  // 剪贴板只在用户明确复制时才被改写(截图本身不悄悄覆盖剪贴板)
  await editor.keyboard.press('Meta+c');
  await expectClipboardPng(app);
});

test('全屏截图:触发 → 编辑器收到整屏图', async ({ app }) => {
  const editor = await editorPage(app);
  await useEditorDelivery(app);
  await skipWithoutScreenAccess(app);

  await hook(app, 'captureFullscreenToEditor');
  await waitForEditorDoc(editor);

  const dims = await canvasSize(editor);
  expect(dims.w).toBeGreaterThan(100);
  expect(dims.h).toBeGreaterThan(100);
});

test('区域截图:Esc 取消 → 编辑器不收到新图', async ({ app }) => {
  const editor = await editorPage(app);
  await useEditorDelivery(app);
  await skipWithoutScreenAccess(app);

  await hook(app, 'runRegionCapture');
  const overlay = await app.waitForEvent('window');
  await overlay.waitForSelector('#bg');

  // Escape → cancel → overlay 同步销毁;按键通道断开属预期,断言看窗口与编辑器状态
  await overlay.keyboard.press('Escape').catch(() => {});

  await expect.poll(() => hook(app, 'mainWindowCount'), { timeout: 5000 }).toBe(1);
  const stillHidden = await editor.evaluate(
    () => (document.querySelector('#stage') as HTMLElement).hidden,
  );
  expect(stillHidden).toBe(true);
});
