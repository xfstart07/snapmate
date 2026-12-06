import { access } from 'node:fs/promises';
import { expect, test } from './harness';
import {
  canvasDrag,
  canvasSize,
  editorDoc,
  editorHook,
  editorWithRegionCapture,
  expectClipboardPng,
} from './harness';

test('标注:八种工具全部落进文档模型', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);

  const dragTools: Array<[string, string]> = [
    ['tb-arrow', 'arrow'],
    ['tb-rect', 'rect'],
    ['tb-ellipse', 'ellipse'],
    ['tb-line', 'line'],
    ['tb-pencil', 'pencil'],
    ['tb-highlighter', 'highlighter'],
  ];
  for (const [btn, kind] of dragTools) {
    await editor.click(`#${btn}`);
    const before = (await editorDoc(editor)).shapes.length;
    await canvasDrag(editor, 0.2, 0.2, 0.55, 0.55);
    const shapes = (await editorDoc(editor)).shapes;
    expect(shapes.length, kind).toBe(before + 1);
    expect(shapes[shapes.length - 1].kind, kind).toBe(kind);
  }

  // 计数器:点击落一个 badge
  await editor.click('#tb-counter');
  await canvasDrag(editor, 0.3, 0.3, 0.3, 0.3);
  // 文字:点击 → 输入 → Enter
  await editor.click('#tb-text');
  await canvasDrag(editor, 0.4, 0.4, 0.4, 0.4);
  await editor.keyboard.type('hello');
  await editor.keyboard.press('Enter');

  const doc = await editorDoc(editor);
  expect(doc.shapes.map((s) => s.kind)).toEqual([
    'arrow',
    'rect',
    'ellipse',
    'line',
    'pencil',
    'highlighter',
    'counter',
    'text',
  ]);
  expect(doc.shapes.find((s) => s.kind === 'counter')?.counterValue).toBe(1);
  expect(doc.shapes.find((s) => s.kind === 'text')?.text).toBe('hello');
});

test('撤销重做与调色板', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);

  await editor.click('#tb-rect');
  await canvasDrag(editor, 0.1, 0.1, 0.4, 0.4);
  expect((await editorDoc(editor)).shapes.length).toBe(1);

  await editor.click('#tb-undo');
  expect((await editorDoc(editor)).shapes.length).toBe(0);

  await editor.click('#tb-redo');
  expect((await editorDoc(editor)).shapes.length).toBe(1);

  // 换色后再画,新形状带新颜色
  await editor.click('#sw-3');
  await canvasDrag(editor, 0.5, 0.5, 0.8, 0.8);
  expect((await editorDoc(editor)).shapes.at(-1)?.color).toBe('#32d74b');
});

test('工具默认值:字体/字号可调,线宽按工具槽位记忆', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);

  // 文字:换字体、字号后再输入,文档里带的是新属性
  await editor.click('#tb-text');
  await editor.selectOption('#opt-font', 'menlo');
  await editor.locator('#opt-font-size').evaluate((input: HTMLInputElement) => {
    input.value = '64';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await editor.selectOption('#opt-text-bg', 'dark');
  await editor.locator('#opt-text-radius').evaluate((input: HTMLInputElement) => {
    input.value = '12';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await canvasDrag(editor, 0.3, 0.3, 0.3, 0.3);
  await editor.keyboard.type('font');
  await editor.keyboard.press('Enter');

  const text = (await editorDoc(editor)).shapes.at(-1)!;
  expect(text.fontSize).toBe(64);
  expect(text.fontFamily).toContain('Menlo');
  expect(text.backgroundColor).toBe('#1b1b1f');
  expect(text.cornerRadius).toBe(12);

  // 线宽是每个工具自己的槽位:箭头 2 档,矩形 0 档
  await editor.click('#tb-arrow');
  await editor.click('#wd-2');
  await editor.click('#tb-rect');
  await editor.click('#wd-0');
  const remembered = await editorHook(editor, 'settings');
  expect(remembered.strokeWidthIdx.arrow).toBe(2);
  expect(remembered.strokeWidthIdx.rect).toBe(0);

  // 切回箭头:显示的是箭头自己的 2 档,不被矩形覆盖
  await editor.click('#tb-arrow');
  await expect(editor.locator('#wd-2')).toHaveClass(/active/);

  // 重新加载页面:localStorage 里的默认值仍在
  await editor.reload();
  await editor.waitForFunction(
    () => Boolean((window as unknown as { __snapmateEditor?: unknown }).__snapmateEditor),
  );
  const persisted = await editorHook(editor, 'settings');
  expect(persisted.text.fontId).toBe('menlo');
  expect(persisted.text.backgroundColor).toBe('#1b1b1f');
  expect(persisted.text.cornerRadius).toBe(12);
  expect(persisted.strokeWidthIdx.arrow).toBe(2);
});

test('编号:单击落点,拖动生成引线箭头', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);
  await editor.click('#tb-counter');

  // 手抖几像素仍算单击;超过阈值才生成引线箭头
  await canvasDrag(editor, 0.2, 0.2, 0.202, 0.202);
  await canvasDrag(editor, 0.3, 0.3, 0.6, 0.6);

  const counters = (await editorDoc(editor)).shapes.filter((s) => s.kind === 'counter');
  expect(counters).toHaveLength(2);
  expect(counters[0].counterValue).toBe(1);
  expect(counters[0].points).toHaveLength(1);
  expect(counters[1].counterValue).toBe(2);
  expect(counters[1].points).toHaveLength(2);
});

