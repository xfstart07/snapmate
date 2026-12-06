import { expect, test as base, type ElectronApplication, type Page } from '@playwright/test';
import { _electron as electron } from 'playwright';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { CaptureSource, HudAction, ScrollAction, Settings } from '@snapmate/shared';
import type { HudState } from '../src/main/hud';
import type { PostedEvent } from '../src/main/shieldProtocol';
import type { ToolSettings } from '../src/renderer/src/toolSettings';

/**
 * e2e 公共夹具:真实 Electron 产物 + 主进程测试钩子。
 * `app` 夹具在 teardown 里保证两件事——应用一定被关闭;主进程零未捕获异常。
 * 后者来自真实教训:主进程异常默认只弹一个模态框,测试侧表现为"莫名其妙超时",极难定位。
 */

/** 主进程暴露给 e2e 的钩子(见 src/main/index.ts 的 __snapmateTest) */
export interface TestHook {
  runRegionCapture(): void;
  captureFullscreenToEditor(): void;
  runWindowCapture(): void;
  openHistory(): void;
  /** 打开设置窗口(原生托盘菜单在测试环境不建,只能走钩子) */
  openSettings(): void;
  /** 首次启动的权限引导窗口(测试环境默认不自动弹) */
  openOnboarding(): void;
  /** main 侧当前的完整设置 */
  getSettings(): Settings;
  /** main 侧改设置(与托盘/设置页同一条 store 路径) */
  setSettings(patch: Partial<Settings>): Settings;
  pinLastCapture(): void;
  screenAccessGranted(): boolean;
  /** 主进程视角的窗口数(不受 Playwright 窗口绑定清理时序影响) */
  mainWindowCount(): number;
  /** 主进程未捕获异常,正常应为空 */
  mainErrors(): string[];
  /** 所有贴图的状态与窗口尺寸(逻辑像素) */
  pinStates(): Array<{ zoom: number; opacity: number; width: number; height: number }>;
  /** 最近一次贴图右键菜单的条目 */
  pinMenuLabels(): string[];
  /** Quick Access:交给系统拖拽的文件路径,按时间顺序 */
  dragLog(): string[];
  /** 区域录屏(复用 overlay 选区) */
  recordRegion(): void;
  /** 停止录屏并打开结果窗口 */
  stopRecording(): Promise<{ ok: boolean; path?: string; error?: string }>;
  /** 是否有录制在进行 */
  recordingActive(): boolean;
  /** OCR:识别一张图的文字(逐行) */
  ocrText(path: string): Promise<string[]>;
  /** 历史文字搜索(OCR 索引);命中条目带图中命中处的摘要 */
  historySearch(q: string): Promise<Array<{ id: string; snippet?: string }>>;
  /** 历史全量(按时间倒序),来源/尺寸取自文件本身 */
  historyList(): Array<{
    id: string;
    path: string;
    source: CaptureSource | 'unknown';
    width: number;
    height: number;
  }>;
  /** 滚动截图:托盘同款入口(选窗 → 控制条待命) */
  runScrollCapture(): void;
  /** 滚动截图状态机当前状态与进度 */
  scrollState(): { kind: string; frames: number; height: number };
  /** 滚动截图:跳过 picker,直接用已知窗口进入待命 */
  scrollArm(target: {
    id: number;
    pid: number;
    bounds: { x: number; y: number; width: number; height: number };
    displayId: number;
  }): Promise<void>;
  /** 滚动截图控制条动作(与页面按钮同一条入口) */
  scrollAction(action: ScrollAction): Promise<void>;
  /** 滚动截图取消 */
  scrollCancel(): Promise<void>;
  /** 还在后台排队等 OCR 索引的条数 */
  ocrPending(): number;
  /** 把一张 PNG 导入历史 */
  importIntoHistory(path: string): Promise<{ id: string } | null>;
  /** 清空历史,返回清掉的条数 */
  clearHistory(): Promise<number>;
  /** 删除一条历史(走与历史页删除按钮相同的链路) */
  historyDelete(id: string): Promise<void>;
  /** 最近一次选区 overlay 是否真的盖上了指针挡板 */
  shieldCovered(): boolean;
  /** 把行当助手输出喂进挡板的解析分发路径,返回接受的帧数 */
  shieldInject(lines: string[]): number;
  /** 经挡板助手投递真实 CGEvent(需要辅助功能信任),返回助手应答 */
  shieldPost(events: PostedEvent[]): Promise<{ ok: boolean; error?: string }>;
  /** 助手是否被辅助功能信任;null = 助手不可用 */
  shieldAxTrusted(): Promise<boolean | null>;
  /** 让助手投一次真实点击并回答挡板有没有收到(需要辅助功能信任;null = 助手不可用) */
  shieldClickSelfTest(
    tag: string,
    x: number,
    y: number,
  ): Promise<{ ok: boolean; down: boolean; up: boolean } | null>;
  /** 速览 HUD 是否在展示 */
  hudVisible(): boolean;
  hudState(): HudState['kind'];
  /** 当前 HUD 的截图路径与缩略图 CSS 尺寸;隐藏时为 null */
  hudPayload(): { path: string; width: number; height: number } | null;
  /** 最近一次缩略图拖出交给系统拖拽的文件路径 */
  hudDragLog(): string[];
  /** 走与页面点击同一条动作入口 */
  hudAction(action: HudAction): Promise<void>;
  /** 应用是否为活跃应用(app.isActive) */
  appActive(): boolean;
  /** 窗口服务器层面的前台应用(lsappinfo front) */
  frontApp(): Promise<{ pid: number | null; name: string | null }>;
  /** 让出前台且不聚焦任何窗口(app.hide 后 app.show) */
  resignActive(): Promise<void>;
}

