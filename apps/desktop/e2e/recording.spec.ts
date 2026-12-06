import { readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, pageWithUrl, test } from './harness';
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


test('录屏:摄像头气泡与点击/按键高亮随录制出现', async ({ app }) => {
  test.setTimeout(90_000);
  await editorPage(app);
  await skipWithoutScreenAccess(app);
  await hook(app, 'setSettings', {
    recordCamera: true,
    recordClicks: true,
    recordKeys: true,
  });

  await hook(app, 'recordRegion');
  const overlay = await app.waitForEvent('window');
  await overlay.waitForSelector('#bg');
  await overlay.mouse.move(300, 300);
  await overlay.mouse.down();
  await overlay.mouse.move(800, 600, { steps: 5 });
  await overlay.mouse.up();

  // 两个叠加层都必须在录制开始前上屏(SCK 才能枚举到并 --keep 保留)
  const camera = await pageWithUrl(app, '/renderer/camera/');
  const input = await pageWithUrl(app, '/renderer/input/');
  await expect
    .poll(
      () =>
        camera.evaluate(() => {
          const canvas = document.querySelector('#view') as HTMLCanvasElement;
          const fallback = document.querySelector('#fallback') as HTMLDivElement;
          const ctx = canvas.getContext('2d')!;
          const center = ctx.getImageData(320, 320, 1, 1).data;
          const corner = ctx.getImageData(2, 2, 1, 1).data;
          const hook = (
            window as unknown as {
              __snapmateCamera: { state(): string; frames(): number };
            }
          ).__snapmateCamera;
          return {
            state: hook.state(),
            canvas: canvas.width,
            hasFrames: hook.frames() > 0,
            fallbackHidden: fallback.hidden,
            bodyBg: getComputedStyle(document.body).backgroundColor,
            centerAlpha: center[3],
            cornerAlpha: corner[3],
          };
        }),
      { timeout: 15000 },
    )
    .toEqual({
      state: 'live',
      canvas: 640,
      hasFrames: true,
      fallbackHidden: true,
      bodyBg: 'rgba(0, 0, 0, 0)',
      centerAlpha: 255,
      cornerAlpha: 0,
    });

  const control = await windowWithPath(app, '/recorder/');
  await control.waitForSelector('#time');

  // 输入助手需要系统辅助功能信任,e2e 里直接走同一条 IPC 把事件喂给叠加层渲染
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((item) =>
      item.webContents.getURL().includes('/renderer/input/'),
    );
    win?.webContents.send('recording:input', { kind: 'click', x: 160, y: 120, button: 'left' });
    win?.webContents.send('recording:input', { kind: 'key', key: 'K', mods: ['cmd'] });
  });
  await expect
    .poll(() =>
      input.evaluate(
        () => (window as unknown as { __snapmateInput: { stat(): unknown } }).__snapmateInput.stat(),
      ),
    )
    .toEqual({ rings: 1, key: '⌘K' });
  // 让涟漪/键帽真的画进下一帧再停,顺便覆盖动画存在的时间窗
  await input.waitForTimeout(250);

  await control.locator('#stop').click();
  const result = await windowWithPath(app, '/recording/');
  await result.waitForSelector('#video');
  await result.waitForFunction(
    () => {
      const v = document.querySelector('#video');
      return v !== null && v.readyState >= 2 && Number.isFinite(v.duration) && v.duration > 0;
    },
    undefined,
    { timeout: 15000 },
  );
  const info = await result.evaluate(() => {
    const v = document.querySelector('#video') as HTMLVideoElement;
    return { width: v.videoWidth, height: v.videoHeight };
  });
  expect(info.width).toBe(1000);
  expect(info.height).toBe(600);

  // 停止后叠加层必须收干净,不能留在屏幕上
  await expect
    .poll(async () => (await app.windows()).some((w) => w.url().includes('/renderer/input/')))
    .toBe(false);
  await expect
    .poll(async () => (await app.windows()).some((w) => w.url().includes('/renderer/camera/')))
    .toBe(false);
  expect(await hook(app, 'mainErrors')).toEqual([]);
});
