import { expect, test } from './harness';
import {
  canvasDrag,
  canvasSize,
  editorDoc,
  editorHook,
  editorWithRegionCapture,
} from './harness';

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

test('模糊/像素化:强度按工具记忆', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);

  await editor.click('#tb-blur');
  await editor.locator('#opt-effect-strength').evaluate((input: HTMLInputElement) => {
    input.value = '3';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await canvasDrag(editor, 0.2, 0.2, 0.5, 0.45);
  expect((await editorDoc(editor)).shapes.at(-1)?.strength).toBe(3);

  // 像素化有自己的一档,不继承模糊的设置
  await editor.click('#tb-pixelate');
  await expect(editor.locator('#opt-effect-strength')).toHaveValue('1');
  await editor.locator('#opt-effect-strength').evaluate((input: HTMLInputElement) => {
    input.value = '2';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await canvasDrag(editor, 0.55, 0.55, 0.8, 0.8);

  const shapes = (await editorDoc(editor)).shapes;
  expect(shapes.at(-2)?.strength).toBe(3);
  expect(shapes.at(-1)?.strength).toBe(2);
});

test('聚光灯:强度/描边/羽化/混合可调并持久化', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);

  await editor.click('#tb-spotlight');
  const setRange = (id: string, value: string) =>
    editor.locator(id).evaluate(
      (input: HTMLInputElement, next) => {
        input.value = next;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      },
      value,
    );
  await setRange('#opt-spot-dim', '40');
  await setRange('#opt-spot-stroke', '2');
  await setRange('#opt-spot-feather', '8');
  await editor.selectOption('#opt-spot-blend', 'multiply');

  await canvasDrag(editor, 0.25, 0.25, 0.6, 0.6);
  const spot = (await editorDoc(editor)).shapes.at(-1)!;
  expect(spot.kind).toBe('spotlight');
  expect(spot.dim).toBeCloseTo(0.4);
  expect(spot.strokeWidth).toBe(2);
  expect(spot.feather).toBe(8);
  expect(spot.blend).toBe('multiply');

  await editor.reload();
  await editor.waitForFunction(
    () => Boolean((window as unknown as { __snapmateEditor?: unknown }).__snapmateEditor),
  );
  const settings = await editorHook(editor, 'settings');
  expect(settings.spotlight).toEqual({
    dim: 0.4,
    strokeWidth: 2,
    feather: 8,
    blend: 'multiply',
  });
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
