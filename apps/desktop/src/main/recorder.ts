import { app, BrowserWindow, screen, systemPreferences } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { RecordingInputEvent, RecordingResult, Rect, Settings } from '@snapmate/shared';
import { floatOverFullscreen } from './fullscreenWindow';
import { resourcePath } from './resourcePath';

/** 原生录制助手(Swift + ScreenCaptureKit,由 scripts/build-native.mjs 编译) */
const HELPER = resourcePath('native', 'screenrec');
/** 全局点击/按键监听助手;创建失败只影响高亮,不影响录制 */
const INPUT_HELPER = resourcePath('native', 'inputwatch');

/** 摄像头气泡直径(点) */
const CAMERA_SIZE = 168;
const CAMERA_MARGIN = 24;

/**
 * 录屏服务:区域 → ScreenCaptureKit 直接写 MP4(H.264,含系统音频与可选的麦克风)。
 * 摄像头气泡与点击/按键高亮是两个独立的窗口,通过 --keep 交给录制助手保留;
 * 其余 SnapMate 窗口(控制条、编辑器)按宿主 pid 排除。
 */
export class RecorderService {
  private readonly settings: { get(): Settings };
  private child: ChildProcess | null = null;
  private inputChild: ChildProcess | null = null;
  private control: BrowserWindow | null = null;
  private overlay: BrowserWindow | null = null;
  private camera: BrowserWindow | null = null;
  private target = '';

  constructor(settings: { get(): Settings }) {
    this.settings = settings;
  }

  get active(): boolean {
    return this.child !== null;
  }

  /**
   * rect 是显示器本地点坐标(overlay 选区的坐标系)。
   * 叠加层窗口必须先出现再拉起录制助手,否则 SCK 枚举不到它们,--keep 就落空。
   */
  async start(rect: Rect, displayId: number): Promise<RecordingResult> {
    if (this.child) return { ok: false, error: '已经在录制中' };
    if (!existsSync(HELPER)) {
      return { ok: false, error: '缺少录制助手:先执行 pnpm build 编译原生组件' };
    }
    const display =
      screen.getAllDisplays().find((d) => d.id === displayId) ?? screen.getPrimaryDisplay();
    const region: Rect = {
      x: Math.round(display.bounds.x + rect.x),
      y: Math.round(display.bounds.y + rect.y),
      width: Math.max(2, Math.round(rect.width)),
      height: Math.max(2, Math.round(rect.height)),
    };
    const prefs = this.settings.get();
    const isTest = process.env['SNAPMATE_TEST'] === '1';
    const dir = join(app.getPath('userData'), 'recordings');
    mkdirSync(dir, { recursive: true });
    this.target = join(dir, `recording-${Date.now()}.mp4`);

    const keepIds: string[] = [];
    const wantsMic = prefs.recordMic && (isTest || (await systemPreferences.askForMediaAccess('microphone')));
    if (prefs.recordMic && !wantsMic) {
      console.error('[snapmate] 麦克风未授权,本次录制不含麦克风');
    }

    try {
      if (prefs.recordCamera) {
        const granted = isTest || (await systemPreferences.askForMediaAccess('camera'));
        if (granted) {
          const win = this.openCamera(region);
          this.camera = win;
          await this.settleOverlay(win);
          const id = windowId(win);
          if (id) keepIds.push(id);
        } else {
          console.error('[snapmate] 摄像头未授权,本次录制不显示摄像头气泡');
        }
      }
      if (prefs.recordClicks || prefs.recordKeys) {
        const win = this.openInput(region, prefs);
        this.overlay = win;
        await this.settleOverlay(win);
        const id = windowId(win);
        if (id) keepIds.push(id);
        this.startInputwatch(win, region);
      }
    } catch (err) {
      this.cleanupOverlays();
      return { ok: false, error: `叠加层创建失败:${err instanceof Error ? err.message : String(err)}` };
    }

    const child = spawn(
      HELPER,
      [
        '--display',
        String(display.id),
        '--rect',
        [rect.x, rect.y, region.width, region.height].map((n) => Math.round(n)).join(','),
        '--scale',
        String(display.scaleFactor),
        '--fps',
        '30',
        '--out',
        this.target,
        '--audio',
        '--exclude-pid',
        String(process.pid),
        ...(keepIds.length > 0 ? ['--keep', keepIds.join(',')] : []),
        ...(wantsMic ? ['--mic'] : []),
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    this.child = child;

    const ready = await new Promise<RecordingResult>((resolve) => {
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => resolve({ ok: false, error: '录制启动超时' }), 15000);
      const settle = (result: RecordingResult) => {
        clearTimeout(timer);
        resolve(result);
      };
      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
        if (process.env['SNAPMATE_TEST'] === '1') {
          console.error(`[snapmate] helper stdout: ${JSON.stringify(chunk.toString())}`);
        }
        const m = /RECORDING (\d+)x(\d+)/.exec(stdout);
        if (m) settle({ ok: true, path: this.target, width: Number(m[1]), height: Number(m[2]) });
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
        // 助手的诊断日志直接透传到应用日志
        for (const line of chunk.toString().split('\n')) {
          if (line.startsWith('screenrec:')) console.error(`[snapmate] ${line}`);
        }
      });
      child.on('exit', (code) => {
        const wasCurrent = this.child === child;
        this.child = null;
        settle({ ok: false, error: stderr.trim() || `录制助手退出(code ${code})` });
        // 已经开始录制后的非主动退出:控制条与叠加层不能留在屏幕上
        if (wasCurrent) this.cleanupOverlays();
      });
      child.on('error', (err) => {
        const wasCurrent = this.child === child;
        this.child = null;
        settle({ ok: false, error: `无法启动录制助手:${err.message}` });
        if (wasCurrent) this.cleanupOverlays();
      });
    });

