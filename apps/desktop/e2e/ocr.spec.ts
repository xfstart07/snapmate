import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from './harness';
import { canvasDrag, canvasSize, editorDoc, editorHook, editorPage, hook } from './harness';

// 每次运行现取一个随机词:即使屏幕上(进而是别的用例截到的图里)恰好出现过上一次的词,也不会撞车。
// 字母表去掉了 0/O、1/I/L 这些容易认错的字符。
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const TOKEN = Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
const LINE_EN = `SNAPMATE-${TOKEN}`;
const LINE_ZH = '识别图片中的文字';
const ANNOTATION = `ANNOTATED-${TOKEN.slice(0, 3)}`;

/**
 * 用编辑器页面自己的 canvas 画一张内容已知的图,返回 PNG 的 data URL。
 * 截屏内容取决于当时屏幕上是什么,OCR 的断言不能建立在它上面。
 */
function renderFixture(editor: Page, lines: [string, string] = ['', '']): Promise<string> {
  return editor.evaluate(([en, zh]: [string, string]) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 400;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#101014';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 52px -apple-system, "Helvetica Neue", sans-serif';
    ctx.fillText(en, 70, 140);
    ctx.font = '44px "PingFang SC", sans-serif';
    ctx.fillText(zh, 70, 260);
    return canvas.toDataURL('image/png');
  }, lines);
}

