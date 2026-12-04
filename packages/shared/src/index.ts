/**
 * @snapmate/shared — main ⇄ renderer 之间的 IPC 契约。
 * 两端都只允许 import 这里的类型,不允许私自加通道。
 */

export const APP_NAME = 'SnapMate';

/** main 暴露给 renderer 的桥(由 preload 通过 contextBridge 挂到 window.snapmate) */
export interface SnapmateBridge {
  getInfo(): Promise<AppInfo>;
  /** 测试环境标记(preload 从 process.env 读取;renderer 不可见 env) */
  readonly testMode: boolean;
  /** 全屏截图(开发期冒烟通道;区域截图 overlay 在 M0 后续加入) */
  captureFullscreen(): Promise<CaptureResult>;
  /** 主进程推来的新截图(如托盘/热键触发) */
  onImage(cb: (path: string) => void): () => void;
  /** 导出:复制 PNG 字节到剪贴板 */
  exportCopy(png: Uint8Array): Promise<void>;
  /** 导出:保存 PNG 字节到截图目录 */
  exportSave(png: Uint8Array): Promise<CaptureResult>;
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

/* ---------- overlay(区域截图)契约 ---------- */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OverlayConfirmPayload {
  /** 选中区域所在显示器的 display.id */
  displayId: number;
  /** overlay 窗口本地坐标系的选区 */
  rect: Rect;
}

/** overlay 渲染进程桥(preload 挂到 window.snapmateOverlay) */
export interface OverlayBridge {
  /** 拖选完成,带上已裁剪好的 PNG 字节 */
  confirm(payload: OverlayConfirmPayload, png: Uint8Array): void;
  /** Esc / 无效选区取消 */
  cancel(): void;
}

export function scaleRect(r: Rect, factor: number): Rect {
  return {
    x: Math.round(r.x * factor),
    y: Math.round(r.y * factor),
    width: Math.round(r.width * factor),
    height: Math.round(r.height * factor),
  };
}

/* ---------- 窗口截图契约 ---------- */

/** 某显示器的整屏冻结截图 */
export interface ShotInfo {
  displayId: number;
  /** 截图 PNG 绝对路径 */
  path: string;
  /** 显示器全局边界(点) */
  bounds: Rect;
  scaleFactor: number;
}

/** 可截取的窗口(全局点坐标) */
export interface WindowEntry {
  id: number; // CGWindowID
  title: string;
  owner: string;
  bounds: Rect;
  displayId: number;
}

export interface PickerPayload {
  shots: ShotInfo[];
  windows: WindowEntry[];
}

/**
 * 窗口选择器桥(preload 挂到 window.snapmatePicker)。
 * confirm 复用 OverlayConfirmPayload:rect 为窗口相对其显示器截图的点坐标。
 */
export interface PickerBridge {
  ready(): void;
  onPayload(cb: (payload: PickerPayload) => void): void;
  confirm(payload: OverlayConfirmPayload, png: Uint8Array): void;
  cancel(): void;
}
