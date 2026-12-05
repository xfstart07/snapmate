import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state: { packaged: boolean } = { packaged: false };
// 类型声明里 process.resourcesPath 是只读的,只能改描述符。Node 环境里它缺席,
// 所以先造一个可写的属性,结束后再恢复原样
Object.defineProperty(process, 'resourcesPath', {
  value: undefined,
  configurable: true,
  writable: true,
});
const originalResourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')!;
function setResourcesPath(value: string | undefined): void {
  Object.defineProperty(process, 'resourcesPath', { value, configurable: true, writable: true });
}

vi.mock('electron', () => ({
  get app() {
    return { isPackaged: state.packaged };
  },
}));

import { resourcePath } from './resourcePath';

const mainDir = fileURLToPath(new URL('./', import.meta.url));
const RESOURCES = '/Applications/SnapMate.app/Contents/Resources';

describe('resourcePath', () => {
  afterEach(() => {
    state.packaged = false;
    Object.defineProperty(process, 'resourcesPath', originalResourcesPath!);
  });

  it('开发期:落在 apps/desktop 下的源码目录', () => {
    const desktopDir = fileURLToPath(new URL('../../', import.meta.url));
    for (const name of ['winlist', 'screenrec', 'ocr', 'shield']) {
      const resolved = resourcePath('native', name);
      expect(resolved).toBe(join(desktopDir, 'native', name));
    }
  });

  it('打包后:落在 .app/Contents/Resources 下(原生助手没法从 asar 里启动)', () => {
    state.packaged = true;
    setResourcesPath(RESOURCES);
    expect(resourcePath('native', 'shield')).toBe(join(RESOURCES, 'native', 'shield'));
    expect(resourcePath('resources', 'trayTemplate.png')).toBe(
      join(RESOURCES, 'resources', 'trayTemplate.png'),
    );
  });

  // 菜单栏图标是模板图,Electron 按 @2x 命名约定自动挑 Retina 版本,两张都得在
  it('菜单栏图标的开发期路径真实存在', () => {
    for (const name of ['trayTemplate.png', 'trayTemplate@2x.png']) {
      expect(existsSync(resourcePath('resources', name))).toBe(true);
    }
  });

  // 直接读源码守门:裸写相对 __dirname 的助手路径在开发期能跑,装进 .app 后才失效
  it('生产代码里的原生助手路径都经过 resourcePath', () => {
    const sources = readdirSync(mainDir).filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
    );
    const offenders = sources.filter((name) =>
      readFileSync(join(mainDir, name), 'utf8').includes("'../../native/"),
    );
    expect(offenders).toEqual([]);
  });
});
