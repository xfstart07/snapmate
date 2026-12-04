import { expect, test } from '@playwright/test';
import { _electron as electron } from 'playwright';
import path from 'node:path';

interface TestHook {
  runRegionCapture(): void;
  captureFullscreenToEditor(): void;
  screenAccessGranted(): boolean;
}

async function launch() {
  const app = await electron.launch({
    args: [path.join(__dirname, '../out/main/index.js')],
    env: { ...process.env, SNAPMATE_TEST: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  // 把 app 日志转发出来,便于诊断截屏/窗口失败
  for (const stream of [app.process().stdout, app.process().stderr]) {
    stream?.on('data', (chunk: Buffer) => {
      process.stdout.write(`[app] ${chunk}`);
    });
  }
  return app;
}

test('区域截图:拖选 → 编辑器打开裁剪结果', async () => {
  const app = await launch();
  const editor = await app.firstWindow();
  await expect(editor).toHaveTitle('SnapMate');

  const granted = await app.evaluate(() =>
    (globalThis as unknown as { __snapmateTest: TestHook }).__snapmateTest.screenAccessGranted(),
  );
  test.skip(!granted, '本机未授予屏幕录制权限(System Settings → 隐私与安全性),截屏链路用例跳过');

  await app.evaluate(() =>
    (globalThis as unknown as { __snapmateTest: TestHook }).__snapmateTest.runRegionCapture(),
  );

  const overlay = await app.waitForEvent('window');
  await overlay.waitForSelector('#bg');

  await overlay.mouse.move(120, 90);
  await overlay.mouse.down();
  await overlay.mouse.move(340, 260, { steps: 6 });
  const selVisible = await overlay.isVisible('#sel');
  expect(selVisible).toBe(true);
  await overlay.mouse.up();

  await editor.waitForSelector('#shot:not([hidden])', { timeout: 15000 });
  const dims = await editor.evaluate(() => {
    const img = document.querySelector('#shot') as HTMLImageElement;
    return { w: img.naturalWidth, h: img.naturalHeight };
  });
  expect(dims.w).toBeGreaterThan(0);
  expect(dims.h).toBeGreaterThan(0);

  await app.close();
});

test('区域截图:Esc 取消 → 编辑器不收到新图', async () => {
  const app = await launch();
  const editor = await app.firstWindow();
  await expect(editor).toHaveTitle('SnapMate');

  const granted = await app.evaluate(() =>
    (globalThis as unknown as { __snapmateTest: TestHook }).__snapmateTest.screenAccessGranted(),
  );
  test.skip(!granted, '本机未授予屏幕录制权限(System Settings → 隐私与安全性),截屏链路用例跳过');

  await app.evaluate(() =>
    (globalThis as unknown as { __snapmateTest: TestHook }).__snapmateTest.runRegionCapture(),
  );
  const overlay = await app.waitForEvent('window');
  await overlay.waitForSelector('#bg');

  // Escape → cancel → overlay 同步销毁;按键通道断开属预期,断言看窗口与编辑器状态
  await overlay.keyboard.press('Escape').catch(() => {});

  // overlay 应被销毁,只剩编辑器窗口;且编辑器未显示截图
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