export interface EditorDoc {
  /** 底图文件路径 */
  imageKey: string;
  shapes: Array<{
    id?: string;
    kind: string;
    text?: string;
    /** 文本/计数器字号,二次编辑时用来验证样式继承 */
    fontSize?: number;
    counterValue?: number;
    color?: string;
    points?: Array<{ x: number; y: number }>;
    strokeWidth?: number;
    zoom?: number;
    lensShape?: string;
    dim?: number;
    feather?: number;
    blend?: string;
    strength?: number;
  }>;
  crop: { width: number; height: number } | null;
  background: { colors: [string, string] | null; padding: number } | null;
  size: { width: number; height: number };
}

export interface EditorHook {
  doc(): EditorDoc | null;
  tool(): string;
  /** 当前工具默认值(颜色/线宽槽位/字体/字号) */
  settings(): ToolSettings;
  /** 保存为文件;取消返回空路径 */
  save(): Promise<{ path: string }>;
  copy(): Promise<void>;
  /** Quick Access 暂存图路径;还没渲染好时为 null */
  stagedPath(): string | null;
  /** OCR 面板状态(busy / done / empty / error);面板关着时为空串 */
  ocrState(): string;
  /** OCR 面板上的统计文字(几行几字) */
  ocrStat(): string;
  /** 当前文档的 base64 PNG(视觉审计导出样张用) */
  renderPngBase64(): Promise<string>;
}

export type { ElectronApplication, Page };
export { expect };

