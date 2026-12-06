import {
  normalizeRect,
  type BgStyle,
  type Doc,
  type Point,
  type Rect,
  type Shape,
  type SpotlightBlend,
} from './index';
import { WALLPAPERS, type WallpaperDef } from './wallpapers';


/**
 * 渲染层:预览与导出走同一条 renderDoc 路径(所见即所得)。
 * Ctx2D 是 CanvasRenderingContext2D 的结构化子集——引擎不 import DOM,
 * 任何宿主提供一个满足此形状的 2D 上下文即可。
 */
export interface Ctx2D {
  canvas: { width: number; height: number };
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
  strokeRect(x: number, y: number, w: number, h: number): void;
  roundRect(x: number, y: number, w: number, h: number, radii: number): void;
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
  clip(): void;
  fill(fillRule?: string): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  setLineDash(segments: number[]): void;
  createLinearGradient(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): { addColorStop(offset: number, color: string): void };
  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
  ): { addColorStop(offset: number, color: string): void };
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  strokeStyle: unknown;
  fillStyle: unknown;
  lineWidth: number;
  globalAlpha: number;
  globalCompositeOperation: unknown;
  /** Chromium 的 ctx.filter:模糊效果用('blur(Npx)') */
  filter: unknown;
  imageSmoothingEnabled: unknown;
  shadowColor: unknown;
  shadowBlur: number;
  shadowOffsetY: number;
  font: unknown;
  textAlign: unknown;
  textBaseline: unknown;
  lineCap: unknown;
  lineJoin: unknown;
}

const DEFAULT_COLOR = '#ff453a';
const DEFAULT_STROKE_WIDTH = 3;
const TEXT_FONT_SIZE = 16;
const DEFAULT_TEXT_FONT = '-apple-system, BlinkMacSystemFont, sans-serif';
const SPOTLIGHT_RGB = '8, 10, 14';
const SPOTLIGHT_DIM = 0.6;
const SPOTLIGHT_BLEND: Record<SpotlightBlend, string> = {
  normal: 'source-over',
  multiply: 'multiply',
  'soft-light': 'soft-light',
  screen: 'screen',
};
const LENS_RADIUS = 8;

const EFFECT_KINDS = new Set<Shape['kind']>(['blur', 'pixelate', 'spotlight']);

function isEffect(s: Shape): boolean {
  return EFFECT_KINDS.has(s.kind);
}

/** 没有点的形状不构成区域(拖拽中的草稿可能只有 1 个点,按零面积处理) */
function regionOf(s: Shape): Rect | null {
  if (s.points.length === 0) return null;
  return normalizeRect(s.points[0], s.points[s.points.length - 1]);
}

