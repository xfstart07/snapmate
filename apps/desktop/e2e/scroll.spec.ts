import path from 'node:path';
import { _electron as electron, type ElectronApplication } from 'playwright';
import {
  editorPage,
  expect,
  hook,
  pageWithUrl,
  skipWithoutScreenAccess,
  test,
  useEditorDelivery,
  waitForEditorDoc,
  type Page,
} from './harness';

/**
 * 滚动截图真机链路:目标窗口是另一个 Electron 应用(fixtures/scroll-target),
 * 滚轮由挡板助手投递真实 CGEvent,按钮点击也走挡板转发——e2e 的注入鼠标替代不了这两条。
 */

const TARGET_TITLE = 'SnapMate Scroll Target';

async function requireRealInput(app: ElectronApplication): Promise<void> {
  await skipWithoutScreenAccess(app);
  test.skip(
    (await hook(app, 'shieldAxTrusted')) !== true,
    '需要辅助功能权限才能投递真实滚轮/点击,已跳过滚动截图真机用例',
  );
}

async function launchTarget(): Promise<ElectronApplication> {
  const target = await electron.launch({
    args: [path.join(__dirname, 'fixtures/scroll-target/main.js')],
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const page = await target.firstWindow();
  await page.waitForSelector('.row');
  return target;
}

async function scrollMetrics(page: Page): Promise<{ top: number; max: number }> {
  return page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('#scroll')!;
    return { top: el.scrollTop, max: el.scrollHeight - el.clientHeight };
  });
}

/** 滚动控制条窗口(第一次 show 时创建) */
async function barPage(app: ElectronApplication): Promise<Page> {
  await expect
    .poll(
      async () => (await app.windows()).some((win) => win.url().includes('/renderer/scroll/')),
      { timeout: 10000, intervalMs: 200 },
    )
    .toBe(true);
  return (await app.windows()).find((win) => win.url().includes('/renderer/scroll/'))!;
}

async function barOrigin(app: ElectronApplication): Promise<{ x: number; y: number }> {
  const bounds = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((item) =>
      item.webContents.getURL().includes('/renderer/scroll/'),
    );
    return win ? win.getContentBounds() : null;
  });
  if (!bounds) throw new Error('滚动截图控制条窗口不存在');
  return { x: bounds.x, y: bounds.y };
}

async function barVisible(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((item) =>
      item.webContents.getURL().includes('/renderer/scroll/'),
    );
    return win ? win.isVisible() : false;
  });
}

/** 把页面坐标换算成全局点,经挡板投一次真实点击(挡板转发回页面才生效) */
async function clickInBar(
  app: ElectronApplication,
  page: Page,
  selector: string,
): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`控制条元素不可见: ${selector}`);
  const origin = await barOrigin(app);
  const x = Math.round(origin.x + box.x + box.width / 2);
  const y = Math.round(origin.y + box.y + box.height / 2);
  const posted = await hook(app, 'shieldPost', [
    { type: 'move', x, y },
    { type: 'down', x, y },
    { type: 'up', x, y },
  ]);
  expect(posted.ok).toBe(true);
}

/** 托盘同款入口 → picker 里选中目标窗口 → 待命 */
async function armOnTarget(app: ElectronApplication): Promise<void> {
  await hook(app, 'runScrollCapture');
  const picker = await pageWithUrl(app, '/renderer/picker/');
  await picker.waitForSelector('.card');
  const card = picker.locator('.card', { hasText: TARGET_TITLE });
  await expect(card, 'picker 里应该能看到另一个应用的目标窗口').toHaveCount(1);
  await card.click();

  await expect
    .poll(() => hook(app, 'scrollState'), { timeout: 15000, intervalMs: 100 })
    .toMatchObject({ kind: 'armed' });
  await expect.poll(() => hook(app, 'shieldCovered'), { timeout: 5000 }).toBe(true);
}

