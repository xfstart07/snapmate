import './style.css';
import {
  EditorStore,
  createDoc,
  newId,
  normalizeRect,
  outputSize,
  renderDoc,
  type Rect,
  type Shape,
  type ShapeKind,
} from '@snapmate/annotator';
import type { SnapmateBridge } from '@snapmate/shared';
import { iconSvg } from './icons';

declare global {
  interface Window {
    // 详细形状见 env.d.ts;此处仅为 main.ts 内的便捷引用
    snapmate: SnapmateBridge;
  }
}

type Tool =
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'pencil'
  | 'highlighter'
  | 'text'
  | 'counter'
  | 'blur'
  | 'pixelate'
  | 'spotlight'
  | 'crop';

const TOOLS: Array<{ id: Tool; icon: string; tip: string; key: string }> = [
  { id: 'arrow', icon: 'arrow', tip: '箭头', key: 'A' },
  { id: 'rect', icon: 'rect', tip: '矩形', key: 'R' },
  { id: 'ellipse', icon: 'ellipse', tip: '椭圆', key: 'O' },
  { id: 'line', icon: 'line', tip: '直线', key: 'L' },
  { id: 'pencil', icon: 'pencil', tip: '铅笔', key: 'P' },
  { id: 'highlighter', icon: 'highlighter', tip: '荧光笔', key: 'H' },
  { id: 'text', icon: 'text', tip: '文字', key: 'T' },
  { id: 'counter', icon: 'counter', tip: '计数器', key: 'C' },
  { id: 'blur', icon: 'blur', tip: '模糊', key: 'B' },
  { id: 'pixelate', icon: 'pixelate', tip: '像素化', key: 'I' },
  { id: 'spotlight', icon: 'spotlight', tip: '聚光灯', key: 'S' },
];

const PALETTE = [
  '#ff453a',
  '#ff9f0a',
  '#ffd60a',
  '#32d74b',
  '#64d2ff',
  '#bf5af2',
  '#ffffff',
];

const $ = <T extends HTMLElement>(sel: string): T =>
  document.querySelector<T>(sel)!;

const el = {
  empty: $('#empty'),
  stage: $('#stage'),
  wrap: $('#canvasWrap'),
  canvas: $<HTMLCanvasElement>('#canvas'),
  textEntry: $<HTMLInputElement>('#textEntry'),
  toolbar: $('#toolbar'),
  toolOptions: $('#toolOptions'),
  bgPanel: $('#bgPanel'),
  actions: $('#actions'),
  cropBar: $('#cropBar'),
  toast: $('#toast'),
};

/* ---------- 状态 ---------- */
let store: EditorStore | null = null;
let images = new Map<string, HTMLImageElement>();
let tool: Tool = 'arrow';
let colorIdx = 0;
let widthIdx = 1;
let counter = 1;
let draft: Shape | null = null;
let cropDraft: Rect | null = null;
let fontSize = 32;
let widths = [2, 4, 8];
let renderQueued = false;

const snap = window.snapmate;
const isTest = snap.testMode === true;

function color(): string {
  return PALETTE[colorIdx];
}
function strokeWidth(): number {
  return widths[widthIdx];
}

/* ---------- 渲染 ---------- */
function resolveImage(key: string): unknown {
  return images.get(key);
}

function requestRender(): void {
  if (renderQueued || !store) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
}

function render(): void {
  if (!store) return;
  const doc = store.doc;
  const out = outputSize(doc);
  if (el.canvas.width !== out.width || el.canvas.height !== out.height) {
    el.canvas.width = out.width;
    el.canvas.height = out.height;
  }
  const ctx = el.canvas.getContext('2d');
  if (!ctx) return;
  renderDoc(ctx, doc, resolveImage, { draft });

  // 裁剪草稿:选区外压暗 + 蓝框
  if (cropDraft && tool === 'crop') {
    const w = el.canvas.width;
    const h = el.canvas.height;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(0, 0, w, cropDraft.y);
    ctx.fillRect(0, cropDraft.y + cropDraft.height, w, h - cropDraft.y - cropDraft.height);
    ctx.fillRect(0, cropDraft.y, cropDraft.x, cropDraft.height);
    ctx.fillRect(cropDraft.x + cropDraft.width, cropDraft.y, w - cropDraft.x - cropDraft.width, cropDraft.height);
    ctx.strokeStyle = '#4d9fff';
    ctx.lineWidth = Math.max(1, w / 800);
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(cropDraft.x, cropDraft.y, cropDraft.width, cropDraft.height);
    ctx.restore();
  }
  updateUiState();
}

