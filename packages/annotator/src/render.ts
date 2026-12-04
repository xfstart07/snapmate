import type { Doc, Point, Rect, Shape } from './index';

/**
 * 渲染层:预览与导出走同一条 renderDoc 路径(所见即所得)。
 * Ctx2D 是 CanvasRenderingContext2D 的结构化子集——引擎不 import DOM,
 * 任何宿主提供一个满足此形状的 2D 上下文即可。
 */
export interface Ctx2D {
  drawImage(
    image: unknown,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void;
  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
  ): void;
  stroke(): void;
  fill(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  strokeStyle: unknown;
  fillStyle: unknown;
  lineWidth: number;
  globalAlpha: number;
  globalCompositeOperation: unknown;
  font: unknown;
  textAlign: unknown;
  textBaseline: unknown;
  lineCap: unknown;
  lineJoin: unknown;
}

export const DEFAULT_COLOR = '#ff453a';
export const DEFAULT_STROKE_WIDTH = 3;
export const TEXT_FONT_SIZE = 16;
export const COUNTER_RADIUS = 12;

function toPoints(s: Shape): Point[] {
  return s.points;
}

/** 箭头头部:从终点往回的实心三角 */
function arrowHead(a: Point, b: Point, ctx: Ctx2D): void {
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const head = Math.max(10, (ctx.lineWidth as number) * 4);
  const p1: Point = {
    x: b.x - head * Math.cos(angle - Math.PI / 7),
    y: b.y - head * Math.sin(angle - Math.PI / 7),
  };
  const p2: Point = {
    x: b.x - head * Math.cos(angle + Math.PI / 7),
    y: b.y - head * Math.sin(angle + Math.PI / 7),
  };
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.closePath();
  ctx.fill();
}

function strokeSmoothLine(ctx: Ctx2D, pts: Point[]): void {
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  if (pts.length < 3) {
    for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.stroke();
    return;
  }
  for (let i = 1; i < pts.length - 1; i += 1) {
    const mid = {
      x: (pts[i].x + pts[i + 1].x) / 2,
      y: (pts[i].y + pts[i + 1].y) / 2,
    };
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mid.x, mid.y);
  }
  ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
  ctx.stroke();
}

export function drawShape(ctx: Ctx2D, s: Shape): void {
  const color = s.color ?? DEFAULT_COLOR;
  const width = s.strokeWidth ?? DEFAULT_STROKE_WIDTH;
  const pts = toPoints(s);
  if (pts.length === 0) return;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (s.kind) {
    case 'rect': {
      const [a, b] = [pts[0], pts[pts.length - 1]];
      ctx.beginPath();
      ctx.rect(
        Math.min(a.x, b.x),
        Math.min(a.y, b.y),
        Math.abs(b.x - a.x),
        Math.abs(b.y - a.y),
      );
      ctx.stroke();
      break;
    }
    case 'ellipse': {
      const [a, b] = [pts[0], pts[pts.length - 1]];
      ctx.beginPath();
      ctx.ellipse(
        (a.x + b.x) / 2,
        (a.y + b.y) / 2,
        Math.abs(b.x - a.x) / 2,
        Math.abs(b.y - a.y) / 2,
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      break;
    }
    case 'line':
    case 'arrow': {
      const [a, b] = [pts[0], pts[pts.length - 1]];
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      if (s.kind === 'arrow') arrowHead(a, b, ctx);
      break;
    }
    case 'pencil':
      strokeSmoothLine(ctx, pts);
      break;
    case 'highlighter': {
      // alpha 叠加而非 multiply:深色底图上 multiply 会把颜色吃没
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = width * 4;
      strokeSmoothLine(ctx, pts);
      break;
    }
    case 'text': {
      const fontSize = s.fontSize ?? TEXT_FONT_SIZE;
      ctx.font = `${fontSize}px -apple-system, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.fillText(s.text ?? '', pts[0].x, pts[0].y);
      break;
    }
    case 'counter': {
      const r = (s.fontSize ?? TEXT_FONT_SIZE) * 0.8;
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${s.fontSize ?? TEXT_FONT_SIZE}px -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(s.counterValue ?? 1), pts[0].x, pts[0].y);
      break;
    }
  }
  ctx.restore();
}

export interface RenderOptions {
  /** 正在拖拽、尚未提交的形状 */
  draft?: Shape | null;
}

/**
 * 唯一渲染路径。ctx 的尺寸由调用方决定:
 * - 无 crop:整图尺寸
 * - 有 crop:crop 的尺寸(图像区域平移到 0,0,形状坐标系不变)
 */
export function renderDoc(
  ctx: Ctx2D,
  doc: Doc,
  resolveImage: (imageKey: string) => unknown,
  opts?: RenderOptions,
): void {
  const crop = doc.crop;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  const img = resolveImage(doc.imageKey);
  if (crop) {
    const f = imageScale(img, doc.size);
    ctx.drawImage(
      img,
      crop.x * f,
      crop.y * f,
      crop.width * f,
      crop.height * f,
      0,
      0,
      crop.width,
      crop.height,
    );
    ctx.translate(-crop.x, -crop.y);
  } else {
    ctx.drawImage(img, 0, 0, doc.size.width, doc.size.height, 0, 0, doc.size.width, doc.size.height);
  }

  for (const s of doc.shapes) drawShape(ctx, s);
  if (opts?.draft) drawShape(ctx, opts.draft);
  ctx.restore();
}

/** 底图像素/文档单位 的比例(位图与文档尺寸可能不同) */
function imageScale(img: unknown, size: { width: number }): number {
  const src = img as { width?: number; naturalWidth?: number } | undefined;
  const pixelWidth = src?.naturalWidth ?? src?.width ?? size.width;
  return size.width > 0 && pixelWidth > 0 ? pixelWidth / size.width : 1;
}

/** crop 后的输出尺寸(导出画布尺寸) */
export function outputSize(doc: Doc): { width: number; height: number } {
  return doc.crop ? { width: doc.crop.width, height: doc.crop.height } : { ...doc.size };
}

export type { Rect };
