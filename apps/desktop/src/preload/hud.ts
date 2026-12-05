import { contextBridge, ipcRenderer } from 'electron';
import type { HudAction, HudBridge, HudPayload, HudViewState, Rect } from '@snapmate/shared';

const bridge: HudBridge = {
  action: (action: HudAction): void => {
    ipcRenderer.send('hud:action', action);
  },
  layout: (rect: Rect): void => {
    ipcRenderer.send('hud:layout', rect);
  },
  onShow: (cb: (payload: HudPayload) => void): (() => void) => {
    const handler = (_: unknown, payload: HudPayload): void => cb(payload);
    ipcRenderer.on('hud:show', handler);
    return () => {
      ipcRenderer.removeListener('hud:show', handler);
    };
  },
  onState: (cb: (state: HudViewState) => void): (() => void) => {
    const handler = (_: unknown, state: HudViewState): void => cb(state);
    ipcRenderer.on('hud:state', handler);
    return () => {
      ipcRenderer.removeListener('hud:state', handler);
    };
  },
  onHide: (cb: () => void): (() => void) => {
    const handler = (): void => cb();
    ipcRenderer.on('hud:hide', handler);
    return () => {
      ipcRenderer.removeListener('hud:hide', handler);
    };
  },
};

contextBridge.exposeInMainWorld('snapmateHud', bridge);