/* ---------- UI 构建 ---------- */
function buildToolbar(): void {
  el.toolbar.innerHTML = '';
  for (const t of TOOLS) {
    el.toolbar.appendChild(toolButton(t.id, t.icon, `${t.tip} ${t.key}`));
  }
  el.toolbar.appendChild(sep());
  el.toolbar.appendChild(actionButton('undo', '撤销 ⌘Z', () => undo(), 'tb-undo'));
  el.toolbar.appendChild(actionButton('redo', '重做 ⇧⌘Z', () => redo(), 'tb-redo'));
  el.toolbar.appendChild(sep());
  el.toolbar.appendChild(toolButton('crop', 'crop', '裁剪 X'));
  const bgBtn = actionButton('backdrop', '背景', () => toggleBgPanel(), 'tb-bg');
  el.toolbar.appendChild(bgBtn);

  buildToolOptions();
  buildBgPanel();
  el.actions.innerHTML = '';
  el.actions.appendChild(
    actButton('copy', '复制 PNG', () => void doCopy(), 'act-copy'),
  );
  const save = actButton('save', '保存', () => void doSave(), 'act-save');
  save.classList.add('primary');
  el.actions.appendChild(save);
}

function toolButton(id: Tool, icon: string, tip: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'tb';
  b.id = `tb-${id}`;
  b.dataset.tool = id;
  b.dataset.tip = tip;
  b.innerHTML = iconSvg(icon);
  b.addEventListener('click', () => setTool(id));
  return b;
}

function actionButton(
  icon: string,
  tip: string,
  onClick: () => void,
  id?: string,
): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'tb';
  if (id) b.id = id;
  b.dataset.tip = tip;
  b.innerHTML = iconSvg(icon);
  b.addEventListener('click', onClick);
  return b;
}

function actButton(
  icon: string,
  label: string,
  onClick: () => void,
  id?: string,
): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'act';
  if (id) b.id = id;
  b.innerHTML = `${iconSvg(icon)}<span>${label}</span>`;
  b.addEventListener('click', () => void onClick());
  return b;
}

function sep(): HTMLDivElement {
  const d = document.createElement('div');
  d.className = 'tb-sep';
  return d;
}

function buildToolOptions(): void {
  el.toolOptions.innerHTML = '';
  const swatches = document.createElement('div');
  swatches.className = 'swatches';
  PALETTE.forEach((c, i) => {
    const s = document.createElement('button');
    s.className = 'swatch';
    s.id = `sw-${i}`;
    s.style.background = c;
    s.dataset.tip = c;
    s.addEventListener('click', () => {
      colorIdx = i;
      requestRender();
    });
    swatches.appendChild(s);
  });
  el.toolOptions.appendChild(swatches);

  const widthsRow = document.createElement('div');
  widthsRow.className = 'widths';
  widths.forEach((w, i) => {
    const b = document.createElement('button');
    b.className = 'width-opt';
    b.id = `wd-${i}`;
    const bar = document.createElement('i');
    bar.style.height = `${2 + i * 3}px`;
    bar.style.width = `${12 + i * 3}px`;
    b.appendChild(bar);
    b.dataset.tip = `${w}px`;
    b.addEventListener('click', () => {
      widthIdx = i;
      requestRender();
    });
    widthsRow.appendChild(b);
  });
  el.toolOptions.appendChild(widthsRow);
}

function updateUiState(): void {
  for (const b of el.toolbar.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
    b.classList.toggle('active', b.dataset.tool === tool);
  }
  for (const b of el.toolOptions.querySelectorAll<HTMLButtonElement>('.swatch')) {
    b.classList.toggle('active', b.id === `sw-${colorIdx}`);
  }
  for (const b of el.toolOptions.querySelectorAll<HTMLButtonElement>('.width-opt')) {
    b.classList.toggle('active', b.id === `wd-${widthIdx}`);
  }
  const undoB = $<HTMLButtonElement>('#tb-undo');
  const redoB = $<HTMLButtonElement>('#tb-redo');
  if (store) {
    undoB.disabled = !store.canUndo();
    redoB.disabled = !store.canRedo();
  }
  el.canvas.dataset.tool = tool;
  el.toolOptions.hidden = tool === 'crop' || !store;
  const activeBg = activeBgId();
  for (const chip of el.bgPanel.querySelectorAll<HTMLButtonElement>('.bg-chip')) {
    chip.classList.toggle('active', chip.id === `bg-${activeBg}`);
  }
}