/** 箭头头部:从终点往回的实心三角 */
function arrowHead(a: Point, b: Point, lineWidth: number, ctx: Ctx2D): void {
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const head = Math.max(10, lineWidth * 4);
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

export interface ShapeDrawOptions {
  /** 当前画布相对图像坐标的偏移(pad - crop);放大镜采样画布时用 */
  offsetX?: number;
  offsetY?: number;
}

/** 放大镜:在镜片区域内放大显示镜片中心下方的画布内容 */
function drawMagnifier(ctx: Ctx2D, s: Shape, opts?: ShapeDrawOptions): void {
  const r = regionOf(s);
  if (!r || r.width < 8 || r.height < 8) return;
  const radius = Math.min(r.width, r.height) / 2;
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  const zoom = Math.max(1, s.zoom ?? 2);
  const side = radius * 2;
  const source = side / zoom;
  const left = cx - radius;
  const top = cy - radius;
  const lens = s.lensShape ?? 'circle';
  const offsetX = opts?.offsetX ?? 0;
  const offsetY = opts?.offsetY ?? 0;

  ctx.save();
  ctx.beginPath();
  if (lens === 'circle') ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  else ctx.roundRect(left, top, side, side, LENS_RADIUS);
  ctx.clip();
  ctx.drawImage(
    ctx.canvas,
    cx + offsetX - source / 2,
    cy + offsetY - source / 2,
    source,
    source,
    left,
    top,
    side,
    side,
  );
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = s.color ?? DEFAULT_COLOR;
  ctx.lineWidth = s.strokeWidth ?? DEFAULT_STROKE_WIDTH;
  ctx.beginPath();
  if (lens === 'circle') ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  else ctx.roundRect(left, top, side, side, LENS_RADIUS);
  ctx.stroke();
  ctx.restore();
}

export function drawShape(ctx: Ctx2D, s: Shape, opts?: ShapeDrawOptions): void {
  const color = s.color ?? DEFAULT_COLOR;
  const width = s.strokeWidth ?? DEFAULT_STROKE_WIDTH;
  const pts = s.points;
  if (pts.length === 0) return;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 区域效果的"草稿态"画虚线框;正式渲染走 drawEffect,不会到这里
  if (isEffect(s)) {
    const r = regionOf(s);
    ctx.strokeStyle = '#4d9fff';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    if (r) ctx.strokeRect(r.x, r.y, r.width, r.height);
    ctx.restore();
    return;
  }

  switch (s.kind) {
    case 'rect': {
      const r = regionOf(s);
      if (r) ctx.strokeRect(r.x, r.y, r.width, r.height);
      break;
    }
    case 'ellipse': {
      const r = regionOf(s);
      if (!r) break;
      ctx.beginPath();
      ctx.ellipse(r.x + r.width / 2, r.y + r.height / 2, r.width / 2, r.height / 2, 0, 0, Math.PI * 2);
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
      if (s.kind === 'arrow') arrowHead(a, b, width, ctx);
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
      ctx.font = `${fontSize}px ${s.fontFamily ?? DEFAULT_TEXT_FONT}`;
      const text = s.text ?? '';
      if (s.backgroundColor) {
        const padX = fontSize * 0.35;
        const padY = fontSize * 0.2;
        const boxW = Math.max(ctx.measureText(text).width + padX * 2, fontSize);
        const boxH = fontSize + padY * 2;
        ctx.fillStyle = s.backgroundColor;
        ctx.beginPath();
        ctx.roundRect(
          pts[0].x - padX,
          pts[0].y - padY,
          boxW,
          boxH,
          Math.max(0, s.cornerRadius ?? 0),
        );
        ctx.fill();
        ctx.fillStyle = color;
      }
      ctx.textBaseline = 'top';
      ctx.fillText(text, pts[0].x, pts[0].y);
      break;
    }
    case 'counter': {
      const r = (s.fontSize ?? TEXT_FONT_SIZE) * 0.8;
      if (pts.length > 1) {
        const target = pts[pts.length - 1];
        const dx = target.x - pts[0].x;
        const dy = target.y - pts[0].y;
        const distance = Math.hypot(dx, dy);
        if (distance > r + 4) {
          const start = {
            x: pts[0].x + (dx / distance) * r,
            y: pts[0].y + (dy / distance) * r,
          };
          const width =
            s.strokeWidth ?? Math.max(2, Math.round((s.fontSize ?? TEXT_FONT_SIZE) * 0.1));
          ctx.lineWidth = width;
          ctx.beginPath();
          ctx.moveTo(start.x, start.y);
          ctx.lineTo(target.x, target.y);
          ctx.stroke();
          arrowHead(start, target, width, ctx);
        }
      }
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${s.fontSize ?? TEXT_FONT_SIZE}px ${s.fontFamily ?? DEFAULT_TEXT_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(s.counterValue ?? 1), pts[0].x, pts[0].y);
      break;
    }
    case 'magnifier':
      drawMagnifier(ctx, s, opts);
      break;
  }
  ctx.restore();
}

/** 模糊/像素化:直接作用于底图的区域效果 */
function drawEffect(
  ctx: Ctx2D,
  s: Shape,
  img: unknown,
  f: number,
  doc: Doc,
  offsetX: number,
  offsetY: number,
): void {
  const r = regionOf(s);
  if (!r || r.width < 2 || r.height < 2) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.width, r.height);
  ctx.clip();
  if (s.kind === 'blur') {
    const strength = Math.min(4, Math.max(1, s.strength ?? 1));
    const radius = Math.max(6, Math.round((doc.size.width / 120) * strength));
    // 多画出区域边缘一圈,避免 clip 边缘采样发白
    const m = radius * 2;
    ctx.filter = `blur(${radius}px)`;
    ctx.drawImage(
      img,
      (r.x - m) * f,
      (r.y - m) * f,
      (r.width + m * 2) * f,
      (r.height + m * 2) * f,
      r.x - m,
      r.y - m,
      r.width + m * 2,
      r.height + m * 2,
    );
  } else {
    // 像素化:缩小再放大(借主画布做中间面),平滑关掉出马赛克
    const strength = Math.min(4, Math.max(1, s.strength ?? 1));
    const block = Math.max(10, Math.round((doc.size.width / 140) * strength));
    const smallW = Math.max(1, Math.round(r.width / block));
    const smallH = Math.max(1, Math.round(r.height / block));
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, r.x * f, r.y * f, r.width * f, r.height * f, r.x, r.y, smallW, smallH);
    ctx.imageSmoothingEnabled = false;
    // ctx.canvas 的源坐标是设备像素:要补上留白/裁剪偏移,否则背景开启时马赛克会取样到别处
    ctx.drawImage(
      ctx.canvas,
      r.x + offsetX,
      r.y + offsetY,
      smallW,
      smallH,
      r.x,
      r.y,
      r.width,
      r.height,
    );
  }
  ctx.restore();
}

