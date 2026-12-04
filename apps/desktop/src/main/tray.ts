import { app, Menu, nativeImage, Tray } from 'electron';
import { APP_NAME } from '@snapmate/shared';

/**
 * 菜单栏托盘。没有图标资源之前用文字占位,
 * 保证常驻应用在菜单栏可见、可点。
 */
export function createTray(
  onRegionCapture: () => void,
  onFullscreenCapture: () => void,
  onWindowCapture: () => void,
): Tray {
  const tray = new Tray(nativeImage.createEmpty());
  if (process.platform === 'darwin') tray.setTitle('◎');
  tray.setToolTip(APP_NAME);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '区域截图 Cmd+Shift+A', click: onRegionCapture },
      { label: '窗口截图 Cmd+Shift+W', click: onWindowCapture },
      { label: '捕获屏幕(全屏)', click: onFullscreenCapture },
      { type: 'separator' },
      { label: `退出 ${APP_NAME}`, click: () => app.quit() },
    ]),
  );
  return tray;
}