/* ---------- 背景衬底 ---------- */
const BG_PRESETS: Array<{ id: string; label: string; colors: [string, string] | null }> = [
  { id: 'none', label: '无背景', colors: null },
  { id: 'white', label: '纯白', colors: ['#f5f5f7', '#f5f5f7'] },
  { id: 'dark', label: '暗色', colors: ['#1d1d24', '#1d1d24'] },
  { id: 'aurora', label: '极光', colors: ['#4d9fff', '#bf5af2'] },
  { id: 'sunset', label: '日落', colors: ['#ff9f0a', '#ff453a'] },
];

let bgOpen = false;

function toggleBgPanel(): void {
  bgOpen = !bgOpen;
  el.bgPanel.hidden = !bgOpen;
}

function buildBgPanel(): void {
  el.bgPanel.innerHTML = '';
  for (const p of BG_PRESETS) {
    const chip = document.createElement('button');
    chip.className = 'bg-chip';
    chip.id = `bg-${p.id}`;
    chip.dataset.tip = p.label;
    chip.style.background = p.colors
      ? p.colors[0] === p.colors[1]
        ? p.colors[0]
        : `linear-gradient(135deg, ${p.colors[0]}, ${p.colors[1]})`
      : 'transparent';
    chip.addEventListener('click', () => {
      if (!store) return;
      const doc = store.doc;
      const pad = Math.round(doc.size.width / 24);
      const radius = Math.max(8, Math.round(doc.size.width / 80));
      store.commit({
        type: 'setBackground',
        background: p.colors
          ? { colors: p.colors, padding: pad, radius, shadow: true }
          : null,
      });
      requestRender();
    });
    el.bgPanel.appendChild(chip);
  }
}

function activeBgId(): string | null {
  const bg = store?.doc.background;
  if (!bg?.colors) return null;
  const preset = BG_PRESETS.find(
    (p) => p.colors && p.colors[0] === bg.colors![0] && p.colors[1] === bg.colors![1],
  );
  return preset?.id ?? null;
}

/* ---------- 载入截图 ---------- */
function loadImage(path: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`底图加载失败: ${path}`));
    img.src = encodeURI(`file://${path}`);
  });
}

async function loadIntoEditor(path: string): Promise<void> {
  let img: HTMLImageElement;
  try {
    img = await loadImage(path);
  } catch (err) {
    console.error(err);
    return;
  }
  const size = { width: img.naturalWidth, height: img.naturalHeight };
  const doc = createDoc(path, size);
  images = new Map([[path, img]]);
  store = new EditorStore(doc);
  counter = 1;
  draft = null;
  cropDraft = null;

  // 标注尺寸随图像分辨率自适应(4K 图上 3px 的线看不见)
  const base = Math.max(2, Math.round(size.width / 960));
  widths = [base, base * 2, base * 4];
  fontSize = Math.round(size.width / 30);
  widthIdx = Math.min(1, widths.length - 1);

  el.empty.hidden = true;
  el.stage.hidden = false;
  el.toolbar.hidden = false;
  el.actions.hidden = false;
  buildToolOptions();
  render();
}

/* ---------- 指针 → 图像坐标 ---------- */
function imagePos(e: PointerEvent | MouseEvent): { x: number; y: number } {
  const rect = el.canvas.getBoundingClientRect();
  const fx = el.canvas.width / rect.width;
  const fy = el.canvas.height / rect.height;
  const crop = store?.doc.crop;
  return {
    x: (e.clientX - rect.left) * fx + (crop?.x ?? 0),
    y: (e.clientY - rect.top) * fy + (crop?.y ?? 0),
  };
}

function cssFromImage(x: number, y: number): { left: number; top: number } {
  const rect = el.canvas.getBoundingClientRect();
  const fx = rect.width / el.canvas.width;
  const fy = rect.height / el.canvas.height;
  const crop = store?.doc.crop;
  return {
    left: (x - (crop?.x ?? 0)) * fx,
    top: (y - (crop?.y ?? 0)) * fy,
  };
}

