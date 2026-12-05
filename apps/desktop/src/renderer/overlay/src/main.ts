import type { OverlayBridge, Rect } from '@snapmate/shared';

declare global {
  interface Window {
    snapmateOverlay: OverlayBridge;
  }
}

const bridge = window.snapmateOverlay;
const bg = document.querySelector<HTMLImageElement>('#bg')!;
const guides = document.querySelector<HTMLDivElement>('#guides')!;
const guideX = guides.querySelector<HTMLElement>('.gv')!;
const guideY = guides.querySelector<HTMLElement>('.gh')!;
const sel = document.querySelector<HTMLDivElement>('#sel')!;
const hud = document.querySelector<HTMLDivElement>('#hud')!;

const params = new URLSearchParams(location.search);
const imagePath = params.get('image') ?? '';
const displayId = Number(params.get('displayId') ?? '0');

bg.src = encodeURI(`file://${imagePath}`);

/** 纯点击(小于该尺寸)视为取消 */
const MIN_SELECTION_PX = 4;
/** 尺寸标签与光标/屏幕边缘的间距 */
const BADGE_OFFSET = 18;
const BADGE_EDGE = 10;

let dragging = false;
let start: { x: number; y: number } | null = null;

function normRect(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

function placeSel(rect: Rect): void {
  sel.style.display = 'block';
  sel.style.left = `${rect.x}px`;
  sel.style.top = `${rect.y}px`;
  sel.style.width = `${rect.width}px`;
  sel.style.height = `${rect.height}px`;
}

/** 尺寸标签贴着光标走,靠近屏幕右/下边缘时翻到另一侧,永远不出屏 */
function placeHud(rect: Rect, cursor: { x: number; y: number }): void {
  hud.style.display = 'flex';
  hud.textContent = `${Math.round(rect.width)} × ${Math.round(rect.height)}`;
  const w = hud.offsetWidth;
  const h = hud.offsetHeight;
  const x =
    cursor.x + BADGE_OFFSET + w > window.innerWidth - BADGE_EDGE
      ? cursor.x - w - BADGE_OFFSET
      : cursor.x + BADGE_OFFSET;
  const y =
    cursor.y + BADGE_OFFSET + h > window.innerHeight - BADGE_EDGE
      ? cursor.y - h - BADGE_OFFSET
      : cursor.y + BADGE_OFFSET;
  hud.style.transform = `translate(${Math.max(BADGE_EDGE, x)}px, ${Math.max(BADGE_EDGE, y)}px)`;
}

function moveGuides(x: number, y: number): void {
  guides.classList.add('on');
  guideX.style.transform = `translateX(${x}px)`;
  guideY.style.transform = `translateY(${y}px)`;
}

function endDrag(end: { x: number; y: number }): void {
  if (!dragging || !start) return;
  dragging = false;
  const rect = normRect(start, end);
  start = null;
  if (rect.width < MIN_SELECTION_PX || rect.height < MIN_SELECTION_PX) {
    bridge.cancel();
    return;
  }
  void confirmSelection(rect);
}

/** 在 overlay 内就地把选区裁剪为 PNG 字节回传,避免主进程引入图像依赖 */
async function confirmSelection(rect: Rect): Promise<void> {
  const ratioX = bg.naturalWidth / window.innerWidth;
  const ratioY = bg.naturalHeight / window.innerHeight;
  const sx = rect.x * ratioX;
  const sy = rect.y * ratioY;
  const sw = rect.width * ratioX;
  const sh = rect.height * ratioY;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw));
  canvas.height = Math.max(1, Math.round(sh));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bridge.cancel();
    return;
  }
  ctx.drawImage(bg, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  // 用同步 toDataURL:toBlob 的回调在这台机器上会被以 ~1s 节拍调度,confirm 迟到
  const dataUrl = canvas.toDataURL('image/png');
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const binary = atob(base64);
  const png = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) png[i] = binary.charCodeAt(i);
  bridge.confirm({ displayId, rect }, png);
}

document.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  dragging = true;
  start = { x: e.clientX, y: e.clientY };
  // 暗幕从整屏切到"选区外":两层浓度一致,切换时看不出跳变
  document.body.classList.add('dragging');
  placeSel({ x: start.x, y: start.y, width: 0, height: 0 });
});

document.addEventListener('mousemove', (e) => {
  if (!dragging || !start) {
    moveGuides(e.clientX, e.clientY);
    return;
  }
  const rect = normRect(start, { x: e.clientX, y: e.clientY });
  placeSel(rect);
  placeHud(rect, { x: e.clientX, y: e.clientY });
});

document.addEventListener('mouseup', (e) => {
  if (e.button !== 0) return;
  endDrag({ x: e.clientX, y: e.clientY });
});

document.addEventListener('mouseleave', () => {
  if (!dragging) guides.classList.remove('on');
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') bridge.cancel();
});

// 双击/右键同样取消,避免 overlay 卡死
document.addEventListener('contextmenu', () => bridge.cancel());
