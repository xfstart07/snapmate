import { readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from './harness';
import { editorPage, hook, skipWithoutScreenAccess } from './harness';

/** 等某个页面路径的窗口出现 */
async function windowWithPath(app: Awaited<typeof app>, fragment: string) {
  await expect
    .poll(async () => (await app.windows()).some((w) => w.url().includes(fragment)), {
      timeout: 20000,
      intervalMs: 400,
    })
    .toBe(true);
  return (await app.windows()).find((w) => w.url().includes(fragment))!;
}

test('录屏:区域选择 → 控制条计时 → 停止落盘 MP4 → 导出 GIF', async ({ app }) => {
  const editor = await editorPage(app);
  await skipWithoutScreenAccess(app);

  // overlay 选区 → 原生助手开录
  await hook(app, 'recordRegion');
  const overlay = await app.waitForEvent('window');
  await overlay.waitForSelector('#bg');
  await overlay.mouse.move(300, 300);
  await overlay.mouse.down();
  await overlay.mouse.move(800, 600, { steps: 5 });
  await overlay.mouse.up();

  // 控制条窗口出现 = RECORDING 握手完成
  const control = await windowWithPath(app, '/recorder/');
  await control.waitForSelector('#time');
  const t0 = await control.locator('#time').textContent();
  await expect
    .poll(() => control.locator('#time').textContent(), { timeout: 6000 })
    .not.toBe(t0); // 计时在走

  // 点控制条上的停止 → 结果窗口
  await control.locator('#stop').click();
  const result = await windowWithPath(app, '/recording/');
  await result.waitForSelector('#video');

  // 元信息:时长与尺寸(选区 500×300 逻辑点 × 2 = 1000×600 像素)
  await result.waitForFunction(
    () => {
      const v = document.querySelector('#video');
      return v !== null && v.readyState >= 2 && Number.isFinite(v.duration) && v.duration > 0;
    },
    undefined,
    { timeout: 15000 },
  );
  const info = await result.evaluate(() => {
    const v = document.querySelector('#video');
    return { duration: v.duration, width: v.videoWidth, height: v.videoHeight };
  });
  expect(info.duration).toBeGreaterThan(1);
  expect(info.width).toBe(1000);
  expect(info.height).toBe(600);

  // MP4 文件真实存在且非空
  const file = decodeURIComponent(new URL(result.url()).searchParams.get('file')!);
  const size = (await stat(file)).size;
  expect(size).toBeGreaterThan(1024); // 时长已断言 >1s;静态画面压缩后可以很小

  // 导出 GIF:按钮走完进度 → toast 报路径 → GIF 文件头正确
  await result.click('#gif');
  await expect
    .poll(() => result.locator('#toast').textContent(), { timeout: 30000 })
    .toContain('已导出');
  const gifName = ((await result.locator('#toast').textContent()) ?? '').replace('已导出 ', '').trim();
  // 测试模式下另存为直接落到截图目录
  const gifPath = join(tmpdir(), 'snapmate', gifName);
  const gif = await stat(gifPath);
  expect(gif.size).toBeGreaterThan(1024);
  const header = await readFile(gifPath);
  expect(header.subarray(0, 3).toString('latin1')).toBe('GIF');

  // 主进程零未捕获异常(teardown 会再断言一次)
  expect(await hook(app, 'mainErrors')).toEqual([]);
});
