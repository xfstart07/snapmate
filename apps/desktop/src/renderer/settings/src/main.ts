import type { Settings, SnapmateBridge } from '@snapmate/shared';

declare global {
  interface Window {
    snapmate: SnapmateBridge;
  }
}

const snap = window.snapmate;
const group = document.querySelector<HTMLDivElement>('#history-days')!;
const errorEl = document.querySelector<HTMLParagraphElement>('#error')!;

/** 保留期选项;0 = 永久 */
const OPTIONS = [
  { days: 7, label: '7 天' },
  { days: 30, label: '30 天' },
  { days: 90, label: '90 天' },
  { days: 0, label: '永久' },
] as const;

const buttons = OPTIONS.map(({ days, label }) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('role', 'radio');
  button.textContent = label;
  button.addEventListener('click', () => void choose(days));
  group.append(button);
  return button;
});

function showError(message: string): void {
  errorEl.textContent = message;
  errorEl.hidden = false;
}

function clearError(): void {
  errorEl.textContent = '';
  errorEl.hidden = true;
}

/** 选中态只来自 store:点击仅发意图,等 IPC 返回值/广播回来再画 */
function render(settings: Settings): void {
  const checked = OPTIONS.findIndex((option) => option.days === settings.historyDays);
  for (const [index, button] of buttons.entries()) {
    const on = index === checked;
    button.setAttribute('aria-checked', String(on));
    // 漫游焦点:Tab 只停在当前值上;没有匹配项时停在第一段
    button.tabIndex = on || (checked === -1 && index === 0) ? 0 : -1;
  }
}

async function choose(days: number): Promise<void> {
  clearError();
  try {
    render(await snap.setSettings({ historyDays: days }));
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

group.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  const checked = buttons.findIndex((b) => b.getAttribute('aria-checked') === 'true');
  const from = checked === -1 ? 0 : checked;
  const next = (from + (e.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
  buttons[next].focus();
  void choose(OPTIONS[next].days);
});

snap.onSettingsChanged(render);
void snap.getSettings().then(render).catch((err) => {
  showError(`读取设置失败:${err instanceof Error ? err.message : String(err)}`);
});