function beginDraft(pos: { x: number; y: number }): void {
  const shape: Shape = {
    id: newId('s'),
    kind: tool as ShapeKind,
    points: [pos, pos],
    color: color(),
    strokeWidth: strokeWidth(),
    fontSize,
  };
  if (tool === 'pencil' || tool === 'highlighter') shape.points = [pos];
  draft = shape;
}

function moveDraft(pos: { x: number; y: number }): void {
  if (!draft) return;
  if (draft.kind === 'pencil' || draft.kind === 'highlighter') {
    draft.points.push(pos);
  } else {
    draft.points[1] = pos;
  }
}

function finishDraft(): void {
  if (!draft || !store) return;
  const d = draft;
  draft = null;
  if (d.kind === 'pencil' || d.kind === 'highlighter') {
    if (d.points.length < 2) {
      requestRender();
      return;
    }
  } else if (d.points.length === 2) {
    const [a, b] = d.points;
    if (Math.abs(a.x - b.x) < 3 && Math.abs(a.y - b.y) < 3) {
      requestRender();
      return; // 纯点击不产生形状
    }
  }
  store.commit({ type: 'addShape', shape: d });
  requestRender();
}

/* ---------- 指针事件 ---------- */
let dragging = false;

// 阻止 mousedown 默认行为抢走焦点(否则文字输入框会被瞬间 blur)
el.canvas.addEventListener('mousedown', (e) => e.preventDefault());

el.canvas.addEventListener('pointerdown', (e) => {
  if (!store || e.button !== 0) return;
  const pos = imagePos(e);
  el.canvas.setPointerCapture(e.pointerId);
  dragging = true;
  if (tool === 'crop') {
    cropDraft = { x: pos.x, y: pos.y, width: 0, height: 0 };
  } else if (tool === 'counter') {
    store.commit({
      type: 'addShape',
      shape: {
        id: newId('s'),
        kind: 'counter',
        points: [pos],
        color: color(),
        fontSize,
        counterValue: counter,
      },
    });
    counter += 1;
    requestRender();
  } else if (tool === 'text') {
    openTextEntry(pos);
  } else {
    beginDraft(pos);
  }
  requestRender();
});

el.canvas.addEventListener('pointermove', (e) => {
  if (!dragging || !store) return;
  const pos = imagePos(e);
  if (tool === 'crop' && cropDraft) {
    const anchor = { x: cropDraft.x, y: cropDraft.y };
    cropDraft = normalizeRect(anchor, pos);
  } else {
    moveDraft(pos);
  }
  requestRender();
});

el.canvas.addEventListener('pointerup', (e) => {
  if (!dragging) return;
  dragging = false;
  const pos = imagePos(e);
  if (tool === 'crop' && cropDraft) {
    cropDraft = normalizeRect({ x: cropDraft.x, y: cropDraft.y }, pos);
    if (cropDraft.width < 8 || cropDraft.height < 8) {
      cropDraft = null;
    } else {
      showCropBar();
    }
    requestRender();
    return;
  }
  finishDraft();
});

/* ---------- 文字输入 ---------- */
function openTextEntry(pos: { x: number; y: number }): void {
  const { left, top } = cssFromImage(pos.x, pos.y);
  const cssSize = fontSize * (el.canvas.getBoundingClientRect().width / el.canvas.width);
  el.textEntry.style.left = `${left}px`;
  el.textEntry.style.top = `${top}px`;
  el.textEntry.style.fontSize = `${Math.max(12, cssSize)}px`;
  el.textEntry.hidden = false;
  el.textEntry.dataset.at = `${pos.x},${pos.y}`;
  el.textEntry.value = '';
  el.textEntry.focus();
}

el.textEntry.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    const text = el.textEntry.value.trim();
    const at = el.textEntry.dataset.at ?? '';
    const [x, y] = at.split(',').map(Number);
    closeTextEntry();
    if (text && store) {
      store.commit({
        type: 'addShape',
        shape: {
          id: newId('s'),
          kind: 'text',
          points: [{ x, y }],
          text,
          color: color(),
          fontSize,
        },
      });
      requestRender();
    }
  } else if (e.key === 'Escape') {
    closeTextEntry();
  }
});

function closeTextEntry(): void {
  el.textEntry.hidden = true;
  el.textEntry.value = '';
  el.canvas.focus();
}

