import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  canvasDrag,
  editorDoc,
  editorPage,
  expect,
  expectClipboardPng,
  hook,
  pageWithUrl,
  skipWithoutScreenAccess,
  test,
  useEditorDelivery,
  waitForEditorDoc,
  type ElectronApplication,
  type Page,
} from './harness';

/**
 * 速览 HUD:默认截图去向。用例覆盖"不抢前台、可操作、能拖出、设置联动"。
 * 串行由 playwright.config 的 workers:1 保证。
 */

interface BridgePage {
  snapmate: { historyList(): Promise<Array<{ id: string; path: string }>> };
}

/** 去掉 0/O、1/I/L 这些 OCR 容易认错的字符 */
const TOKEN_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function ocrToken(): string {
  const suffix = Array.from(
    { length: 6 },
    () => TOKEN_ALPHABET[Math.floor(Math.random() * TOKEN_ALPHABET.length)],
  ).join('');
  return `SNAPMATE-${suffix}`;
}

async function startRegion(
  app: ElectronApplication,
  from = { x: 80, y: 60 },
  to = { x: 560, y: 420 },
): Promise<void> {
  await hook(app, 'runRegionCapture');
  const overlay = await app.waitForEvent('window');
  await overlay.waitForSelector('#bg');
  await overlay.mouse.move(from.x, from.y);
  await overlay.mouse.down();
  await overlay.mouse.move(to.x, to.y, { steps: 6 });
  await overlay.mouse.up();
}

async function hudPage(app: ElectronApplication): Promise<Page> {
  await expect
    .poll(
      async () => (await app.windows()).some((win) => win.url().includes('/renderer/hud/')),
      { timeout: 10000, intervalMs: 200 },
    )
    .toBe(true);
  return (await app.windows()).find((win) => win.url().includes('/renderer/hud/'))!;
}

async function waitForHud(app: ElectronApplication): Promise<Page> {
  await expect.poll(() => hook(app, 'hudVisible'), { timeout: 10000, intervalMs: 100 }).toBe(true);
  const page = await hudPage(app);
  await page.waitForSelector('[data-action="copy"]');
  return page;
}

/** HUD 窗口内容区的全局原点(无边框窗,contentBounds 即窗口内容坐标) */
async function hudOrigin(app: ElectronApplication): Promise<{ x: number; y: number }> {
  const bounds = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((item) =>
      item.webContents.getURL().includes('/renderer/hud/'),
    );
    return win ? win.getContentBounds() : null;
  });
  if (!bounds) throw new Error('HUD 窗口不存在');
  return { x: bounds.x, y: bounds.y };
}

/** 把页面坐标换算成全局点并按挡板协议注入一次点击 */
async function clickInHud(
  app: ElectronApplication,
  page: Page,
  selector: string,
): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`HUD 元素不可见: ${selector}`);
  const origin = await hudOrigin(app);
  const x = Math.round(origin.x + box.x + box.width / 2);
  const y = Math.round(origin.y + box.y + box.height / 2);
  const injected = [
    JSON.stringify({ event: 'down', tag: 'hud', x, y, button: 'left', clicks: 1, mods: [] }),
    JSON.stringify({ event: 'up', tag: 'hud', x, y, button: 'left', clicks: 1, mods: [] }),
  ];
  expect(await hook(app, 'shieldInject', injected)).toBe(injected.length);
}

/** HUD 交互依赖挡板:助手缺失时显式跳过,并等它真的盖住窗口 */
async function requireHudShield(app: ElectronApplication): Promise<void> {
  test.skip(
    (await hook(app, 'shieldAxTrusted')) === null,
    '挡板助手不可用(swiftc 未编译或无法启动),跳过 HUD 点击用例;运行 pnpm build:native 后重试',
  );
  await expect.poll(() => hook(app, 'shieldCovered'), { timeout: 5000 }).toBe(true);
}

