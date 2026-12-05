import { expect, test, type ElectronApplication, type Page } from './harness';
import {
  canvasSize,
  editorPage,
  hook,
  pageWithUrl,
  skipWithoutScreenAccess,
  useEditorDelivery,
  waitForEditorDoc,
} from './harness';

/**
 * 挡板用例的共同前提:屏幕录制权限(overlay 才起得来)+ 挡板助手可用。
 * 助手没编译出来时 shieldAxTrusted() 为 null(拉起失败),显式跳过。
 */
async function requireShield(app: ElectronApplication): Promise<void> {
  await skipWithoutScreenAccess(app);
  test.skip(
    (await hook(app, 'shieldAxTrusted')) === null,
    '挡板助手不可用(swiftc 未编译或无法启动),跳过挡板用例;运行 pnpm build:native 后重试',
  );
}

/** 发起区域截图,等 overlay 就绪且挡板盖上,返回页面与它的 tag(显示器 id) */
async function startRegionOverlay(
  app: ElectronApplication,
): Promise<{ overlay: Page; tag: string }> {
  await hook(app, 'runRegionCapture');
  const overlay = await pageWithUrl(app, '/renderer/overlay/');
  await overlay.waitForSelector('#bg');
  const tag = new URL(overlay.url()).searchParams.get('displayId') ?? '';
  expect(tag).not.toBe('');
  await expect.poll(() => hook(app, 'shieldCovered'), { timeout: 5000 }).toBe(true);
  return { overlay, tag };
}

function line(event: Record<string, unknown>, tag: string): string {
  return JSON.stringify({ ...event, tag });
}

test('挡板转发:注入事件完成选区 → 编辑器拿到图;右键取消', async ({ app }) => {
  const editor = await editorPage(app);
  await useEditorDelivery(app);
  await requireShield(app);

  // --- 拖选:事件全部走挡板的解析分发路径,不经过 Playwright 的页面鼠标 ---
  const first = await startRegionOverlay(app);
  const overlay = first.overlay;
  const tag = first.tag;

  // 挡板盖住时窗口不能被判定为后台,否则渲染被节流、选区框卡顿
  expect(await overlay.evaluate(() => document.visibilityState)).toBe('visible');
  const frames = await overlay.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let count = 0;
        const tick = () => {
          count += 1;
          if (count >= 3) return resolve(count);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        setTimeout(() => resolve(count), 1000);
      }),
  );
  expect(frames).toBeGreaterThanOrEqual(3);

  const injected = [
    line({ event: 'move', x: 120, y: 90, mods: [] }, tag),
    line({ event: 'down', x: 120, y: 90, button: 'left', clicks: 1, mods: [] }, tag),
    line({ event: 'drag', x: 180, y: 140, mods: [] }, tag),
    line({ event: 'drag', x: 260, y: 190, mods: [] }, tag),
    line({ event: 'drag', x: 340, y: 260, mods: [] }, tag),
    line({ event: 'up', x: 340, y: 260, button: 'left', clicks: 1, mods: [] }, tag),
  ];
  expect(await hook(app, 'shieldInject', injected)).toBe(injected.length);

  await waitForEditorDoc(editor);
  const dims = await canvasSize(editor);
  expect(dims.w).toBeGreaterThan(0);
  expect(dims.h).toBeGreaterThan(0);

  // 选区收尾:挡板先收,窗口随后销毁
  await expect.poll(() => hook(app, 'shieldCovered'), { timeout: 5000 }).toBe(false);
  expect(await hook(app, 'mainWindowCount')).toBe(1);

  // --- 右键取消:助手真实发出的序列是右键 down 再 context → DOM contextmenu ---
  const second = await startRegionOverlay(app);
  const cancelled = [
    line({ event: 'down', x: 200, y: 200, button: 'right', clicks: 1, mods: [] }, second.tag),
    line({ event: 'context', x: 200, y: 200 }, second.tag),
  ];
  expect(await hook(app, 'shieldInject', cancelled)).toBe(cancelled.length);
  await expect.poll(() => hook(app, 'mainWindowCount'), { timeout: 5000 }).toBe(1);
  await expect.poll(() => hook(app, 'shieldCovered'), { timeout: 5000 }).toBe(false);
});

