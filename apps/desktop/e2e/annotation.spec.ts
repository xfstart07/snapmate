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