function pngSize(bytes: Buffer): { width: number; height: number } {
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

async function clipboardPngSize(
  app: ElectronApplication,
): Promise<{ width: number; height: number } | null> {
  return app.evaluate(async ({ clipboard }) => {
    const item = (await clipboard.read()).find((entry) => entry.types.includes('image/png'));
    if (!item) return null;
    const blob = (await item.getType('image/png')) as unknown as Blob;
    const buffer = await blob.arrayBuffer();
    const view = new DataView(buffer);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  });
}

test('默认:截图后浮出 HUD,编辑器不拿图,前台应用不变', async ({ app }) => {
  const editor = await editorPage(app);
  await skipWithoutScreenAccess(app);
  const me = await app.evaluate(() => process.pid);

  // 先让出前台:否则"前台不变"是拿自己跟自己比
  await hook(app, 'resignActive');
  const before = await hook(app, 'frontApp');
  expect(before.pid, '拿不到前台应用 pid,无法判断焦点').not.toBeNull();
  expect(before.pid).not.toBe(me);

  await startRegion(app);
  const page = await waitForHud(app);

  // 完成卡:自动复制角标 + 原图尺寸 + 带文字的动作条
  await expect(page.locator('.thumb-status')).toHaveText('已复制');
  await expect(page.locator('.thumb-size')).toHaveText(/^\d+ × \d+$/);
  expect(await page.locator('.bar .lbl').allTextContents()).toEqual([
    '复制',
    '保存',
    '贴图',
    '标注',
    '取字',
    '设置',
    '关闭',
  ]);

  const payload = await hook(app, 'hudPayload');
  expect(payload).not.toBeNull();
  const history = await editor.evaluate(
    () => (window as unknown as BridgePage).snapmate.historyList(),
  );
  expect(history.some((entry) => entry.path === payload!.path)).toBe(true);

  // 编辑器没有被推图
  expect(await editorDoc(editor)).toBeNull();

  // 前台仍是截图前那个应用
  const after = await hook(app, 'frontApp');
  expect(after.pid).toBe(before.pid);

  // 挡板盖住时页面不能被判定为后台(否则渲染与倒计时会被节流)
  await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible');
});

test('截图完成即自动复制:不点按钮,剪贴板里已是这张 PNG', async ({ app }) => {
  // 先等编辑器就绪,确保应用已完成启动;否则紧接着的选区窗口可能还没建好
  await editorPage(app);
  await skipWithoutScreenAccess(app);
  // 系统剪贴板跨用例共享;先清空,否则会读到上一次运行留下的 PNG
  await app.evaluate(({ clipboard }) => clipboard.clear());

  await startRegion(app);
  await waitForHud(app);
  const payload = (await hook(app, 'hudPayload'))!;

  await expectClipboardPng(app);
  expect(await clipboardPngSize(app)).toEqual(pngSize(readFileSync(payload.path)));
});

test('点 HUD 复制:剪贴板是与截图同尺寸的 PNG,随后自动收起', async ({ app }) => {
  await editorPage(app);
  await skipWithoutScreenAccess(app);
  await startRegion(app);
  const page = await waitForHud(app);
  await requireHudShield(app);

  const payload = (await hook(app, 'hudPayload'))!;
  const filePng = pngSize(readFileSync(payload.path));
  // 系统剪贴板在用例之间是共享的;先清空,否则会读到上一次运行留下的 PNG
  await app.evaluate(({ clipboard }) => clipboard.clear());

  await clickInHud(app, page, '[data-action="copy"]');
  await expectClipboardPng(app);
  expect(await clipboardPngSize(app)).toEqual(filePng);

  // feedback 1.6s 后收起
  await expect.poll(() => hook(app, 'hudVisible'), { timeout: 8000 }).toBe(false);
});

test('HUD 显示时 ⌘C 直接复制、Esc 收起', async ({ app }) => {
  await editorPage(app);
  await skipWithoutScreenAccess(app);
  await startRegion(app);
  await waitForHud(app);
  const payload = (await hook(app, 'hudPayload'))!;
  await app.evaluate(({ clipboard }) => clipboard.clear());

  // 系统级按键要靠 osascript,需要辅助功能权限:没有就显式跳过,不静默。
  // 先起 HUD 再发键,这样发出去的每一下都是用例要验证的动作,没有多余的按键落到别的应用
  try {
    execFileSync('osascript', [
      '-e',
      'tell application "System Events" to keystroke "c" using command down',
    ]);
  } catch {
    test.skip(true, 'osascript 没有辅助功能权限,无法投递系统级 ⌘C,已跳过');
  }
  await expectClipboardPng(app);
  expect(await clipboardPngSize(app)).toEqual(pngSize(readFileSync(payload.path)));
  await expect.poll(() => hook(app, 'hudState')).toBe('feedback');

  execFileSync('osascript', ['-e', 'tell application "System Events" to key code 53']);
  await expect.poll(() => hook(app, 'hudVisible'), { timeout: 5000 }).toBe(false);
});

test('缩略图拖出:挡板原生会话把本次截图路径交给系统', async ({ app }) => {
  await editorPage(app);
  await skipWithoutScreenAccess(app);
  await startRegion(app);
  await waitForHud(app);
  test.skip(
    (await hook(app, 'shieldAxTrusted')) !== true,
    '需要辅助功能权限才能投递真实鼠标事件,已跳过拖出用例',
  );
  await expect.poll(() => hook(app, 'shieldCovered'), { timeout: 5000 }).toBe(true);

  const payload = (await hook(app, 'hudPayload'))!;
  const origin = await hudOrigin(app);
  // 缩略图在窗口里的位置 = 窗口 inset 12 + 面板 padding 12
  const x = Math.round(origin.x + 24 + payload.width / 2);
  const y = Math.round(origin.y + 24 + payload.height / 2);
  const posted = await hook(app, 'shieldPost', [
    { type: 'move', x, y },
    { type: 'down', x, y },
    { type: 'drag', x: x + 12, y: y + 12 },
    { type: 'drag', x: x + 24, y: y + 18 },
    { type: 'up', x: x + 24, y: y + 18 },
  ]);
  expect(posted.ok).toBe(true);
  await expect
    .poll(() => hook(app, 'hudDragLog'), { timeout: 8000 })
    .toContain(payload.path);
});

test('提取文字:识别结果进剪贴板,feedback 后自动收起', async ({ app }) => {
  const editor = await editorPage(app);
  await skipWithoutScreenAccess(app);
  const scratch = mkdtempSync(join(tmpdir(), 'snapmate-hud-ocr-'));
  try {
    const token = ocrToken();
    const dataUrl = await editor.evaluate((text: string) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 400;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#101014';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 64px -apple-system, "Helvetica Neue", sans-serif';
      ctx.fillText(text, 70, 150);
      ctx.font = '48px "PingFang SC", sans-serif';
      ctx.fillText('识别图片中的文字', 70, 260);
      return canvas.toDataURL('image/png');
    }, token);
    const fixture = join(scratch, 'hud-ocr.png');
    writeFileSync(fixture, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));

    await editor.evaluate(
      (path: string) =>
        (window as unknown as { snapmate: { openInEditor(p: string): Promise<void> } }).snapmate.openInEditor(
          path,
        ),
      fixture,
    );
    await expect
      .poll(async () => (await editorDoc(editor))?.imageKey, { timeout: 15000 })
      .toBe(fixture);

    // 截图前编辑器会自己收起(不能把命令中心拍进去);改用贴图窗把文字放到屏幕上
    await editor.evaluate(
      (path: string) =>
        (window as unknown as { snapmate: { pin(p: string): Promise<void> } }).snapmate.pin(path),
      fixture,
    );
    const pin = await pageWithUrl(app, '/renderer/pin/');
    await pin.waitForSelector('img');
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((item) =>
        item.webContents.getURL().includes('/renderer/pin/'),
      );
      win?.setBounds({ x: 60, y: 60, width: 1200, height: 400 });
    });
    await new Promise((resolve) => setTimeout(resolve, 300));

    await startRegion(app, { x: 70, y: 70 }, { x: 1150, y: 400 });

    const page = await waitForHud(app);
    await requireHudShield(app);
    await clickInHud(app, page, '[data-action="ocr"]');

    await expect
      .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()), {
        timeout: 30000,
        intervalMs: 400,
      })
      .toContain(token);
    await expect.poll(() => hook(app, 'hudVisible'), { timeout: 10000 }).toBe(false);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('自动消失:约 8 秒后收起,挡板一起撤掉', async ({ app }) => {
  await editorPage(app);
  await skipWithoutScreenAccess(app);
  await startRegion(app);
  await waitForHud(app);

  await expect
    .poll(() => hook(app, 'hudVisible'), { timeout: 12000, intervalMs: 250 })
    .toBe(false);
  expect(await hook(app, 'hudState')).toBe('hidden');
});

