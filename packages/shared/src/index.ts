/**
 * @snapmate/shared — main ⇄ renderer 之间的 IPC 契约。
 * 两端都只允许 import 这里的类型,不允许私自加通道。
 */

export const APP_NAME = 'SnapMate';

/** 截图中心的入口;main 侧用同一张表验证 renderer 发来的字符串 */
export const CAPTURE_MODES = ['region', 'window', 'scroll', 'fullscreen', 'recording', 'ocr'] as const;
export type CaptureMode = (typeof CAPTURE_MODES)[number];

/** 截图来源 = 历史文件名前缀,文件即真相 */
export type CaptureSource =
  | 'region'
  | 'fullscreen'
  | 'window'
  | 'merge'
  | 'import'
  | 'scroll';

export const SOURCE_LABEL: Record<CaptureSource | 'unknown', string> = {
  region: '区域',
  fullscreen: '全屏',
  window: '窗口',
  merge: '合并',
  import: '导入',
  scroll: '滚动',
  unknown: '其他',
};

/** 可自定义的全局快捷键 */
export const SHORTCUT_ACTIONS = ['region', 'window', 'scroll', 'recording', 'history'] as const;
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];

/** main 注册完快捷键后的真实结果;registered=false 表示被别的应用占用 */
export interface ShortcutStatus {
  action: ShortcutAction;
  accelerator: string;
  registered: boolean;
}

/** 导出图片的编码格式;JPEG 只影响「另存为/保存到文件」,历史仍存 PNG */
export type ExportFormat = 'png' | 'jpeg';

export type PermissionKind = 'screen' | 'accessibility' | 'microphone' | 'camera';
export type PermissionState = 'granted' | 'denied' | 'not-determined';

export interface PermissionStatus {
  kind: PermissionKind;
  state: PermissionState;
}

/**
 * 用户设置:main 是唯一 owner,renderer 只读快照、发意图。
 * 新增设置项 = 这里加字段 + main/settings.ts 的校验表加一行。
 */
export interface Settings {
  /** 截图完成后去哪;默认 'hud'(右下角速览,不抢前台) */
  afterCapture: 'hud' | 'editor';
  /** 历史保留天数;0 = 永久 */
  historyDays: number;
  /** 录屏时录入麦克风 */
  recordMic: boolean;
  /** 录屏时显示摄像头气泡 */
  recordCamera: boolean;
  /** 录屏时高亮点击 */
  recordClicks: boolean;
  /** 录屏时显示按键 */
  recordKeys: boolean;
  /** 保存/另存为的图片格式 */
  exportFormat: ExportFormat;
  /** JPEG 质量 60–100 */
  exportQuality: number;
  /** 全局快捷键:区域截图 */
  hotkeyRegion: string;
  /** 全局快捷键:窗口截图 */
  hotkeyWindow: string;
  /** 全局快捷键:滚动截图 */
  hotkeyScroll: string;
  /** 全局快捷键:区域录屏 */
  hotkeyRecording: string;
  /** 全局快捷键:历史记录 */
  hotkeyHistory: string;
  /** 首次权限引导是否已展示过 */
  onboardingDone: boolean;
}

