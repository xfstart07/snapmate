import { expect, test } from '@playwright/test';
import { _electron as electron } from 'playwright';
import { access } from 'node:fs/promises';
import path from 'node:path';

interface TestHook {
  runRegionCapture(): void;
  screenAccessGranted(): boolean;
}

interface EditorHook {
  doc(): {
    shapes: Array<{ kind: string; text?: string; counterValue?: number; color?: string }>;
    crop: { width: number; height: number } | null;
  } | null;
  tool(): string;
  save(): Promise<{ path: string }>;
  copy(): Promise<void>;
}

async function launch() {
  const app = await electron.launch({
    args: [path.join(__dirname, '../out/main/index.js')],
    env: { ...process.env, SNAPMATE_TEST: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  for (const stream of [app.process().stdout, app.process().stderr]) {
    stream?.on('data', (chunk: Buffer) => {
      process.stdout.write(`[app] ${chunk}`);
    });
  }
  return app;
}

/** 启动 → 截一张区域图 → 等编辑器画布有内容 */
async function editorWithCapture(app: Awaited<ReturnType<typeof launch>>) {
  const editor = await app.firstWindow();
  await expect(editor).toHaveTitle('SnapMate');

  const granted = await app.evaluate(() =>
    (globalThis as unknown as { __snapmateTest: TestHook }).__snapmateTest.screenAccessGranted(),
  );
  test.skip(!granted, '本机未授予屏幕录制权限,截屏链路用例跳过');

  await app.evaluate(() =>
    (globalThis as unknown as { __snapmateTest: TestHook }).__snapmateTest.runRegionCapture(),
  );
  const overlay = await app.waitForEvent('window');
  await overlay.waitForSelector('#bg');
  await overlay.mouse.move(80, 60);
  await overlay.mouse.down();
  await overlay.mouse.move(560, 420, { steps: 6 });
  await overlay.mouse.up();

  await editor.waitForFunction(
    () => (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor?.doc() != null,
    undefined,
    { timeout: 15000 },
  );
  return editor;
}

async function canvasDrag(
  editor: Awaited<ReturnType<typeof editorWithCapture>>,
  fx: number,
  fy: number,
  tx: number,
  ty: number,
): Promise<void> {
  const box = (await (await editor.waitForSelector('#canvas')).boundingBox())!;
  await editor.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
  await editor.mouse.down();
  await editor.mouse.move(box.x + box.width * tx, box.y + box.height * ty, { steps: 5 });
  await editor.mouse.up();
}

test('标注:八种工具全部落进文档模型', async () => {
  const app = await launch();
  const editor = await editorWithCapture(app);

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
    const before = await editor.evaluate(
      () => (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.doc()!.shapes.length,
    );
    await canvasDrag(editor, 0.2, 0.2, 0.55, 0.55);
    const shapes = await editor.evaluate(
      () => (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.doc()!.shapes,
    );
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

  const doc = await editor.evaluate(
    () => (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.doc(),
  );
  const kinds = doc!.shapes.map((s) => s.kind);
  expect(kinds).toEqual([
    'arrow',
    'rect',
    'ellipse',
    'line',
    'pencil',
    'highlighter',
    'counter',
    'text',
  ]);
  const counterShape = doc!.shapes.find((s) => s.kind === 'counter');
  expect(counterShape?.counterValue).toBe(1);
  const textShape = doc!.shapes.find((s) => s.kind === 'text');
  expect(textShape?.text).toBe('hello');

  await app.close();
});

test('撤销重做与调色板', async () => {
  const app = await launch();
  const editor = await editorWithCapture(app);

  await editor.click('#tb-rect');
  await canvasDrag(editor, 0.1, 0.1, 0.4, 0.4);
  let count = await editor.evaluate(
    () => (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.doc()!.shapes.length,
  );
  expect(count).toBe(1);

  await editor.click('#tb-undo');
  count = await editor.evaluate(
    () => (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.doc()!.shapes.length,
  );
  expect(count).toBe(0);

  await editor.click('#tb-redo');
  count = await editor.evaluate(
    () => (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.doc()!.shapes.length,
  );
  expect(count).toBe(1);

  // 换色后再画,新形状带新颜色
  await editor.click('#sw-3');
  await canvasDrag(editor, 0.5, 0.5, 0.8, 0.8);
  const last = await editor.evaluate(
    () =>
      (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.doc()!.shapes.at(-1)
        ?.color,
  );
  expect(last).toBe('#32d74b');

  await app.close();
});

test('裁剪:框选 → 应用 → 画布变为裁剪尺寸', async () => {
  const app = await launch();
  const editor = await editorWithCapture(app);

  const before = await editor.evaluate(
    () => (document.querySelector('#canvas') as HTMLCanvasElement).width,
  );
  await editor.click('#tb-crop');
  await canvasDrag(editor, 0.25, 0.25, 0.6, 0.6);
  await editor.waitForSelector('#crop-apply');
  await editor.click('#crop-apply');

  const crop = await editor.evaluate(
    () => (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.doc()!.crop,
  );
  expect(crop).not.toBeNull();
  expect(crop!.width).toBeLessThan(before);
  // 渲染循环会把画布重设为裁剪尺寸
  await editor.waitForFunction(
    (w) => (document.querySelector('#canvas') as HTMLCanvasElement).width === w,
    Math.round(crop!.width),
    { timeout: 5000 },
  );

  await app.close();
});

test('导出:保存落盘 + 复制进剪贴板', async () => {
  const app = await launch();
  const editor = await editorWithCapture(app);

  await editor.click('#tb-rect');
  await canvasDrag(editor, 0.2, 0.2, 0.5, 0.5);

  const saved = await editor.evaluate(() =>
    (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.save(),
  );
  expect(saved.path).toBeTruthy();
  await expect(await access(saved.path)).toBeUndefined();

  await editor.evaluate(() =>
    (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.copy(),
  );
  await expect
    .poll(
      async () => {
        const types = await app.evaluate(({ clipboard }) =>
          clipboard.read().then((items) => items.map((i) => Array.from(i.types ?? []))),
        );
        return types.some((list) => list.includes('image/png'));
      },
      { timeout: 5000, intervalMs: 300 },
    )
    .toBe(true);

  await app.close();
});
