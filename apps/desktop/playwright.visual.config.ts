import { defineConfig } from '@playwright/test';

// 视觉审计截图独立于常规 e2e:手动运行,避免日常全量。
export default defineConfig({
  testDir: './visual',
  workers: 1,
  fullyParallel: false,
  timeout: 120_000,
  retries: 0,
  reporter: [['list']],
});
