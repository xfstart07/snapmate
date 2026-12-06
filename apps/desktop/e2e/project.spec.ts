import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canvasDrag, editorPage, expect, test, waitForEditorDoc } from './harness';

/**
 * 可回编辑工程:image.png + doc.json 的 zip。
 * 断言三件事:包结构、重开后文档结构一致、重开后还能继续编辑。
 */
test('工程:标注与背景存成 .snapmate,重开继续编辑', async ({ app }) => {
  const editor = await editorPage(app);
  const scratch = mkdtempSync(join(tmpdir(), 'snapmate-project-'));
  try {
    const dataUrl = await editor.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 320;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#111318';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#4d9fff';
      ctx.fillRect(40, 40, 200, 120);
      return canvas.toDataURL('image/png');
    });
    const base = join(scratch, 'base.png');
    writeFileSync(base, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
    await editor.evaluate((path) => window.snapmate.openInEditor(path), base);
    await waitForEditorDoc(editor);

    await editor.click('#tb-rect');
    await canvasDrag(editor, 0.2, 0.2, 0.55, 0.55);
    await editor.click('#tb-bg');
    await editor.click('#bg-tab-wallpaper');
    await editor.click('#bg-aurora');
    await editor.keyboard.press('Escape');

    const before = await editor.evaluate(() => {
      const doc = window.__snapmateEditor!.doc()!;
      return {
        shapes: doc.shapes.length,
        background: doc.background,
        size: doc.size,
      };
    });
    expect(before.shapes).toBe(1);
    expect(before.background).not.toBeNull();

    const path = await editor.evaluate(() => window.__snapmateEditor!.saveProject());
    expect(path).toMatch(/\.snapmate$/);
    expect(statSync(path).size).toBeGreaterThan(1024);

    const listing = execFileSync('/usr/bin/unzip', ['-l', path]).toString();
    expect(listing).toContain('image.png');
    expect(listing).toContain('doc.json');
    const packageDoc = JSON.parse(
      execFileSync('/usr/bin/unzip', ['-p', path, 'doc.json']).toString(),
    ) as { format: string; version: number; doc: { imageKey: string; shapes: unknown[] } };
    expect(packageDoc.format).toBe('snapmate');
    expect(packageDoc.version).toBe(1);
    expect(packageDoc.doc.imageKey).toBe('image.png');
    expect(packageDoc.doc.shapes).toHaveLength(before.shapes);

    // 从磁盘重新打开:底图被解到 userData 的 projects/ 下,文档结构原样回来。
    // 先等 imageKey 换掉——旧文档的 shapes/background 也可能刚好一样,不能拿它当完成信号
    await editor.evaluate((file) => window.snapmate.openProject(file), path);
    await expect
      .poll(() => editor.evaluate(() => window.__snapmateEditor!.doc()?.imageKey ?? ''))
      .toContain('/projects/open-');
    const reopened = await editor.evaluate(() => window.__snapmateEditor!.doc()!);
    expect(reopened.shapes).toHaveLength(before.shapes);
    expect(reopened.background).toEqual(before.background);
    expect(reopened.imageKey).toContain('/projects/open-');
    expect(reopened.size).toEqual(before.size);

    // 继续编辑:新增一个椭圆,原有标注和背景都还在
    await editor.click('#tb-ellipse');
    await canvasDrag(editor, 0.6, 0.6, 0.8, 0.8);
    await expect
      .poll(() => editor.evaluate(() => window.__snapmateEditor!.doc()!.shapes.length))
      .toBe(before.shapes + 1);

    // 菜单「保存工程…」的真实链路:main 发请求 → 编辑器把当前文档发回去 → 落盘
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((item) =>
        item.webContents.getURL().includes('/renderer/index.html'),
      );
      win?.webContents.send('editor:save-project');
    });
    await expect
      .poll(() => editor.locator('#toast').textContent())
      .toContain('已保存工程');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
