/**
 * 可回编辑工程文件(.snapmate)的文档校验与序列化。
 *
 * 工程文件来自磁盘/网络,是不可信输入:这里只挑出认识的字段、按类型重建对象,
 * 未知键一律丢弃;任何一处非法就返回 null,绝不让半个文档进入编辑器状态。
 */
import {
  type BgStyle,
  type Doc,
  type Point,
  type Rect,
  type Shape,
  type ShapeKind,
  type SpotlightBlend,
} from './index';

// 不 import 引擎的 newId:index 又 re-export 本文件,避免运行时循环依赖
let importSeq = 0;
function freshId(prefix: string): string {
  importSeq += 1;
  return `${prefix}_imported_${importSeq}_${Math.random().toString(36).slice(2, 8)}`;
}

export const PROJECT_FORMAT = 'snapmate';
export const PROJECT_VERSION = 1;
/** 工程包里的固定成员名 */
export const PROJECT_IMAGE = 'image.png';
export const PROJECT_DOC = 'doc.json';

const KINDS: ReadonlySet<string> = new Set<ShapeKind>([
  'arrow',
  'rect',
  'ellipse',
  'line',
  'pencil',
  'highlighter',
  'text',
  'counter',
  'blur',
  'pixelate',
  'spotlight',
  'magnifier',
]);

const MIN_POINTS: Record<ShapeKind, number> = {
  arrow: 2,
  line: 2,
  rect: 2,
  ellipse: 2,
  magnifier: 2,
  blur: 2,
  pixelate: 2,
  spotlight: 2,
  pencil: 1,
  highlighter: 1,
  text: 1,
  counter: 1,
};

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}

const num = (raw: unknown): raw is number => typeof raw === 'number' && Number.isFinite(raw);
const pos = (raw: unknown): raw is number => num(raw) && raw > 0;
const nonNeg = (raw: unknown): raw is number => num(raw) && raw >= 0;

function parsePoint(raw: unknown): Point | null {
  if (!isRecord(raw) || !num(raw['x']) || !num(raw['y'])) return null;
  return { x: raw['x'], y: raw['y'] };
}

function parseRect(raw: unknown): Rect | null {
  if (!isRecord(raw)) return null;
  const { x, y, width, height } = raw;
  if (!num(x) || !num(y) || !pos(width) || !pos(height)) return null;
  return { x, y, width, height };
}

function parseStyle(raw: unknown): BgStyle | null {
  if (!isRecord(raw)) return null;
  const colors = raw['colors'];
  let parsedColors: [string, string] | null = null;
  if (colors !== null) {
    if (!Array.isArray(colors) || colors.length !== 2) return null;
    if (typeof colors[0] !== 'string' || typeof colors[1] !== 'string') return null;
    parsedColors = [colors[0], colors[1]];
  }
  if (!nonNeg(raw['padding']) || !nonNeg(raw['radius'])) return null;
  const style: BgStyle = {
    colors: parsedColors,
    padding: raw['padding'],
    radius: raw['radius'],
    shadow: raw['shadow'] === true,
  };
  if (typeof raw['wallpaper'] === 'string') style.wallpaper = raw['wallpaper'];
  if (pos(raw['blur'])) style.blur = Math.min(4, raw['blur']);
  if (nonNeg(raw['outerRadius'])) style.outerRadius = raw['outerRadius'];
  return style;
}

