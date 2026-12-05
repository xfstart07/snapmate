import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserWindow } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { floatOverFullscreen } from './fullscreenWindow';

const mainDir = fileURLToPath(new URL('./', import.meta.url));

describe('floatOverFullscreen', () => {
  it('开启全屏浮动,但跳过进程类型转换,避免 Dock 图标被 Electron 隐藏', () => {
    const setVisibleOnAllWorkspaces = vi.fn();
    const win = { setVisibleOnAllWorkspaces } as unknown as BrowserWindow;

    floatOverFullscreen(win);

    expect(setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
  });

  // 直接读源码守门:HUD 预热窗口在启动时就建,一处裸调用就让整个应用没有 Dock 图标
  it('生产代码里没有绕过 helper 的裸调用', () => {
    const sources = readdirSync(mainDir).filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && name !== 'fullscreenWindow.ts',
    );
    const offenders = sources.filter((name) =>
      readFileSync(join(mainDir, name), 'utf8').includes('visibleOnFullScreen'),
    );
    expect(offenders).toEqual([]);
  });
});
