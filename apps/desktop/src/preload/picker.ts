import { contextBridge, ipcRenderer } from 'electron';
import type { PickerBridge } from '@snapmate/shared';

const bridge: PickerBridge = {
  ready: () => ipcRenderer.send('picker:ready'),
  onPayload: (cb) => {
    ipcRenderer.on('picker:payload', (_e, payload) => cb(payload));
  },
  confirm: (payload, png) => {
    ipcRenderer.send('picker:confirm', payload, png);
  },
  cancel: () => ipcRenderer.send('picker:cancel'),
};

contextBridge.exposeInMainWorld('snapmatePicker', bridge);
