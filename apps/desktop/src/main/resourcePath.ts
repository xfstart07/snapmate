import { app } from 'electron';
import { join } from 'node:path';

/**
 * 随应用分发的原生助手与图标在磁盘上的真实路径。
 *
 * 可执行文件没法从 asar 里启动,所以这些文件没有打进 app.asar,而是放在
 * Resources/ 下(electron-builder.cjs 的 extraResources)。开发期它们就在
 * apps/desktop/<dir>/ 里,两种布局靠这里一处换算。
 *
 * `app` 在 vitest 的 node 环境里是 electron/index.js 导出的路径字符串,不是 App 对象,
 * 所以这里必须容忍它缺席(ocr.test 会直接 import 用到本函数的模块)。
 */
export function resourcePath(...parts: string[]): string {
  const packaged = app?.isPackaged ?? false;
  return packaged ? join(process.resourcesPath, ...parts) : join(__dirname, '../../', ...parts);
}
