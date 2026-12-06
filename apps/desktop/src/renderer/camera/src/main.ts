const view = document.querySelector<HTMLCanvasElement>('#view')!;
const fallback = document.querySelector<HTMLDivElement>('#fallback')!;
const reason = document.querySelector<HTMLSpanElement>('#reason')!;
const ctx = view.getContext('2d')!;

let stream: MediaStream | null = null;
let state: 'live' | 'error' | 'starting' = 'starting';
let frameCount = 0;

function showFallback(message: string): void {
  state = 'error';
  reason.textContent = message;
  fallback.hidden = false;
  view.hidden = true;
}

/** 把一帧按圆形裁好画进 canvas,圆外保持透明;自拍视角水平镜像 */
function paint(frame: unknown): void {
  const size = view.width;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(size, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(frame as CanvasImageSource, 0, 0, size, size);
  ctx.restore();
  frameCount += 1;
}

/** MediaStreamTrackProcessor 只给 JS 送 VideoFrame,不建视频图层 */
interface FrameProcessor {
  readonly readable: ReadableStream<unknown>;
}
type ProcessorCtor = new (init: {
  track: MediaStreamTrack;
  maxBufferSize?: number;
}) => FrameProcessor;

async function pump(processor: FrameProcessor): Promise<void> {
  const reader = processor.readable.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    try {
      if (value) paint(value);
    } finally {
      (value as { close?: () => void } | null)?.close?.();
    }
  }
}

async function start(): Promise<void> {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 640 },
      audio: false,
    });
    const Ctor = (
      window as unknown as { MediaStreamTrackProcessor?: ProcessorCtor }
    ).MediaStreamTrackProcessor;
    if (!Ctor) {
      showFallback('当前系统不支持摄像头预览');
      return;
    }
    view.width = 640;
    view.height = 640;
    const processor = new Ctor({ track: stream.getVideoTracks()[0], maxBufferSize: 2 });
    state = 'live';
    void pump(processor);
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
    frames: () => frameCount,
  },
});
