import { locateFolded, SOURCE_LABEL } from '@snapmate/shared';
import type { CaptureSource, HistoryEntry, HistoryHit, SnapmateBridge } from '@snapmate/shared';
import { iconButton, iconSvg, type IconName } from '../../shared/icons';

declare global {
  interface Window {
    snapmate: SnapmateBridge;
  }
}

type Filter = 'all' | CaptureSource;

const snap = window.snapmate;
const search = document.querySelector<HTMLInputElement>('#search')!;
const grid = document.querySelector<HTMLDivElement>('#grid')!;
const empty = document.querySelector<HTMLDivElement>('#empty')!;
const filters = document.querySelector<HTMLDivElement>('#filters')!;
const stat = document.querySelector<HTMLSpanElement>('#stat')!;
const selBar = document.querySelector<HTMLDivElement>('#selBar')!;
const toastEl = document.querySelector<HTMLDivElement>('#toast')!;
const searchClear = document.querySelector<HTMLButtonElement>('#search-clear')!;
const dropZone = document.querySelector<HTMLDivElement>('#dropZone')!;
const clearAll = document.querySelector<HTMLButtonElement>('#clearAll')!;
const importBtn = document.querySelector<HTMLButtonElement>('#importBtn')!;

const ORDER: CaptureSource[] = ['region', 'window', 'scroll', 'fullscreen', 'merge', 'import'];

let entries: HistoryEntry[] = []; // 当前视图(搜索后的结果)
let filter: Filter = 'all';
let focusId: string | null = null;
let pendingOcr = 0; // 还在后台识别文字、暂时搜不到的条数
let renderedSig = ''; // 上次画网格时的内容签名:没变就不重画(保住焦点和滚动位置)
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
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 日期分组标题:今天/昨天用相对词,今年内省掉年份 */
function dayLabel(ts: number): string {
  const day = new Date(ts);
  day.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((today.getTime() - day.getTime()) / 86400000);
  if (diff === 0) return '今天';
  if (diff === 1) return '昨天';
  const md = `${day.getMonth() + 1}月${day.getDate()}日`;
  return day.getFullYear() === today.getFullYear() ? md : `${day.getFullYear()}年${md}`;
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
  for (const card of grid.querySelectorAll<HTMLElement>('.card')) {
    const on = selected.has(card.id.slice(5));
    card.classList.toggle('selected', on);
    card.setAttribute('aria-checked', String(on));
  }
  renderSelBar();
}

/* ---------- 渲染 ---------- */
let refreshSeq = 0;
/** 重新取数:有检索词走文字搜索,否则取全部;顺带带上"还有几张在识别" */
async function refresh(): Promise<void> {
  const q = query();
  const seq = ++refreshSeq;
  const [found, pending] = await Promise.all([
    q ? snap.historySearch(q) : snap.historyList(),
    snap.ocrPending(),
  ]);
  // 输入比检索快,或后台索引事件插队:只认最后一次发起的结果
  if (seq !== refreshSeq) return;
  entries = found;
  pendingOcr = pending;
  for (const id of [...selected.keys()]) {
    if (!entries.some((e) => e.id === id)) selected.delete(id);
  }
  render();
}

function query(): string {
  return search.value.trim();
}

const tokensOf = (q: string): string[] => q.trim().split(/\s+/).filter(Boolean);

function render(): void {
  const list = visible();
  const q = query();
  renderFilters();
  // 后台每识别完一张都会刷新一次:内容没变就只更新状态文字,网格原样留着
  const sig = `${filter}|${list.map((e) => `${e.id}:${hitOf(e)}`).join('|')}`;
  if (sig !== renderedSig) {
    renderedSig = sig;
    grid.innerHTML = '';
    // 按天分组:同一天的截图放进同一段,日期标题随滚动吸顶
    let lastDay = '';
    let bucket: HTMLElement | null = null;
    for (const entry of list) {
      const label = dayLabel(entry.createdAt);
      if (label !== lastDay || !bucket) {
        const section = node('section', 'day');
        section.append(node('div', 'dayHead', label));
        bucket = node('div', 'cards');
        section.append(bucket);
        grid.append(section);
        lastDay = label;
      }
      bucket.append(card(entry));
    }
    if (focusId && !list.some((e) => e.id === focusId)) focusId = null;
  }

  empty.hidden = list.length > 0;
  const lead = empty.querySelector<HTMLElement>('.lead')!;
  const keys = empty.querySelector<HTMLElement>('.keys')!;
  keys.hidden = q.length > 0 || entries.length > 0;
  const scope = filter === 'all' ? '截图' : `${labelOf(filter)}截图`;
  if (q) {
    lead.textContent =
      pendingOcr > 0 ? `暂时没有含「${q}」的${scope},${pendingOcr} 张还在识别` : `没有含「${q}」的${scope}`;
  } else if (entries.length === 0) {
    lead.textContent = '还没有截图';
  } else {
    lead.textContent = `没有${scope}`;
  }
  renderStat(q);
  renderClearAll();
  renderSelBar();
}