test('afterCapture:editor → 截图直接进编辑器,HUD 不出现', async ({ app }) => {
  const editor = await editorPage(app);
  await useEditorDelivery(app);
  await skipWithoutScreenAccess(app);

  await startRegion(app);
  await waitForEditorDoc(editor);
  expect(await hook(app, 'hudVisible')).toBe(false);
  expect(await hook(app, 'hudState')).toBe('hidden');
});

test('完成:从速览卡进编辑器,完成后带着成品回到速览卡', async ({ app }) => {
  const editor = await editorPage(app);
  await useEditorDelivery(app);
  await skipWithoutScreenAccess(app);
  await hook(app, 'setSettings', { afterCapture: 'hud' });

  await startRegion(app);
  await waitForHud(app);
  await hook(app, 'hudAction', 'edit');
  await waitForEditorDoc(editor);

  // 标注一笔再完成:编辑器收起,速览卡带着成品重新出现
  await editor.click('#tb-rect');
  await canvasDrag(editor, 0.2, 0.2, 0.5, 0.5);
  await editor.click('#act-done');

  await expect.poll(() => editor.isClosed()).toBe(true);
  await expect.poll(() => hook(app, 'hudVisible'), { timeout: 12000 }).toBe(true);
  await expectClipboardPng(app);
});