function parseShape(raw: unknown): Shape | null {
  if (!isRecord(raw)) return null;
  const kind = raw['kind'];
  if (typeof kind !== 'string' || !KINDS.has(kind)) return null;
  const shapeKind = kind as ShapeKind;

  if (!Array.isArray(raw['points'])) return null;
  const points = raw['points'].map(parsePoint);
  if (points.some((point) => point === null)) return null;
  if (points.length < MIN_POINTS[shapeKind]) return null;

  const id =
    typeof raw['id'] === 'string' && raw['id'] && raw['id'].length <= 200 ? raw['id'] : freshId('s');
  const shape: Shape = { id, kind: shapeKind, points: points as Point[] };

  if (typeof raw['text'] === 'string') shape.text = raw['text'];
  if (pos(raw['fontSize'])) shape.fontSize = raw['fontSize'];
  if (typeof raw['fontFamily'] === 'string') shape.fontFamily = raw['fontFamily'];
  if (typeof raw['backgroundColor'] === 'string') shape.backgroundColor = raw['backgroundColor'];
  else if (raw['backgroundColor'] === null) shape.backgroundColor = null;
  if (nonNeg(raw['cornerRadius'])) shape.cornerRadius = raw['cornerRadius'];
  if (pos(raw['zoom'])) shape.zoom = raw['zoom'];
  if (raw['lensShape'] === 'circle' || raw['lensShape'] === 'square') {
    shape.lensShape = raw['lensShape'];
  }
  if (num(raw['dim'])) shape.dim = Math.min(1, Math.max(0, raw['dim']));
  if (nonNeg(raw['feather'])) shape.feather = raw['feather'];
  const blend = raw['blend'];
  if (blend === 'normal' || blend === 'multiply' || blend === 'soft-light' || blend === 'screen') {
    shape.blend = blend as SpotlightBlend;
  }
  if (pos(raw['strength'])) shape.strength = raw['strength'];
  if (typeof raw['color'] === 'string') shape.color = raw['color'];
  if (pos(raw['strokeWidth'])) shape.strokeWidth = raw['strokeWidth'];
  if (num(raw['counterValue']) && Number.isInteger(raw['counterValue'])) {
    shape.counterValue = raw['counterValue'];
  }
  return shape;
}

/** 磁盘里的 Doc → 可信 Doc;任何一个必填结构不合法都返回 null */
export function parseDoc(raw: unknown): Doc | null {
  if (!isRecord(raw)) return null;
  const size = raw['size'];
  if (!isRecord(size) || !pos(size['width']) || !pos(size['height'])) return null;
  if (typeof raw['imageKey'] !== 'string' || !raw['imageKey']) return null;
  if (!Array.isArray(raw['shapes']) || raw['shapes'].length > 10_000) return null;

  const crop = raw['crop'] === null ? null : parseRect(raw['crop']);
  if (raw['crop'] !== null && !crop) return null;
  const background = raw['background'] === null ? null : parseStyle(raw['background']);
  if (raw['background'] !== null && !background) return null;

  const shapes: Shape[] = [];
  const seen = new Set<string>();
  for (const item of raw['shapes']) {
    const shape = parseShape(item);
    if (!shape) continue; // 单个坏标注降级丢弃,不让整份工程打不开
    if (seen.has(shape.id)) continue;
    seen.add(shape.id);
    shapes.push(shape);
  }

  return {
    id: typeof raw['id'] === 'string' && raw['id'] ? raw['id'] : freshId('doc'),
    imageKey: raw['imageKey'],
    size: { width: size['width'], height: size['height'] },
    crop,
    background,
    shapes,
  };
}

/** 工程文件 JSON(package 内层 doc.json 的完整内容) */
export interface ProjectFile {
  format: typeof PROJECT_FORMAT;
  version: number;
  savedAt: string;
  doc: Doc;
}

export function parseProject(raw: unknown): Doc | null {
  if (!isRecord(raw)) return null;
  if (raw['format'] !== PROJECT_FORMAT) return null;
  return parseDoc(raw['doc']);
}

/**
 * 序列化:imageKey 固定写成包内成员名,工程换机器/换目录也能打开。
 * 不写 version 兼容分支——v1 是唯一格式,将来升版再在这里分流。
 */
export function serializeProject(doc: Doc, savedAt = new Date().toISOString()): string {
  const file: ProjectFile = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    savedAt,
    doc: { ...doc, imageKey: PROJECT_IMAGE },
  };
  return JSON.stringify(file, null, 2);
}