    if (!ready.ok) {
      if (this.child) {
        this.child.kill('SIGKILL');
        this.child = null;
      }
      this.cleanupOverlays();
      return ready;
    }
    this.openControl(display, ready.width, ready.height);
    return ready;
  }

  async stop(): Promise<RecordingResult> {
    const child = this.child;
    if (!child) return { ok: false, error: '当前没有在录制' };
    this.child = null;
    this.closeControl();
    let exitedCleanly = false;
    const exited = new Promise<void>((resolve) => child.once('exit', () => { exitedCleanly = true; resolve(); }));
    child.stdin?.write('stop\n');
    child.stdin?.end();
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 15000))]);
    // 收尾卡死的助手绝不能留着继续占 SCK 会话
    if (!exitedCleanly) child.kill('SIGKILL');
    this.cleanupOverlays();
    const path = this.target;
    if (!existsSync(path) || statSync(path).size === 0) {
      return { ok: false, error: '录制文件没有生成(检查屏幕录制权限)' };
    }
    return { ok: true, path, width: 0, height: 0 };
  }

  /** 最近一次录制产物(托盘"打开上次录屏"用) */
  lastRecording(): string | null {
    return this.target && existsSync(this.target) ? this.target : null;
  }

  /** 停止后由外层打开结果窗口;控制条窗口总是随之关闭 */
  closeControl(): void {
    this.control?.close();
    this.control = null;
  }

  /** 控制条、叠加层、输入监听全部收干净;可重复调用 */
  private cleanupOverlays(): void {
    this.closeControl();
    this.inputChild?.kill();
    this.inputChild = null;
    this.overlay?.close();
    this.overlay = null;
    this.camera?.close();
    this.camera = null;
  }

  /**
   * 等窗口真正上屏,给 SCK 的窗口枚举留一拍。
   * ready-to-show 只发一次:页面加载很快时事件可能早于监听器,isLoading() 是兜底。
   */
  private async settleOverlay(win: BrowserWindow): Promise<void> {
    if (!win.isVisible()) {
      await new Promise<void>((resolve) => {
        let settled = false;
        const show = (): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (!win.isDestroyed()) win.showInactive();
          resolve();
        };
        const timer = setTimeout(show, 1500);
        win.once('ready-to-show', show);
        if (!win.webContents.isLoading()) show();
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 180));
  }

  private openCamera(region: Rect): BrowserWindow {
    const x = Math.max(region.x, region.x + region.width - CAMERA_SIZE - CAMERA_MARGIN);
    const y = Math.max(region.y, region.y + region.height - CAMERA_SIZE - CAMERA_MARGIN);
    const win = new BrowserWindow({
      width: CAMERA_SIZE,
      height: CAMERA_SIZE,
      x: Math.round(x),
      y: Math.round(y),
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: true,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      roundedCorners: false,
      hiddenInMissionControl: true,
      show: false,
      backgroundColor: '#00000000',
      // 非激活面板:不抢前台,透明窗口在面板类上也不会被系统补一层不透明底
      ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
      webPreferences: {
        backgroundThrottling: false,
      },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    floatOverFullscreen(win);
    void win.loadFile(join(__dirname, '../renderer/camera/index.html'));
    return win;
  }

  private openInput(region: Rect, prefs: Settings): BrowserWindow {
    const win = new BrowserWindow({
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      roundedCorners: false,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: join(__dirname, '../preload/inputOverlay.js'),
        backgroundThrottling: false,
      },
    });
    win.setIgnoreMouseEvents(true, { forward: true });
    win.setAlwaysOnTop(true, 'screen-saver');
    floatOverFullscreen(win);
    const query = new URLSearchParams({
      clicks: String(prefs.recordClicks),
      keys: String(prefs.recordKeys),
    });
    void win.loadFile(join(__dirname, '../renderer/input/index.html'), {
      search: `?${query.toString()}`,
    });
    return win;
  }

  /**
   * 输入监听是"锦上添花":助手不可用(没有辅助功能信任)时记一条日志继续录,
   * 不把整个录制流程拖失败。
   */
  private startInputwatch(overlay: BrowserWindow, region: Rect): void {
    if (!existsSync(INPUT_HELPER)) {
      console.error('[snapmate] 缺少 inputwatch 助手,录屏不含点击/按键高亮');
      return;
    }
    const child = spawn(INPUT_HELPER, [], { stdio: ['ignore', 'pipe', 'pipe'] });
    this.inputChild = child;
    let buffered = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      buffered += chunk.toString();
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) this.forwardInput(overlay, region, line);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n')) {
        if (line.startsWith('inputwatch:')) console.error(`[snapmate] ${line}`);
      }
    });
    child.on('error', (err) => {
      if (this.inputChild === child) this.inputChild = null;
      console.error(`[snapmate] inputwatch 启动失败: ${err.message}`);
    });
    child.on('exit', (code) => {
      if (this.inputChild === child) this.inputChild = null;
      if (this.child && code !== 0) {
        console.error(`[snapmate] inputwatch 退出(code ${code}),本次录制不含点击/按键高亮`);
      }
    });
  }

  private forwardInput(overlay: BrowserWindow, region: Rect, line: string): void {
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof raw !== 'object' || raw === null) return;
    const event = raw as Record<string, unknown>;
    let payload: RecordingInputEvent | null = null;
    if (event['kind'] === 'click' && typeof event['x'] === 'number' && typeof event['y'] === 'number') {
      const x = event['x'] - region.x;
      const y = event['y'] - region.y;
      // 选区外的点击不画:叠加层窗口也只盖住选区
      if (x < 0 || y < 0 || x > region.width || y > region.height) return;
      payload = { kind: 'click', x, y, button: event['button'] === 'right' ? 'right' : 'left' };
    } else if (event['kind'] === 'key' && typeof event['key'] === 'string') {
      const mods = Array.isArray(event['mods'])
        ? event['mods'].filter((mod): mod is 'cmd' | 'shift' | 'alt' | 'ctrl' =>
            mod === 'cmd' || mod === 'shift' || mod === 'alt' || mod === 'ctrl',
          )
        : [];
      payload = { kind: 'key', key: event['key'], mods };
    }
    if (payload && !overlay.isDestroyed()) overlay.webContents.send('recording:input', payload);
  }

  private openControl(display: Electron.Display, width: number, height: number): void {
    const winWidth = 276;
    const win = new BrowserWindow({
      width: winWidth,
      height: 48,
      x: Math.round(display.bounds.x + display.bounds.width / 2 - winWidth / 2),
      y: display.bounds.y + 12,
      frame: false,
      resizable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      hasShadow: true,
      show: false,
      backgroundColor: '#00000000',
      transparent: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
      },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    // 控制条也走 --exclude-pid,加一层内容保护:从别的录屏/截屏里也看不到它
    win.setContentProtection(true);
    floatOverFullscreen(win);
    console.error('[snapmate] 打开录制控制条');
    const query = new URLSearchParams({
      started: String(Date.now()),
      size: `${width}×${height}`,
    });
    void win.loadFile(join(__dirname, '../renderer/recorder/index.html'), {
      search: `?${query.toString()}`,
    });
    win.once('ready-to-show', () => void win.show());
    win.on('closed', () => {
      if (this.control === win) this.control = null;
    });
    this.control = win;
  }
}

/** BrowserWindow.getMediaSourceId() 形如 window:123:0;取中间那段的 CGWindowID */
function windowId(win: BrowserWindow): string | null {
  const match = /^window:(\d+):/.exec(win.getMediaSourceId());
  return match?.[1] ?? null;
}
