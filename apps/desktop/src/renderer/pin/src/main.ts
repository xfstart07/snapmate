import type { PinState } from '@snapmate/shared';
import { iconButton } from '../../shared/icons';

declare global {
  interface Window {
    snapmatePin: import('@snapmate/shared').PinBridge;
  }
}

const pin = window.snapmatePin;
const img = document.querySelector<HTMLImageElement>('#img')!;
const ctrl = document.querySelector<HTMLElement>('#ctrl')!;

const params = new URLSearchParams(location.search);
img.src = encodeURI(`file://${params.get('image') ?? ''}`);

/* ---------- 工具条 ---------- */
const zoomLabel = document.createElement('button');
zoomLabel.id = 'zoomLabel';
zoomLabel.type = 'button';
zoomLabel.textContent = '—';
zoomLabel.dataset['tip'] = '重置为 100%';
zoomLabel.setAttribute('aria-label', '重置缩放为 100%');
const opacity = document.createElement('input');
opacity.id = 'opacity';
opacity.type = 'range';
opacity.min = '20';
opacity.max = '100';
opacity.value = '100';
opacity.setAttribute('aria-label', '透明度');
const sep = () => {
  const s = document.createElement('span');
  s.className = 'tb-sep';
  return s;
};

ctrl.append(
  iconButton('zoomOut', { id: 'zoom-out', label: '缩小', tip: '缩小  ⌘−' }),
  zoomLabel,
  iconButton('zoomIn', { id: 'zoom-in', label: '放大', tip: '放大  ⌘+' }),
  sep(),
  iconButton('opacity', { id: 'opacityLabel', label: '透明度', tip: '透明度' }),
  opacity,
  sep(),
  iconButton('copy', { id: 'copy', label: '复制', tip: '复制  ⌘C' }),
  iconButton('pencil', { id: 'edit', label: '编辑', tip: '在编辑器中打开  ⌘E' }),
  iconButton('save', { id: 'save', label: '另存为', tip: '另存为…  ⌘S' }),
  iconButton('close', { id: 'close', label: '关闭', tip: '关闭  Esc', className: 'danger' }),
);

document.querySelector('#zoom-out')!.addEventListener('click', () => pin.zoomBy(1 / 1.25));
document.querySelector('#zoom-in')!.addEventListener('click', () => pin.zoomBy(1.25));
zoomLabel.addEventListener('click', () => pin.zoomTo(1));
document.querySelector('#opacityLabel')!.addEventListener('click', () => {
  // 点图标在 100% / 50% 之间切换,不开滑块也能快速半透明
  pin.setOpacity(current.opacity > 0.75 ? 0.5 : 1);
});
opacity.addEventListener('input', () => pin.setOpacity(Number(opacity.value) / 100));
document.querySelector('#close')!.addEventListener('click', () => pin.close());
document.querySelector('#edit')!.addEventListener('click', () => pin.openInEditor());
document.querySelector('#copy')!.addEventListener('click', () => pin.copy());
document.querySelector('#save')!.addEventListener('click', () => pin.save());

// 双击图片进编辑器
img.addEventListener('dblclick', () => pin.openInEditor());

/* ---------- 状态同步(缩放会被边界钳制,透明度可从右键菜单改) ---------- */
let current: PinState = { zoom: 1, opacity: 1 };
pin.onState((state) => {
  current = state;
  zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
  opacity.value = String(Math.round(state.opacity * 100));
});

/* ---------- 滚轮 / 捏合缩放 ---------- */
document.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    pin.zoomBy(e.deltaY < 0 ? 1.08 : 1 / 1.08);
  },
  { passive: false },
);

/* ---------- 快捷键 ---------- */
const NUDGE = 1;
document.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();
  const run = (fn: () => void) => {
    e.preventDefault();
    fn();
  };
  if (e.key === 'Escape') return run(() => pin.close());
  if (mod && key === 'c') return run(() => pin.copy());
  if (mod && key === 's') return run(() => pin.save());
  if (mod && key === 'e') return run(() => pin.openInEditor());
  if (mod && key === 'w') return run(() => pin.close());
  if (mod && (key === '=' || key === '+')) return run(() => pin.zoomBy(1.25));
  if (mod && key === '-') return run(() => pin.zoomBy(1 / 1.25));
  if (mod && key === '0') return run(() => pin.zoomTo(1));
  if (mod) return;
  const step = e.shiftKey ? NUDGE * 10 : NUDGE;
  const moves: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  };
  const move = moves[e.key];
  if (move) {
    e.preventDefault();
    pin.nudge(move[0], move[1]);
  }
});
