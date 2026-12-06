import { app, Menu, type MenuItemConstructorOptions } from 'electron';
import { APP_NAME } from '@snapmate/shared';

export interface AppMenuHandlers {
  openSettings: () => void;
  openProject: () => void;
  saveProject: () => void;
}

/**
 * 应用菜单的模板。macOS 的文本框靠"编辑"菜单里的角色响应 ⌘C / ⌘V / ⌘Z / ⌘A,
 * 整个去掉菜单这些快捷键就失灵,所以编辑菜单必须留着。
 */
export function appMenuTemplate(h: AppMenuHandlers): MenuItemConstructorOptions[] {
  const mac = process.platform === 'darwin';
  const template: MenuItemConstructorOptions[] = [];

  if (mac) {
    template.push({
      label: APP_NAME,
      submenu: [
        { role: 'about', label: `关于 ${APP_NAME}` },
        { type: 'separator' },
        { label: '设置…', accelerator: 'CmdOrCtrl+,', click: h.openSettings },
        { type: 'separator' },
        { role: 'services', label: '服务' },
        { type: 'separator' },
        { role: 'hide', label: `隐藏 ${APP_NAME}` },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '显示全部' },
        { type: 'separator' },
        { role: 'quit', label: `退出 ${APP_NAME}` },
      ],
    });
  }

  template.push(
    {
      label: '文件',
      submenu: [
        { label: '打开工程…', accelerator: 'CmdOrCtrl+O', click: h.openProject },
        { label: '保存工程…', accelerator: 'CmdOrCtrl+Alt+S', click: h.saveProject },
        { type: 'separator' },
        { role: 'close', label: '关闭窗口' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '拷贝' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
  );

  // 重新加载、开发者工具、页面缩放是调试入口,不是用户功能:只留在开发版里
  if (!app.isPackaged) template.push({ role: 'viewMenu' });

  const windowMenu: MenuItemConstructorOptions[] = [
    { role: 'minimize', label: '最小化' },
    { role: 'zoom', label: '缩放' },
  ];
  if (mac) windowMenu.push({ type: 'separator' }, { role: 'front', label: '前置全部窗口' });
  template.push({ label: '窗口', submenu: windowMenu });

  return template;
}

export function installAppMenu(h: AppMenuHandlers): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(h)));
}

let suspendedMenu: Menu | null = null;

/**
 * 录制新快捷键期间摘下整份应用菜单:否则 ⌘Q/⌘O/⌘W 会先被菜单抢走,
 * 用户根本录不到这些组合。恢复时把原来那份 Menu 对象挂回去,避免重建偏差。
 */
export function suspendAppMenu(): void {
  if (suspendedMenu) return;
  suspendedMenu = Menu.getApplicationMenu();
  Menu.setApplicationMenu(null);
}

export function resumeAppMenu(): void {
  if (!suspendedMenu) return;
  Menu.setApplicationMenu(suspendedMenu);
  suspendedMenu = null;
}
