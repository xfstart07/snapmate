import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({ exclude: ['@snapmate/annotator', '@snapmate/shared'] }),
    ],
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/preload/index.ts'),
          overlay: resolve('src/preload/overlay.ts'),
          picker: resolve('src/preload/picker.ts'),
          pin: resolve('src/preload/pin.ts'),
          hud: resolve('src/preload/hud.ts'),
          scroll: resolve('src/preload/scroll.ts'),
          inputOverlay: resolve('src/preload/inputOverlay.ts'),
        },
      },
    },
  },
  renderer: {
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          overlay: resolve('src/renderer/overlay/index.html'),
          picker: resolve('src/renderer/picker/index.html'),
          history: resolve('src/renderer/history/index.html'),
          settings: resolve('src/renderer/settings/index.html'),
          onboarding: resolve('src/renderer/onboarding/index.html'),
          hud: resolve('src/renderer/hud/index.html'),
          scroll: resolve('src/renderer/scroll/index.html'),
          pin: resolve('src/renderer/pin/index.html'),
          recorder: resolve('src/renderer/recorder/index.html'),
          recording: resolve('src/renderer/recording/index.html'),
          input: resolve('src/renderer/input/index.html'),
          camera: resolve('src/renderer/camera/index.html'),
        },
      },
    },
  },
});