/* 清空历史是破坏性操作:第一次点只是变成红色的"确认",4 秒内再点才真的清 */
let confirmTimer: ReturnType<typeof setTimeout> | undefined;
function renderClearAll(): void {
  clearAll.hidden = entries.length === 0;
  if (clearAll.classList.contains('confirm')) return;
  clearAll.innerHTML = `${iconSvg('trash')}<span>清空历史</span>`;
}

clearAll.addEventListener('click', () => {
  if (!clearAll.classList.contains('confirm')) {
    clearAll.classList.add('confirm');
    clearAll.innerHTML = `${iconSvg('trash')}<span>确认清空 ${entries.length} 张?(进废纸篓)</span>`;
    clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => {
      clearAll.classList.remove('confirm');
      renderClearAll();
    }, 4000);
    return;
  }
  clearTimeout(confirmTimer);
  clearAll.classList.remove('confirm');
  void (async () => {
    try {
      const n = await snap.historyClear();
      clearSelection();
      await refresh();
      toast(n > 0 ? `已清空,${n} 张都移进了废纸篓` : '历史已经是空的');
    } catch (err) {
      toast(`清空失败:${err instanceof Error ? err.message : String(err)}`);
    }
  })();
});

importBtn.innerHTML = `${iconSvg('importTo')}<span>导入图片</span>`;
importBtn.addEventListener('click', () => {
  void (async () => {
    try {
      const n = await snap.importImages();
      if (n === 0) return;
      await refresh();
      toast(`已导入 ${n} 张`);
    } catch (err) {
      toast(`导入失败:${err instanceof Error ? err.message : String(err)}`);
    }
  })();
});

/** 保留期只由 main 的设置说了算:这里跟着最新值改文案,不在本地推断 */
let retainDays = 30;

function renderStat(q: string): void {
  const indexing = pendingOcr > 0 ? ` · 正在识别 ${pendingOcr} 张截图里的文字` : '';
  const retain = retainDays === 0 ? '永久保留' : `保留 ${retainDays} 天后自动清理`;
  stat.textContent = q
    ? `找到 ${entries.length} 张含「${q}」${indexing}`
    : `共 ${entries.length} 张 · ${retain}${indexing}`;
}

function hitOf(entry: HistoryEntry): string {
  return (entry as HistoryHit).snippet ?? '';
}