test('放大镜:倍率/镜片形状/描边可调,拖拽落成区域', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);

  await editor.click('#tb-magnifier');
  await editor.selectOption('#opt-mag-zoom', '3');
  await editor.click('#opt-lens-square');
  await editor.locator('#opt-mag-stroke').evaluate((input: HTMLInputElement) => {
    input.value = '6';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(editor.locator('#opt-lens-square')).toHaveClass(/active/);

  await canvasDrag(editor, 0.3, 0.3, 0.55, 0.55);

  const lens = (await editorDoc(editor)).shapes.at(-1)!;
  expect(lens.kind).toBe('magnifier');
  expect(lens.points).toHaveLength(2);
  expect(lens.zoom).toBe(3);
  expect(lens.lensShape).toBe('square');
  expect(lens.strokeWidth).toBe(6);

  // 默认值持久化:重载后仍是 3x / 方形 / 6px
  await editor.reload();
  await editor.waitForFunction(
    () => Boolean((window as unknown as { __snapmateEditor?: unknown }).__snapmateEditor),
  );
  const settings = await editorHook(editor, 'settings');
  expect(settings.magnifier).toEqual({ zoom: 3, lensShape: 'square', strokeWidth: 6 });
});

test('裁剪:框选 → 应用 → 画布变为裁剪尺寸', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);

  const before = (await canvasSize(editor)).w;
  await editor.click('#tb-crop');
  await canvasDrag(editor, 0.25, 0.25, 0.6, 0.6);
  await editor.waitForSelector('#crop-apply');
  await editor.click('#crop-apply');

  const crop = (await editorDoc(editor)).crop;
  expect(crop).not.toBeNull();
  expect(crop!.width).toBeLessThan(before);
  // 渲染循环会把画布重设为裁剪尺寸
  await editor.waitForFunction(
    (w) => (document.querySelector('#canvas') as HTMLCanvasElement).width === w,
    Math.round(crop!.width),
    { timeout: 5000 },
  );
});

