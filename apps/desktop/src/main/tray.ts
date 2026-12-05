import { app, Menu, nativeImage, Tray } from 'electron';
import { APP_NAME } from '@snapmate/shared';

export interface TrayHandlers {
  regionCapture: () => void;
  windowCapture: () => void;
  scrollCapture: () => void;
  fullscreenCapture: () => void;
  regionRecording: () => void;
  stopRecording: () => void;
  openLastRecording: () => void;
  openHistory: () => void;
  pinLastCapture: () => void;
  openSettings: () => void;
}

/**
 * 菜单栏托盘。没有图标资源之前用文字占位,
 * 保证常驻应用在菜单栏可见、可点。
 */
export function createTray(h: TrayHandlers): Tray {
  const tray = new Tray(nativeImage.createEmpty());
  if (process.platform === 'darwin') tray.setTitle('◎');
  tray.setToolTip(APP_NAME);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '区域截图 Cmd+Shift+A', click: h.regionCapture },
      { label: '窗口截图 Cmd+Shift+W', click: h.windowCapture },
      { label: '滚动截图… Cmd+Shift+S', click: h.scrollCapture },
      { label: '捕获屏幕(全屏)', click: h.fullscreenCapture },
      { type: 'separator' },
      { label: '录制区域… Cmd+Shift+5', click: h.regionRecording },
      { label: '停止录制', click: h.stopRecording },
      { label: '打开上次录屏', click: h.openLastRecording },
      { type: 'separator' },
      { label: '历史记录', click: h.openHistory },
      { label: '贴图最近截图', click: h.pinLastCapture },
      { label: '设置…', click: h.openSettings },
      { type: 'separator' },
      { label: `退出 ${APP_NAME}`, click: () => app.quit() },
    ]),
  );
  return tray;
}
