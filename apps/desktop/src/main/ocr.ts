import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resourcePath } from './resourcePath';

/** 原生 OCR 助手(Apple Vision,由 scripts/build-native.mjs 编译) */
const HELPER = resourcePath('native', 'ocr');
/** 助手卡死时必须有尽头:HUD 的 busy 态会等这个 Promise */
const RECOGNIZE_TIMEOUT_MS = 20_000;

/** OCR 组件没编译。与"这张图识别失败"不同:不该落空索引,装好后还得能补 */
class OcrUnavailable extends Error {}

export interface OcrOptions {
  /** 索引目录(userData/ocr);传函数是为了等 app ready 之后再取路径 */
  dir: () => string;
  /** 识别单张图的实现;默认调原生助手。测试里换成假的 */
  recognize?: (path: string) => Promise<string>;
}

/**
 * OCR 文字索引:sidecar 文件(<dir>/<历史id>.txt)与历史同 id。
 * 识别串行排队(避免同时解码几十张 4K 截图),全在后台,搜索只读缓存。
 */
export class OcrService {
  private readonly dir: () => string;
  private readonly recognizeImpl: (path: string) => Promise<string>;
  private queue: Promise<void> = Promise.resolve();
  private pending = new Set<string>();
  /** 已读过的索引文本(空串也是有效值):搜索每次按键都查,不能每次都读盘 */
  private texts = new Map<string, string>();
  /** 确认没有索引文件的 id,避免反复 open 失败 */
  private unindexed = new Set<string>();
  /** 识别期间被删掉的条目:结果回来时已经没有归宿 */
  private forgotten = new Set<string>();
  private listeners = new Set<(id: string) => void>();

  constructor(options: OcrOptions) {
    this.dir = options.dir;
    this.recognizeImpl = options.recognize ?? ((path) => this.recognizeWithHelper(path));
  }

  private ensureDir(): string {
    const dir = this.dir();
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** 已索引的文字;没索引过返回 null(空字符串 = 索引过但没文字) */
  cachedText(id: string): string | null {
    const hit = this.texts.get(id);
    if (hit !== undefined) return hit;
    if (this.unindexed.has(id)) return null;
    try {
      const text = readFileSync(join(this.dir(), `${id}.txt`), 'utf8');
      this.texts.set(id, text);
      return text;
    } catch {
      this.unindexed.add(id);
      return null;
    }
  }

  /** 排队中(还没写入索引)的条数,给搜索页显示"还在识别"用 */
  pendingCount(): number {
    return this.pending.size;
  }

  /** 订阅"一张图索引完成"(成功或失败都会通知),搜索页据此刷新结果 */
  onIndexed(listener: (id: string) => void): void {
    this.listeners.add(listener);
  }

  /** 后台补索引(幂等) */
  enqueue(id: string, path: string): void {
    if (this.pending.has(id) || this.cachedText(id) !== null || !/^\d+$/.test(id)) return;
    this.pending.add(id);
    this.queue = this.queue
      .then(async () => {
        if (this.forgotten.has(id)) return; // 还没轮到就被删了
        let text: string;
        try {
          text = await this.recognizeImpl(path);
        } catch (err) {
          if (err instanceof OcrUnavailable) {
            if (!warnedUnavailable) {
              warnedUnavailable = true;
              console.error(`[snapmate] OCR 组件不存在(${HELPER}),跳过索引;运行 pnpm build:native`);
            }
            return; // 不落空索引:组件装好后,下次启动还会补
          }
          console.error(`[snapmate] OCR 索引失败 (${path}):`, err);
          // 这张图识别不了也落空索引,否则每次启动都重试同一张坏图
          text = '';
        }
        // 识别期间被删了:丢弃结果,别留下没有主人的索引文件
        if (this.forgotten.has(id)) return;
        writeFileSync(join(this.ensureDir(), `${id}.txt`), text);
        this.texts.set(id, text);
        this.unindexed.delete(id);
      })
      // 队列自身永远保持 resolved:一张图出错不能让后面的全部卡死
      .catch((err) => console.error('[snapmate] OCR 索引写入失败:', err))
      .finally(() => {
        this.pending.delete(id);
        for (const fn of this.listeners) {
          try {
            fn(id);
          } catch (err) {
            console.error('[snapmate] OCR 索引通知失败:', err);
          }
        }
      });
  }

  /** 条目离开历史:索引一并作废(在途的识别结果也会被丢弃) */
  forget(id: string): void {
    this.forgotten.add(id);
    this.texts.delete(id);
    this.unindexed.add(id);
    rmSync(join(this.dir(), `${id}.txt`), { force: true });
  }

  /** 识别一张图,返回全文(不入索引) */
  recognize(path: string): Promise<string> {
    return this.recognizeImpl(path);
  }

  private recognizeWithHelper(path: string): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!existsSync(HELPER)) {
        reject(new OcrUnavailable('OCR 组件未安装,运行 pnpm build:native 后重试'));
        return;
      }
      const child = spawn(HELPER, [path], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error(`OCR 超时(${RECOGNIZE_TIMEOUT_MS / 1000}s)`));
      }, RECOGNIZE_TIMEOUT_MS);
      child.stdout?.on('data', (chunk: Buffer) => {
        out += chunk.toString();
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        err += chunk.toString();
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (code !== 0) return reject(new Error(err.trim() || `ocr 退出(code ${code})`));
        try {
          const parsed = JSON.parse(out) as { lines: string[] };
          resolve(parsed.lines.join('\n'));
        } catch (parseErr) {
          reject(parseErr);
        }
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err instanceof Error && 'code' in err && err.code === 'ENOENT' ? new OcrUnavailable(String(err)) : err);
      });
    });
  }
}

let warnedUnavailable = false;