test('滚动截图:选窗 → 真实滚轮滚到底 → 自动拼接进历史与编辑器', async ({ app }) => {
  const editor = await editorPage(app);
  await useEditorDelivery(app);
  await requireRealInput(app);

  const target = await launchTarget();
  try {
    const targetPage = await target.firstWindow();
    expect((await scrollMetrics(targetPage)).top).toBe(0);

    await armOnTarget(app);

    // 控制条是非激活面板:目标应用仍在前台,焦点没被抢走
    const front = await hook(app, 'frontApp');
    expect(front.pid).toBe(target.process().pid);

    await clickInBar(app, await barPage(app), '[data-action="start"]');
    await expect
      .poll(() => hook(app, 'scrollState'), { timeout: 10000, intervalMs: 100 })
      .toMatchObject({ kind: 'running' });
    await expect
      .poll(async () => (await scrollMetrics(targetPage)).top, { timeout: 20000 })
      .toBeGreaterThan(0);

    // 到底后连续两帧无新行 → 自动收尾
    await expect
      .poll(() => hook(app, 'scrollState'), { timeout: 40000, intervalMs: 250 })
      .toMatchObject({ kind: 'idle' });

    await waitForEditorDoc(editor);
    const history = await hook(app, 'historyList');
    expect(history[0].source).toBe('scroll');
    // 420pt 窗口 @2x ≈ 840px 宽;整页 3040 CSS px ≈ 6080 设备像素,加标题栏 ≈ 6136
    expect(history[0].width).toBeGreaterThan(800);
    expect(history[0].width).toBeLessThan(880);
    expect(history[0].height).toBeGreaterThan(5500);
    expect(history[0].height).toBeLessThan(6800);

    // 真的滚到了底,而不是靠帧数上限草草收场
    const metrics = await scrollMetrics(targetPage);
    expect(metrics.top).toBe(metrics.max);

    // 内容正确性:OCR 出的行号应从 0 单调走到 119——重复或倒退说明拼接选了假重叠
    const text = await hook(app, 'ocrText', history[0].path);
    const rows = text
      .map((line) => /row\s*(\d+)/i.exec(line)?.[1])
      .filter((v): v is string => v !== undefined)
      .map(Number)
      .filter((n) => n >= 0 && n <= 119);
    expect(rows.length).toBeGreaterThan(110);
    expect(rows[0]).toBe(0);
    expect(rows[rows.length - 1]).toBe(119);
    for (let i = 1; i < rows.length; i += 1) {
      expect(rows[i]).toBeGreaterThanOrEqual(rows[i - 1]);
    }

    // 收尾:挡板撤掉、控制条淡出后隐藏
    await expect.poll(() => hook(app, 'shieldCovered'), { timeout: 5000 }).toBe(false);
    await expect.poll(() => barVisible(app), { timeout: 5000 }).toBe(false);

    // 第二次会话复用同一个窗口:控制条必须重新可见(曾因 out 类残留整条透明,
    // 挡板却还在吃点击,所有截图入口被锁死)
    await armOnTarget(app);
    const again = await barPage(app);
    await expect
      .poll(() => again.evaluate(() => getComputedStyle(document.querySelector('#bar')!).opacity), {
        timeout: 5000,
        intervalMs: 100,
      })
      .toBe('1');
    await clickInBar(app, again, '[data-action="cancel"]');
    await expect
      .poll(() => hook(app, 'scrollState'), { timeout: 10000, intervalMs: 100 })
      .toMatchObject({ kind: 'idle' });
  } finally {
    await target.close();
  }
});

