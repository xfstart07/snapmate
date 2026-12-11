import type {
  ExportFormat,
  PermissionKind,
  PermissionState,
  PermissionStatus,
  Settings,
  ShortcutStatus,
  SnapmateBridge,
} from '@snapmate/shared';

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

const exportFormat = segment<ExportFormat>(
  document.querySelector<HTMLDivElement>('#export-format')!,
  [
    { value: 'png', label: 'PNG' },
    { value: 'jpeg', label: 'JPEG' },
  ],
  (value) => void update({ exportFormat: value }),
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

/* ---------- 分类导航 ---------- */

const tabs = [...document.querySelectorAll<HTMLButtonElement>('.tab')];
const panels = [...document.querySelectorAll<HTMLElement>('.panel')];

function selectTab(name: string, focus = false): void {
  for (const tab of tabs) {
    const on = tab.dataset['tab'] === name;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    if (on && focus) tab.focus();
  }
  for (const panel of panels) panel.hidden = panel.dataset['panel'] !== name;
  if (name === 'permissions') void refreshPermissions();
}

document.querySelector('#tabs')!.addEventListener('click', (event) => {
  const tab = (event.target as HTMLElement).closest<HTMLButtonElement>('.tab');
  if (tab?.dataset['tab']) selectTab(tab.dataset['tab']);
});

document.querySelector('#tabs')!.addEventListener('keydown', (event) => {
  const keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'];
  if (!keys.includes((event as KeyboardEvent).key)) return;
  event.preventDefault();
  const current = Math.max(0, tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true'));
  const key = (event as KeyboardEvent).key;
  const next =
    key === 'Home'
      ? 0
      : key === 'End'
        ? tabs.length - 1
        : (current + (key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1) + tabs.length) %
          tabs.length;
  selectTab(tabs[next].dataset['tab']!, true);
});

/* ---------- 快捷键 ---------- */

type HotkeyField =
  | 'hotkeyRegion'
  | 'hotkeyWindow'
  | 'hotkeyScroll'
  | 'hotkeyRecording'
  | 'hotkeyHistory';

const HOTKEY_DEFAULTS: Record<HotkeyField, string> = {
  hotkeyRegion: 'CommandOrControl+Shift+A',
  hotkeyWindow: 'CommandOrControl+Shift+W',
  hotkeyScroll: 'CommandOrControl+Shift+S',
  hotkeyRecording: 'CommandOrControl+Shift+5',
  hotkeyHistory: 'Command+Control+H',
};

const HOTKEY_NAMES: Record<HotkeyField, string> = {
  hotkeyRegion: '区域截图',
  hotkeyWindow: '窗口截图',
  hotkeyScroll: '滚动截图',
  hotkeyRecording: '区域录屏',
  hotkeyHistory: '历史记录',
};

const hotkeyButtons = new Map<HotkeyField, HTMLButtonElement>();
const hotkeyConflicts = new Map<HotkeyField, HTMLSpanElement>();
for (const button of document.querySelectorAll<HTMLButtonElement>('.hotkey')) {
  const field = button.dataset['field'] as HotkeyField;
  hotkeyButtons.set(field, button);
  hotkeyConflicts.set(
    field,
    button.parentElement!.querySelector<HTMLSpanElement>('.conflict')!,
  );
  button.addEventListener('click', () => startCapture(field));
}

const KEY_SYMBOLS: Record<string, string> = {
  Command: '⌘',
  CommandOrControl: '⌘',
  Control: '⌃',
  Alt: '⌥',
  Option: '⌥',
  Shift: '⇧',
  Space: '空格',
  Return: '↩',
  Tab: '⇥',
  Backspace: '⌫',
  Delete: '⌦',
  Up: '↑',
  Down: '↓',
  Left: '←',
  Right: '→',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Escape: 'Esc',
};

/** CommandOrControl+Shift+A → ⌘⇧A;键名过长时保留原文更易读 */
function formatAccelerator(accel: string): string {
  return accel
    .split('+')
    .map((part) => KEY_SYMBOLS[part] ?? part)
    .join('');
}

/** 键盘事件 → Electron accelerator 的键名;不支持返回 null */
function acceleratorKey(event: KeyboardEvent): string | null {
  if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3);
  if (/^Digit[0-9]$/.test(event.code)) return event.code.slice(5);
  if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(event.code)) return event.code;
  const named: Record<string, string> = {
    Space: 'Space',
    Enter: 'Return',
    Tab: 'Tab',
    Backspace: 'Backspace',
    Delete: 'Delete',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
    Backslash: '\\',
    Backquote: '`',
  };
  return named[event.code] ?? null;
}