test('真实鼠标:拖选期间前台应用不变;松开后编辑器拿到图', async ({ app }) => {
  const editor = await editorPage(app);
  await useEditorDelivery(app);
  await skipWithoutScreenAccess(app);

  const me = await app.evaluate(() => process.pid);
  let before = await hook(app, 'frontApp');
  if (before.pid === me) {
    // 让出前台:否则"前台不变"是拿自己跟自己比
    await hook(app, 'resignActive');
    before = await hook(app, 'frontApp');
  }
  test.skip(
    (await hook(app, 'shieldAxTrusted')) !== true,
    '需要辅助功能权限才能投递真实鼠标事件,已跳过真实点击的焦点检查',
  );
  expect(before.pid, '拿不到前台应用 pid,无法判断焦点').not.toBeNull();
  expect(before.pid).not.toBe(me);

  const { tag } = await startRegionOverlay(app);
  expect(tag).not.toBe('');

  const from = { x: 120, y: 90 };
  const to = { x: 340, y: 260 };
  const pressed = await hook(app, 'shieldPost', [
    { type: 'move', x: from.x, y: from.y },
    { type: 'down', x: from.x, y: from.y },
    { type: 'move', x: 180, y: 140 },
    { type: 'move', x: 260, y: 200 },
    { type: 'move', x: to.x, y: to.y },
  ]);
  expect(pressed.ok).toBe(true);
  // 松开之前 overlay 必须还开着,焦点检查才有意义
  expect(await hook(app, 'mainWindowCount')).toBe(2);
  const during = await hook(app, 'frontApp');
  expect(during.pid).not.toBe(me);
  expect(during.pid).toBe(before.pid);

  const released = await hook(app, 'shieldPost', [{ type: 'up', x: to.x, y: to.y }]);
  expect(released.ok).toBe(true);
  await waitForEditorDoc(editor);
});

test('挡板自检:真实点击由挡板接住,而不是穿到下层窗口', async ({ app }) => {
  await editorPage(app);
  await skipWithoutScreenAccess(app);
  test.skip(
    (await hook(app, 'shieldAxTrusted')) !== true,
    '需要辅助功能权限才能投递真实点击,已跳过挡板自检',
  );

  // 面板收不到点击时(曾经踩过:NSPanel 的 ignoresMouseEvents 默认是 true)点击会静默
  // 穿到下面的窗口:选区照样能用,只是又回到"点一下就抢前台"。这条自检让它变红。
  const { tag } = await startRegionOverlay(app);
  const selfTest = await hook(app, 'shieldClickSelfTest', tag, 960, 540);
  expect(selfTest, '挡板面板没有收到真实点击').toEqual({ ok: true, down: true, up: true });

  // 自检点击会被转发成一次过小的选区,overlay 按规则取消,不应留下残留窗口
  await expect.poll(() => hook(app, 'mainWindowCount'), { timeout: 5000 }).toBe(1);
  await expect.poll(() => hook(app, 'shieldCovered'), { timeout: 5000 }).toBe(false);
});

test('窗口截图:选择器里没有挡板窗口', async ({ app }) => {
  await editorPage(app);
  await requireShield(app);

  // 先开一次选区再取消:确认挡板收起后,窗口列表里不留 shield 的窗口
  const { overlay } = await startRegionOverlay(app);
  await overlay.keyboard.press('Escape').catch(() => {});
  await expect.poll(() => hook(app, 'mainWindowCount'), { timeout: 5000 }).toBe(1);
  await expect.poll(() => hook(app, 'shieldCovered'), { timeout: 5000 }).toBe(false);

  await hook(app, 'runWindowCapture');
  const picker = await pageWithUrl(app, '/renderer/picker/');
  await picker.waitForSelector('.card');
  const cards = await picker.locator('.card').allTextContents();
  expect(cards.length).toBeGreaterThan(0);
  for (const text of cards) {
    expect(text.toLowerCase()).not.toContain('shield');
  }
  await picker.keyboard.press('Escape').catch(() => {});
  await expect.poll(() => hook(app, 'mainWindowCount'), { timeout: 5000 }).toBe(1);
});
