import {
  editorHook,
  editorPage,
  expect,
  hook,
  pageWithUrl,
  skipWithoutScreenAccess,
  test,
  useEditorDelivery,
  waitForEditorDoc,
} from './harness';

/**
 * M-89 命令中心:入口、截图选项、最近截图与「取字」。
 * 定时用例真实等 3 秒倒计时,验证倒计时窗 → 选区 → 取消回命令中心的完整链路。
 */

test('命令中心:六种入口与截图选项写回主进程设置', async ({ app }) => {
  const win = await editorPage(app);

  await expect(win.locator('.mode')).toHaveCount(6);
  await expect(win.locator('.mode[data-mode="ocr"] .mode-label')).toHaveText('取字');
  await expect(win.locator('#recentGrid .recent-empty')).toContainText('还没有截图');

  await win.click('#timerOptions button:has-text("3 秒")');
  await expect.poll(() => hook(app, 'getSettings')).toMatchObject({ captureTimer: 3 });

  await win.click('#destOptions button:has-text("编辑器")');
  await expect.poll(() => hook(app, 'getSettings')).toMatchObject({ afterCapture: 'editor' });

  // 状态只来自 main:外部改设置,分段控件跟着走
  await hook(app, 'setSettings', { captureTimer: 5 });
  await expect(win.locator('#timerOptions button[aria-checked="true"]')).toHaveText('5 秒');
});

test('定时截图:倒计时出现后再进选区,取消后回到命令中心', async ({ app }) => {
  await skipWithoutScreenAccess(app);
  const win = await editorPage(app);
  await hook(app, 'setSettings', { captureTimer: 3 });

  await win.click('.mode[data-mode="region"]');
  const countdown = await pageWithUrl(app, '/renderer/countdown/');
  await expect(countdown.locator('#num')).toHaveText('3');

  const overlay = await pageWithUrl(app, '/renderer/overlay/', 15000);
  await overlay.waitForSelector('#bg');
  // 倒计时窗必须在选区出现前撤掉,否则会被拍进画面
  expect(await app.windows()).not.toContain(countdown);
  // Escape → cancel → overlay 同步销毁;按键通道断开属预期(同 region.spec)
  await overlay.keyboard.press('Escape').catch(() => {});

  // 取消后命令中心回来,不能留下"应用没有窗口"的状态
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().includes('/renderer/index.html'),
        );
        return win?.isVisible() ?? false;
      }),
    )
    .toBe(true);
  await expect(win.locator('#empty .empty-title')).toContainText('截取');
});

test('取字:框选后打开编辑器并自动跑 OCR', async ({ app }) => {
  await skipWithoutScreenAccess(app);
  const win = await editorPage(app);

  await win.click('.mode[data-mode="ocr"]');
  const overlay = await pageWithUrl(app, '/renderer/overlay/');
  await overlay.waitForSelector('#bg');
  await overlay.mouse.move(80, 60);
  await overlay.mouse.down();
  await overlay.mouse.move(560, 420, { steps: 6 });
  await overlay.mouse.up();

  await waitForEditorDoc(win);
  await expect
    .poll(() => editorHook(win, 'ocrState'), { timeout: 20000 })
    .not.toBe('busy');
  expect(['done', 'empty', 'error']).toContain(await editorHook(win, 'ocrState'));
});

test('最近截图:拍一张后重开窗口,缩略图出现在命令中心', async ({ app }) => {
  await skipWithoutScreenAccess(app);
  const win = await editorPage(app);
  await useEditorDelivery(app);

  await hook(app, 'runRegionCapture');
  const overlay = await pageWithUrl(app, '/renderer/overlay/');
  await overlay.waitForSelector('#bg');
  await overlay.mouse.move(80, 60);
  await overlay.mouse.down();
  await overlay.mouse.move(560, 420, { steps: 6 });
  await overlay.mouse.up();
  await waitForEditorDoc(win);

  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes('/renderer/index.html'))
      ?.close();
  });
  await expect.poll(() => hook(app, 'mainWindowCount')).toBe(0);
  await app.evaluate(({ app }) => app.emit('activate'));

  const reopened = await pageWithUrl(app, '/renderer/index.html');
  await expect(reopened.locator('#recentGrid .recent-item')).toHaveCount(1);
});
