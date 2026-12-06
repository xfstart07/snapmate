import { contextBridge, ipcRenderer } from 'electron';
import type { InputOverlayBridge, RecordingInputEvent } from '@snapmate/shared';

const bridge: InputOverlayBridge = {
  onInput(cb: (event: RecordingInputEvent) => void): (() => void) {
    const handler = (_: unknown, event: RecordingInputEvent): void => cb(event);
    ipcRenderer.on('recording:input', handler);
    return () => {
      ipcRenderer.removeListener('recording:input', handler);
    };
  },
};

contextBridge.exposeInMainWorld('snapmateInput', bridge);
