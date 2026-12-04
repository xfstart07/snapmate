import { globalShortcut } from 'electron';

const HOTKEYS: Array<{ accel: string; run: () => void }> = [];

export function registerShortcuts(
  regionCapture: () => void,
  windowCapture: () => void,
): void {
  HOTKEYS.push(
    { accel: 'CommandOrControl+Shift+A', run: regionCapture },
    { accel: 'CommandOrControl+Shift+W', run: windowCapture },
  );
  for (const { accel, run } of HOTKEYS) {
    const ok = globalShortcut.register(accel, run);
    if (!ok) {
      console.warn(`[snapmate] 热键 ${accel} 注册失败,可能被其他应用占用`);
    }
  }
}

export function unregisterShortcuts(): void {
  globalShortcut.unregisterAll();
  HOTKEYS.length = 0;
}
