import { contextBridge, ipcRenderer } from 'electron';
import type { OverlayBridge } from '@snapmate/shared';

const bridge: OverlayBridge = {
  confirm: (payload, png) => {
    ipcRenderer.send('overlay:confirm', payload, png);
  },
  cancel: () => {
    ipcRenderer.send('overlay:cancel');
  },
};

contextBridge.exposeInMainWorld('snapmateOverlay', bridge);