let capturing: HotkeyField | null = null;
let snapshot: Settings | null = null;
let hotkeyStatuses: ShortcutStatus[] = [];

function renderHotkey(field: HotkeyField): void {
  const button = hotkeyButtons.get(field)!;
  if (capturing === field) return;
  const value = snapshot?.[field] ?? HOTKEY_DEFAULTS[field];
  button.textContent = formatAccelerator(value);
  button.title = value;
}

function renderHotkeyStatus(): void {
  for (const field of hotkeyButtons.keys()) renderHotkey(field);
  for (const status of hotkeyStatuses) {
    const field = (
      {
        region: 'hotkeyRegion',
        window: 'hotkeyWindow',
        scroll: 'hotkeyScroll',
        recording: 'hotkeyRecording',
        history: 'hotkeyHistory',
      } as const
    )[status.action];
    const button = hotkeyButtons.get(field)!;
    const conflict = hotkeyConflicts.get(field)!;
    button.setAttribute('aria-invalid', String(!status.registered));
    conflict.hidden = status.registered;
  }
}

function stopCapture(): void {
  if (!capturing) return;
  const field = capturing;
  capturing = null;
  hotkeyButtons.get(field)!.classList.remove('capturing');
  renderHotkey(field);
  snap.setShortcutCapture(false);
}

function startCapture(field: HotkeyField): void {
  if (capturing === field) {
    stopCapture();
    return;
  }
  stopCapture();
  clearError();
  capturing = field;
  const button = hotkeyButtons.get(field)!;
  button.classList.add('capturing');
  button.textContent = '按下快捷键…';
  snap.setShortcutCapture(true);
}

window.addEventListener(
  'keydown',
  (event) => {
    if (!capturing) return;
    const field = capturing;
    event.preventDefault();
    event.stopPropagation();

    if (event.key === 'Escape') {
      stopCapture();
      return;
    }
    const mods: string[] = [];
    if (event.metaKey) mods.push('Command');
    if (event.ctrlKey) mods.push('Control');
    if (event.altKey) mods.push('Alt');
    if (event.shiftKey) mods.push('Shift');
    // 只有 Shift 不构成全局快捷键;等用户再按一个主键
    if (!mods.some((mod) => mod !== 'Shift')) return;
    const key = acceleratorKey(event);
    if (!key) return;

    const accel = [...mods, key].join('+');
    const duplicate = (Object.keys(HOTKEY_DEFAULTS) as HotkeyField[]).find(
      (other) => other !== field && snapshot?.[other] === accel,
    );
    if (duplicate) {
      stopCapture();
      showError(`与「${HOTKEY_NAMES[duplicate]}」重复,请换一个组合`);
      return;
    }
    stopCapture();
    void update({ [field]: accel });
  },
  true,
);

window.addEventListener('blur', stopCapture);
// 极端情况下窗口被直接关掉:菜单与全局热键也要恢复
window.addEventListener('beforeunload', () => snap.setShortcutCapture(false));
window.addEventListener(
  'pointerdown',
  (event) => {
    if (!capturing) return;
    if (hotkeyButtons.get(capturing)?.contains(event.target as Node)) return;
    stopCapture();
  },
  true,
);

document.querySelector('#reset-hotkeys')!.addEventListener('click', () => {
  stopCapture();
  void update({ ...HOTKEY_DEFAULTS });
});

/* ---------- 历史目录 ---------- */

const historyPath = document.querySelector<HTMLElement>('#history-path')!;
const openHistoryButton = document.querySelector<HTMLButtonElement>('#history-open')!;

function renderHistoryDirectory(dir: string): void {
  historyPath.textContent = dir;
  historyPath.title = dir;
}

openHistoryButton.addEventListener('click', () => {
  void snap.openHistoryFolder().catch((err) => {
    showError(`打开文件夹失败:${err instanceof Error ? err.message : String(err)}`);
  });
});

void snap
  .historyDirectory()
  .then(renderHistoryDirectory)
  .catch(() => {
    historyPath.textContent = '暂时读不到';
    openHistoryButton.disabled = true;
  });

/* ---------- 权限 ---------- */

const PERMISSION_LABELS: Record<PermissionState, string> = {
  granted: '已授权',
  denied: '未授权',
  'not-determined': '未请求',
};
const permissionStates = new Map<PermissionKind, PermissionState>();
let permissionTimer: ReturnType<typeof setInterval> | undefined;

