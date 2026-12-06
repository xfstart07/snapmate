import type { HudAction, HudBridge, HudViewState } from '@snapmate/shared';
import { iconButton, iconSvg, type IconName } from '../../shared/icons';

declare global {
  interface Window {
    snapmateHud: HudBridge;
  }
}

const bridge = window.snapmateHud;
const root = document.querySelector<HTMLDivElement>('#hud')!;

/* ---------- 结构 ---------- */

const panel = document.createElement('div');
panel.className = 'panel glass';

const thumb = document.createElement('div');
thumb.className = 'thumb';
thumb.id = 'thumb';
const image = document.createElement('img');
image.alt = '';
thumb.append(image);

// 完成卡的两枚角标:左“已复制”,右原图尺寸;悬停时被编辑遮罩盖住
const statusChip = document.createElement('div');
statusChip.className = 'thumb-status';
statusChip.innerHTML = `${iconSvg('check')}<span>已复制</span>`;
const sizeChip = document.createElement('div');
sizeChip.className = 'thumb-size';

const editVeil = document.createElement('div');
editVeil.className = 'veil veil-edit';
const editPill = document.createElement('span');
editPill.className = 'pill';
editPill.innerHTML = `${iconSvg('pencil')}<span>编辑</span>`;
const dragHint = document.createElement('span');
dragHint.className = 'veil-drag-hint';
dragHint.textContent = '或拖到其他应用';
editVeil.append(editPill, dragHint);

const busyVeil = document.createElement('div');
busyVeil.className = 'veil veil-busy';
const busySpin = document.createElement('span');
busySpin.className = 'spin';
const busyText = document.createElement('span');
busyText.textContent = '正在识别文字…';
busyVeil.append(busySpin, busyText);

const feedbackVeil = document.createElement('div');
feedbackVeil.className = 'veil veil-feedback';
const feedbackBadge = document.createElement('span');
feedbackBadge.className = 'badge';
const feedbackText = document.createElement('span');
feedbackText.className = 'feedback-text';
feedbackVeil.append(feedbackBadge, feedbackText);

thumb.append(statusChip, sizeChip, editVeil, busyVeil, feedbackVeil);

const bar = document.createElement('div');
bar.className = 'bar';

const button = (
  name: IconName,
  action: HudAction | null,
  label: string,
  tip: string,
  className = '',
): HTMLButtonElement => {
  const el = iconButton(name, { label, tip, className: className || undefined });
  if (action) el.dataset.action = action;
  const text = document.createElement('span');
  text.className = 'lbl';
  text.textContent = label;
  el.append(text);
  const spin = document.createElement('span');
  spin.className = 'spin';
  el.append(spin);
  return el;
};

const sep = (): HTMLSpanElement => {
  const el = document.createElement('span');
  el.className = 'tb-sep';
  return el;
};

const copyButton = button('copy', 'copy', '复制', '复制 ⌘C', 'primary');
const saveButton = button('save', 'save', '保存', '保存 ⌘S');
const pinButton = button('pin', 'pin', '贴图', '贴到屏幕');
const editButton = button('pencil', 'edit', '标注', '打开编辑器标注');
const ocrButton = button('ocr', 'ocr', '取字', '提取文字');
const settingsButton = button('gear', 'settings', '设置', '设置…', 'quiet');
const closeButton = button('close', 'dismiss', '关闭', '关闭 Esc', 'quiet');

bar.append(
  copyButton,
  saveButton,
  pinButton,
  sep(),
  editButton,
  ocrButton,
  sep(),
  Object.assign(document.createElement('span'), { className: 'grow' }),
  settingsButton,
  closeButton,
);

panel.append(thumb, bar);
const progress = document.createElement('div');
progress.className = 'progress';
const progressFill = document.createElement('i');
progress.append(progressFill);
panel.append(progress);
root.append(panel);

const actionButtons = [copyButton, saveButton, pinButton, editButton, ocrButton, settingsButton, closeButton];

/* ---------- 动作 ---------- */

