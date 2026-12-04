import { SOURCE_LABEL } from '@snapmate/shared';
import type { CaptureSource, HistoryEntry, SnapmateBridge } from '@snapmate/shared';
import { iconButton, iconSvg, type IconName } from '../../shared/icons';

declare global {
  interface Window {
    snapmate: SnapmateBridge;
  }
}

type Filter = 'all' | CaptureSource;

const snap = window.snapmate;
const grid = document.querySelector<HTMLDivElement>('#grid')!;
const empty = document.querySelector<HTMLDivElement>('#empty')!;
const filters = document.querySelector<HTMLDivElement>('#filters')!;
const stat = document.querySelector<HTMLSpanElement>('#stat')!;
const selBar = document.querySelector<HTMLDivElement>('#selBar')!;
const toastEl = document.querySelector<HTMLDivElement>('#toast')!;

const ORDER: CaptureSource[] = ['region', 'window', 'fullscreen', 'merge', 'import'];

let entries: HistoryEntry[] = []; // 最新的在前
let filter: Filter = 'all';
let focusId: string | null = null;
const selected = new Map<string, HistoryEntry>();

/* ---------- 小工具 ---------- */
function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

const sep = () => node('span', 'tb-sep');
const fileUrl = (path: string) => encodeURI(`file://${path}`);

function visible(): HistoryEntry[] {
  return filter === 'all' ? entries : entries.filter((e) => e.source === filter);
}