interface SpotlightGroup {
  dim: number;
  feather: number;
  blend: SpotlightBlend;
  spots: Shape[];
}

/** Spotlight:全图压暗,挖亮所有聚光灯区域;同款样式共用一个压暗层,避免叠加 */
function drawSpotlight(ctx: Ctx2D, spots: Shape[], view: Rect): void {
  const groups: SpotlightGroup[] = [];
  for (const s of spots) {
    const dim = s.dim ?? SPOTLIGHT_DIM;
    const feather = s.feather ?? 0;
    const blend = s.blend ?? 'normal';
    let group = groups.find(
      (g) => g.dim === dim && g.feather === feather && g.blend === blend,
    );
    if (!group) {
      group = { dim, feather, blend, spots: [] };
      groups.push(group);
    }
    group.spots.push(s);
  }

  for (const group of groups) {
    // 压暗层向外多画一圈:羽化时画布边缘不会漏亮
    const m = group.feather * 3;
    ctx.save();
    ctx.beginPath();
    ctx.rect(view.x, view.y, view.width, view.height);
    ctx.clip();
    ctx.globalCompositeOperation = SPOTLIGHT_BLEND[group.blend];
    if (group.feather > 0) ctx.filter = `blur(${group.feather}px)`;
    ctx.beginPath();
    ctx.rect(view.x - m, view.y - m, view.width + m * 2, view.height + m * 2);
    for (const s of group.spots) {
      const r = regionOf(s);
      if (r) ctx.rect(r.x, r.y, r.width, r.height);
    }
    ctx.fillStyle = `rgba(${SPOTLIGHT_RGB}, ${group.dim})`;
    ctx.fill('evenodd');
    ctx.restore();
  }

  for (const s of spots) {
    const r = regionOf(s);
    const width = s.strokeWidth ?? 0;
    if (!r || width <= 0) continue;
    ctx.save();
    ctx.strokeStyle = s.color ?? DEFAULT_COLOR;
    ctx.lineWidth = width;
    ctx.strokeRect(r.x, r.y, r.width, r.height);
    ctx.restore();
  }
}

/** 壁纸:双色底 + 径向光斑,裁剪交给调用方 */
export function paintWallpaper(ctx: Ctx2D, def: WallpaperDef, w: number, h: number): void {
  const base = ctx.createLinearGradient(0, 0, w, h);
  base.addColorStop(0, def.base[0]);
  base.addColorStop(1, def.base[1]);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  const long = Math.max(w, h);
  for (const blob of def.blobs) {
    const cx = blob.x * w;
    const cy = blob.y * h;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, blob.radius * long);
    g.addColorStop(0, blob.color);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
}