/** main 暴露给 renderer 的桥(由 preload 通过 contextBridge 挂到 window.snapmate) */
export interface SnapmateBridge {
  getInfo(): Promise<AppInfo>;
  /** 测试环境标记(preload 从 process.env 读取;renderer 不可见 env) */
  readonly testMode: boolean;
  /** 主进程推来的新截图(如托盘/热键触发) */
  onImage(cb: (path: string) => void): () => void;
  /** 这张截图打开后直接跑 OCR(「取字」模式) */
  onOcrRequest(cb: () => void): () => void;
  /** 导出:复制 PNG 字节到剪贴板 */
  exportCopy(png: Uint8Array): Promise<void>;
  /** 导出:保存 PNG 字节到截图目录并进历史 */
  exportSave(png: Uint8Array, source: CaptureSource): Promise<CaptureResult>;
  /** 导出:系统保存对话框;用户取消返回 null */
  exportSaveAs(png: Uint8Array): Promise<string | null>;
  /** 完成编辑:复制成品并收起编辑器;从速览卡进来的会带着成品回到速览卡 */
  finishEditor(png: Uint8Array): Promise<void>;
  /** 暂存渲染结果为临时文件;name 区分用途(默认 Quick Access 拖出,ocr 给识别读),同名反复覆盖 */
  stageFile(png: Uint8Array, name?: string): Promise<string>;
  /** 打开历史记录窗口;已开着就聚焦并刷新 */
  openHistory(): void;
  /** 打开设置窗口;已开着就聚焦 */
  openSettings(): void;
  /** 从截图中心发起一次截图;mode 由 main 侧白名单校验 */
  capture(mode: CaptureMode): void;
  /** 历史记录(最新的在前) */
  historyList(): Promise<HistoryEntry[]>;
  /** 删除历史记录(移进废纸篓,可找回) */
  historyDelete(id: string): Promise<void>;
  /** 清空全部历史(移进废纸篓),返回清掉的条数 */
  historyClear(): Promise<number>;
  /** 历史原图目录;home 下的路径显示成 ~/… */
  historyDirectory(): Promise<string>;
  /** 在 Finder 打开历史原图目录 */
  openHistoryFolder(): Promise<void>;
  /** OCR 后台索引:一张图识别完成(有结果或没有都算),搜索页据此刷新 */
  onOcrIndexed(cb: (id: string) => void): () => void;
  /** 还在排队等 OCR 索引的历史条数 */
  ocrPending(): Promise<number>;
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
  /** OCR:识别一张图里的文字(逐行换行分隔) */
  ocr(path: string): Promise<string>;
  /** 历史搜索:按图片中的文字(OCR 索引)过滤,空格分隔的多个词都要出现;空串返回全部(无摘要) */
  historySearch(q: string): Promise<HistoryHit[]>;
  /** 把磁盘上的一张 PNG 导入历史(复制,不动原文件) */
  importToHistory(path: string): Promise<HistoryEntry | null>;
  /** 打开系统文件选择器导入图片,返回成功导入的张数 */
  importImages(): Promise<number>;
  /** 拖放导入用:拿 drop 进来的 File 的磁盘路径(preload 里走 webUtils) */
  pathForFile(file: unknown): string;
  /** 停止录制并打开结果窗口 */
  stopRecording(): Promise<RecordingResult>;
  /** 读取完整设置(每次都是新快照) */
  getSettings(): Promise<Settings>;
  /** 只改传进来的字段,返回合并后的完整设置 */
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  /** main 落盘后广播;返回取消订阅 */
  onSettingsChanged(cb: (settings: Settings) => void): () => void;
  /** 当前全局快捷键的注册结果(设置页显示冲突) */
  hotkeyStatus(): Promise<ShortcutStatus[]>;
  /** 屏幕录制 / 辅助功能 / 麦克风 / 摄像头权限现状 */
  permissionsStatus(): Promise<PermissionStatus[]>;
  /** 打开系统设置的对应隐私面板 */
  openPermissionSettings(kind: PermissionKind): void;
  /** 麦克风/摄像头走系统授权;其他类型返回当前状态 */
  requestMediaAccess(kind: 'microphone' | 'camera'): Promise<boolean>;
  /** 把当前文档存成 .snapmate 工程;用户取消返回 null */
  saveProject(docJson: string, imagePath: string): Promise<string | null>;
  /** 系统文件选择器打开工程(选中后由 main 解析并送进编辑器) */
  pickProject(): Promise<void>;
  /** 按路径打开工程(拖放/文件关联用) */
  openProject(path: string): Promise<void>;
  /** main 解析完工程后推给编辑器 */
  onProject(cb: (payload: ProjectPayload) => void): () => void;
  /** 菜单「保存工程…」:main 通知编辑器把当前文档发回来 */
  onSaveProjectRequest(cb: () => void): () => void;
  /** 录制快捷键期间暂停应用菜单与全局热键,避免 ⌘Q/⌘O 被菜单抢走 */
  setShortcutCapture(active: boolean): void;
}

