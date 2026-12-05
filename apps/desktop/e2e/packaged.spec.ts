import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './harness';

/**
 * 只对打包产物成立的断言(pnpm e2e:packaged)。开发版里这些路径落在源码目录,
 * 没有可比性,所以没设 SNAPMATE_E2E_EXECUTABLE 时整份文件显式跳过。
 */

const HELPERS = ['winlist', 'screenrec', 'ocr', 'shield'];

test.skip(!process.env['SNAPMATE_E2E_EXECUTABLE'], '只检查打包产物:用 pnpm e2e:packaged 运行');

/** Mach-O 头里记录的最低系统版本(编译时的 -target) */
function minos(binary: string): number[] {
  const loadCommands = execFileSync('otool', ['-l', binary], { encoding: 'utf8' });
  const match = loadCommands.match(/LC_BUILD_VERSION[\s\S]*?minos (\S+)/);
  if (!match) throw new Error(`${binary} 没有 LC_BUILD_VERSION`);
  return match[1].split('.').map(Number);
}

function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

test('原生助手随包分发且可执行,编译目标不高于安装包声明的最低系统版本', async ({ app }) => {
  const resourcesPath = await app.evaluate(() => process.resourcesPath);
  const plist = join(resourcesPath, '..', 'Info.plist');
  const declared = execFileSync(
    'plutil',
    ['-extract', 'LSMinimumSystemVersion', 'raw', '-o', '-', plist],
    { encoding: 'utf8' },
  ).trim();

  for (const name of HELPERS) {
    const binary = join(resourcesPath, 'native', name);
    expect(existsSync(binary), `${name} 没有打进 .app`).toBe(true);
    expect(statSync(binary).mode & 0o111, `${name} 不可执行`).not.toBe(0);
    // 助手若按编译机的系统版本编译,装到更老的 macOS 上会直接起不来
    expect(
      compareVersions(minos(binary), declared.split('.').map(Number)),
      `${name} 的编译目标高于安装包声明的 ${declared}`,
    ).toBeLessThanOrEqual(0);
  }
});

test('安装包只带构建产物:应用自己不声明任何运行时依赖', async ({ app }) => {
  // 依赖全部由 electron-vite 打进 out/。写回 dependencies 会让 electron-builder
  // 把整个工作区包(连同源码和测试)原样塞进 app.asar
  const dependencies = await app.evaluate(({ app }) => {
    const { readFileSync } = process.getBuiltinModule('node:fs');
    return JSON.parse(readFileSync(`${app.getAppPath()}/package.json`, 'utf8')).dependencies;
  });
  expect(dependencies).toBeUndefined();
});
