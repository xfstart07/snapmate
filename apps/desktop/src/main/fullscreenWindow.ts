import type { BrowserWindow } from 'electron';

type VisibleOptions = NonNullable<
  Parameters<BrowserWindow['setVisibleOnAllWorkspaces']>[1]
> & { skipTransformProcessType?: boolean };

/**
 * 让窗口浮在全屏应用之上,同时保住 Dock 图标。
 *
 * Electron 的 setVisibleOnAllWorkspaces(..., { visibleOnFullScreen: true }) 默认会
 * app.dock.hide(),把应用切成 accessory(native_window_mac.mm 的实现),Dock 图标
 * 就此消失;HUD 预热窗口一建,整个应用就没有 Dock 图标了。
 * skipTransformProcessType 是它未公开的第三选项:只加 FullScreenAuxiliary 集合行为,
 * 不动激活策略。真机验证(macOS 26):窗口仍浮在全屏应用之上,Dock 图标保持可见。
 */
export function floatOverFullscreen(win: BrowserWindow): void {
  const options: VisibleOptions = {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  };
  win.setVisibleOnAllWorkspaces(true, options);
}
