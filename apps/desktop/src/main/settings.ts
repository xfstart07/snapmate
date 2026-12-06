import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Settings } from '@snapmate/shared';

/**
 * 设置字段校验表:新增一个设置项 = 这里加一行 + packages/shared 的 Settings 加字段。
 * 磁盘文件与 renderer 的 patch 都按不可信数据走这套校验,非法/缺失一律回落默认,绝不抛。
 *
 * | 键            | 合法                          | 非法时                        |
 * |---------------|-------------------------------|-------------------------------|
 * | afterCapture  | 'hud' / 'editor'              | 回落 DEFAULT_SETTINGS.afterCapture |
 * | historyDays   | 整数且 ≥ 0(0 = 永久)          | 回落 DEFAULT_SETTINGS.historyDays |
 * | record*       | boolean                       | 回落 DEFAULT_SETTINGS.record* |
 * | exportFormat  | 'png' / 'jpeg'                | 回落 DEFAULT_SETTINGS.exportFormat |
 * | exportQuality | 整数 60–100                   | 回落 DEFAULT_SETTINGS.exportQuality |
 * | hotkey*       | Electron accelerator 字符串    | 回落 DEFAULT_SETTINGS.hotkey* |
 * | onboardingDone| boolean                       | 回落 DEFAULT_SETTINGS.onboardingDone |
 * | 未知键         | —                             | 直接丢弃                      |
 */
const FIELDS: { [K in keyof Settings]: { parse(raw: unknown): Settings[K] | undefined } } = {
  afterCapture: {
    parse(raw) {
      return raw === 'hud' || raw === 'editor' ? raw : undefined;
    },
  },
  historyDays: {
    parse(raw) {
      return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : undefined;
    },
  },
  recordMic: { parse: parseBoolean },
  recordCamera: { parse: parseBoolean },
  recordClicks: { parse: parseBoolean },
  recordKeys: { parse: parseBoolean },
  exportFormat: {
    parse(raw) {
      return raw === 'png' || raw === 'jpeg' ? raw : undefined;
    },
  },
  exportQuality: {
    parse(raw) {
      return typeof raw === 'number' && Number.isInteger(raw) && raw >= 60 && raw <= 100
        ? raw
        : undefined;
    },
  },
  hotkeyRegion: { parse: parseAccelerator },
  hotkeyWindow: { parse: parseAccelerator },
  hotkeyScroll: { parse: parseAccelerator },
  hotkeyRecording: { parse: parseAccelerator },
  hotkeyHistory: { parse: parseAccelerator },
  onboardingDone: { parse: parseBoolean },
};

function parseBoolean(raw: unknown): boolean | undefined {
  return typeof raw === 'boolean' ? raw : undefined;
}

/**
 * 全局快捷键只收 Electron accelerator 的安全子集:至少一个修饰键 + 一个已知按键。
 * 不追求覆盖全部语法——存进去的每个值都要能被 globalShortcut 正常注册。
 */
const ACCEL_MODIFIERS = new Set(['Command', 'Control', 'CommandOrControl', 'Alt', 'Option', 'Shift', 'Super']);
const ACCEL_KEY =
  /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Escape|Return|Tab|Backspace|Delete|Up|Down|Left|Right|Home|End|PageUp|PageDown|Plus|Minus|\[|\]|;|'|,|\.|\/|`|-|=|\\)$/;

function parseAccelerator(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 64) return undefined;
  const parts = raw.split('+');
  if (parts.length < 2 || parts.length > 5) return undefined;
  const key = parts.at(-1)!;
  if (!ACCEL_KEY.test(key)) return undefined;
  const mods = parts.slice(0, -1);
  if (!mods.every((mod) => ACCEL_MODIFIERS.has(mod))) return undefined;
  // 只有 Shift 的组合会跟正常打字抢键,不作为全局快捷键
  if (!mods.some((mod) => mod !== 'Shift')) return undefined;
  return [...new Set(mods), key].join('+');
}

export const DEFAULT_SETTINGS: Settings = {
  afterCapture: 'hud',
  historyDays: 30,
  recordMic: false,
  recordCamera: false,
  recordClicks: false,
  recordKeys: false,
  exportFormat: 'png',
  exportQuality: 90,
  hotkeyRegion: 'CommandOrControl+Shift+A',
  hotkeyWindow: 'CommandOrControl+Shift+W',
  hotkeyScroll: 'CommandOrControl+Shift+S',
  hotkeyRecording: 'CommandOrControl+Shift+5',
  hotkeyHistory: 'Command+Control+H',
  onboardingDone: false,
};

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}

/** 只挑出表里存在且合法的字段;缺失的字段留给调用方决定用默认值还是当前值 */
function pick(source: Record<string, unknown>): Partial<Settings> {
  const picked: Partial<Settings> = {};
  for (const key of Object.keys(FIELDS) as Array<keyof Settings>) {
    const value = FIELDS[key].parse(source[key]);
    if (value !== undefined) Object.assign(picked, { [key]: value });
  }
  return picked;
}

/** 完整设置:合法字段透传,其余全部回落默认 */
export function sanitizeSettings(raw: unknown): Settings {
  return { ...DEFAULT_SETTINGS, ...pick(isRecord(raw) ? raw : {}) };
}

function load(file: string, log: (message: string) => void): Settings {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      log(`读取设置失败,使用默认值: ${err instanceof Error ? err.message : String(err)}`);
    }
    return { ...DEFAULT_SETTINGS };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) log('settings.json 结构不对,使用默认值');
    return sanitizeSettings(parsed);
  } catch {
    // 不重写文件:用户手改坏了还能自己修回来,下一次 update 才会覆盖
    log('settings.json 解析失败,使用默认值');
    return { ...DEFAULT_SETTINGS };
  }
}

/**
 * 设置的唯一 owner:内存里的当前值 + userData/settings.json。
 * 构造时读一次盘;update 写盘成功后才提交内存并通知监听者。
 */
export class SettingsStore {
  private readonly file: string;
  private readonly log: (message: string) => void;
  private current: Settings;
  private readonly listeners = new Set<(settings: Settings) => void>();

  constructor(options: { file: string; log?: (message: string) => void }) {
    this.file = options.file;
    this.log = options.log ?? (() => {});
    this.current = load(this.file, this.log);
  }

  /** 只读快照:调用方改了返回值也不会影响 store */
  get(): Settings {
    return { ...this.current };
  }

  /** 只合并合法且传了的字段;写盘失败会抛,页面据此把失败显式展示出来 */
  update(patch: unknown): Settings {
    const next: Settings = { ...this.current, ...pick(isRecord(patch) ? patch : {}) };
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(next, null, 2));
    renameSync(tmp, this.file); // tmp + rename:崩溃时不会留下半截 JSON
    this.current = next;
    for (const listener of this.listeners) listener({ ...next });
    return { ...next };
  }

  /** 订阅变更;返回取消订阅 */
  onChange(listener: (settings: Settings) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
