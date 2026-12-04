import { globalShortcut } from 'electron';

const CAPTURE_HOTKEY = 'CommandOrControl+Shift+A';

export function registerShortcuts(capture: () => void): void {
  const ok = globalShortcut.register(CAPTURE_HOTKEY, capture);
  if (!ok) {
    console.warn(`[snapmate] 热键 ${CAPTURE_HOTKEY} 注册失败,可能被其他应用占用`);
  }
}

export function unregisterShortcuts(): void {
  globalShortcut.unregisterAll();
}
