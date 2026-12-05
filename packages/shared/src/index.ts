/**
 * @snapmate/shared — main ⇄ renderer 之间的 IPC 契约。
 * 两端都只允许 import 这里的类型,不允许私自加通道。
 */

export const APP_NAME = 'SnapMate';

/** 截图来源 = 历史文件名前缀,文件即真相 */
export type CaptureSource = 'region' | 'fullscreen' | 'window' | 'merge' | 'import';

export const SOURCE_LABEL: Record<CaptureSource | 'unknown', string> = {
  region: '区域',
  fullscreen: '全屏',
  window: '窗口',
  merge: '合并',
  import: '导入',
  unknown: '其他',
};

/** main 暴露给 renderer 的桥(由 preload 通过 contextBridge 挂到 window.snapmate) */
export interface SnapmateBridge {
  getInfo(): Promise<AppInfo>;
  /** 测试环境标记(preload 从 process.env 读取;renderer 不可见 env) */
  readonly testMode: boolean;
  /** 主进程推来的新截图(如托盘/热键触发) */
  onImage(cb: (path: string) => void): () => void;
  /** 导出:复制 PNG 字节到剪贴板 */
  exportCopy(png: Uint8Array): Promise<void>;
  /** 导出:保存 PNG 字节到截图目录并进历史 */
  exportSave(png: Uint8Array, source: CaptureSource): Promise<CaptureResult>;
  /** 导出:系统保存对话框;用户取消返回 null */
  exportSaveAs(png: Uint8Array): Promise<string | null>;
  /** 暂存渲染结果为临时文件(Quick Access 拖出用;同一文件反复覆盖) */
  stageFile(png: Uint8Array): Promise<string>;
  /** 历史记录(最新的在前) */
  historyList(): Promise<HistoryEntry[]>;
  /** 删除历史记录(移进废纸篓,可找回) */
  historyDelete(id: string): Promise<void>;
  /** 在编辑器中打开一张已有截图 */
  openInEditor(path: string): Promise<void>;
  /** 贴图:把一张截图钉在屏幕最前 */
  pin(path: string): Promise<void>;
  /** 贴图:把渲染结果(标注后的样子)钉在屏幕最前 */
  pinRendered(png: Uint8Array): Promise<void>;
  /** 从本窗口发起拖拽(Quick Access:拖到任意 app) */
  dragOut(path: string): Promise<void>;
  /** 把磁盘上的一张图复制到剪贴板 */
  copyFile(path: string): Promise<void>;
  /** 另存为(系统保存对话框);用户取消返回 null */
  saveFileAs(path: string): Promise<string | null>;
  /** 另存任意字节为文件(导出 GIF 用),返回落盘路径;取消返回 null */
  saveBytesAs(bytes: Uint8Array, name: string): Promise<string | null>;
  /** 在 Finder 中显示一个文件 */
  reveal(path: string): Promise<void>;
  /** 停止录制并打开结果窗口 */
  stopRecording(): Promise<RecordingResult>;
}

/** 录制服务的结果 */
export type RecordingResult =
  | { ok: true; path: string; width: number; height: number }
  | { ok: false; error: string };

export interface HistoryEntry {
  /** 纯数字时间戳字符串,即文件名主体 */
  id: string;
  path: string;
  /** 缩略图(最长边 ≤ 480),列表里只解码它,不碰原图 */
  thumb: string;
  createdAt: number;
  /** 文件名前缀记录的来源 */
  source: CaptureSource | 'unknown';
  width: number;
  height: number;
}

export interface PinState {
  /** 相对逻辑原始尺寸的比例,1 = 截图时的大小 */
  zoom: number;
  /** 0.2 ~ 1 */
  opacity: number;
}

/** 贴图窗口桥(preload 挂到 window.snapmatePin) */
export interface PinBridge {
  close(): void;
  setOpacity(v: number): void;
  /** 相对缩放:乘以 factor */
  zoomBy(factor: number): void;
  /** 绝对缩放 */
  zoomTo(scale: number): void;
  openInEditor(): void;
  copy(): void;
  save(): void;
  /** 方向键微移(逻辑像素) */
  nudge(dx: number, dy: number): void;
  /** 主进程同步状态(右键菜单、边界钳制都会改缩放) */
  onState(cb: (state: PinState) => void): () => void;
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
