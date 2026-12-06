import type { InputOverlayBridge, RecordingInputEvent } from '@snapmate/shared';

declare global {
  interface Window {
    snapmateInput: InputOverlayBridge;
  }
}

const stage = document.querySelector<HTMLDivElement>('#stage')!;
const keys = document.querySelector<HTMLDivElement>('#keys')!;

const MOD_KEY: Record<'cmd' | 'shift' | 'alt' | 'ctrl', string> = {
  cmd: '⌘',
  shift: '⇧',
  alt: '⌥',
  ctrl: '⌃',
};

/** 点击圆环:出现即扩散淡出,不依赖主进程再发一次“消失” */
function ring(event: Extract<RecordingInputEvent, { kind: 'click' }>): void {
  const el = document.createElement('div');
  el.className = `click-ring ${event.button}`;
  el.style.left = `${event.x}px`;
  el.style.top = `${event.y}px`;
  stage.append(el);
  el.addEventListener('animationend', () => el.remove(), { once: true });
}

let latestKeys: HTMLElement | null = null;
let keyTimer: ReturnType<typeof setTimeout> | undefined;

/** 按键提示:底部居中,只保留最近一次按键,1.4 秒后淡出 */
function key(event: Extract<RecordingInputEvent, { kind: 'key' }>): void {
  const group = document.createElement('div');
  group.className = 'key-group';
  for (const mod of event.mods) {
    const cap = document.createElement('span');
    cap.className = 'keycap mod';
    cap.textContent = MOD_KEY[mod];
    group.append(cap);
  }
  const cap = document.createElement('span');
  cap.className = 'keycap';
  cap.textContent = event.key;
  group.append(cap);

  keys.replaceChildren(group);
  latestKeys = group;
  requestAnimationFrame(() => group.classList.add('in'));
  clearTimeout(keyTimer);
  keyTimer = setTimeout(() => {
    group.classList.remove('in');
    setTimeout(() => {
      if (latestKeys === group) {
        group.remove();
        latestKeys = null;
      }
    }, 220);
  }, 1400);
}

window.snapmateInput.onInput((event) => {
  if (event.kind === 'click') ring(event);
  else key(event);
});

/** e2e 断言用:当前画面上有几个点击环、有没有按键提示 */
Object.assign(window, {
  __snapmateInput: {
    stat: () => ({
      rings: stage.querySelectorAll('.click-ring').length,
      key: keys.querySelector('.key-group')?.textContent ?? '',
    }),
  },
});
