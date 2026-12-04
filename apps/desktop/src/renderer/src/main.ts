import type { AppInfo, SnapmateBridge } from '@snapmate/shared';

declare global {
  interface Window {
    snapmate: SnapmateBridge;
  }
}

const snapmate = window.snapmate;

const capBtn = document.querySelector<HTMLButtonElement>('#cap')!;
const img = document.querySelector<HTMLImageElement>('#shot')!;
const infoEl = document.querySelector<HTMLElement>('#info')!;

function showImage(path: string): void {
  img.src = encodeURI(`file://${path}`);
  img.hidden = false;
}

capBtn.addEventListener('click', () => {
  void (async () => {
    capBtn.disabled = true;
    try {
      const { path } = await snapmate.captureFullscreen();
      showImage(path);
    } catch (err) {
      console.error('截屏失败', err);
      window.alert(`截屏失败:${String(err)}`);
    } finally {
      capBtn.disabled = false;
    }
  })();
});

snapmate.onImage(showImage);

void snapmate.getInfo().then((info: AppInfo) => {
  infoEl.textContent = `${info.name} v${info.version} · ${info.platform}`;
});
