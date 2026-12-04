import { expect, test } from './harness';
import { canvasDrag, canvasSize, editorDoc, editorWithRegionCapture } from './harness';

test('修饰:模糊 / 像素化 / 聚光灯落进文档模型', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);

  for (const [btn, kind] of [
    ['tb-blur', 'blur'],
    ['tb-pixelate', 'pixelate'],
    ['tb-spotlight', 'spotlight'],
  ] as const) {
    await editor.click(`#${btn}`);
    await canvasDrag(editor, 0.2, 0.2, 0.5, 0.45);
    expect((await editorDoc(editor)).shapes.at(-1)?.kind, kind).toBe(kind);
  }
});

test('背景:选预设 → 文档带衬底,画布按留白扩大;可撤销', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);

  const before = (await canvasSize(editor)).w;

  await editor.click('#tb-bg');
  await editor.waitForSelector('#bg-aurora');
  await editor.click('#bg-aurora');

  const bg = (await editorDoc(editor)).background;
  expect(bg?.colors).toEqual(['#4d9fff', '#bf5af2']);
  expect(bg!.padding).toBeGreaterThan(0);

  // 画布扩大(rAF 后)
  await editor.waitForFunction(
    (w) => (document.querySelector('#canvas') as HTMLCanvasElement).width > w,
    before,
    { timeout: 5000 },
  );

  // 撤销 → 背景移除,画布复原
  await editor.click('#tb-undo');
  expect((await editorDoc(editor)).background).toBeNull();
  await editor.waitForFunction(
    (w) => (document.querySelector('#canvas') as HTMLCanvasElement).width === w,
    before,
    { timeout: 5000 },
  );
});
