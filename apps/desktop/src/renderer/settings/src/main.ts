import type { Settings, SnapmateBridge } from '@snapmate/shared';

declare global {
  interface Window {
    snapmate: SnapmateBridge;
  }
}

const snap = window.snapmate;
const errorEl = document.querySelector<HTMLParagraphElement>('#error')!;

interface Option<T> {
  value: T;
  label: string;
}

/**
 * 分段控件:选中态只来自 store,点击只发意图。
 * 漫游焦点:Tab 只停在当前值上,左右方向键切换并立即提交。
 */
function segment<T>(
  root: HTMLElement,
  options: ReadonlyArray<Option<T>>,
  onChoose: (value: T) => void,
) {
  const buttons = options.map(({ value, label }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'radio');
    button.textContent = label;
    button.addEventListener('click', () => onChoose(value));
    root.append(button);
    return button;
  });
  let checkedIndex = -1;

  function render(value: T): void {
    checkedIndex = options.findIndex((option) => option.value === value);
    for (const [index, button] of buttons.entries()) {
      const on = index === checkedIndex;
      button.setAttribute('aria-checked', String(on));
      button.tabIndex = on || (checkedIndex === -1 && index === 0) ? 0 : -1;
    }
  }

  root.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const from = checkedIndex === -1 ? 0 : checkedIndex;
    const next = (from + (event.key === 'ArrowLeft' ? -1 : 1) + options.length) % options.length;
    buttons[next].focus();
    onChoose(options[next].value);
  });

  return { render };
}

/**
 * 开关:没有“选一个”的语义,点击就是翻转。
 * 状态同样只来自 store,失败时回到真实值。
 */
function toggle(root: HTMLButtonElement, onChoose: (value: boolean) => void) {
  root.addEventListener('click', () => {
    onChoose(root.getAttribute('aria-checked') !== 'true');
  });
  return {
    render(value: boolean): void {
      root.setAttribute('aria-checked', String(value));
    },
  };
}

const afterCapture = segment<'hud' | 'editor'>(
  document.querySelector<HTMLDivElement>('#after-capture')!,
  [
    { value: 'hud', label: '速览 HUD' },
    { value: 'editor', label: '编辑器' },
  ],
  (value) => void update({ afterCapture: value }),
);

/** 保留期选项;0 = 永久 */
const historyDays = segment<number>(
  document.querySelector<HTMLDivElement>('#history-days')!,
  [
    { value: 7, label: '7 天' },
    { value: 30, label: '30 天' },
    { value: 90, label: '90 天' },
    { value: 0, label: '永久' },
  ],
  (value) => void update({ historyDays: value }),
);

const recordMic = toggle(
  document.querySelector<HTMLButtonElement>('#record-mic')!,
  (value) => void update({ recordMic: value }),
);
const recordCamera = toggle(
  document.querySelector<HTMLButtonElement>('#record-camera')!,
  (value) => void update({ recordCamera: value }),
);
const recordClicks = toggle(
  document.querySelector<HTMLButtonElement>('#record-clicks')!,
  (value) => void update({ recordClicks: value }),
);
const recordKeys = toggle(
  document.querySelector<HTMLButtonElement>('#record-keys')!,
  (value) => void update({ recordKeys: value }),
);

function showError(message: string): void {
  errorEl.textContent = message;
  errorEl.hidden = false;
}

function clearError(): void {
  errorEl.textContent = '';
  errorEl.hidden = true;
}

function render(settings: Settings): void {
  afterCapture.render(settings.afterCapture);
  historyDays.render(settings.historyDays);
  recordMic.render(settings.recordMic);
  recordCamera.render(settings.recordCamera);
  recordClicks.render(settings.recordClicks);
  recordKeys.render(settings.recordKeys);
}

async function update(patch: Partial<Settings>): Promise<void> {
  clearError();
  try {
    render(await snap.setSettings(patch));
  } catch (err) {
    showError(`保存失败:${err instanceof Error ? err.message : String(err)}`);
    // 回到 store 的真实状态,不留下骗人的选中态
    try {
      render(await snap.getSettings());
    } catch {
      // IPC 也断了:保留上一态,错误已显示
    }
  }
}

snap.onSettingsChanged(render);
void snap.getSettings().then(render).catch((err) => {
  showError(`读取设置失败:${err instanceof Error ? err.message : String(err)}`);
});
