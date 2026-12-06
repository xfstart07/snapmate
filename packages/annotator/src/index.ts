/**
 * @snapmate/annotator — SnapMate 标注引擎核心。
 *
 * 纯 TS:零 DOM、零 Electron、零 Node API 依赖。
 * 壳(Electron / Tauri / 任意宿主)负责底图解析与画布呈现,这里只定义
 * 文档模型、可逆命令和几何运算。
 */

export interface Point {
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Rect extends Point, Size {}

/** 背景衬底样式(编辑器层提供预设;引擎只认这份结构) */
export interface BgStyle {
  /** null = 无底色;否则两色(相同则视为纯色)。壁纸模式下作为兜底底色 */
  colors: [string, string] | null;
  /** 内置壁纸 id(见 WALLPAPERS);有值时覆盖 colors 的绘制 */
  wallpaper?: string;
  /** 模糊背景强度 1~4:把底图放大铺满衬底再模糊;优先于 colors/wallpaper */
  blur?: number;
  /** 图像四周留白(文档单位) */
  padding: number;
  /** 图像圆角 */
  radius: number;
  /** 外框圆角;缺省 = 图像圆角 + 10 */
  outerRadius?: number;
  shadow: boolean;
}

export type ShapeKind =
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'pencil'
  | 'highlighter'
  | 'text'
  | 'counter'
  /** 以下三种是"区域效果":blur/pixelate 作用于底图,spotlight 压暗区域外 */
  | 'blur'
  | 'pixelate'
  | 'spotlight'
  | 'magnifier';

/** 聚光灯压暗层的混合模式;'normal' 对应 canvas 的 source-over */
export type SpotlightBlend = 'normal' | 'multiply' | 'soft-light' | 'screen';

export interface Shape {
  id: string;
  kind: ShapeKind;
  /**
   * 图像坐标系下的几何:
   * - pencil/highlighter:折线点集
   * - arrow/line:起点、终点
   * - rect/ellipse:对角两点(归一化为 x,y 为左上角)
   * - text/counter:锚点
   */
  points: Point[];
  text?: string;
  /** 文本/计数器的字号(文档单位);缺省用渲染层常量 */
  fontSize?: number;
  /** 文本字体栈;缺省用系统字体 */
  fontFamily?: string;
  /** 文本背景色;null/缺省 = 无背景 */
  backgroundColor?: string | null;
  /** 文本背景圆角(文档单位) */
  cornerRadius?: number;
  /** 放大镜倍率 */
  zoom?: number;
  /** 放大镜形状 */
  lensShape?: 'circle' | 'square';
  /** 聚光灯:区域外压暗强度 0~1 */
  dim?: number;
  /** 聚光灯:压暗边缘羽化(文档单位);缺省 0 = 硬边 */
  feather?: number;
  /** 聚光灯:压暗层混合模式 */
  blend?: SpotlightBlend;
  /** 模糊/像素化:强度倍数(缺省 1) */
  strength?: number;
  color?: string;
  strokeWidth?: number;
  counterValue?: number;
}

export interface Doc {
  id: string;
  /** 底图的不透明引用;渲染层负责解析为实际像素 */
  imageKey: string;
  size: Size;
  /** 文档级裁剪(图像坐标系);null = 不裁剪。必须显式存在:null 与缺省值在 undo 时无法区分 */
  crop: Rect | null;
  /** 背景衬底(留白/圆角/阴影/渐变);null = 无 */
  background: BgStyle | null;
  shapes: Shape[];
}

let seq = 0;

/** 生成引擎内唯一 id。前缀用于区分实体(doc/shape/…)。 */
export function newId(prefix = 's'): string {
  seq += 1;
  return `${prefix}_${seq}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createDoc(imageKey: string, size: Size): Doc {
  return { id: newId('doc'), imageKey, size, crop: null, background: null, shapes: [] };
}

/**
 * 每一次变更都是命令:可应用、可逆。撤销栈由调用方(编辑器 store)持有,
 * 引擎只保证 apply(doc, cmd).undo 应用后与原 doc 结构相等。
 */
export type Command =
  | { type: 'addShape'; shape: Shape; /** 插入位置;z 序还原用,缺省追加到顶层 */ index?: number }
  | { type: 'removeShape'; id: string }
  | { type: 'updateShape'; id: string; patch: Partial<Omit<Shape, 'id'>> }
  | { type: 'moveShape'; id: string; /** 最终数组下标(0 = 最底层) */ index: number }
  | { type: 'setCrop'; /** null 表示取消裁剪 */ rect: Rect | null }
  | { type: 'setBackground'; background: BgStyle | null };

export interface Applied {
  doc: Doc;
  undo: Command;
}

function requireIndex(doc: Doc, id: string): number {
  const i = doc.shapes.findIndex((s) => s.id === id);
  if (i < 0) throw new Error(`shape 不存在: ${id}`);
  return i;
}

export function apply(doc: Doc, cmd: Command): Applied {
  switch (cmd.type) {
    case 'addShape': {
      const at =
        cmd.index === undefined || cmd.index > doc.shapes.length
          ? doc.shapes.length
          : Math.max(cmd.index, 0);
      const shapes = [...doc.shapes];
      shapes.splice(at, 0, cmd.shape);
      return {
        doc: { ...doc, shapes },
        undo: { type: 'removeShape', id: cmd.shape.id },
      };
    }

    case 'removeShape': {
      const i = requireIndex(doc, cmd.id);
      const shape = doc.shapes[i];
      return {
        doc: { ...doc, shapes: doc.shapes.filter((s) => s.id !== cmd.id) },
        undo: { type: 'addShape', shape, index: i },
      };
    }

    case 'updateShape': {
      const i = requireIndex(doc, cmd.id);
      const prev = doc.shapes[i];
      const next: Shape = { ...prev, ...cmd.patch, id: prev.id };
      const undoPatch: Partial<Omit<Shape, 'id'>> = {};
      const sink = undoPatch as Record<string, unknown>;
      for (const k of Object.keys(cmd.patch) as (keyof Omit<Shape, 'id'>)[]) {
        sink[k] = prev[k];
      }
      return {
        doc: { ...doc, shapes: doc.shapes.map((s, j) => (j === i ? next : s)) },
        undo: { type: 'updateShape', id: prev.id, patch: undoPatch },
      };
    }

    case 'moveShape': {
      const from = requireIndex(doc, cmd.id);
      const at = Math.min(Math.max(cmd.index, 0), doc.shapes.length - 1);
      if (at === from) return { doc, undo: { type: 'moveShape', id: cmd.id, index: from } };
      const shapes = [...doc.shapes];
      const [shape] = shapes.splice(from, 1);
      shapes.splice(at, 0, shape);
      return {
        doc: { ...doc, shapes },
        undo: { type: 'moveShape', id: cmd.id, index: from },
      };
    }

    case 'setCrop':
      return {
        doc: { ...doc, crop: cmd.rect },
        undo: { type: 'setCrop', rect: doc.crop ?? null },
      };

    case 'setBackground':
      return {
        doc: { ...doc, background: cmd.background },
        undo: { type: 'setBackground', background: doc.background ?? null },
      };
  }
}

/** 结构相等(JSON 语义;undefined 键在 stringify 时被剔除)。 */
export function shapesEqual(a: Shape, b: Shape): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function pointsBounds(pts: Point[]): Rect | null {
  if (pts.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * 选中框用的近似包围盒。文字没有 ctx 可量宽,按字号与字符数估算;
 * 选中/命中的误差范围内够用,渲染仍以 measureText 为准。
 */
export function shapeBounds(s: Shape): Rect | null {
  if (s.points.length === 0) return null;
  if (s.kind === 'text') {
    const size = s.fontSize ?? 16;
    const text = s.text ?? '';
    const width = Math.max(size, text.length * size * 0.62 + size * 0.7);
    return { x: s.points[0].x - size * 0.35, y: s.points[0].y - size * 0.2, width, height: size * 1.4 };
  }
  if (s.kind === 'counter') {
    const r = (s.fontSize ?? 16) * 0.8;
    const b = pointsBounds(s.points)!;
    return { x: b.x - r, y: b.y - r, width: b.width + r * 2, height: b.height + r * 2 };
  }
  return pointsBounds(s.points);
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

function hitShape(s: Shape, p: Point, tolerance: number): boolean {
  if (s.points.length === 0) return false;
  if (s.kind === 'line' || s.kind === 'arrow') {
    const reach = Math.max(tolerance, (s.strokeWidth ?? 3) * 1.5);
    return distToSegment(p, s.points[0], s.points[s.points.length - 1]) <= reach;
  }
  if (s.kind === 'pencil' || s.kind === 'highlighter') {
    const reach = Math.max(
      tolerance,
      (s.strokeWidth ?? 3) * (s.kind === 'highlighter' ? 2 : 1),
    );
    for (let i = 1; i < s.points.length; i += 1) {
      if (distToSegment(p, s.points[i - 1], s.points[i]) <= reach) return true;
    }
    return false;
  }
  const r = shapeBounds(s);
  return (
    !!r &&
    p.x >= r.x - tolerance &&
    p.x <= r.x + r.width + tolerance &&
    p.y >= r.y - tolerance &&
    p.y <= r.y + r.height + tolerance
  );
}

/** 命中检测:从最上层往下找,返回第一个命中的 shape id。 */
export function hitTest(doc: Doc, p: Point, tolerance = 4): string | null {
  for (let i = doc.shapes.length - 1; i >= 0; i -= 1) {
    if (hitShape(doc.shapes[i], p, tolerance)) return doc.shapes[i].id;
  }
  return null;
}

/** 把对角两点归一化为左上角 + 宽高的矩形。 */
export function normalizeRect(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

export {
  drawShape,
  outputSize,
  paintWallpaper,
  renderDoc,
  type Ctx2D,
  type RenderOptions,
} from './render';
export { WALLPAPERS, type WallpaperBlob, type WallpaperDef } from './wallpapers';
export { EditorStore } from './history';

export {
  PROJECT_DOC,
  PROJECT_FORMAT,
  PROJECT_IMAGE,
  PROJECT_VERSION,
  parseDoc,
  parseProject,
  serializeProject,
  type ProjectFile,
} from './project';