export const test = base.extend<{ app: ElectronApplication }>({
  app: async ({}, use, testInfo) => {
    // 设了 SNAPMATE_E2E_EXECUTABLE(pnpm e2e:packaged)就跑在打包产物 dist/mac-arm64/SnapMate.app 上:
    // 原生助手与图标从 .app 的 Resources/ 里取,走的是用户实际拿到的那套布局
    const packaged = process.env['SNAPMATE_E2E_EXECUTABLE'];
    if (packaged && !existsSync(packaged)) {
      throw new Error(`SNAPMATE_E2E_EXECUTABLE 指向的文件不存在: ${packaged}(先跑 pnpm dist)`);
    }
    const app = await electron.launch({
      executablePath: packaged || undefined,
      args: packaged ? [] : [path.join(__dirname, '../out/main/index.js')],
      env: { ...process.env, SNAPMATE_TEST: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    // app 日志转发出来,便于诊断截屏/窗口失败
    for (const stream of [app.process().stdout, app.process().stderr]) {
      stream?.on('data', (chunk: Buffer) => process.stdout.write(`[app] ${chunk}`));
    }
    // 声称跑在打包产物上就必须真的是:否则路径配错时整套用例会悄悄落回开发版
    expect(
      await app.evaluate(({ app }) => app.isPackaged),
      'app.isPackaged 与 SNAPMATE_E2E_EXECUTABLE 不一致',
    ).toBe(Boolean(packaged));
    await use(app);

    let mainErrors: string[] = [];
    try {
      mainErrors = await hook(app, 'mainErrors');
    } catch {
      // 应用已自行退出:由用例自身的断言去报
    }
    // 应用拒绝退出时兜底杀进程,避免把整个 worker 拖到超时
    const closed = await Promise.race([
      app.close().then(() => true).catch(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 10000)),
    ]);
    if (!closed) {
      try {
        app.process()?.kill('SIGKILL');
      } catch {
        // 进程已不在
      }
    }
    if (mainErrors.length > 0) {
      const detail = `主进程出现未捕获异常:\n${mainErrors.join('\n')}`;
      // 用例已失败时只补充日志,不覆盖原始错误
      if (testInfo.status === 'passed') throw new Error(detail);
      console.error(detail);
    }
  },
});

/**
 * 按 URL 找窗口。不要用 app.waitForEvent('window'):启动时的 HUD 预热窗口
 * 可能晚到一步,先到的事件会把 HUD 当成目标窗口,机器负载高时必现。
 */
export async function pageWithUrl(
  app: ElectronApplication,
  part: string,
  timeout = 15000,
): Promise<Page> {
  await expect
    .poll(async () => (await app.windows()).some((win) => win.url().includes(part)), {
      timeout,
      intervalMs: 100,
    })
    .toBe(true);
  return (await app.windows()).find((win) => win.url().includes(part))!;
}

/** 调用主进程测试钩子(可带参数) */
export function hook<K extends keyof TestHook>(
  app: ElectronApplication,
  name: K,
  ...args: Parameters<TestHook[K]>
): Promise<ReturnType<TestHook[K]>> {
  return app.evaluate(
    (_electron, payload: { name: string; args: unknown[] }) => {
      const hookMap = (
        globalThis as unknown as {
          __snapmateTest: Record<string, (...a: unknown[]) => unknown>;
        }
      ).__snapmateTest;
      return hookMap[payload.name](...payload.args);
    },
    { name, args },
  ) as Promise<ReturnType<TestHook[K]>>;
}

/**
 * 显式声明"这次截图要进编辑器":默认值改成速览 HUD 后,
 * 所有断言编辑器的用例都靠它把行为写明白,而不是依赖旧的默认值。
 */
export async function useEditorDelivery(app: ElectronApplication): Promise<void> {
  await editorPage(app);
  await hook(app, 'setSettings', { afterCapture: 'editor' });
}

/** 没有屏幕录制权限就显式跳过,不静默 */
export async function skipWithoutScreenAccess(app: ElectronApplication): Promise<void> {
  const granted = await hook(app, 'screenAccessGranted');
  test.skip(
    !granted,
    '本机未授予屏幕录制权限(System Settings → 隐私与安全性 → 屏幕录制),截屏链路用例跳过',
  );
}

/**
 * 编辑器窗口(主窗口)。启动时还会建 HUD 预热窗口,而 Playwright 发现各窗口的先后
 * 不稳定:不能假设"第一个窗口就是编辑器",也不能让这个旧窗口晚一步才冒出来,
 * 被后面的 waitForEvent('window') 当成新开的窗口。所以按 URL 取,并等启动窗口
 * 全部被发现后再放行。
 */
export async function editorPage(app: ElectronApplication): Promise<Page> {
  const editor = await pageWithUrl(app, '/renderer/index.html');
  await expect
    .poll(
      async () => {
        const inMain = await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().length,
        );
        return (await app.windows()).length >= inMain;
      },
      { timeout: 15000, intervalMs: 100 },
    )
    .toBe(true);
  await expect(editor).toHaveTitle('SnapMate');
  return editor;
}

export function editorHook<K extends keyof EditorHook>(
  editor: Page,
  name: K,
): Promise<ReturnType<EditorHook[K]>> {
  return editor.evaluate((n: string) => {
    return (window as unknown as { __snapmateEditor: EditorHook }).__snapmateEditor[
      n as keyof EditorHook
    ]();
  }, name) as Promise<ReturnType<EditorHook[K]>>;
}

/** 等编辑器收到一张图(文档模型就绪,而不是 300×150 的默认画布) */
export function waitForEditorDoc(editor: Page): Promise<void> {
  return editor
    .waitForFunction(
      () => (window as unknown as { __snapmateEditor?: EditorHook }).__snapmateEditor?.doc() != null,
      undefined,
      { timeout: 15000 },
    )
    .then(() => undefined);
}

/** 触发区域截图并在 overlay 上拖选出一个区域 */
export async function dragRegion(
  app: ElectronApplication,
  from = { x: 80, y: 60 },
  to = { x: 560, y: 420 },
): Promise<Page> {
  await hook(app, 'runRegionCapture');
  const overlay = await app.waitForEvent('window');
  await overlay.waitForSelector('#bg');
  await overlay.mouse.move(from.x, from.y);
  await overlay.mouse.down();
  await overlay.mouse.move(to.x, to.y, { steps: 6 });
  await overlay.mouse.up();
  return overlay;
}

/** 启动 → 权限检查 → 截一张区域图 → 编辑器就绪 */
export async function editorWithRegionCapture(app: ElectronApplication): Promise<Page> {
  const editor = await editorPage(app);
  await useEditorDelivery(app);
  await skipWithoutScreenAccess(app);
  await dragRegion(app);
  await waitForEditorDoc(editor);
  return editor;
}

/** 在编辑器画布上按比例坐标拖拽(0~1) */
export async function canvasDrag(
  editor: Page,
  fx: number,
  fy: number,
  tx: number,
  ty: number,
): Promise<void> {
  const box = (await (await editor.waitForSelector('#canvas')).boundingBox())!;
  await editor.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
  await editor.mouse.down();
  await editor.mouse.move(box.x + box.width * tx, box.y + box.height * ty, { steps: 5 });
  await editor.mouse.up();
}

export function canvasSize(editor: Page): Promise<{ w: number; h: number }> {
  return editor.evaluate(() => {
    const canvas = document.querySelector('#canvas') as HTMLCanvasElement;
    return { w: canvas.width, h: canvas.height };
  });
}

export function editorDoc(editor: Page): Promise<EditorDoc> {
  return editorHook(editor, 'doc') as Promise<EditorDoc>;
}

/** 剪贴板里出现 PNG 之前一直轮询(主进程异步写) */
export async function expectClipboardPng(app: ElectronApplication): Promise<void> {
  await expect
    .poll(
      async () => {
        const types = await app.evaluate(({ clipboard }) =>
          clipboard
            .read()
            .then((items) => items.map((item) => Array.from(item.types ?? []))),
        );
        return types.some((list) => list.includes('image/png'));
      },
      { timeout: 5000, intervalMs: 300 },
    )
    .toBe(true);
}
