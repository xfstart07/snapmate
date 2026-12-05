import type { SnapmateBridge } from '@snapmate/shared';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';

declare global {
  interface Window {
    snapmate: SnapmateBridge;
  }
}

const snap = window.snapmate;
const params = new URLSearchParams(location.search);
const filePath = params.get('file') ?? '';
const video = document.querySelector<HTMLVideoElement>('#video')!;
const meta = document.querySelector<HTMLSpanElement>('#meta')!;
const gifButton = document.querySelector<HTMLButtonElement>('#gif')!;

video.src = encodeURI(`file://${filePath}`);

const toastEl = document.querySelector<HTMLDivElement>('#toast')!;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
}

video.addEventListener('loadedmetadata', () => {
  const seconds = Number.isFinite(video.duration) ? video.duration : 0;
  meta.textContent = `${seconds.toFixed(1)} 秒 · ${video.videoWidth}×${video.videoHeight}`;
});

document.querySelector('#save')!.addEventListener('click', () => {
  void snap.saveFileAs(filePath).then((saved) => {
    if (saved) toast(`已保存 ${saved.split('/').pop()}`);
  });
});

document.querySelector('#reveal')!.addEventListener('click', () => {
  void snap.reveal(filePath);
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * GIF 导出:视频 → canvas 逐帧 → gifenc。
 * 12fps、最长边 720px:和 CleanShot 的 GIF 观感相当,体积可控。
 */
async function exportGif(): Promise<void> {
  const duration = video.duration;
  if (!Number.isFinite(duration) || duration <= 0) {
    toast('视频还没有加载完');
    return;
  }
  gifButton.disabled = true;
  const label = gifButton.textContent;
  try {
    const fps = 12;
    const maxEdge = 720;
    const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(2, Math.round(video.videoWidth * scale));
    const height = Math.max(2, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const gif = GIFEncoder();
    const frames = Math.min(300, Math.max(1, Math.round(duration * fps)));
    const delay = Math.round(1000 / fps);

    video.pause();
    for (let i = 0; i < frames; i += 1) {
      const t = Math.min(Math.max(0, duration - 0.02), i / fps);
      video.currentTime = t;
      await new Promise<void>((resolve) => {
        if (Math.abs(video.currentTime - t) < 0.001 && video.readyState >= 2) resolve();
        else video.addEventListener('seeked', () => resolve(), { once: true });
      });
      ctx.drawImage(video, 0, 0, width, height);
      const { data } = ctx.getImageData(0, 0, width, height);
      const palette = quantize(data, 256);
      const index = applyPalette(data, palette);
      gif.writeFrame(index, width, height, { palette, delay });
      gifButton.textContent = `导出中 ${Math.round(((i + 1) / frames) * 100)}%`;
      if (i % 4 === 0) await sleep(0);
    }
    gif.finish();
    const name = (filePath.split('/').pop() ?? 'recording.mp4').replace(/\.mp4$/, '.gif');
    const saved = await snap.saveBytesAs(gif.bytes(), name);
    toast(saved ? `已导出 ${saved.split('/').pop()}` : '已取消导出');
  } catch (err) {
    toast(`GIF 导出失败:${err instanceof Error ? err.message : String(err)}`);
  } finally {
    gifButton.disabled = false;
    gifButton.textContent = label ?? '导出 GIF';
  }
}

gifButton.addEventListener('click', () => void exportGif());
