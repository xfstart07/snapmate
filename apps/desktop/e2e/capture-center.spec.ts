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
 */

test('命令中心:六种入口与截图去向写回主进程设置', async ({ app }) => {
  const win = await editorPage(app);

  await expect(win.locator('.mode')).toHaveCount(6);
  await expect(win.locator('.mode[data-mode="ocr"] .mode-label')).toHaveText('取字');
  await expect(win.locator('#recentGrid .recent-empty')).toContainText('还没有截图');

  await win.click('#destOptions button:has-text("编辑器")');
  await expect.poll(() => hook(app, 'getSettings')).toMatchObject({ afterCapture: 'editor' });

  // 状态只来自 main:外部改设置,分段控件跟着走
  await hook(app, 'setSettings', { afterCapture: 'hud' });
  await expect(win.locator('#destOptions button[aria-checked="true"]')).toHaveText('速览');
});

test('区域截图:取消后命令中心回来,不会留下没有窗口的应用', async ({ app }) => {
  await skipWithoutScreenAccess(app);
  const win = await editorPage(app);

  await win.click('.mode[data-mode="region"]');
  const overlay = await pageWithUrl(app, '/renderer/overlay/', 15000);
  await overlay.waitForSelector('#bg');
  // Escape → cancel → overlay 同步销毁;按键通道断开属预期(同 region.spec)
  await overlay.keyboard.press('Escape').catch(() => {});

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
