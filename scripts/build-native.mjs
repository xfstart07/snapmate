#!/usr/bin/env node
// 编译原生小助手(Swift CLI)。没有 swiftc 的环境(CI/Linux)安静跳过,
// 运行时由调用方给出干净的降级提示。
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import builderConfig from '../apps/desktop/electron-builder.cjs';

const exec = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'apps/desktop/native');
// 必须显式指定部署目标:不带 -target 时产物把"编译机的系统版本"记成最低版本,
// 装到更老的系统上助手直接起不来。下限与安装包的 minimumSystemVersion 是同一个值
const target = `${process.arch}-apple-macosx${builderConfig.mac.minimumSystemVersion}`;

try {
  await exec('xcrun', ['-f', 'swiftc']);
} catch {
  console.log('[native] swiftc 不可用,跳过原生助手编译(CI 环境正常)');
  process.exit(0);
}

mkdirSync(outDir, { recursive: true });
for (const [name, src] of [
  ['winlist', 'tools/winlist/main.swift'],
  ['screenrec', 'tools/screenrec/main.swift'],
  ['inputwatch', 'tools/inputwatch/main.swift'],
  ['ocr', 'tools/ocr/main.swift'],
  ['shield', 'tools/shield/main.swift'],
]) {
  await exec('swiftc', [
    '-O',
    '-target',
    target,
    '-o',
    join(outDir, name),
    join(root, src),
  ]);
  console.log(`[native] ${name} 编译完成 → apps/desktop/native/${name}(${target})`);
}