/** 打开 .snapmate 工程后交给编辑器的载荷 */
export interface ProjectPayload {
  /** 已从工程包解出的底图临时路径 */
  imagePath: string;
  /** doc.json 的原文(编辑器侧再走 parseProject 校验) */
  docJson: string;
}

/** 录制服务的结果 */
export type RecordingResult =
  | { ok: true; path: string; width: number; height: number }
  | { ok: false; error: string };

/**
 * 录屏叠加层收到的一次输入。
 * click 的 x/y 是叠加窗口本地 CSS 像素(main 已把全局点换算好)。
 */
export type RecordingInputEvent =
  | { kind: 'click'; x: number; y: number; button: 'left' | 'right' }
  | { kind: 'key'; key: string; mods: Array<'cmd' | 'shift' | 'alt' | 'ctrl'> };

/** 录屏输入叠加层桥(preload 挂到 window.snapmateInput) */
export interface InputOverlayBridge {
  onInput(cb: (event: RecordingInputEvent) => void): () => void;
}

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

/** 文字搜索命中:历史条目 + 图中命中处的那一行 */
export type HistoryHit = HistoryEntry & { snippet?: string };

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
  /** 窗口 picker 顺带带回的进程号;选区 overlay 不带,滚动截图靠它激活目标 */
  pid?: number;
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

/* ---------- 速览 HUD 契约 ---------- */

/** HUD 上的动作意图:renderer 只发意图,执行全部在 main */
export type HudAction = 'copy' | 'save' | 'pin' | 'edit' | 'ocr' | 'settings' | 'dismiss';

/** main → HUD 页面的一次展示 */
export interface HudPayload {
  path: string;
  /** 缩略图 data URL(2x 编码) */
  png: string;
  /** 缩略图在窗口里的 CSS 尺寸(与 main 算窗口大小时用的是同一组数) */
  width: number;
  height: number;
  /** 原图物理像素尺寸,卡片右上角显示 */
  imageWidth: number;
  imageHeight: number;
  /** 截图已写入剪贴板(自动复制失败时不显示“已复制”角标) */
  copied: boolean;
}

export type HudViewState =
  | { kind: 'shown'; remainingMs: number } // main 每 100ms 推一次,渲染层只画,不计时
  | { kind: 'busy'; action: HudAction }
  | { kind: 'feedback'; ok: boolean; text: string };

/** HUD 渲染进程桥(preload 挂到 window.snapmateHud) */
export interface HudBridge {
  action(action: HudAction): void;
  /** 缩略图在窗口内的位置与尺寸(CSS px),main 据此把挡板拖拽区域换算成全局坐标 */
  layout(rect: Rect): void;
  onShow(cb: (payload: HudPayload) => void): () => void;
  onState(cb: (state: HudViewState) => void): () => void;
  /** 出场动画的信号:main 收到 hide 后先让页面淡出,再真正隐藏窗口 */
  onHide(cb: () => void): () => void;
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
  /** 窗口所属进程;滚动截图开拍前用它把目标应用激活到前台 */
  pid: number;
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
  /** 滚动截图:只回传窗口元数据,不裁剪 PNG */
  confirmWindow(entry: WindowEntry): void;
  cancel(): void;
}

/* ---------- 滚动截图控制条契约 ---------- */

export type ScrollAction = 'start' | 'stop' | 'cancel' | 'close';

/** main 推给控制条的状态;renderer 只画,不推断 */
export type ScrollViewState =
  | { kind: 'armed' }
  | { kind: 'running'; frames: number; height: number }
  | { kind: 'stitching' }
  | { kind: 'error'; message: string };

/** 滚动截图控制条桥(preload 挂到 window.snapmateScroll) */
export interface ScrollBridge {
  action(action: ScrollAction): void;
  onState(cb: (state: ScrollViewState) => void): () => void;
  /** main 收到 hide 后先让页面淡出,再真正隐藏窗口 */
  onHide(cb: () => void): () => void;
}

export { foldSearchText, locateFolded } from './textSearch';
