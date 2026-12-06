import { expect, test } from './harness';
import {
  canvasDrag,
  canvasSize,
  dragRegion,
  editorDoc,
  editorHook,
  editorPage,
  editorWithRegionCapture,
  expectClipboardPng,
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
  await editor.click('#bg-tab-wallpaper');
  await editor.waitForSelector('#bg-aurora');
  await editor.click('#bg-aurora');

  const bg = (await editorDoc(editor)).background;
  expect(bg?.wallpaper).toBe('aurora');
  expect(bg?.colors).toBeNull();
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

test('背景:模糊预设 → 文档记录档位,导出可撤销', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);
  const before = (await canvasSize(editor)).w;

  await editor.click('#tb-bg');
  await editor.click('#bg-tab-blur');
  await expect(editor.locator('#bg-bl-2')).toBeVisible();
  // 图块用当前截图做样张(不是纯色占位)
  await expect(editor.locator('#bg-bl-2 canvas')).toBeVisible();
  await editor.click('#bg-bl-2');

  const bg = (await editorDoc(editor)).background!;
  expect(bg.blur).toBe(2);
  expect(bg.colors).toBeNull();
  expect(bg.wallpaper).toBeUndefined();
  await editor.waitForFunction(
    (w) => (document.querySelector('#canvas') as HTMLCanvasElement).width > w,
    before,
    { timeout: 5000 },
  );

  // 最近记录里留着这条模糊外观,导出走同一条 renderDoc
  await expect(editor.locator('#bg-recent-0')).toBeVisible();
  await editor.keyboard.press('Escape');
  await editorHook(editor, 'copy');
  await expectClipboardPng(app);

  // 撤销 → 背景移除
  await editor.click('#tb-undo');
  expect((await editorDoc(editor)).background).toBeNull();
});

test('背景面板:渐变/参数/保存与最近', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);
  const setRange = (id: string, value: string) =>
    editor.locator(id).evaluate((input: HTMLInputElement, next) => {
      input.value = next;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);

  await editor.click('#tb-bg');
  const before = (await canvasSize(editor)).w;
  await editor.click('#bg-g-3');
  const applied = (await editorDoc(editor)).background!;
  expect(applied.colors).toEqual(['#6366f1', '#a855f7']);
  expect(applied.shadow).toBe(true);

  // 留白计入指针坐标:画布 0.2 处落笔,文档坐标要减掉边距
  await editor.waitForFunction(
    ([base, pad]) =>
      (document.querySelector('#canvas') as HTMLCanvasElement).width === base + pad * 2,
    [before, applied.padding] as [number, number],
  );
  await editor.keyboard.press('Escape');
  const canvas = await canvasSize(editor);
  await canvasDrag(editor, 0.2, 0.2, 0.5, 0.5);
  const marked = (await editorDoc(editor)).shapes.at(-1)!;
  expect(Math.abs(marked.points![0].x - (canvas.w * 0.2 - applied.padding))).toBeLessThan(2);
  expect(Math.abs(marked.points![0].y - (canvas.h * 0.2 - applied.padding))).toBeLessThan(2);

  await editor.click('#tb-bg');

  // 滑杆:边距/圆角/外框圆角各写回文档(每次松手一条命令)
  await setRange('#bg-padding', '72');
  await setRange('#bg-radius', '20');
  await setRange('#bg-outer', '36');
  const tuned = (await editorDoc(editor)).background!;
  expect(tuned.padding).toBe(72);
  expect(tuned.radius).toBe(20);
  expect(tuned.outerRadius).toBe(36);

  // 取消阴影 + 最近记录
  await editor.click('#bg-shadow');
  expect((await editorDoc(editor)).background?.shadow).toBe(false);
  await expect(editor.locator('#bg-recent-0')).toBeVisible();

  // 保存当前背景 → 可删除,再存一次
  await editor.click('#bg-save');
  await expect(editor.locator('#bg-saved-0')).toBeVisible();
  await editor.locator('.bg-saved-item').hover();
  await editor.click('#bg-saved-del-0');
  await expect(editor.locator('#bg-saved-0')).toHaveCount(0);
  await editor.click('#bg-save');
  await expect(editor.locator('#bg-saved-0')).toBeVisible();

  // 原图:移除背景
  await editor.click('#bg-reset');
  expect((await editorDoc(editor)).background).toBeNull();

  // 保存的预设写在本地:重载后仍在
  await editor.reload();
  const stored = await editor.evaluate(() => localStorage.getItem('snapmate.editor.bg.v1'));
  expect(stored).toContain('蓝紫');
});

test('背景:新截图自动套用上次成品风格,自动平衡按新尺寸算边距', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);
  const first = await editorDoc(editor);

  await editor.click('#tb-bg');
  await editor.click('#bg-g-5');
  await editor.click('#bg-auto-balance');
  await editor.click('#bg-auto-frame');
  await editor.keyboard.press('Escape');

  await dragRegion(app);
  const next = await editorPage(app);
  await expect
    .poll(async () => (await editorDoc(next)).imageKey, { timeout: 15000 })
    .not.toBe(first.imageKey);

  const doc = await editorDoc(next);
  expect(doc.background?.colors).toEqual(['#d1fae5', '#6ee7b7']);
  expect(doc.background?.padding).toBe(
    Math.min(120, Math.max(16, Math.round(Math.min(doc.size.width, doc.size.height) * 0.06))),
  );
});
