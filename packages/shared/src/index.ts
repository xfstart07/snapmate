/**
 * @snapmate/shared — main ⇄ renderer 之间的 IPC 契约。
 * 两端都只允许 import 这里的类型,不允许私自加通道。
 */

export const APP_NAME = 'SnapMate';

/** main 暴露给 renderer 的桥(由 preload 通过 contextBridge 挂到 window.snapmate) */
export interface SnapmateBridge {
  getInfo(): Promise<AppInfo>;
  /** 全屏截图(开发期冒烟通道;区域截图 overlay 在 M0 后续加入) */
  captureFullscreen(): Promise<CaptureResult>;
  /** 主进程推来的新截图(如托盘/热键触发) */
  onImage(cb: (path: string) => void): () => void;
}

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
}

export interface CaptureResult {
  /** 截图 PNG 的绝对路径 */
  path: string;
}
