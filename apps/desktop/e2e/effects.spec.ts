import { expect, test } from '@playwright/test';
import { _electron as electron } from 'playwright';
import path from 'node:path';

interface TestHook {
  runRegionCapture(): void;
  screenAccessGranted(): boolean;
}

interface EditorHook {
  doc(): {
    shapes: Array<{ kind: string }>;
    background: { colors: [string, string] | null; padding: number } | null;
    size: { width: number; height: number };
  } | null;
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

test('修饰:模糊 / 像素化 / 聚光灯落进文档模型', async () => {
  const app = await launch();
  const editor = await editorWithCapture(app);

  for (const [btn, kind] of [
    ['tb-blur', 'blur'],
    ['tb-pixelate', 'pixelate'],
    ['tb-spotlight', 'spotlight'],
  ] as const) {
    await editor.click(`#${btn}`);
    await canvasDrag(editor, 0.2, 0.2, 0.5, 0.45);
    const kinds = await editor.evaluate(
      () =>
        (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor
          .doc()!
          .shapes.map((s) => s.kind),
    );
    expect(kinds.at(-1), kind).toBe(kind);
  }

  await app.close();
});

test('背景:选预设 → 文档带衬底,画布按留白扩大;可撤销', async () => {
  const app = await launch();
  const editor = await editorWithCapture(app);

  const before = await editor.evaluate(
    () => (document.querySelector('#canvas') as HTMLCanvasElement).width,
  );

  await editor.click('#tb-bg');
  await editor.waitForSelector('#bg-aurora');
  await editor.click('#bg-aurora');

  const bg = await editor.evaluate(
    () => (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.doc()!.background,
  );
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
  const removed = await editor.evaluate(
    () => (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.doc()!.background,
  );
  expect(removed).toBeNull();
  await editor.waitForFunction(
    (w) => (document.querySelector('#canvas') as HTMLCanvasElement).width === w,
    before,
    { timeout: 5000 },
  );

  await app.close();
});
