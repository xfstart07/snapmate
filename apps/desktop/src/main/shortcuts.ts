import { globalShortcut } from 'electron';
import type { Settings, ShortcutAction, ShortcutStatus } from '@snapmate/shared';

export interface ShortcutHandlers {
  regionCapture: () => void;
  windowCapture: () => void;
  scrollCapture: () => void;
  regionRecording: () => void;
  openHistory: () => void;
}

const ACTIONS: Array<{
  action: ShortcutAction;
  field: 'hotkeyRegion' | 'hotkeyWindow' | 'hotkeyScroll' | 'hotkeyRecording' | 'hotkeyHistory';
  handler: keyof ShortcutHandlers;
}> = [
  { action: 'region', field: 'hotkeyRegion', handler: 'regionCapture' },
  { action: 'window', field: 'hotkeyWindow', handler: 'windowCapture' },
  { action: 'scroll', field: 'hotkeyScroll', handler: 'scrollCapture' },
  { action: 'recording', field: 'hotkeyRecording', handler: 'regionRecording' },
  { action: 'history', field: 'hotkeyHistory', handler: 'openHistory' },
];

let handlers: ShortcutHandlers | null = null;
let statuses: ShortcutStatus[] = [];

/** 启动时注册一次;设置变更走 rebindShortcuts */
export function registerShortcuts(h: ShortcutHandlers, settings: Settings): void {
  handlers = h;
  apply(settings);
}

/** 只重注册这五个全局热键,不碰 HUD 展示期间临时占用的 ⌘C/⌘S/Esc */
export function rebindShortcuts(settings: Settings): ShortcutStatus[] {
  if (!handlers) return [...statuses];
  return apply(settings);
}

function apply(settings: Settings): ShortcutStatus[] {
  for (const binding of statuses) globalShortcut.unregister(binding.accelerator);
  statuses = ACTIONS.map(({ action, field, handler }) => {
    const accelerator = settings[field];
    const registered = globalShortcut.register(accelerator, handlers![handler]);
    // 失败不阻断:设置页会把 registered=false 的行标成冲突,用户换一个组合
    if (!registered) {
      console.warn(`[snapmate] 热键 ${accelerator} 注册失败,可能被其他应用占用`);
    }
    return { action, accelerator, registered };
  });
  return [...statuses];
}

/** 录制新快捷键期间临时释放这五个全局键;resume 走 rebindShortcuts */
export function suspendShortcuts(): void {
  for (const binding of statuses) globalShortcut.unregister(binding.accelerator);
}

export function shortcutStatus(): ShortcutStatus[] {
  return [...statuses];
}

export function unregisterShortcuts(): void {
  for (const binding of statuses) globalShortcut.unregister(binding.accelerator);
  statuses = [];
  handlers = null;
}