test('设置窗口里的「截图后」切换后立刻影响下一次截图', async ({ app }) => {
  await editorPage(app);
  await skipWithoutScreenAccess(app);

  const appeared = app.waitForEvent('window');
  await hook(app, 'openSettings');
  const win = await appeared;
  await win.waitForSelector('#after-capture button');
  await win.click('#after-capture button:has-text("编辑器")');
  await expect(win.locator('#after-capture button[aria-checked="true"]')).toHaveText('编辑器');
  expect(await hook(app, 'getSettings')).toEqual({
    afterCapture: 'editor',
    historyDays: 30,
    recordMic: false,
    recordCamera: false,
    recordClicks: false,
    recordKeys: false,
  });

  const editor = await editorPage(app);
  await startRegion(app);
  await waitForEditorDoc(editor);
  expect(await hook(app, 'hudVisible')).toBe(false);
});

test('焦点恢复:截图前本应用在前台,HUD 出现后前台仍是本进程', async ({ app }) => {
  await editorPage(app);
  await skipWithoutScreenAccess(app);
  const me = await app.evaluate(() => process.pid);

  // 设置窗口是普通窗口,打开即激活应用:此时前台一定是 SnapMate
  const appeared = app.waitForEvent('window');
  await hook(app, 'openSettings');
  await appeared;
  await expect
    .poll(async () => (await hook(app, 'frontApp')).pid, { timeout: 8000, intervalMs: 200 })
    .toBe(me);

  await startRegion(app);
  await waitForHud(app);
  await expect
    .poll(async () => (await hook(app, 'frontApp')).pid, { timeout: 8000, intervalMs: 200 })
    .toBe(me);
});

test('HUD 的自动收起不会拆掉新一轮选区的挡板', async ({ app }) => {
  await editorPage(app);
  await skipWithoutScreenAccess(app);
  await startRegion(app);
  await waitForHud(app);
  await requireHudShield(app);

  // 复制后 HUD 进入 feedback,1.6 秒后自己收起。趁这期间开下一次选区:
  // 挡板此时归选区所有,HUD 迟到的 uncover 不能把选区扒光(真机上会因此激活应用)
  await hook(app, 'hudAction', 'copy');
  await hook(app, 'runRegionCapture');
  const overlay = await app.waitForEvent('window');
  await overlay.waitForSelector('#bg');
  await expect.poll(() => hook(app, 'shieldCovered'), { timeout: 5000 }).toBe(true);

  // 等过 HUD 的 feedback 与收起时间,挡板必须仍是选区的
  await new Promise((resolve) => setTimeout(resolve, 2200));
  expect(await hook(app, 'shieldCovered')).toBe(true);
  expect(await hook(app, 'hudVisible')).toBe(false);

  await overlay.keyboard.press('Escape').catch(() => {});
  await expect.poll(() => hook(app, 'shieldCovered'), { timeout: 5000 }).toBe(false);
});

test('HUD 模式下历史页开着,新截图也会出现在列表里', async ({ app }) => {
  await editorPage(app);
  await skipWithoutScreenAccess(app);
  const opened = app.waitForEvent('window');
  await hook(app, 'openHistory');
  const history = await opened;
  await history.waitForSelector('#empty .lead');
  await expect(history.locator('.card')).toHaveCount(0);

  // HUD 不经过编辑器,历史页不能停在旧列表上
  await startRegion(app);
  await waitForHud(app);
  await expect(history.locator('.card')).toHaveCount(1);
});
