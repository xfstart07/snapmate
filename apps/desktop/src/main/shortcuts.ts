import { globalShortcut } from 'electron';

const HOTKEYS: Array<{ accel: string; run: () => void }> = [];

export interface ShortcutHandlers {
  regionCapture: () => void;
  windowCapture: () => void;
  scrollCapture: () => void;
  regionRecording: () => void;
  openHistory: () => void;
}

export function registerShortcuts(h: ShortcutHandlers): void {
  HOTKEYS.push(
    { accel: 'CommandOrControl+Shift+A', run: h.regionCapture },
    { accel: 'CommandOrControl+Shift+W', run: h.windowCapture },
    { accel: 'CommandOrControl+Shift+S', run: h.scrollCapture },
    // CleanShot 的录屏热键
    { accel: 'CommandOrControl+Shift+5', run: h.regionRecording },
    // 全局可用,App 不在前台时也能翻历史;⌘Y 会抢各应用的"重做",所以用 ⌃⌘H
    { accel: 'Command+Control+H', run: h.openHistory },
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