test('滚动截图:picker 被窗口关闭按钮关掉 → 回到 idle,截图入口恢复', async ({ app }) => {
  await editorPage(app);
  await useEditorDelivery(app);
  await skipWithoutScreenAccess(app);

  async function closePicker(): Promise<void> {
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().includes('/renderer/picker/'))
        ?.close();
    });
    await expect
      .poll(
        async () => (await app.windows()).some((win) => win.url().includes('/renderer/picker/')),
        { timeout: 5000, intervalMs: 100 },
      )
      .toBe(false);
  }

  await hook(app, 'runScrollCapture');
  const picker = await pageWithUrl(app, '/renderer/picker/');
  await picker.waitForSelector('.card');
  await closePicker();

  // pick 落定为取消,守卫解除;窗口截图能重新打开 picker
  await expect
    .poll(() => hook(app, 'scrollState'), { timeout: 10000, intervalMs: 100 })
    .toMatchObject({ kind: 'idle' });
  await hook(app, 'runWindowCapture');
  const second = await pageWithUrl(app, '/renderer/picker/');
  await second.waitForSelector('.card');
  await closePicker();
});

test('滚动截图:运行中点停止 → 保留已拼部分,不滚到底', async ({ app }) => {
  const editor = await editorPage(app);
  await useEditorDelivery(app);
  await requireRealInput(app);

  const target = await launchTarget();
  try {
    const targetPage = await target.firstWindow();
    await armOnTarget(app);
    await clickInBar(app, await barPage(app), '[data-action="start"]');

    await expect
      .poll(async () => (await hook(app, 'scrollState')).frames, {
        timeout: 15000,
        intervalMs: 100,
      })
      .toBeGreaterThanOrEqual(2);
    await clickInBar(app, await barPage(app), '[data-action="stop"]');

    await expect
      .poll(() => hook(app, 'scrollState'), { timeout: 20000, intervalMs: 250 })
      .toMatchObject({ kind: 'idle' });

    await waitForEditorDoc(editor);
    const history = await hook(app, 'historyList');
    expect(history[0].source).toBe('scroll');
    expect(history[0].height).toBeGreaterThan(1500);
    expect(history[0].height).toBeLessThan(5500);

    const metrics = await scrollMetrics(targetPage);
    expect(metrics.top).toBeGreaterThan(0);
    expect(metrics.top).toBeLessThan(metrics.max);
  } finally {
    await target.close();
  }
});

test('滚动截图:待命时取消 → 不写历史、目标不滚动、现场清理干净', async ({ app }) => {
  await editorPage(app);
  await useEditorDelivery(app);
  await requireRealInput(app);

  const target = await launchTarget();
  try {
    const targetPage = await target.firstWindow();
    await armOnTarget(app);

    // 别的截图入口不能把控制条的挡板抢走:待命状态保持,也不许多出窗口
    await hook(app, 'runRegionCapture');
    await hook(app, 'runWindowCapture');
    await new Promise((r) => setTimeout(r, 500));
    expect(await hook(app, 'scrollState')).toMatchObject({ kind: 'armed' });
    expect(await hook(app, 'mainWindowCount')).toBe(1);

    await clickInBar(app, await barPage(app), '[data-action="cancel"]');

    await expect
      .poll(() => hook(app, 'scrollState'), { timeout: 10000, intervalMs: 100 })
      .toMatchObject({ kind: 'idle' });
    expect(await hook(app, 'historyList')).toEqual([]);
    expect((await scrollMetrics(targetPage)).top).toBe(0);

    await expect.poll(() => hook(app, 'shieldCovered'), { timeout: 5000 }).toBe(false);
    await expect.poll(() => barVisible(app), { timeout: 5000 }).toBe(false);

    // 第二次会话复用同一个窗口:控制条必须重新可见(曾因 out 类残留整条透明,
    // 挡板却还在吃点击,所有截图入口被锁死)
    await armOnTarget(app);
    const again = await barPage(app);
    await expect
      .poll(() => again.evaluate(() => getComputedStyle(document.querySelector('#bar')!).opacity), {
        timeout: 5000,
        intervalMs: 100,
      })
      .toBe('1');
    await clickInBar(app, again, '[data-action="cancel"]');
    await expect
      .poll(() => hook(app, 'scrollState'), { timeout: 10000, intervalMs: 100 })
      .toMatchObject({ kind: 'idle' });
  } finally {
    await target.close();
  }
});
