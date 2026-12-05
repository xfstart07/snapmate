import type { PickerBridge, PickerPayload, Rect, ShotInfo, WindowEntry } from '@snapmate/shared';

declare global {
  interface Window {
    snapmatePicker: PickerBridge;
  }
}

// 同一份 picker 两用:滚动截图只要窗口元数据,不需要裁剪 PNG
const scrollMode = new URLSearchParams(location.search).get('mode') === 'scroll';
const picker = window.snapmatePicker;
const grid = document.querySelector<HTMLDivElement>('#grid')!;
const empty = document.querySelector<HTMLDivElement>('#empty')!;
const hint = document.querySelector<HTMLElement>('#hint')!;

if (scrollMode) {
  document.title = '滚动截图';
  document.querySelector('h1')!.textContent = '选择要滚动截取的窗口';
  empty.textContent = '没有找到可滚动截取的窗口';
}

let payload: PickerPayload | null = null;
const shots = new Map<number, { info: ShotInfo; img: HTMLImageElement }>();

function loadShot(info: ShotInfo): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      shots.set(info.displayId, { info, img });
      resolve();
    };
    img.onerror = () => resolve();
    img.src = encodeURI(`file://${info.path}`);
  });
}

/** 从整屏截图裁出窗口区域;maxWidth 给缩略图用,缺省为全分辨率 */
function crop(
  entry: { bounds: Rect; displayId: number },
  target: HTMLImageElement,
  scale: ShotInfo,
  maxWidth?: number,
): HTMLCanvasElement | null {
  const rel: Rect = {
    x: entry.bounds.x - scale.bounds.x,
    y: entry.bounds.y - scale.bounds.y,
    width: entry.bounds.width,
    height: entry.bounds.height,
  };
  const f = scale.scaleFactor;
  const sx = rel.x * f;
  const sy = rel.y * f;
  const sw = rel.width * f;
  const sh = rel.height * f;
  if (sw <= 0 || sh <= 0) return null;

  const outW =
    maxWidth !== undefined && maxWidth < sw ? maxWidth : Math.round(sw);
  const outH = Math.round((sh * outW) / sw);
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(target, sx, sy, sw, sh, 0, 0, outW, outH);
  return canvas;
}

function render(next: PickerPayload): void {
  payload = next;
  grid.innerHTML = '';
  empty.hidden = next.windows.length > 0;
  for (const entry of next.windows) {
    const shot = shots.get(entry.displayId);
    const card = document.createElement('div');
    card.className = 'card';

    if (shot) {
      const thumb = crop(entry, shot.img, shot.info, 320);
      if (thumb) {
        thumb.className = 'thumb';
        card.appendChild(thumb);
      }
    }

    const meta = document.createElement('div');
    meta.className = 'meta';
    const label = document.createElement('span');
    label.textContent = entry.owner ? `${entry.owner} — ${entry.title}` : entry.title;
    label.title = label.textContent;
    meta.appendChild(label);
    card.appendChild(meta);

    card.addEventListener('click', () => void choose(entry));
    grid.appendChild(card);
  }
}

async function choose(entry: WindowEntry): Promise<void> {
  // 滚动截图只需要 pid/bounds/displayId;不裁剪 PNG,也就不依赖缩略图是否加载成功
  if (scrollMode) {
    picker.confirmWindow(entry);
    return;
  }
  const shot = shots.get(entry.displayId);
  if (!shot || !payload) {
    picker.cancel();
    return;
  }
  const canvas = crop(entry, shot.img, shot.info);
  if (!canvas) {
    picker.cancel();
    return;
  }
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png'),
  );
  if (!blob) {
    picker.cancel();
    return;
  }
  const png = new Uint8Array(await blob.arrayBuffer());
  picker.confirm({ displayId: entry.displayId, rect: entry.bounds, pid: entry.pid }, png);
}

picker.onPayload((next) => {
  hint.textContent = scrollMode
    ? `${next.windows.length} 个窗口 · 选中后开始自动滚动`
    : `${next.windows.length} 个窗口 · Esc 取消`;
  void Promise.all(next.shots.map(loadShot)).then(() => render(next));
});
picker.ready();

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') picker.cancel();
});
