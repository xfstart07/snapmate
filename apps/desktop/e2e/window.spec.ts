import { expect, test } from '@playwright/test';
import { _electron as electron } from 'playwright';
import path from 'node:path';

interface TestHook {
  runRegionCapture(): void;
  captureFullscreenToEditor(): void;
  runWindowCapture(): void;
  screenAccessGranted(): boolean;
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

async function openPicker(app: Awaited<ReturnType<typeof launch>>) {
  const editor = await app.firstWindow();
  await expect(editor).toHaveTitle('SnapMate');

  const granted = await app.evaluate(() =>
    (globalThis as unknown as { __snapmateTest: TestHook }).__snapmateTest.screenAccessGranted(),
  );
  test.skip(
    !granted,
    '本机未授予屏幕录制权限(System Settings → 隐私与安全性),截屏链路用例跳过',
  );

  await app.evaluate(() =>
    (globalThis as unknown as { __snapmateTest: TestHook }).__snapmateTest.runWindowCapture(),
  );
  const picker = await app.waitForEvent('window');
  return { editor, picker };
}

test('窗口截图:picker 选择 → 编辑器收到窗口内容', async () => {
  const app = await launch();
  const { editor, picker } = await openPicker(app);

  await picker.waitForSelector('.card');
  const cardCount = await picker.locator('.card').count();
  expect(cardCount).toBeGreaterThan(0);

  await picker.locator('.card').first().click();

  await editor.waitForSelector('#shot:not([hidden])', { timeout: 20000 });
  // 大尺寸窗口内容解码需要时间,等 <img> 真正加载完成再取尺寸
  await editor.waitForFunction(
    () => {
      const img = document.querySelector('#shot') as HTMLImageElement | null;
      return !!img && img.complete && img.naturalWidth > 0;
    },
    undefined,
    { timeout: 15000 },
  );
  const dims = await editor.evaluate(() => {
    const img = document.querySelector('#shot') as HTMLImageElement;
    return { w: img.naturalWidth, h: img.naturalHeight };
  });
  expect(dims.w).toBeGreaterThan(0);
  expect(dims.h).toBeGreaterThan(0);

  await app.close();
});

test('窗口截图:Esc 取消 → 编辑器不收到新图', async () => {
  const app = await launch();
  const { editor, picker } = await openPicker(app);

  await picker.waitForSelector('.card');
  // Esc → picker 销毁,按键通道断开属预期;断言看窗口与编辑器状态
  await picker.keyboard.press('Escape').catch(() => {});

  await expect
    .poll(() => app.windows().length, { timeout: 5000 })
    .toBe(1);
  const hidden = await editor.evaluate(() => {
    const img = document.querySelector('#shot') as HTMLImageElement;
    return img.hidden;
  });
  expect(hidden).toBe(true);

  await app.close();
});
