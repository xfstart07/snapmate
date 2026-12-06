const video = document.querySelector<HTMLVideoElement>('#cam')!;
const view = document.querySelector<HTMLCanvasElement>('#view')!;
const fallback = document.querySelector<HTMLDivElement>('#fallback')!;
const reason = document.querySelector<HTMLSpanElement>('#reason')!;
const ctx = view.getContext('2d')!;

let stream: MediaStream | null = null;
let state: 'live' | 'error' = 'error';

function showFallback(message: string): void {
  state = 'error';
  reason.textContent = message;
  fallback.hidden = false;
  view.hidden = true;
}

/** 帧循环:把视频按圆形裁好画进 canvas,圆外保持透明 */
function paint(): void {
  const size = view.width;
  if (video.readyState >= 2) {
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.clip();
    // 自拍视角:水平镜像
    ctx.translate(size, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, size, size);
    ctx.restore();
  }
  requestAnimationFrame(paint);
}

async function start(): Promise<void> {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 640 },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    view.width = 640;
    view.height = 640;
    state = 'live';
    requestAnimationFrame(paint);
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    showFallback(name === 'NotAllowedError' ? '未允许摄像头' : '摄像头不可用');
  }
}

void start();
window.addEventListener('beforeunload', () => {
  for (const track of stream?.getTracks() ?? []) track.stop();
});

/** e2e 断言用:摄像头是否真的出画 */
Object.assign(window, {
  __snapmateCamera: {
    state: () => state,
  },
});