function renderPermissions(entries: PermissionStatus[]): void {
  for (const entry of entries) permissionStates.set(entry.kind, entry.state);
  for (const row of document.querySelectorAll<HTMLElement>('[data-permission]')) {
    const kind = row.dataset['permission'] as PermissionKind;
    const state = permissionStates.get(kind);
    if (!state) continue;
    const chip = row.querySelector<HTMLElement>('.permState')!;
    chip.dataset['state'] = state;
    chip.textContent = PERMISSION_LABELS[state];
    const button = row.querySelector<HTMLButtonElement>('.btn')!;
    // 麦克风/摄像头还没请求过时直接点按钮弹系统授权;其余情况去设置面板
    button.textContent =
      (kind === 'microphone' || kind === 'camera') && state === 'not-determined'
        ? '请求权限'
        : '打开系统设置';
  }
}

async function refreshPermissions(): Promise<void> {
  try {
    renderPermissions(await snap.permissionsStatus());
  } catch {
    // 权限查询失败不打断设置页;下次轮询再试
  }
}

for (const row of document.querySelectorAll<HTMLElement>('[data-permission]')) {
  const kind = row.dataset['permission'] as PermissionKind;
  row.querySelector<HTMLButtonElement>('.btn')!.addEventListener('click', async () => {
    const state = permissionStates.get(kind);
    if ((kind === 'microphone' || kind === 'camera') && state === 'not-determined') {
      await snap.requestMediaAccess(kind);
      await refreshPermissions();
      return;
    }
    snap.openPermissionSettings(kind);
  });
}
document.querySelector('#refresh-permissions')!.addEventListener('click', () => {
  void refreshPermissions();
});

/* 权限面板可见时才轮询,不在别的分类里空转 */
const permissionPanel = document.querySelector<HTMLElement>('#panel-permissions')!;
new MutationObserver(() => {
  clearInterval(permissionTimer);
  if (!permissionPanel.hidden) {
    void refreshPermissions();
    permissionTimer = setInterval(() => void refreshPermissions(), 1800);
  }
}).observe(permissionPanel, { attributes: true, attributeFilter: ['hidden'] });

/* ---------- 读写设置 ---------- */

function showError(message: string): void {
  errorEl.textContent = message;
  errorEl.hidden = false;
}

function clearError(): void {
  errorEl.textContent = '';
  errorEl.hidden = true;
}

function render(settings: Settings): void {
  snapshot = settings;
  afterCapture.render(settings.afterCapture);
  historyDays.render(settings.historyDays);
  exportFormat.render(settings.exportFormat);
  recordMic.render(settings.recordMic);
  recordCamera.render(settings.recordCamera);
  recordClicks.render(settings.recordClicks);
  recordKeys.render(settings.recordKeys);
  for (const field of hotkeyButtons.keys()) renderHotkey(field);
  renderHotkeyStatus();

  const qualityRow = document.querySelector<HTMLElement>('#quality-row')!;
  qualityRow.hidden = settings.exportFormat !== 'jpeg';
  const quality = document.querySelector<HTMLInputElement>('#export-quality')!;
  quality.value = String(settings.exportQuality);
  document.querySelector<HTMLOutputElement>('#export-quality-out')!.textContent = String(
    settings.exportQuality,
  );
}

async function refreshHotkeys(): Promise<void> {
  try {
    hotkeyStatuses = await snap.hotkeyStatus();
    renderHotkeyStatus();
  } catch {
    // 状态拿不到时保留上次结果,不阻断设置项本身的保存
  }
}

async function update(patch: Partial<Settings>): Promise<void> {
  clearError();
  try {
    render(await snap.setSettings(patch));
    await refreshHotkeys();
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

const quality = document.querySelector<HTMLInputElement>('#export-quality')!;
quality.addEventListener('input', () => {
  document.querySelector<HTMLOutputElement>('#export-quality-out')!.textContent = quality.value;
});
quality.addEventListener('change', () => {
  void update({ exportQuality: Number(quality.value) });
});

snap.onSettingsChanged((settings) => {
  render(settings);
  // 外部改了快捷键(或本页刚保存):注册结果要重新拿,冲突标记才对得上
  void refreshHotkeys();
});
void snap
  .getSettings()
  .then(async (settings) => {
    render(settings);
    await refreshHotkeys();
  })
  .catch((err) => {
    showError(`读取设置失败:${err instanceof Error ? err.message : String(err)}`);
  });
