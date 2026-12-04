import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  // 截屏类 e2e 必须串行:并行 worker 的多份 overlay 窗口会互相入镜、互抢坐标
  workers: 1,
  fullyParallel: false,
  timeout: 45_000,
  retries: 0,
  reporter: [['list']],
  use: {
    trace: 'off',
  },
});