/** 背景衬底:模糊底图 / 壁纸 / 渐变圆角矩形 + 投影 */
function drawBackdrop(
  ctx: Ctx2D,
  bg: BgStyle,
  w: number,
  h: number,
  img: unknown,
  doc: Doc,
): void {
  const wallpaper = bg.wallpaper ? WALLPAPERS[bg.wallpaper] : undefined;
  const blur = Math.max(0, bg.blur ?? 0);
  if (!bg.colors && !wallpaper && !blur) return;
  const radius = Math.max(0, bg.outerRadius ?? Math.max(16, bg.radius + 10));

  // 投影先按外框形状铺一层底色,再由裁剪区内的渐变/壁纸盖住
  ctx.save();
  if (bg.shadow) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 12;
  }
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, radius);
  ctx.fillStyle = bg.colors?.[0] ?? wallpaper?.base[0] ?? '#101014';
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, radius);
  ctx.clip();
  if (blur > 0 && img) {
    // 底图按 cover 铺满衬底,多画一圈,模糊后边缘不会透明
    const crop = doc.crop;
    const sw = crop ? crop.width : doc.size.width;
    const sh = crop ? crop.height : doc.size.height;
    const f = imageScale(img, doc.size);
    const blurPx = Math.max(8, Math.round((Math.max(w, h) / 60) * blur));
    const m = blurPx * 2;
    const scale = Math.max(w / sw, h / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    // 模糊会压掉色彩:稍微提饱和,衬底才不像蒙了层灰
    ctx.filter = `blur(${blurPx}px) saturate(1.35)`;
    ctx.drawImage(
      img,
      (crop?.x ?? 0) * f,
      (crop?.y ?? 0) * f,
      sw * f,
      sh * f,
      (w - dw) / 2 - m,
      (h - dh) / 2 - m,
      dw + m * 2,
      dh + m * 2,
    );
    ctx.filter = 'none';
    // 轻压暗:模糊底图不抢前景的对比度
    ctx.fillStyle = 'rgba(10, 12, 18, 0.14)';
    ctx.fillRect(0, 0, w, h);
  } else if (wallpaper) {
    paintWallpaper(ctx, wallpaper, w, h);
  } else if (bg.colors) {
    if (bg.colors[0] === bg.colors[1]) {
      ctx.fillStyle = bg.colors[0];
    } else {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, bg.colors[0]);
      g.addColorStop(1, bg.colors[1]);
      ctx.fillStyle = g;
    }
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

export interface RenderOptions {
  /** 正在拖拽、尚未提交的形状 */
  draft?: Shape | null;
}

/** 底图像素/文档单位 的比例(位图与文档尺寸可能不同) */
function imageScale(img: unknown, size: { width: number }): number {
  const src = img as { width?: number; naturalWidth?: number } | undefined;
  const pixelWidth = src?.naturalWidth ?? src?.width ?? size.width;
  return size.width > 0 && pixelWidth > 0 ? pixelWidth / size.width : 1;
}

/** crop + 背景留白后的输出尺寸(导出画布尺寸) */
export function outputSize(doc: Doc): { width: number; height: number } {
  const base = doc.crop ?? {
    width: doc.size.width,
    height: doc.size.height,
  };
  const pad = doc.background?.padding ?? 0;
  return { width: base.width + pad * 2, height: base.height + pad * 2 };
}

/**
 * 唯一渲染路径。ctx 的尺寸由调用方按 outputSize 决定。
 * 层序:背景 → 底图(圆角裁剪)→ 模糊/像素化 → Spotlight 压暗 → 普通形状 → 草稿。
 */
export function renderDoc(
  ctx: Ctx2D,
  doc: Doc,
  resolveImage: (imageKey: string) => unknown,
  opts?: RenderOptions,
): void {
  const crop = doc.crop;
  const baseW = crop ? crop.width : doc.size.width;
  const baseH = crop ? crop.height : doc.size.height;
  const bg = doc.background ?? null;
  const pad = bg?.padding ?? 0;
  const img = resolveImage(doc.imageKey);
  const f = imageScale(img, doc.size);

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';

  if (bg) drawBackdrop(ctx, bg, baseW + pad * 2, baseH + pad * 2, img, doc);

  ctx.save();
  ctx.translate(pad, pad);

  // 底图与特效都在圆角裁剪内
  if (bg && bg.radius > 0) {
    ctx.beginPath();
    ctx.roundRect(0, 0, baseW, baseH, bg.radius);
    ctx.clip();
  }
  if (crop) {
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
  } else {
    ctx.drawImage(img, 0, 0, doc.size.width * f, doc.size.height * f, 0, 0, baseW, baseH);
  }

  // 进入图像坐标系(形状/效果一律用原始图像坐标)
  if (crop) ctx.translate(-crop.x, -crop.y);

  const offsetX = pad - (crop?.x ?? 0);
  const offsetY = pad - (crop?.y ?? 0);
  for (const s of doc.shapes) {
    if (s.kind === 'blur' || s.kind === 'pixelate') {
      drawEffect(ctx, s, img, f, doc, offsetX, offsetY);
    }
  }
  const spots = doc.shapes.filter((s) => s.kind === 'spotlight');
  if (spots.length > 0) {
    const view: Rect = { x: crop?.x ?? 0, y: crop?.y ?? 0, width: baseW, height: baseH };
    drawSpotlight(ctx, spots, view);
  }

  for (const s of doc.shapes) {
    if (!isEffect(s)) drawShape(ctx, s, { offsetX, offsetY });
  }
  if (opts?.draft) drawShape(ctx, opts.draft, { offsetX, offsetY });

  ctx.restore();
  ctx.restore();
}

