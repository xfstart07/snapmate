import { access, readFile } from 'node:fs/promises';
import { expect, test } from './harness';
import {
  canvasDrag,
  canvasSize,
  dragRegion,
  editorDoc,
  editorHook,
  editorPage,
  expectClipboardPng,
  hook,
  skipWithoutScreenAccess,
  useEditorDelivery,
  type EditorHook,
} from './harness';

interface HistoryHook {
  count(): number;
  selectedCount(): number;
}

/** 截 n 张区域图(每次拖选位置略偏移,保证画面不同) */
async function captureTimes(app: Awaited<typeof app>, n: number): Promise<void> {
  const editor = await editorPage(app);
  await useEditorDelivery(app);
  await skipWithoutScreenAccess(app);
  for (let i = 0; i < n; i += 1) {
    const previous = i === 0 ? '' : (await editorDoc(editor))?.imageKey;
    await dragRegion(app, { x: 80 + i * 10, y: 60 }, { x: 400 + i * 10, y: 300 });
    await editor.waitForFunction(
      (prev) => {
        const key = (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.doc()?.imageKey;
        return key !== undefined && key !== prev;
      },
      previous,
      { timeout: 15000 },
    );
  }
}

/** 缩略图 URL → 原图路径 */
const sourceOf = (card: Awaited<ReturnType<editorPage>>['locator']) =>
  card.evaluate((el) =>
    decodeURIComponent(new URL((el.querySelector('img') as HTMLImageElement).currentSrc).pathname).replace(
      '/thumbs/',
      '/captures/',
    ),
  );

function historyState(page: Awaited<ReturnType<typeof editorPage>>) {
  return page.evaluate(() => {
    const h = (window as unknown as { __snapmateHistory: HistoryHook }).__snapmateHistory;
    return { count: h.count(), selected: h.selectedCount() };
  });
}

test('历史:截图入历史,删除后从历史消失,拼接结果作为新条目回到历史', async ({ app }) => {
  // e2e 的数据目录每次从空开始:要 3 张才够"删 1 张、再选 2 张拼接"
  await captureTimes(app, 3);
  await hook(app, 'openHistory');
  const history = await app.waitForEvent('window');
  await history.waitForSelector('.card');
  expect(await history.locator('.card').count()).toBeGreaterThanOrEqual(2);
  // 工作台按天分组:今天的截图落在"今天"段
  await expect(history.locator('.dayHead').first()).toHaveText('今天');

  // 悬停卡片 → 动作条 → 删除(正式环境进废纸篓;测试环境直接删,不把测试截图丢进用户的废纸篓)
  const before = await historyState(history);
  const sourcePath = await sourceOf(history.locator('.card').first());
  const firstCard = history.locator('.card').first();
  await firstCard.hover();
  const deleteButton = firstCard.locator('.tools button[aria-label="删除"]');
  await expect(deleteButton).toBeVisible();
  // 按坐标点击:悬停动作条有过渡动画,自动化的命中检查会和它赛跑。
  // 盒子要在动画结束后再取,否则点击落在按钮滑过来之前的位置上(全量并发跑时偶发)
  let box = (await deleteButton.boundingBox())!;
  for (let i = 0; i < 20; i += 1) {
    await history.waitForTimeout(50);
    const next = (await deleteButton.boundingBox())!;
    if (Math.abs(next.x - box.x) < 0.5 && Math.abs(next.y - box.y) < 0.5) break;
    box = next;
  }
  await history.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await history.mouse.down();
  await history.mouse.up();
  await expect
    .poll(async () => (await historyState(history)).count, { timeout: 5000 })
    .toBe(before.count - 1);
  await expect(readFile(sourcePath)).rejects.toThrow();

  // 点两张卡片选中 → 底部浮出批量操作条
  const cards = history.locator('.card');
  await cards.nth(0).click();
  await cards.nth(1).click();
  expect((await historyState(history)).selected).toBe(2);
  await expect(history.locator('#selBar')).toBeVisible();

  // 横向拼接 → 编辑器收到一张约两倍宽的图,历史里多一条"合并"
  const editor = await editorPage(app);
  const singleWidth = (await canvasSize(editor)).w;
  const mergeCount = async () =>
    Number(
      // "合并"筛选项要等第一条合并记录出现才有:找不到就当 0,别干等 locator 默认的 30s
      (
        await history
          .locator('#filters button:has-text("合并") .n')
          .first()
          .textContent({ timeout: 1000 })
          .catch(() => null)
      ) ?? '0',
    );
  const mergesBefore = await mergeCount();
  await history.click('#merge-x');
  await editor.waitForFunction(
    (w) => (document.querySelector('#canvas') as HTMLCanvasElement | null)!.width > w * 1.9,
    singleWidth,
    { timeout: 15000 },
  );
  await expect
    .poll(async () => (await historyState(history)).count, { timeout: 5000 })
    .toBe(before.count); // 删 1 张,拼接新增 1 张
  await expect.poll(mergeCount, { timeout: 5000 }).toBe(mergesBefore + 1);
});

test('历史:全选 / 取消选择 / 来源筛选 / 拖出交给系统', async ({ app }) => {
  await captureTimes(app, 2);
  await hook(app, 'openHistory');
  const history = await app.waitForEvent('window');
  await history.waitForSelector('.card');
  const total = (await historyState(history)).count;

  // ⌘A 全选,Esc 清空
  await history.locator('.card').first().click();
  await history.keyboard.press('Meta+a');
  expect((await historyState(history)).selected).toBe(total);
  await history.keyboard.press('Escape');
  expect((await historyState(history)).selected).toBe(0);

  // 来源筛选:只显示"区域"
  await history.click('#filters button:has-text("区域")');
  const regionCount = Number(
    (await history.locator('#filters button:has-text("区域") .n').textContent()) ?? '0',
  );
  expect(await history.locator('.card').count()).toBe(regionCount);

  // Quick Access:从卡片按下拖动 → 主进程把这张图的文件交给系统拖拽
  const dragsBefore = (await hook(app, 'dragLog')).length;
  const card = history.locator('.card').first();
  const cardPath = await sourceOf(card);
  const box = (await card.boundingBox())!;
  await history.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await history.mouse.down();
  await history.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 60, { steps: 5 });
  await history.mouse.up();
  await expect
    .poll(async () => (await hook(app, 'dragLog')).slice(dragsBefore), { timeout: 5000 })
    .toEqual([cardPath]);
  await access(cardPath);
});

