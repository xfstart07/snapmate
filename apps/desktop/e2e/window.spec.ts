import { expect, test } from './harness';
import {
  canvasSize,
  editorPage,
  hook,
  pageWithUrl,
  skipWithoutScreenAccess,
  useEditorDelivery,
  waitForEditorDoc,
} from './harness';

async function openPicker(app: Awaited<typeof app>) {
  const editor = await editorPage(app);
  await useEditorDelivery(app);
  await skipWithoutScreenAccess(app);
  await hook(app, 'runWindowCapture');
  const picker = await pageWithUrl(app, '/renderer/picker/');
  return { editor, picker };
}

test('窗口截图:picker 选择 → 编辑器收到窗口内容', async ({ app }) => {
  const { editor, picker } = await openPicker(app);

  await picker.waitForSelector('.card');
  expect(await picker.locator('.card').count()).toBeGreaterThan(0);

  await picker.locator('.card').first().click();
  // 大尺寸窗口内容解码需要时间,等文档模型真正就绪
  await waitForEditorDoc(editor);

  const dims = await canvasSize(editor);
  expect(dims.w).toBeGreaterThan(0);
  expect(dims.h).toBeGreaterThan(0);
});

test('窗口截图:Esc 取消 → 编辑器不收到新图', async ({ app }) => {
  const { editor, picker } = await openPicker(app);

  await picker.waitForSelector('.card');
  // Esc → picker 销毁,按键通道断开属预期;断言看窗口与编辑器状态
  await picker.keyboard.press('Escape').catch(() => {});

  await expect.poll(() => hook(app, 'mainWindowCount'), { timeout: 5000 }).toBe(1);
  const stillHidden = await editor.evaluate(
    () => (document.querySelector('#stage') as HTMLElement).hidden,
  );
  expect(stillHidden).toBe(true);
});