bar.addEventListener('click', (event) => {
  const target = (event.target as Element).closest<HTMLElement>('[data-action]');
  const action = target?.dataset['action'] as HudAction | undefined;
  if (action) bridge.action(action);
});
// 点击缩略图 = 编辑;按住拖动由挡板拦下,不会走到 click
thumb.addEventListener('click', () => bridge.action('edit'));

// 第一个 tooltip 完整出现过之后,相邻按钮的提示不再等 300ms。
// 不能一 hover 就置位,否则第一个提示自己的延迟也被吃掉。
let warmTimer: number | null = null;
bar.addEventListener('mouseover', (event) => {
  if (bar.dataset['warm'] || warmTimer !== null) return;
  if (!(event.target as Element).closest('[data-tip]')) return;
  warmTimer = window.setTimeout(() => {
    warmTimer = null;
    bar.dataset['warm'] = '1';
  }, 450);
});
bar.addEventListener('mouseout', (event) => {
  if (warmTimer === null) return;
  if (bar.contains(event.relatedTarget as Node | null)) return;
  window.clearTimeout(warmTimer);
  warmTimer = null;
});

/* ---------- 状态 ---------- */

const BUSY_TEXT: Partial<Record<HudAction, string>> = {
  copy: '正在复制…',
  save: '正在保存…',
  pin: '正在贴图…',
  edit: '正在打开编辑器…',
  ocr: '正在识别文字…',
  settings: '正在打开设置…',
};

let totalMs: number | null = null;

function setBusy(action: HudAction | null): void {
  for (const el of actionButtons) {
    el.classList.toggle('busy', action !== null && el.dataset['action'] === action);
  }
}

function renderState(state: HudViewState): void {
  if (state.kind === 'shown') {
    root.dataset['state'] = 'shown';
    // 每次 show 的第一帧状态就是总时长;保存取消回退时不能把总时长改小
    if (totalMs === null) totalMs = state.remainingMs;
    const left = totalMs > 0 ? Math.max(0, Math.min(1, state.remainingMs / totalMs)) : 0;
    progressFill.style.transform = `scaleX(${left})`;
    setBusy(null);
    return;
  }
  if (state.kind === 'busy') {
    root.dataset['state'] = 'busy';
    busyText.textContent = BUSY_TEXT[state.action] ?? '正在处理…';
    setBusy(state.action);
    return;
  }
  root.dataset['state'] = 'feedback';
  feedbackVeil.classList.toggle('err', !state.ok);
  feedbackBadge.innerHTML = iconSvg(state.ok ? 'check' : 'warning');
  feedbackText.textContent = state.text;
  setBusy(null);
}

/* ---------- 展示 / 收起 ---------- */

/**
 * 布局坐标:getBoundingClientRect 会带上进场动画的 translateY(8px),
 * 拖拽区就会整体偏移。offsetLeft/Top 只反映布局,不受 transform 影响。
 */
function layoutRect(el: HTMLElement): { x: number; y: number; width: number; height: number } {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = el;
  while (node) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return { x, y, width: el.offsetWidth, height: el.offsetHeight };
}

function reportLayout(): void {
  const rect = layoutRect(thumb);
  bridge.layout({
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  });
}

bridge.onShow((payload) => {
  image.src = payload.png;
  thumb.style.width = `${payload.width}px`;
  thumb.style.height = `${payload.height}px`;
  sizeChip.textContent = `${payload.imageWidth} × ${payload.imageHeight}`;
  statusChip.hidden = !payload.copied;
  totalMs = null;
  root.dataset['state'] = 'shown';
  progressFill.style.transform = 'scaleX(1)';
  setBusy(null);
  // 先回到起点再触发过渡,重复展示时也能看到进场
  root.classList.remove('in', 'out');
  void root.offsetWidth;
  root.classList.add('in');
  requestAnimationFrame(reportLayout);
});

bridge.onHide(() => {
  root.classList.remove('in');
  root.classList.add('out');
});

bridge.onState(renderState);
window.addEventListener('resize', () => requestAnimationFrame(reportLayout));
