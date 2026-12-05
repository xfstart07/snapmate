import { app, BrowserWindow, screen } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { RecordingResult, Rect } from '@snapmate/shared';
import { floatOverFullscreen } from './fullscreenWindow';
import { resourcePath } from './resourcePath';

/** 原生录制助手(Swift + ScreenCaptureKit,由 scripts/build-native.mjs 编译) */
const HELPER = resourcePath('native', 'screenrec');

/**
 * 录屏服务:区域 → ScreenCaptureKit 直接写 MP4(H.264,含系统音频与点击高亮)。
 * 控制条与编辑器窗口都在本进程内,助手会把自己的窗口排除在画面之外。
 */
export class RecorderService {
  private child: ChildProcess | null = null;
  private control: BrowserWindow | null = null;
  private target = '';

  get active(): boolean {
    return this.child !== null;
  }

  /** rect 是显示器本地点坐标(overlay 选区的坐标系) */
  async start(rect: Rect, displayId: number): Promise<RecordingResult> {
    if (this.child) return { ok: false, error: '已经在录制中' };
    if (!existsSync(HELPER)) {
      return { ok: false, error: '缺少录制助手:先执行 pnpm build 编译原生组件' };
    }
    const display =
      screen.getAllDisplays().find((d) => d.id === displayId) ?? screen.getPrimaryDisplay();
    const dir = join(app.getPath('userData'), 'recordings');
    mkdirSync(dir, { recursive: true });
    this.target = join(dir, `recording-${Date.now()}.mp4`);

    const child = spawn(
      HELPER,
      [
        '--display',
        String(display.id),
        '--rect',
        [
          Math.round(rect.x),
          Math.round(rect.y),
          Math.max(2, Math.round(rect.width)),
          Math.max(2, Math.round(rect.height)),
        ].join(','),
        '--scale',
        String(display.scaleFactor),
        '--fps',
        '30',
        '--out',
        this.target,
        '--audio',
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
        this.child = null;
        settle({ ok: false, error: stderr.trim() || `录制助手退出(code ${code})` });
      });
      child.on('error', (err) => {
        this.child = null;
        settle({ ok: false, error: `无法启动录制助手:${err.message}` });
      });
    });

    if (!ready.ok) return ready;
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