function pngFile(dir: string, name: string, dataUrl: string): string {
  const file = path.join(dir, name);
  writeFileSync(file, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
  return file;
}

/** 和历史窗口双击卡片走同一条 IPC:在编辑器里打开磁盘上的一张图 */
async function openInEditor(editor: Page, file: string): Promise<void> {
  await editor.evaluate((p: string) => {
    const bridge = (window as unknown as { snapmate: { openInEditor(p: string): Promise<void> } }).snapmate;
    return bridge.openInEditor(p);
  }, file);
  await editor.waitForFunction(
    (p: string) =>
      (window as unknown as { __snapmateEditor: { doc(): { imageKey: string } | null } }).__snapmateEditor
        .doc()
        ?.imageKey === p,
    file,
    { timeout: 15000 },
  );
}

// 这条用例串了 4 次真实识别 + 后台索引,比默认的 45s 长
test('OCR:编辑器提取文字 → 复制;拖图进历史后按图内文字搜索', { timeout: 120_000 }, async ({ app }) => {
  const editor = await editorPage(app);
  const scratch = mkdtempSync(path.join(tmpdir(), 'snapmate-e2e-'));
  const fixture = pngFile(scratch, 'ocr-fixture.png', await renderFixture(editor, [LINE_EN, LINE_ZH]));
  const notPng = path.join(scratch, 'notes.txt');
  writeFileSync(notPng, 'not an image');
  try {
    /* ---------- 1. 把一张 PNG 拖进历史窗口 → 后台 OCR 索引 → 全文搜索 ---------- */
    // 从空历史开始:前面用例截到的真实屏幕内容不参与断言
    await hook(app, 'clearHistory');
    await hook(app, 'openHistory');
    const history = await app.waitForEvent('window');
    await expect(history.locator('#empty .lead')).toHaveText('还没有截图');

    // 真实的文件拖放:CDP 把磁盘路径当拖拽载荷投递(页面里合成的拖放事件带不出文件路径)
    const cdp = await app.context().newCDPSession(history);
    const dragData = (files: string[]) => ({ items: [], files, dragOperationsMask: 1 });
    const dragTo = async (files: string[]) => {
      for (const type of ['dragEnter', 'dragOver'] as const) {
        await cdp.send('Input.dispatchDragEvent', { type, x: 300, y: 300, data: dragData(files) });
      }
    };
    const release = (files: string[]) =>
      cdp.send('Input.dispatchDragEvent', { type: 'drop', x: 300, y: 300, data: dragData(files) });

    await dragTo([fixture]);
    await expect(history.locator('#dropZone')).toBeVisible();
    await release([fixture]);
    await expect(history.locator('#dropZone')).toBeHidden();
    await expect(history.locator('.card')).toHaveCount(1);
    await expect(history.locator('#toast')).toHaveText('已导入 1 张');
    const id = (await history.locator('.card').first().getAttribute('id'))!.slice('card-'.length);

    // 后台索引完成后:英文、中文、中英文混排的多词、大小写无关都能命中,并带命中处的摘要
    await expect
      .poll(async () => (await hook(app, 'historySearch', TOKEN)).length, { timeout: 30000, intervalMs: 500 })
      .toBe(1);
    expect(await hook(app, 'historySearch', TOKEN.toLowerCase())).toEqual([{ id, snippet: LINE_EN }]);
    expect((await hook(app, 'historySearch', `图片 ${TOKEN}`)).map((h) => h.id)).toEqual([id]);
    // 词里多打了空格也照样命中(归一时空白不计)
    expect((await hook(app, 'historySearch', '图片 中的 文字')).map((h) => h.id)).toEqual([id]);
    expect(await hook(app, 'historySearch', LINE_ZH)).toEqual([{ id, snippet: LINE_ZH }]);
    // 多个词必须都出现
    expect(await hook(app, 'historySearch', `${TOKEN} 不存在的词`)).toEqual([]);
    expect(await hook(app, 'historySearch', 'zzz-不存在-xyz')).toEqual([]);
    // 空串 = 不搜索,返回全部
    expect((await hook(app, 'historySearch', '   ')).map((e) => e.id)).toEqual([id]);
    expect(await hook(app, 'ocrPending')).toBe(0);

    /* ---------- 2. 历史页搜索框:命中处摘要 + 命中词高亮 + 状态文字 + 清除 ---------- */
    await history.waitForSelector(`#card-${id}`);
    await history.fill('#search', '图片');
    await expect
      .poll(() => history.locator('.card').count(), { timeout: 10000, intervalMs: 300 })
      .toBe(1);
    await expect(history.locator('.hit')).toHaveText(LINE_ZH);
    await expect(history.locator('.hit mark')).toHaveText(['图片']);
    await expect(history.locator('#stat')).toContainText('找到 1 张含「图片」');
    await expect(history.locator('#search-clear')).toBeVisible();

    // 多个词:摘要跟着第一个命中词走
    await history.fill('#search', `图片 ${TOKEN}`);
    await expect(history.locator('.hit')).toHaveText(LINE_EN);
    await expect(history.locator('.hit mark')).toHaveText([TOKEN]);
    await expect(history.locator('#stat')).toContainText(`找到 1 张含「图片 ${TOKEN}」`);

    await history.fill('#search', 'zzz-不存在-xyz');
    await expect(history.locator('#empty')).toBeVisible({ timeout: 10000 });
    await expect(history.locator('#empty .lead')).toHaveText('没有含「zzz-不存在-xyz」的截图');

    // 清除按钮:回到全部
    await history.click('#search-clear');
    await expect(history.locator('#stat')).toHaveText(/^共 1 张 · 保留 30 天后自动清理$/);
    await expect(history.locator('.card')).toHaveCount(1);
    await expect(history.locator('.hit')).toHaveCount(0);
    await expect(history.locator('#search-clear')).toBeHidden();

    // 搜索框里 ⌘A 归输入框(不会选中卡片);Esc 清空搜索
    await history.click('#search');
    await history.keyboard.type('图片');
    await history.keyboard.press('Meta+a');
    await history.keyboard.press('Escape');
    await expect(history.locator('#search')).toHaveValue('');
    await expect(history.locator('.card.selected')).toHaveCount(0);
    await expect(history.locator('.card')).toHaveCount(1);

    /* ---------- 3. 双击卡片进编辑器 → 提取文字 → 复制 ---------- */
    await history.dblclick(`#card-${id}`);
    await editor.waitForFunction(
      (entryId: string) =>
        (window as unknown as { __snapmateEditor: { doc(): { imageKey: string } | null } }).__snapmateEditor
          .doc()
          ?.imageKey.endsWith(`/import-${entryId}.png`) === true,
      id,
      { timeout: 15000 },
    );

    await editor.click('#tb-ocr');
    await expect
      .poll(() => editorHook(editor, 'ocrState'), { timeout: 20000, intervalMs: 300 })
      .toBe('done');
    const text = await editor.locator('#ocrText').inputValue();
    expect(text.split('\n')).toEqual([LINE_EN, LINE_ZH]);
    expect(await editorHook(editor, 'ocrStat')).toBe(`2 行 · ${LINE_EN.length + LINE_ZH.length} 字`);
    await expect(editor.locator('#tb-ocr')).not.toHaveClass(/busy/);
    await expect(editor.locator('#ocr-retry')).toBeVisible();
    await expect(editor.locator('#ocrMark svg')).toHaveCount(1);

    // 重试:重新走一遍 busy → done,结果不变
    await editor.click('#ocr-retry');
    await expect.poll(() => editorHook(editor, 'ocrState'), { intervalMs: 100 }).toBe('busy');
    await expect
      .poll(() => editorHook(editor, 'ocrState'), { timeout: 20000 })
      .toBe('done');
    expect(await editor.locator('#ocrText').inputValue()).toBe(text);

    // 复制按钮 → 系统剪贴板里是面板上的全文
    await editor.click('#ocr-copy');
    await expect
      .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 5000 })
      .toBe(text);

    // 结果框里 ⌘C 只复制文字(不会被"复制 PNG"抢走)
    await editor.click('#ocrText');
    await editor.keyboard.press('Meta+a');
    await editor.keyboard.press('Meta+c');
    await expect
      .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 5000 })
      .toBe(text);

    // 结果框里按字母键 = 工具快捷键,焦点交还画布
    await editor.click('#ocrText');
    await editor.keyboard.press('r');
    expect(await editorHook(editor, 'tool')).toBe('rect');
    expect(await editorHook(editor, 'ocrState')).toBe('done');

    // 关闭按钮收起面板
    await editor.click('#ocr-close');
    expect(await editorHook(editor, 'ocrState')).toBe('');

    /* ---------- 4. 识别的是"当前文档":标注与裁剪都要算进去 ---------- */
    await editor.click('#tb-text');
    await canvasDrag(editor, 0.42, 0.86, 0.42, 0.86);
    await editor.keyboard.type(ANNOTATION);
    await editor.keyboard.press('Enter');
    expect((await editorDoc(editor)).shapes.at(-1)?.text).toBe(ANNOTATION);

    await editor.click('#tb-crop');
    await canvasDrag(editor, 0.02, 0.45, 0.98, 0.99);
    await editor.keyboard.press('Enter');
    expect((await editorDoc(editor)).crop).not.toBeNull();
    await expect.poll(async () => (await canvasSize(editor)).h, { timeout: 5000 }).toBeLessThan(400);

    await editor.click('#tb-ocr');
    await expect
      .poll(() => editorHook(editor, 'ocrState'), { timeout: 20000, intervalMs: 300 })
      .toBe('done');
    // 裁掉了第一行,剩下第二行 + 新加的标注
    expect((await editor.locator('#ocrText').inputValue()).split('\n')).toEqual([LINE_ZH, ANNOTATION]);

    /* ---------- 5. 没有文字的图:明确的状态,而不是空面板 ---------- */
    const blank = pngFile(scratch, 'blank.png', await renderFixture(editor));
    await openInEditor(editor, blank);
    expect(await editorHook(editor, 'ocrState')).toBe(''); // 换图即关掉上一张的结果
    await editor.click('#tb-ocr');
    await expect
      .poll(() => editorHook(editor, 'ocrState'), { timeout: 20000, intervalMs: 300 })
      .toBe('empty');
    await expect(editor.locator('#ocrEmpty')).toBeVisible();
    await expect(editor.locator('#ocr-copy')).toBeDisabled();

    /* ---------- 6. 条目离开历史,文字索引随之作废 ---------- */
    expect((await hook(app, 'historySearch', TOKEN)).length).toBe(1);
    await hook(app, 'historyDelete', id);
    expect(await hook(app, 'historySearch', TOKEN)).toEqual([]);

    // 重新拖入同一个文件:新条目重新走一遍后台索引
    await dragTo([fixture]);
    await release([fixture]);
    await expect
      .poll(async () => (await hook(app, 'historySearch', TOKEN)).map((h) => h.id), {
        timeout: 30000,
        intervalMs: 500,
      })
      .toHaveLength(1);

    // 不是 PNG 的文件:明确告知并跳过,历史不变
    const before = await history.locator('.card').count();
    await dragTo([notPng]);
    await release([notPng]);
    await expect(history.locator('#toast')).toHaveText('只能导入 PNG 图片');
    await expect(history.locator('.card')).toHaveCount(before);

    /* ---------- 7. 清空历史:第一次点只是变红确认,再点才真的清 ---------- */
    await expect(history.locator('#clearAll')).toHaveText('清空历史');
    await history.click('#clearAll');
    await expect(history.locator('#clearAll')).toHaveClass(/confirm/);
    await expect(history.locator('#clearAll')).toContainText(`确认清空 ${before} 张`);
    await expect(history.locator('.card')).toHaveCount(before); // 还没清
    await history.click('#clearAll');
    await expect(history.locator('#empty .lead')).toHaveText('还没有截图');
    await expect(history.locator('#toast')).toContainText('已清空');
    await expect(history.locator('#clearAll')).toBeHidden();
    expect(await hook(app, 'historySearch', TOKEN)).toEqual([]);
    expect((await hook(app, 'historySearch', '')).length).toBe(0);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
