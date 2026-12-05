#!/usr/bin/env node
// 编译原生小助手(Swift CLI)。没有 swiftc 的环境(CI/Linux)安静跳过,
// 运行时由调用方给出干净的降级提示。
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'apps/desktop/native');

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
  ['ocr', 'tools/ocr/main.swift'],
  ['shield', 'tools/shield/main.swift'],
]) {
  await exec('swiftc', ['-O', '-o', join(outDir, name), join(root, src)]);
  console.log(`[native] ${name} 编译完成 → apps/desktop/native/${name}`);
}