test('选择工具:选中/拖动/层级/删除/文字再编辑', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);

  // 底层两枚矩形 + 一段文字
  await editor.click('#tb-rect');
  await canvasDrag(editor, 0.1, 0.1, 0.4, 0.4);
  await canvasDrag(editor, 0.6, 0.6, 0.9, 0.9);
  await editor.click('#tb-text');
  await canvasDrag(editor, 0.3, 0.7, 0.3, 0.7);
  await editor.keyboard.type('hello');
  await editor.keyboard.press('Enter');
  const ids = (await editorDoc(editor)).shapes.map((s) => s.id);

  // V 切到选择:点中对象后属性条换成层级动作 + 删除
  await editor.keyboard.press('v');
  await canvasDrag(editor, 0.2, 0.2, 0.2, 0.2);
  await expect(editor.locator('#sel-delete')).toBeVisible();
  await expect(editor.locator('.sel-act', { hasText: '置顶' })).toBeVisible();
  await expect(editor.locator('#toolOptions')).toContainText('矩形');

  // 选中即改:换色/线宽写回对象,新形状的工具默认值不变
  await editor.click('#sw-4');
  await expect(editor.locator('#sw-4')).toHaveClass(/active/);
  expect((await editorDoc(editor)).shapes[0].color).toBe('#64d2ff');
  await editor.click('#wd-2');
  await expect(editor.locator('#wd-2')).toHaveClass(/active/);
  expect((await editorDoc(editor)).shapes[0].strokeWidth).toBe(8);

  // 拖动:位移在松手时作为一次可撤销的 updateShape 落进文档
  const before = (await editorDoc(editor)).shapes[0].points![0];
  await canvasDrag(editor, 0.25, 0.25, 0.35, 0.35);
  const moved = (await editorDoc(editor)).shapes[0].points![0];
  expect(moved.x).toBeGreaterThan(before.x + 20);
  expect(moved.y).toBeGreaterThan(before.y + 20);

  // 置顶:z 序排到最上层
  await editor.locator('.sel-act', { hasText: '置顶' }).click();
  expect((await editorDoc(editor)).shapes.at(-1)?.id).toBe(ids[0]);

  // ⌘[ 下移一层
  await editor.keyboard.press('Meta+BracketLeft');
  expect((await editorDoc(editor)).shapes[1].id).toBe(ids[0]);

  // Delete 删除选中对象,撤销恢复
  await canvasDrag(editor, 0.35, 0.35, 0.35, 0.35);
  await editor.keyboard.press('Backspace');
  expect((await editorDoc(editor)).shapes.map((s) => s.id)).not.toContain(ids[0]);
  await editor.click('#tb-undo');
  expect((await editorDoc(editor)).shapes.map((s) => s.id)).toContain(ids[0]);

  // 点空白取消选中
  await canvasDrag(editor, 0.05, 0.95, 0.05, 0.95);
  await expect(editor.locator('#sel-delete')).toHaveCount(0);
  await expect(editor.locator('.opt-hint')).toContainText('点击对象选中');

  // 双击文字二次编辑:输入框带着原文,Enter 覆盖
  const box = (await (await editor.waitForSelector('#canvas')).boundingBox())!;
  await editor.mouse.dblclick(box.x + box.width * 0.3, box.y + box.height * 0.7);
  await expect(editor.locator('#textEntry')).toBeVisible();
  expect(await editor.locator('#textEntry').inputValue()).toBe('hello');
  await editor.keyboard.type('edited');
  await editor.keyboard.press('Enter');
  expect((await editorDoc(editor)).shapes.find((s) => s.kind === 'text')?.text).toBe('edited');

  // 改字号:滑杆一次拖拽只提交一步 updateShape
  await editor.locator('#opt-font-size').evaluate((input: HTMLInputElement) => {
    input.value = '48';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect
    .poll(async () => (await editorDoc(editor)).shapes.find((s) => s.kind === 'text')?.fontSize)
    .toBe(48);
  await editor.click('#tb-undo');
  expect((await editorDoc(editor)).shapes.find((s) => s.kind === 'text')?.fontSize).not.toBe(48);
});

test('缩放:适应窗口 / 100% / 放大缩小,分享默认关闭', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);
  const width = await editor
    .locator('#canvas')
    .evaluate((c: HTMLCanvasElement) => c.width);

  await expect(editor.locator('#act-share')).toBeDisabled();

  // 适应窗口 → 100%:画布 1 图像像素 = 1 CSS 像素
  await editor.click('#zoom-reset');
  await expect(editor.locator('#zoom-reset')).toHaveText('100%');
  let box = (await editor.locator('#canvas').boundingBox())!;
  expect(Math.round(box.width)).toBe(width);

  // 放大一档 → 125%
  await editor.click('#zoom-in');
  await expect(editor.locator('#zoom-reset')).toHaveText('125%');
  box = (await editor.locator('#canvas').boundingBox())!;
  expect(Math.round(box.width)).toBe(Math.round(width * 1.25));

  // 快捷键 ⌘- 回到 100%,再点百分比回到适应窗口
  await editor.keyboard.press('Meta+-');
  await expect(editor.locator('#zoom-reset')).toHaveText('100%');
  await editor.click('#zoom-reset');
  await expect(editor.locator('#canvas')).not.toHaveClass(/zoomed/);
});

test('完成:复制最终画面并收起编辑器', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);
  await editor.click('#tb-rect');
  await canvasDrag(editor, 0.2, 0.2, 0.5, 0.5);

  await editor.click('#act-done');
  await expect.poll(() => editor.isClosed()).toBe(true);
  await expectClipboardPng(app);
});

test('导出:保存落盘 + 复制进剪贴板', async ({ app }) => {
  const editor = await editorWithRegionCapture(app);

  await editor.click('#tb-rect');
  await canvasDrag(editor, 0.2, 0.2, 0.5, 0.5);

  const saved = await editorHook(editor, 'save');
  expect(saved.path).toBeTruthy();
  await access(saved.path);

  await editorHook(editor, 'copy');
  await expectClipboardPng(app);
});
