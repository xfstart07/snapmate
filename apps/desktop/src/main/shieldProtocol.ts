/**
 * 挡板助手(tools/shield)的协议层:纯函数,不依赖 electron。
 * 助手是另一个进程,它的 stdout 每一行都按边界外数据解析;坏行返回 null,绝不抛出。
 */

export type ShieldMods = 'shift' | 'ctrl' | 'alt' | 'cmd';

export type ShieldEvent =
  | {
      event: 'down' | 'up';
      tag: string;
      x: number;
      y: number;
      button: 'left' | 'right';
      clicks: number;
      mods: ShieldMods[];
    }
  | { event: 'move' | 'drag'; tag: string; x: number; y: number; mods: ShieldMods[] }
  | { event: 'enter' | 'leave'; tag: string }
  | { event: 'context'; tag: string; x: number; y: number }
  /** 挡板里的原生拖拽会话:开始时告诉 main 拖的是哪个文件,结束时带上落点操作 */
  | { event: 'dragStart' | 'dragEnd'; tag: string; path: string; operation?: string };

export type ShieldReply = {
  id: number;
  ok: boolean;
  error?: string;
  trusted?: boolean;
  /** 仅 selftest 应答:挡板自己有没有收到那次点击 */
  down?: boolean;
  up?: boolean;
};

export type ShieldCursor = 'arrow' | 'crosshair';

export interface ShieldPanel {
  tag: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 拖拽区域:全局点坐标;按下后位移超过阈值才开始原生拖拽 */
export interface ShieldDragZone extends ShieldPanel {
  path: string;
}

/**
 * main → 助手的 post 事件。scroll 是 post-only(amount 为行数,正 = 向下翻页,
 * Swift 侧 wheel1 取负):挡板转发路径里没有滚轮,所以不进 toInputSpec。
 */
export type PostedEvent =
  | { type: 'move' | 'down' | 'up' | 'drag'; x: number; y: number }
  | { type: 'scroll'; amount: number };

/** 转发给 webContents.sendInputEvent 的形状(electron 的 MouseInputEvent 子集) */
export interface InputSpec {
  type: 'mouseDown' | 'mouseUp' | 'mouseMove' | 'mouseEnter' | 'mouseLeave' | 'contextMenu';
  x?: number;
  y?: number;
  button?: 'left' | 'right';
  clickCount?: number;
  /** Electron 的修饰键名(control 而不是 ctrl,meta 而不是 cmd) */
  modifiers?: string[];
}

const MODS: readonly ShieldMods[] = ['shift', 'ctrl', 'alt', 'cmd'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseMods(value: unknown): ShieldMods[] | null {
  if (!Array.isArray(value)) return null;
  const mods: ShieldMods[] = [];
  for (const mod of value) {
    if (typeof mod !== 'string' || !MODS.includes(mod as ShieldMods)) return null;
    mods.push(mod as ShieldMods);
  }
  return mods;
}

function parseEvent(frame: Record<string, unknown>): ShieldEvent | null {
  const { event, tag } = frame;
  if (typeof event !== 'string' || typeof tag !== 'string') return null;
  switch (event) {
    case 'down':
    case 'up': {
      const { x, y, button, clicks } = frame;
      const mods = parseMods(frame['mods']);
      if (!isNumber(x) || !isNumber(y) || !isNumber(clicks) || mods === null) return null;
      if (button !== 'left' && button !== 'right') return null;
      return { event, tag, x, y, button, clicks, mods };
    }
    case 'move':
    case 'drag': {
      const { x, y } = frame;
      const mods = parseMods(frame['mods']);
      if (!isNumber(x) || !isNumber(y) || mods === null) return null;
      return { event, tag, x, y, mods };
    }
    case 'enter':
    case 'leave':
      return { event, tag };
    case 'context': {
      const { x, y } = frame;
      if (!isNumber(x) || !isNumber(y)) return null;
      return { event, tag, x, y };
    }
    case 'dragStart':
    case 'dragEnd': {
      const { path, operation } = frame;
      if (typeof path !== 'string') return null;
      if (operation !== undefined && typeof operation !== 'string') return null;
      return operation === undefined
        ? { event, tag, path }
        : { event, tag, path, operation };
    }
    default:
      return null;
  }
}

/** 解析一行;不是合法帧返回 null,不抛异常 */
export function parseShieldFrame(line: string): ShieldEvent | ShieldReply | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  if (typeof raw['event'] === 'string') return parseEvent(raw);
  const { id, ok } = raw;
  if (!isNumber(id) || typeof ok !== 'boolean') return null;
  if ('error' in raw && typeof raw['error'] !== 'string') return null;
  if ('trusted' in raw && typeof raw['trusted'] !== 'boolean') return null;
  if ('down' in raw && typeof raw['down'] !== 'boolean') return null;
  if ('up' in raw && typeof raw['up'] !== 'boolean') return null;
  const reply: ShieldReply = { id, ok };
  if (typeof raw['error'] === 'string') reply.error = raw['error'];
  if (typeof raw['trusted'] === 'boolean') reply.trusted = raw['trusted'];
  if (typeof raw['down'] === 'boolean') reply.down = raw['down'];
  if (typeof raw['up'] === 'boolean') reply.up = raw['up'];
  return reply;
}

const ELECTRON_MODS: Record<ShieldMods, string> = {
  shift: 'shift',
  ctrl: 'control',
  alt: 'alt',
  cmd: 'meta',
};

/** origin 是目标窗口 contentBounds 的左上角;返回 null 表示这个事件不该转发 */
export function toInputSpec(ev: ShieldEvent, origin: { x: number; y: number }): InputSpec | null {
  const local = (x: number, y: number) => ({
    x: Math.round(x - origin.x),
    y: Math.round(y - origin.y),
  });
  const modifiers = (mods: ShieldMods[]) => mods.map((mod) => ELECTRON_MODS[mod]);
  switch (ev.event) {
    case 'down':
      return {
        type: 'mouseDown',
        ...local(ev.x, ev.y),
        button: ev.button,
        clickCount: ev.clicks,
        modifiers: modifiers(ev.mods),
      };
    case 'up':
      return {
        type: 'mouseUp',
        ...local(ev.x, ev.y),
        button: ev.button,
        clickCount: ev.clicks,
        modifiers: modifiers(ev.mods),
      };
    case 'move':
      return { type: 'mouseMove', ...local(ev.x, ev.y), modifiers: modifiers(ev.mods) };
    case 'drag':
      // 让渲染层拿到与真实左键拖动一致的 mousemove:按住左键(buttons=1)
      return {
        type: 'mouseMove',
        ...local(ev.x, ev.y),
        button: 'left',
        modifiers: [...modifiers(ev.mods), 'leftbuttondown'],
      };
    case 'enter':
    case 'leave':
      // 协议里进出事件不带坐标;渲染层不用它,给 0,0 满足 sendInputEvent 的必填坐标
      return { type: ev.event === 'enter' ? 'mouseEnter' : 'mouseLeave', x: 0, y: 0 };
    case 'context':
      // 实测:sendInputEvent 的 contextMenu 不会触发 DOM contextmenu;
      // 右键 mouseUp 才会(Chromium 在右键松开时合成 contextmenu),配套的 down 已在先转发
      return { type: 'mouseUp', ...local(ev.x, ev.y), button: 'right', clickCount: 1 };
    case 'dragStart':
    case 'dragEnd':
      // 原生拖拽会话由助手自己完成,不往页面转发鼠标事件
      return null;
  }
}