/** 把摘要里命中的词高亮出来,让人一眼看到"为什么搜到这张"(与主进程同一套归一规则) */
function highlight(text: string, tokens: string[]): DocumentFragment {
  const frag = document.createDocumentFragment();
  let at = 0;
  while (at < text.length) {
    // 几个词里取最先出现的那个;同一起点时取更长的
    let best: [number, number] | null = null;
    for (const token of tokens) {
      const found = locateFolded(text, token, at);
      if (found && (!best || found[0] < best[0] || (found[0] === best[0] && found[1] > best[1]))) best = found;
    }
    if (!best) {
      frag.append(text.slice(at));
      break;
    }
    frag.append(text.slice(at, best[0]));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(best[0], best[1]);
    frag.append(mark);
    at = best[1];
  }
  return frag;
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
  // 背景层:同一张图 cover + 模糊压暗,把 contain 留下的黑边变成有层次的衬底
  const backdrop = new Image();
  backdrop.src = fileUrl(entry.thumb || entry.path);
  backdrop.alt = '';
  backdrop.draggable = false;
  backdrop.className = 'backdrop';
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
  thumb.append(backdrop, img, pick, tools);

  el.append(thumb);
  const hit = hitOf(entry);
  if (hit) {
    // 搜到这张时,把图里命中的那一行摆在缩略图下面
    const row = node('div', 'hit');
    row.append(highlight(hit, tokensOf(query())));
    el.append(row);
  }

  const meta = node('div', 'meta');
  meta.append(
    node('span', 'src', SOURCE_LABEL[entry.source]),
    node('span', 'dim', `${entry.width} × ${entry.height}`),
    node('time', '', timeStr(entry.createdAt)),
  );
  el.append(meta);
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
  // 焦点在搜索框里:按键归输入框(⌘A 选中文字,而不是选中全部卡片)
  if (e.target === search) {
    if (e.key === 'Escape' && search.value) {
      search.value = '';
      syncSearchClear();
      void refresh();
    }
    return;
  }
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
      const cards = [...grid.querySelectorAll<HTMLElement>('.card')];
      if (cards.length === 0) break;
      const index = cards.findIndex((c) => c.id === `card-${focusId}`);
      // 列数按当前卡片所在的那一段算;跨天分组后 offsetTop 不在同一坐标系
      const row = cards[index >= 0 ? index : 0]?.closest('.cards');
      const cols = row ? row.children.length : 1;
      const delta =
        e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -cols : cols;
      const next = cards[(Math.max(index, 0) + delta + cards.length) % cards.length];
      next.focus();
      next.scrollIntoView({ block: 'nearest' });
      break;
    }
  }
});

/* ---------- 文字搜索 ---------- */
function syncSearchClear(): void {
  searchClear.hidden = search.value.length === 0;
}

let searchTimer: ReturnType<typeof setTimeout> | undefined;
search.addEventListener('input', () => {
  syncSearchClear();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void refresh(), 200);
});
searchClear.addEventListener('click', () => {
  search.value = '';
  syncSearchClear();
  search.focus();
  void refresh();
});
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    search.focus();
    search.select();
  }
});

// 后台一张图识别完就补刷:检索结果和"还有几张在识别"会自己长出来
let indexTimer: ReturnType<typeof setTimeout> | undefined;
snap.onOcrIndexed(() => {
  clearTimeout(indexTimer);
  indexTimer = setTimeout(() => void refresh(), 200);
});

/* ---------- 拖放导入:整个窗口都是落点 ---------- */
const hasFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes('Files');
let dragDepth = 0;

window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth += 1;
  dropZone.hidden = false;
});
window.addEventListener('dragover', (e) => {
  if (hasFiles(e)) e.preventDefault();
});
// 进出子元素会成对触发 dragenter / dragleave,数到 0 才是真的离开了窗口
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropZone.hidden = true;
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropZone.hidden = true;
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length === 0) return;
  void (async () => {
    let imported = 0;
    let skipped = 0;
    for (const file of files) {
      const p = snap.pathForFile(file);
      if (!p) {
        skipped += 1;
        continue;
      }
      // 复制进历史,不动原文件;文字索引由主进程在入历史时自动排队
      if (await snap.importToHistory(p)) imported += 1;
      else skipped += 1;
    }
    await refresh();
    if (imported > 0) toast(`已导入 ${imported} 张${skipped > 0 ? `,${skipped} 个不是 PNG 已跳过` : ''}`);
    else toast(skipped > 0 ? '只能导入 PNG 图片' : '没有可导入的图片');
  })();
});

/* ---------- 入口 ---------- */
empty.querySelector('.glyph')!.innerHTML = iconSvg('history');
document.querySelector('.searchBox .glyph')!.innerHTML = iconSvg('search');
searchClear.innerHTML = iconSvg('close');
dropZone.querySelector('.glyph')!.innerHTML = iconSvg('importTo');
snap.onImage(() => void refresh());
snap.onSettingsChanged((s) => {
  retainDays = s.historyDays;
  renderStat(query());
});
void snap
  .getSettings()
  .then((s) => {
    retainDays = s.historyDays;
    renderStat(query());
  })
  .catch(() => {
    // 读不到设置就按默认文案显示,历史本身不受影响
  });
void refresh();

if (snap.testMode) {
  (window as unknown as Record<string, unknown>)['__snapmateHistory'] = {
    count: () => entries.length,
    selectedCount: () => selected.size,
    pending: () => pendingOcr,
    stat: () => stat.textContent,
  };
}
