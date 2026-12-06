import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { access, readFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, pageWithUrl, test, type ElectronApplication, type Page } from './harness';
import { editorPage, hook } from './harness';

/** 测试环境的数据目录(与 src/main/index.ts 的 SNAPMATE_TEST 分支一致) */
const TEST_DATA_DIR = join(tmpdir(), 'snapmate-e2e');
const SETTINGS_FILE = join(TEST_DATA_DIR, 'settings.json');

/** 与 main 的 DEFAULT_SETTINGS 对齐;每个用例只写出自己关心的差异 */
const DEFAULTS = {
  afterCapture: 'hud',
  historyDays: 30,
  recordMic: false,
  recordCamera: false,
  recordClicks: false,
  recordKeys: false,
} as const;
const defaults = (patch: Record<string, unknown> = {}) => ({ ...DEFAULTS, ...patch });

interface SettingsPageHook {
  snapmate: {
    historyList(): Promise<Array<{ id: string; path: string }>>;
  };
}

/** 从编辑器页走同一份 preload 桥读历史(= 设置窗口将来拿数据的路径) */
function historyList(page: Page): Promise<Array<{ id: string; path: string }>> {
  return page.evaluate(
    () => (window as unknown as SettingsPageHook).snapmate.historyList(),
  );
}

/** 用编辑器页面自己的 canvas 画一张内容已知的 PNG,落到磁盘(与 ocr.spec 同一做法) */
async function pngFixture(editor: Page, dir: string): Promise<string> {
  const dataUrl = await editor.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 80;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#101014';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#4d9fff';
    ctx.fillRect(16, 16, 88, 48);
    return canvas.toDataURL('image/png');
  });
  const file = join(dir, 'settings-fixture.png');
  writeFileSync(file, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
  return file;
}

/** 打开设置窗口并等页面就绪(先等编辑器窗口:main 的测试钩子在 whenReady 里才注册) */
async function openSettings(app: ElectronApplication): Promise<Page> {
  await editorPage(app);
  await hook(app, 'openSettings');
  const win = await pageWithUrl(app, '/renderer/settings/');
  await win.waitForSelector('.seg button');
  return win;
}

test('设置:打开窗口,当前保留天数以选中态显示', async ({ app }) => {
  const win = await openSettings(app);
  await expect(win).toHaveTitle('SnapMate 设置');
  await expect(win.locator('#history-days button[aria-checked="true"]')).toHaveText('30 天');
});

test('设置:点「7 天」→ 返回新值并原子落盘', async ({ app }) => {
  const win = await openSettings(app);
  await win.click('.seg button:has-text("7 天")');

  await expect
    .poll(() => hook(app, 'getSettings'))
    .toEqual(defaults({ historyDays: 7 }));
  await expect(win.locator('#history-days button[aria-checked="true"]')).toHaveText('7 天');
  expect(JSON.parse(await readFile(SETTINGS_FILE, 'utf8'))).toEqual(defaults({ historyDays: 7 }));
});

test('设置:缩短保留期立即清理过期历史(原文件删除)', async ({ app }) => {
  const editor = await editorPage(app);
  const scratch = mkdtempSync(join(tmpdir(), 'snapmate-settings-fixture-'));
  try {
    const imported = await hook(app, 'importIntoHistory', await pngFixture(editor, scratch));
    expect(imported).not.toBeNull();

    const entry = (await historyList(editor)).find((item) => item.id === imported!.id);
    expect(entry).toBeDefined();

    // 把这条历史改成 10 天前,再把保留期从默认 30 天改到 7 天
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 3600 * 1000);
    await utimes(entry!.path, tenDaysAgo, tenDaysAgo);
    expect(await hook(app, 'setSettings', { historyDays: 7 })).toEqual(
      defaults({ historyDays: 7 }),
    );

    await expect
      .poll(async () => (await historyList(editor)).some((item) => item.id === entry!.id))
      .toBe(false);
    await expect(access(entry!.path)).rejects.toThrow();
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('设置:非法值被回落成默认,不抛', async ({ app }) => {
  await editorPage(app);
  expect(await hook(app, 'setSettings', { historyDays: -5 })).toEqual(defaults());
  expect(await hook(app, 'getSettings')).toEqual(defaults());
});

test('设置:录屏开关点击后写回 store 并落盘', async ({ app }) => {
  const win = await openSettings(app);
  await win.click('#record-camera');
  await win.click('#record-clicks');
  await win.click('#record-keys');

  await expect
    .poll(() => hook(app, 'getSettings'))
    .toEqual(defaults({ recordCamera: true, recordClicks: true, recordKeys: true }));
  await expect(win.locator('#record-camera')).toHaveAttribute('aria-checked', 'true');
  expect(JSON.parse(await readFile(SETTINGS_FILE, 'utf8'))).toEqual(
    defaults({ recordCamera: true, recordClicks: true, recordKeys: true }),
  );

  // 再点一次关掉,状态与磁盘同步回落
  await win.click('#record-camera');
  await expect(win.locator('#record-camera')).toHaveAttribute('aria-checked', 'false');
  await expect
    .poll(() => hook(app, 'getSettings'))
    .toEqual(defaults({ recordClicks: true, recordKeys: true }));
});

test('设置:main 侧改录屏开关,页面跟着变', async ({ app }) => {
  const win = await openSettings(app);
  await hook(app, 'setSettings', { recordMic: true });
  await expect(win.locator('#record-mic')).toHaveAttribute('aria-checked', 'true');
});

test('设置:重复打开是单例,窗口数不增加', async ({ app }) => {
  const win = await openSettings(app);
  await win.waitForSelector('#history-days button[aria-checked="true"]');
  const before = await hook(app, 'mainWindowCount');

  await hook(app, 'openSettings');
  expect(await hook(app, 'mainWindowCount')).toBe(before);
});

test('设置:main 侧改值,已打开的窗口选中态跟着变', async ({ app }) => {
  const win = await openSettings(app);
  await expect(win.locator('#history-days button[aria-checked="true"]')).toHaveText('30 天');

  await hook(app, 'setSettings', { historyDays: 90 });
  await expect(win.locator('#history-days button[aria-checked="true"]')).toHaveText('90 天');
});

/** 历史页在测试模式下暴露的状态快照(renderer/history/src/main.ts 末尾) */
function historyStat(page: Page): Promise<string> {
  return page.evaluate(
    () => (window as unknown as { __snapmateHistory: { stat(): string } }).__snapmateHistory.stat(),
  );
}

test('设置:历史页底部的保留期文案跟着设置变', async ({ app }) => {
  await editorPage(app);
  await hook(app, 'openHistory');
  const win = await pageWithUrl(app, '/renderer/history/');
  await win.waitForSelector('#status');

  await expect.poll(() => historyStat(win)).toContain('保留 30 天');
  await hook(app, 'setSettings', { historyDays: 7 });
  await expect.poll(() => historyStat(win)).toContain('保留 7 天');
  await hook(app, 'setSettings', { historyDays: 0 });
  await expect.poll(() => historyStat(win)).toContain('永久保留');
});
