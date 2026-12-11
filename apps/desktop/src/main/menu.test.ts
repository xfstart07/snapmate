import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MenuItemConstructorOptions } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state: { packaged: boolean } = { packaged: false };

vi.mock('electron', () => ({
  get app() {
    return { isPackaged: state.packaged };
  },
}));

import { appMenuTemplate } from './menu';

const h = { openSettings: () => {}, openProject: () => {}, saveProject: () => {} };

/** 菜单是一条条角色拼出来的,按角色和标签把整棵树摊平再找 */
function flatten(items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return items.flatMap((item) => [item, ...flatten((item.submenu ?? []) as MenuItemConstructorOptions[])]);
}

const rolesOf = (items: MenuItemConstructorOptions[]) => flatten(items).map((item) => item.role);

// 应用菜单的 macOS 专属分支(设置、退出、窗口)由 process.platform 决定;
// CI 跑在 Linux 上,这里显式按 macOS 断言,避免平台不同就失败。
const originalPlatform = process.platform;

describe('appMenuTemplate', () => {
  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  });

  afterEach(() => {
    state.packaged = false;
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
  });

  // macOS 上文本框的这些快捷键由编辑菜单的角色驱动,少一条对应快捷键就失灵
  it('编辑菜单保留了全部文本编辑角色,以及关闭/最小化/退出', () => {
    const roles = rolesOf(appMenuTemplate(h));
    for (const role of ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll', 'close', 'quit', 'minimize']) {
      expect(roles).toContain(role);
    }
  });

  it('「设置…」是一个会调用设置入口的菜单项', () => {
    const openSettings = vi.fn();
    const settings = flatten(appMenuTemplate({ ...h, openSettings })).find(
      (item) => item.label === '设置…',
    );
    expect(settings?.accelerator).toBe('CmdOrCtrl+,');
    (settings as { click: () => void }).click();
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  // Windows/Linux 上没有 macOS 的应用菜单分支,设置入口也就不在这里
  it('非 macOS 不挂应用菜单分支', () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    const roles = rolesOf(appMenuTemplate(h));
    expect(roles).not.toContain('quit');
    expect(roles).toContain('close');
  });

  it('文件菜单里能打开与保存工程', () => {
    const openProject = vi.fn();
    const saveProject = vi.fn();
    const items = flatten(appMenuTemplate({ ...h, openProject, saveProject }));
    const open = items.find((item) => item.label === '打开工程…')!;
    const save = items.find((item) => item.label === '保存工程…')!;
    expect(open.accelerator).toBe('CmdOrCtrl+O');
    expect(save.accelerator).toBe('CmdOrCtrl+Alt+S');
    (open as { click: () => void }).click();
    (save as { click: () => void }).click();
    expect(openProject).toHaveBeenCalledTimes(1);
    expect(saveProject).toHaveBeenCalledTimes(1);
  });

  // viewMenu 角色自带重新加载、开发者工具和页面缩放,只该出现在开发版里
  it('开发版保留整个"显示"菜单,打包版没有这个菜单', () => {
    state.packaged = false;
    expect(rolesOf(appMenuTemplate(h))).toContain('viewMenu');

    state.packaged = true;
    expect(rolesOf(appMenuTemplate(h))).not.toContain('viewMenu');
  });

  // 直接读源码守门:应用菜单只能有一个入口。别处再 setApplicationMenu 会把它整份盖掉
  it('生产代码里只有 installAppMenu 会设置应用菜单', () => {
    const mainDir = fileURLToPath(new URL('./', import.meta.url));
    const sources = readdirSync(mainDir).filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && name !== 'menu.ts',
    );
    const offenders = sources.filter((name) =>
      readFileSync(join(mainDir, name), 'utf8').includes('setApplicationMenu'),
    );
    expect(offenders).toEqual([]);
  });
});
