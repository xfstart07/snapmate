import {
  canvasSize,
  editorPage,
  expect,
  hook,
  pageWithUrl,
  skipWithoutScreenAccess,
  test,
  useEditorDelivery,
  waitForEditorDoc,
} from './harness';

test('应用启动并显示编辑器外壳', async ({ app }) => {
  const win = await editorPage(app);

  // 有 Dock 图标的应用启动后必须真的出现窗口,否则会被当成"打不开"
  expect(await win.evaluate(() => document.visibilityState)).toBe('visible');
  await expect(win.locator('#empty .empty-title')).toContainText('截取');

  const info = await win.evaluate(() =>
    (
      window as unknown as {
        snapmate: { getInfo(): Promise<{ platform: string }> };
      }
    ).snapmate.getInfo(),
  );
  expect(info.platform).toBe(process.platform);
});

test('空状态的「历史记录」按钮能打开历史窗口', async ({ app }) => {
  const win = await editorPage(app);
  // 全局热键和按钮走同一个入口:注册失败时按钮还在,但"随时唤出"的承诺就断了
  expect(
    await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Command+Control+H')),
  ).toBe(true);

  await win.click('#open-history');

  const history = await pageWithUrl(app, '/renderer/history/index.html');
  await expect(history).toHaveTitle('历史记录');
  expect(await history.evaluate(() => document.visibilityState)).toBe('visible');
});

test('截图中心:模式行有六个入口,全屏入口把整屏图送进编辑器', async ({ app }) => {
  const win = await editorPage(app);
  await useEditorDelivery(app);
  await skipWithoutScreenAccess(app);

  await expect(win.locator('.mode')).toHaveCount(6);
  await expect(win.locator('.mode[data-mode="region"] .mode-key')).toHaveText('⇧⌘A');

  await win.click('.mode[data-mode="fullscreen"]');
  await waitForEditorDoc(win);
  const dims = await canvasSize(win);
  expect(dims.w).toBeGreaterThan(100);
  expect(dims.h).toBeGreaterThan(100);
});

test('启动后 Dock 图标可见(HUD 预热窗口不能把应用变成 accessory)', async ({ app }) => {
  test.skip(process.platform !== 'darwin', 'app.dock 只在 macOS 上有');
  await editorPage(app);
  // Electron 的 visibleOnFullScreen 默认会 app.dock.hide();HUD 预热窗口在启动时就建,
  // 所以必须在启动窗口都到位之后再断言
  expect(await app.evaluate(({ app }) => app.dock.isVisible())).toBe(true);
});

test('编辑器关掉后,点 Dock 图标会重新打开', async ({ app }) => {
  await editorPage(app);
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((win) => win.webContents.getURL().includes('/renderer/index.html'))
      ?.close();
  });
  await expect.poll(() => hook(app, 'mainWindowCount')).toBe(0);

  // 真点 Dock 图标要投全局鼠标事件,这里直接触发同一个 activate 事件
  await app.evaluate(({ app }) => app.emit('activate'));

  const reopened = await pageWithUrl(app, '/renderer/index.html');
  await expect(reopened).toHaveTitle('SnapMate');
  expect(await reopened.evaluate(() => document.visibilityState)).toBe('visible');
});

test('权限引导:窗口列出屏幕录制与辅助功能,可关闭', async ({ app }) => {
  await editorPage(app);
  await hook(app, 'openOnboarding');
  const win = await pageWithUrl(app, '/renderer/onboarding/');
  await expect(win).toHaveTitle('欢迎使用 SnapMate');
  await expect(win.locator('[data-permission]')).toHaveCount(2);
  await expect(win.locator('[data-permission="screen"] .state')).toHaveText(
    /已授权|未授权|未请求/,
  );
  await expect(win.locator('[data-permission="accessibility"] .state')).toHaveText(
    /已授权|未授权|未请求/,
  );
  await win.click('#done');
  await expect
    .poll(async () => (await app.windows()).some((w) => w.url().includes('/renderer/onboarding/')))
    .toBe(false);
});
