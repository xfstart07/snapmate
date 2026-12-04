import { expect, test } from './harness';

test('应用启动并显示编辑器外壳', async ({ app }) => {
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
});
