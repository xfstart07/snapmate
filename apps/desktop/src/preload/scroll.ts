import { contextBridge, ipcRenderer } from 'electron';
import type { ScrollAction, ScrollBridge, ScrollViewState } from '@snapmate/shared';

const bridge: ScrollBridge = {
  action: (action: ScrollAction): void => {
    ipcRenderer.send('scroll:action', action);
  },
  onState: (cb: (state: ScrollViewState) => void): (() => void) => {
    const handler = (_: unknown, state: ScrollViewState): void => cb(state);
    ipcRenderer.on('scroll:state', handler);
    return () => {
      ipcRenderer.removeListener('scroll:state', handler);
    };
  },
  onHide: (cb: () => void): (() => void) => {
    const handler = (): void => cb();
    ipcRenderer.on('scroll:hide', handler);
    return () => {
      ipcRenderer.removeListener('scroll:hide', handler);
    };
  },
};

contextBridge.exposeInMainWorld('snapmateScroll', bridge);