function timeStr(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const today = new Date().setHours(0, 0, 0, 0);
  if (ts >= today) return hm;
  if (ts >= today - 24 * 3600 * 1000) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}-${d.getDate()} ${hm}`;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
}

async function runAction(fn: () => Promise<unknown>, done: string): Promise<void> {
  try {
    await fn();
    toast(done);
  } catch (err) {
    toast(`操作失败:${err instanceof Error ? err.message : String(err)}`);
  }
}

/* ---------- 选择 ---------- */
function toggle(entry: HistoryEntry): void {
  if (selected.has(entry.id)) selected.delete(entry.id);
  else selected.set(entry.id, entry);
  focusId = entry.id;
  paintSelection();
}

function clearSelection(): void {
  selected.clear();
  paintSelection();
}

/** 只刷新选中态,不重建网格(保持滚动位置与焦点) */
function paintSelection(): void {
  for (const card of grid.children) {
    const on = selected.has(card.id.slice(5));
    card.classList.toggle('selected', on);
    card.setAttribute('aria-checked', String(on));
  }
  renderSelBar();
}

/* ---------- 渲染 ---------- */
async function refresh(): Promise<void> {
  entries = await snap.historyList();
  for (const id of [...selected.keys()]) {
    if (!entries.some((e) => e.id === id)) selected.delete(id);
  }
  render();
}

function render(): void {
  const list = visible();
  renderFilters();
  grid.innerHTML = '';
  for (const entry of list) grid.appendChild(card(entry));

  empty.hidden = list.length > 0;
  const lead = empty.querySelector<HTMLElement>('.lead')!;
  const keys = empty.querySelector<HTMLElement>('.keys')!;
  if (entries.length === 0) {
    lead.textContent = '还没有截图';
    keys.hidden = false;
  } else {
    lead.textContent = `没有${labelOf(filter)}截图`;
    keys.hidden = true;
  }
  stat.textContent = `共 ${entries.length} 张 · 保留 30 天后自动清理`;
  renderSelBar();
}

function renderFilters(): void {
  filters.innerHTML = '';
  const counts = new Map<string, number>();
  for (const e of entries) counts.set(e.source, (counts.get(e.source) ?? 0) + 1);
  const options: Array<[Filter, string, number]> = [['all', '全部', entries.length]];
  for (const source of ORDER) {
    if ((counts.get(source) ?? 0) > 0) options.push([source, SOURCE_LABEL[source], counts.get(source)!]);
  }
  // 删光某一类之后,这个筛选项保留为空,而不是把用户弹回"全部"
  if (!options.some(([f]) => f === filter)) options.push([filter, labelOf(filter), 0]);

  for (const [f, label, n] of options) {
    const b = node('button', f === filter ? 'active' : '');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(f === filter));
    b.append(document.createTextNode(label), node('span', 'n', String(n)));
    b.addEventListener('click', () => {
      filter = f;
      render();
    });
    filters.appendChild(b);
  }
}

function labelOf(f: Filter): string {
  return f === 'all' ? '全部' : SOURCE_LABEL[f];
}

function toolButton(icon: IconName, label: string, onClick: () => void, danger = false): HTMLButtonElement {
  const b = iconButton(icon, {
    label,
    tip: danger ? `${label}(进废纸篓)` : label,
    className: danger ? 'danger tip-up' : 'tip-up',
  });
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

function card(entry: HistoryEntry): HTMLElement {
  const el = node('div', selected.has(entry.id) ? 'card selected' : 'card');
  el.id = `card-${entry.id}`;
  el.tabIndex = 0;
  el.setAttribute('role', 'checkbox');
  el.setAttribute('aria-checked', String(selected.has(entry.id)));
  el.setAttribute('aria-label', `${SOURCE_LABEL[entry.source]}截图 ${entry.width}×${entry.height}`);
  el.draggable = true; // Quick Access:整张卡片可拖给任意应用
  el.addEventListener('dragstart', (e) => {
    e.preventDefault();
    void snap.dragOut(entry.path);
  });
  el.addEventListener('focus', () => {
    focusId = entry.id;
  });
  const insideTools = (e: Event) => (e.target as HTMLElement).closest('.tools') !== null;
  el.addEventListener('click', (e) => {
    if (!insideTools(e)) toggle(entry);
  });
  el.addEventListener('dblclick', (e) => {
    if (!insideTools(e)) void snap.openInEditor(entry.path);
  });

  const thumb = node('div', 'thumb');
  const img = new Image();
  img.src = fileUrl(entry.thumb || entry.path);
  img.alt = '';
  img.draggable = false;
  const pick = node('span', 'pick');
  pick.innerHTML = iconSvg('check');
  const tools = node('div', 'tools glass');
  tools.append(
    toolButton('pencil', '编辑', () => void snap.openInEditor(entry.path)),
    toolButton('pin', '贴图', () => void snap.pin(entry.path)),
    toolButton('copy', '复制', () => void runAction(() => snap.copyFile(entry.path), '已复制到剪贴板')),
    toolButton('save', '另存为', () => void snap.saveFileAs(entry.path)),
    toolButton('trash', '删除', () => void remove([entry]), true),
  );
  thumb.append(img, pick, tools);

  const meta = node('div', 'meta');
  meta.append(
    node('span', 'src', SOURCE_LABEL[entry.source]),
    node('span', 'dim', `${entry.width} × ${entry.height}`),
    node('time', '', timeStr(entry.createdAt)),
  );
  el.append(thumb, meta);
  return el;
}

function act(
  icon: IconName,
  label: string,
  tip: string,
  onClick: () => void,
  danger = false,
): HTMLButtonElement {
  const b = node('button', `act tip-up${danger ? ' danger' : ''}`);
  b.type = 'button';
  if (tip) b.dataset.tip = tip;
  b.innerHTML = `${iconSvg(icon)}<span>${label}</span>`;
  b.addEventListener('click', () => void onClick());
  return b;
}

function renderSelBar(): void {
  selBar.innerHTML = '';
  const n = selected.size;
  selBar.hidden = n === 0;
  if (n === 0) return;
  selBar.append(node('span', 'n', `已选 ${n} 张`), sep());

  if (n === 1) {
    const [only] = selected.values();
    selBar.append(
      act('copy', '复制', '复制到剪贴板  ⌘C', () =>
        void runAction(() => snap.copyFile(only.path), '已复制到剪贴板'),
      ),
      act('save', '另存为', '保存到指定位置', () => void snap.saveFileAs(only.path)),
      act('pin', '贴图', '钉在屏幕最前', () => void snap.pin(only.path)),
    );
  }
  if (n >= 2) {
    const x = act('mergeX', '横向拼接', '按时间先后,从左到右', () => void merge('x'));
    x.id = 'merge-x';
    const y = act('mergeY', '纵向拼接', '按时间先后,从上到下', () => void merge('y'));
    y.id = 'merge-y';
    selBar.append(x, y);
  }
  selBar.append(sep(), act('trash', '删除', '移进废纸篓  ⌫', () => void remove([...selected.values()]), true));
}

/* ---------- 动作 ---------- */
async function remove(items: HistoryEntry[]): Promise<void> {
  try {
    await Promise.all(items.map((e) => snap.historyDelete(e.id)));
    for (const e of items) selected.delete(e.id);
    await refresh();
    toast(items.length === 1 ? '已移进废纸篓' : `已把 ${items.length} 张移进废纸篓`);
  } catch (err) {
    toast(`删除失败:${err instanceof Error ? err.message : String(err)}`);
  }
}

function loadImage(path: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`加载失败:${path}`));
    img.src = fileUrl(path);
  });
}

/** 多图拼接:横向按最小高度对齐,纵向按最小宽度对齐,接缝 8px */
async function merge(direction: 'x' | 'y'): Promise<void> {
  const items = [...selected.values()].sort((a, b) => a.createdAt - b.createdAt);
  if (items.length < 2) return;
  try {
    const images = await Promise.all(items.map((e) => loadImage(e.path)));
    const gap = 8;
    const along = direction === 'x' ? 'naturalWidth' : 'naturalHeight';
    const across = direction === 'x' ? 'naturalHeight' : 'naturalWidth';
    const target = Math.min(...images.map((i) => i[across]));
    const scaled = images.map((i) => Math.round((i[along] * target) / i[across]));
    const width = direction === 'x' ? scaled.reduce((a, b) => a + b, gap * (images.length - 1)) : target;
    const height = direction === 'x' ? target : scaled.reduce((a, b) => a + b, gap * (images.length - 1));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('画布不可用');
    let offset = 0;
    images.forEach((img, i) => {
      if (direction === 'x') {
        ctx.drawImage(img, offset, 0, scaled[i], target);
      } else {
        ctx.drawImage(img, 0, offset, target, scaled[i]);
      }
      offset += scaled[i] + gap;
    });

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('无法编码 PNG');
    const saved = await snap.exportSave(new Uint8Array(await blob.arrayBuffer()), 'merge');
    clearSelection();
    await refresh();
    toast('已拼接,并加入历史记录');
    await snap.openInEditor(saved.path);
  } catch (err) {
    toast(`拼接失败:${err instanceof Error ? err.message : String(err)}`);
  }
}

/* ---------- 键盘 ---------- */
document.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  const list = visible();
  if (mod && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    for (const entry of list) selected.set(entry.id, entry);
    paintSelection();
    return;
  }
  if (mod && e.key.toLowerCase() === 'c' && selected.size === 1) {
    e.preventDefault();
    const [only] = selected.values();
    void runAction(() => snap.copyFile(only.path), '已复制到剪贴板');
    return;
  }
  if (mod) return;

  switch (e.key) {
    case 'Escape':
      if (selected.size > 0) clearSelection();
      break;
    case 'Backspace':
    case 'Delete':
      if (selected.size > 0) void remove([...selected.values()]);
      break;
    case 'Enter': {
      const target = list.find((x) => x.id === focusId) ?? list[0];
      if (target) void snap.openInEditor(target.path);
      break;
    }
    case ' ': {
      const target = list.find((x) => x.id === focusId);
      if (target) {
        e.preventDefault();
        toggle(target);
      }
      break;
    }
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'ArrowDown': {
      e.preventDefault();
      const cards = [...grid.children] as HTMLElement[];
      if (cards.length === 0) break;
      const index = cards.findIndex((c) => c.id === `card-${focusId}`);
      const cols = index >= 0 ? cards.filter((c) => c.offsetTop === cards[index].offsetTop).length : 1;
      const delta =
        e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -cols : cols;
      const next = cards[(Math.max(index, 0) + delta + cards.length) % cards.length];
      next.focus();
      next.scrollIntoView({ block: 'nearest' });
      break;
    }
  }
});

/* ---------- 入口 ---------- */
empty.querySelector('.glyph')!.innerHTML = iconSvg('history');
snap.onImage(() => void refresh());
void refresh();

if (snap.testMode) {
  (window as unknown as Record<string, unknown>)['__snapmateHistory'] = {
    count: () => entries.length,
    selectedCount: () => selected.size,
  };
}