test('贴图:悬停工具条缩放 / 透明度 / 右键菜单 / Esc 关闭', async ({ app }) => {
  await captureTimes(app, 1);
  await hook(app, 'pinLastCapture');
  const pin = await app.waitForEvent('window');
  await pin.waitForSelector('#img');
  await expect.poll(() => hook(app, 'pinStates').then((s) => s.length)).toBe(1);

  const initial = (await hook(app, 'pinStates'))[0];
  expect(initial.opacity).toBe(1);
  expect(initial.width).toBeGreaterThan(60);

  // 悬停 → 工具条出现
  const box = (await pin.locator('#img').boundingBox())!;
  await pin.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(pin.locator('#ctrl')).toBeVisible();
  await expect(pin.locator('#zoomLabel')).toHaveText(`${Math.round(initial.zoom * 100)}%`);

  // 放大按钮:窗口按比例变大,缩放读数同步
  await pin.click('#zoom-in');
  const zoomed = (await hook(app, 'pinStates'))[0];
  expect(zoomed.zoom).toBeGreaterThan(initial.zoom);
  expect(zoomed.width).toBeGreaterThan(initial.width);
  await expect(pin.locator('#zoomLabel')).toHaveText(`${Math.round(zoomed.zoom * 100)}%`);

  // 滚轮缩小
  await pin.mouse.wheel(0, 120);
  await expect
    .poll(() => hook(app, 'pinStates').then((s) => s[0].zoom))
    .toBeLessThan(zoomed.zoom);

  // 点缩放读数 = 回到 100%
  await pin.click('#zoomLabel');
  await expect.poll(() => hook(app, 'pinStates').then((s) => s[0].zoom)).toBe(1);

  // 透明度滑杆
  await pin.locator('#opacity').evaluate((el) => {
    (el as HTMLInputElement).value = '40';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect
    .poll(() => hook(app, 'pinStates').then((s) => s[0].opacity))
    .toBe(0.4);

  // 右键菜单(原生菜单测试环境不弹出,验证结构)
  await pin.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  // 菜单在主进程里异步构建,右键一落就读可能读到上一次的
  await expect
    .poll(() => hook(app, 'pinMenuLabels'), { timeout: 5000 })
    .toEqual(expect.arrayContaining(['复制', '另存为…', '透明度 ▸ 50%', '缩放 ▸ 实际大小', '关闭贴图']));

  // Esc 关闭 → 只剩编辑器(窗口随 keydown 同步销毁,keyup 通道断开属预期)
  await pin.keyboard.press('Escape').catch(() => {});
  await expect.poll(() => hook(app, 'mainWindowCount'), { timeout: 5000 }).toBe(1);
  expect(await hook(app, 'pinStates')).toEqual([]);
});

test('贴图:钉的是标注后的样子,不是原图', async ({ app }) => {
  await captureTimes(app, 1);
  const editor = await editorPage(app);

  // 先钉原图
  await editor.click('#act-pin');
  await expect.poll(() => hook(app, 'pinStates').then((s) => s.length)).toBe(1);
  const plain = (await hook(app, 'pinStates'))[0];

  // 加背景衬底(输出尺寸变大)后再钉:第二个贴图窗口必须更大
  await editor.click('#tb-bg');
  await editor.click('#bg-tab-wallpaper');
  await editor.waitForSelector('#bg-aurora');
  await editor.click('#bg-aurora');
  await editor.click('#act-pin');
  await expect.poll(() => hook(app, 'pinStates').then((s) => s.length)).toBe(2);
  const decorated = (await hook(app, 'pinStates'))[1];
  expect(decorated.width).toBeGreaterThan(plain.width);
  expect(decorated.height).toBeGreaterThan(plain.height);
});

test('编辑器:⌘C 复制、保存为文件、拖出当前渲染结果', async ({ app }) => {
  await captureTimes(app, 1);
  const editor = await editorPage(app);

  await editor.click('#tb-rect');
  await canvasDrag(editor, 0.2, 0.2, 0.5, 0.5);
  expect((await editorDoc(editor)).shapes.length).toBe(1);

  // 快捷键复制
  await editor.keyboard.press('Meta+c');
  await expectClipboardPng(app);
  await expect(editor.locator('#toast')).toContainText('已复制');

  // 保存为文件
  await editor.click('#act-save');
  await expect(editor.locator('#toast')).toContainText('已保存');

  // 拖出:文档静止后后台渲染暂存图,交给系统拖拽的必须是它(不是原图)
  const original = (await editorDoc(editor)).imageKey;
  // 暂存图在文档静止 600ms 后后台生成,等它就绪
  await editor.waitForFunction(
    () => (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor.stagedPath() !== null,
    undefined,
    { timeout: 10000 },
  );
  const before = (await hook(app, 'dragLog')).length;
  const handle = (await editor.locator('#act-drag').boundingBox())!;
  await editor.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await editor.mouse.down();
  await editor.mouse.move(handle.x + handle.width / 2 + 40, handle.y - 60, { steps: 5 });
  await editor.mouse.up();
  const handed = (await hook(app, 'dragLog')).slice(before);
  expect(handed).toHaveLength(1);
  expect(handed[0]).not.toBe(original);
  await access(handed[0]);
});
