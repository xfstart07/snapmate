import type { SnapmateBridge } from '@snapmate/shared';

declare global {
  interface Window {
    snapmate: SnapmateBridge;
  }
}

const snap = window.snapmate;
const params = new URLSearchParams(location.search);
const started = Number(params.get('started') ?? Date.now());
const time = document.querySelector<HTMLSpanElement>('#time')!;
const size = document.querySelector<HTMLSpanElement>('#size')!;
size.textContent = params.get('size') ?? '';

function tick(): void {
  const seconds = Math.max(0, Math.floor((Date.now() - started) / 1000));
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  time.textContent = `${mm}:${ss}`;
}
tick();
const timer = setInterval(tick, 500);
window.addEventListener('beforeunload', () => clearInterval(timer));

document.querySelector('#stop')!.addEventListener('click', () => {
  // 主进程负责收尾(等助手写完文件)并打开结果窗口
  void snap.stopRecording().then((result) => {
    if (!result.ok) time.textContent = '已停止';
  });
});
