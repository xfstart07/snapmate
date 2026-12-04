import { expect, test } from '@playwright/test';
import { _electron as electron } from 'playwright';
import path from 'node:path';

test('应用启动并显示编辑器外壳', async () => {
  const app = await electron.launch({
    args: [path.join(__dirname, '../out/main/index.js')],
  });
  const win = await app.firstWindow();

  await expect(win).toHaveTitle('SnapMate');
  await expect(win.locator('#empty .keys')).toContainText('截取');

  const info = await win.evaluate(() =>
    (
      window as unknown as {
        snapmate: { getInfo(): Promise<{ platform: string }> };
      }
    ).snapmate.getInfo(),
  );
  expect(info.platform).toBe(process.platform);

  await app.close();
});
