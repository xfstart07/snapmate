import { contextBridge, ipcRenderer } from 'electron';
import type { PinBridge, PinState } from '@snapmate/shared';

const bridge: PinBridge = {
  close: () => ipcRenderer.send('pin:close'),
  setOpacity: (v: number) => ipcRenderer.send('pin:opacity', v),
  zoomBy: (factor: number) => ipcRenderer.send('pin:zoom', { by: factor }),
  zoomTo: (scale: number) => ipcRenderer.send('pin:zoom', { to: scale }),
  openInEditor: () => ipcRenderer.send('pin:editor'),
  copy: () => ipcRenderer.send('pin:copy'),
  save: () => ipcRenderer.send('pin:save'),
  nudge: (dx: number, dy: number) => ipcRenderer.send('pin:nudge', { x: dx, y: dy }),
  onState: (cb: (state: PinState) => void): (() => void) => {
    const handler = (_: unknown, state: PinState): void => cb(state);
    ipcRenderer.on('pin:state', handler);
    return () => {
      ipcRenderer.removeListener('pin:state', handler);
    };
  },
};

contextBridge.exposeInMainWorld('snapmatePin', bridge);
