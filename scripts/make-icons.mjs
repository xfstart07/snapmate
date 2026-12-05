// 生成 app 图标与菜单栏模板图标:用 Electron 自己把 SVG 渲染成 PNG(项目零图像依赖)。
// 用法:pnpm make:icons(改了 resources/*.svg 后重跑,产物提交进仓库)
import { app, BrowserWindow } from 'electron';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const resources = join(root, 'apps/desktop/resources');

/** iconutil 认可的 iconset 文件名:位图尺寸 → 文件名(同一张位图兼作一半尺寸的 Retina 版) */
const ICONSET_FILES = new Map([
  [16, ['icon_16x16.png']],
  [32, ['icon_16x16@2x.png', 'icon_32x32.png']],
  [64, ['icon_32x32@2x.png']],
  [128, ['icon_128x128.png']],
  [256, ['icon_128x128@2x.png', 'icon_256x256.png']],
  [512, ['icon_256x256@2x.png', 'icon_512x512.png']],
  [1024, ['icon_512x512@2x.png']],
]);

/**
 * 只开一个 offscreen 窗口连续渲染:这版 Electron 在销毁第一个 offscreen
 * 窗口后再建第二个会 ERR_FAILED,复用同一个窗口就绕开了。
 * SVG 自带固定 width/height,用 CSS 铺满渲染窗口,任意尺寸都能等比放大。
 */
async function render(win, svgName, size) {
  win.setContentSize(size, size);
  const svg = readFileSync(join(resources, svgName), 'utf8');
  const html = `<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden">
<style>svg{display:block;width:100vw;height:100vh}</style>${svg}</body></html>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  // 等一帧,确保 SVG 已经绘制
  await new Promise((resolve) => setTimeout(resolve, 200));
  const image = await win.webContents.capturePage();
  if (image.isEmpty()) throw new Error(`${svgName} 捕获为空`);
  const captured = image.getSize();
  if (captured.width !== size || captured.height !== size) {
    throw new Error(`${svgName}@${size} 捕获成了 ${captured.width}x${captured.height}`);
  }
  return image;
}

app.whenReady().then(async () => {
  let win = null;
  try {
    win = new BrowserWindow({
      width: 1024,
      height: 1024,
      show: false,
      frame: false,
      transparent: true,
      webPreferences: { offscreen: true },
    });
    const icon = await render(win, 'icon.svg', 1024);
    writeFileSync(join(resources, 'icon.png'), icon.toPNG());
    console.log(`[icons] icon.png ${icon.getSize().width}x${icon.getSize().height}`);

    // 每个尺寸按目标像素直接渲染 SVG,不从 1024 缩下去:小图标里的细线更干净
    const iconset = join(resources, 'icon.iconset');
    rmSync(iconset, { recursive: true, force: true });
    mkdirSync(iconset, { recursive: true });
    for (const [size, files] of ICONSET_FILES) {
      const png = (await render(win, 'icon.svg', size)).toPNG();
      for (const name of files) writeFileSync(join(iconset, name), png);
    }
    execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(resources, 'icon.icns')]);
    rmSync(iconset, { recursive: true, force: true });
    console.log(`[icons] icon.icns ${[...ICONSET_FILES.keys()].join('/')}(${ICONSET_FILES.size} 张位图)`);

    // 菜单栏图标是模板图(纯黑 + alpha),由系统按明暗主题着色
    const trayBig = await render(win, 'tray.svg', 1024);
    const tray2x = trayBig.resize({ width: 36, height: 36, quality: 'best' });
    const tray1x = trayBig.resize({ width: 18, height: 18, quality: 'best' });
    writeFileSync(join(resources, 'trayTemplate@2x.png'), tray2x.toPNG());
    writeFileSync(join(resources, 'trayTemplate.png'), tray1x.toPNG());
    console.log('[icons] trayTemplate.png 18x18 / trayTemplate@2x.png 36x36');
    app.quit();
  } catch (err) {
    // 未捕获异常会让 Electron 挂着不退,脚本永远等下去
    console.error('[icons] 失败:', err);
    app.exit(1);
  } finally {
    win?.destroy();
  }
});

// 兜底:GPU/offscreen 异常时也不能把终端卡死
setTimeout(() => {
  console.error('[icons] 超时退出');
  app.exit(1);
}, 60_000);