/* ---------- 裁剪 ---------- */
function showCropBar(): void {
  const rect = el.canvas.getBoundingClientRect();
  const f = rect.width / el.canvas.width;
  const crop = store?.doc.crop;
  const left = (cropDraft!.x - (crop?.x ?? 0)) * f;
  const top = (cropDraft!.y + cropDraft!.height - (crop?.y ?? 0)) * f;
  el.cropBar.innerHTML = '';
  const apply = actButton('check', '应用裁剪 ⏎', () => applyCrop(), 'crop-apply');
  apply.classList.add('primary');
  const cancel = actButton('close', '取消 Esc', () => cancelCrop(), 'crop-cancel');
  el.cropBar.appendChild(apply);
  el.cropBar.appendChild(cancel);
  el.cropBar.style.left = `${Math.min(left, window.innerWidth - 180)}px`;
  el.cropBar.style.top = `${Math.min(top + 8, window.innerHeight - 44)}px`;
  el.cropBar.hidden = false;
}

function hideCropBar(): void {
  el.cropBar.hidden = true;
}

function applyCrop(): void {
  if (!store || !cropDraft) return;
  store.commit({ type: 'setCrop', rect: cropDraft });
  cropDraft = null;
  hideCropBar();
  requestRender();
}

function cancelCrop(): void {
  cropDraft = null;
  hideCropBar();
  requestRender();
}

/* ---------- 撤销重做 / 导出 ---------- */
function undo(): void {
  store?.undo();
  requestRender();
}
function redo(): void {
  store?.redo();
  requestRender();
}

async function renderBytes(): Promise<Uint8Array> {
  if (!store) throw new Error('没有可导出的截图');
  const doc = store.doc;
  const out = outputSize(doc);
  const c = document.createElement('canvas');
  c.width = Math.round(out.width);
  c.height = Math.round(out.height);
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('画布不可用');
  renderDoc(ctx, doc, resolveImage);
  const blob = await new Promise<Blob | null>((resolve) =>
    c.toBlob(resolve, 'image/png'),
  );
  if (!blob) throw new Error('导出编码失败');
  return new Uint8Array(await blob.arrayBuffer());
}

async function doCopy(): Promise<void> {
  try {
    await snap.exportCopy(await renderBytes());
    toast('已复制 PNG');
  } catch (err) {
    toast(`复制失败:${String(err)}`);
  }
}

async function doSave(): Promise<{ path: string }> {
  const r = await snap.exportSave(await renderBytes());
  toast(`已保存 ${r.path.split('/').pop()}`);
  return r;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(msg: string): void {
  el.toast.textContent = msg;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), 1600);
}

/* ---------- 工具切换 / 快捷键 ---------- */
function setTool(next: Tool): void {
  tool = next;
  if (tool !== 'crop') cancelCrop();
  closeTextEntry();
  bgOpen = false;
  el.bgPanel.hidden = true;
  requestRender();
}

const TOOL_KEYS: Record<string, Tool> = {
  a: 'arrow',
  r: 'rect',
  o: 'ellipse',
  l: 'line',
  p: 'pencil',
  h: 'highlighter',
  t: 'text',
  c: 'counter',
  b: 'blur',
  i: 'pixelate',
  s: 'spotlight',
  x: 'crop',
};

document.addEventListener('keydown', (e) => {
  if (!store || !el.textEntry.hidden) return;
  const meta = e.metaKey || e.ctrlKey;
  if (meta && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
    return;
  }
  if (meta && e.key.toLowerCase() === 's') {
    e.preventDefault();
    void doSave();
    return;
  }
  if (e.key === 'Enter' && cropDraft) {
    e.preventDefault();
    applyCrop();
    return;
  }
  if (e.key === 'Escape') {
    if (cropDraft) cancelCrop();
    else draft = null;
    requestRender();
    return;
  }
  const t = TOOL_KEYS[e.key.toLowerCase()];
  if (t && !meta) setTool(t);
});

/* ---------- 入口 ---------- */
buildToolbar();
snap.onImage((path) => void loadIntoEditor(path));

if (isTest) {
  window.__snapmateEditor = {
    doc: () => store?.doc ?? null,
    tool: () => tool,
    save: () => doSave(),
    copy: async () => {
      await doCopy();
    },
  };
}
