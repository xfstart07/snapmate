import '../shared/kit.css';
import './style.css';
import {
  EditorStore,
  WALLPAPERS,
  createDoc,
  hitTest,
  newId,
  normalizeRect,
  outputSize,
  paintWallpaper,
  parseProject,
  renderDoc,
  serializeProject,
  shapeBounds,
  type BgStyle,
  type Command,
  type Doc,
  type Rect,
  type Shape,
  type ShapeKind,
  type SpotlightBlend,
} from '@snapmate/annotator';
import type { CaptureMode, HistoryEntry, Settings, SnapmateBridge } from '@snapmate/shared';
import { SOURCE_LABEL } from '@snapmate/shared';
import { iconSvg, type IconName } from '../shared/icons';
import {
  BG_LIBRARY_KEY,
  BG_PRESETS,
  MAX_RECENT,
  MAX_SAVED,
  kindOfStyle,
  parseBgLibrary,
  recipeOf,
  sameLook,
  serializeBgLibrary,
  styleOf,
  type BgKind,
  type BgPreset,
  type BgRecipe,
} from './bgPresets';
import {
  DEFAULT_COUNTER_SIZE,
  DEFAULT_MAG_STROKE,
  DEFAULT_MAG_ZOOM,
  DEFAULT_SPOTLIGHT_DIM,
  DEFAULT_TEXT_RADIUS,
  DEFAULT_TEXT_SIZE,
  FONT_CHOICES,
  MAX_EFFECT_STRENGTH,
  MAX_FONT_SIZE,
  MAX_MAG_STROKE,
  MAX_MAG_ZOOM,
  MAX_SPOTLIGHT_DIM,
  MAX_SPOTLIGHT_FEATHER,
  MAX_SPOTLIGHT_STROKE,
  MAX_TEXT_RADIUS,
  MIN_EFFECT_STRENGTH,
  MIN_FONT_SIZE,
  MIN_SPOTLIGHT_DIM,
  PALETTE,
  SHAPE_TOOLS,
  SPOTLIGHT_BLENDS,
  STROKE_WIDTH_COUNT,
  TEXT_BACKGROUNDS,
  TOOL_SETTINGS_KEY,
  defaultToolSettings,
  fontStack,
  parseToolSettings,
  serializeToolSettings,
  type FontId,
  type LensShape,
  type ShapeTool,
  type ToolSettings,
} from './toolSettings';

declare global {
  interface Window {
    // 详细形状见 env.d.ts;此处仅为 main.ts 内的便捷引用
    snapmate: SnapmateBridge;
  }
}

type Tool =
  | 'select'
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
  | 'magnifier'
  | 'crop';

const TOOLS: Array<{ id: Tool; icon: IconName; tip: string; key: string }> = [
  { id: 'select', icon: 'pointer', tip: '选择', key: 'V' },
  { id: 'arrow', icon: 'arrow', tip: '箭头', key: 'A' },
  { id: 'rect', icon: 'rect', tip: '矩形', key: 'R' },
  { id: 'ellipse', icon: 'ellipse', tip: '椭圆', key: 'O' },
  { id: 'line', icon: 'line', tip: '直线', key: 'L' },
  { id: 'pencil', icon: 'pencil', tip: '铅笔', key: 'P' },
  { id: 'highlighter', icon: 'highlighter', tip: '荧光笔', key: 'H' },
  { id: 'text', icon: 'text', tip: '文字', key: 'T' },
  { id: 'counter', icon: 'counter', tip: '计数器', key: 'C' },
  { id: 'magnifier', icon: 'magnifier', tip: '放大镜', key: 'M' },
  { id: 'blur', icon: 'blur', tip: '模糊', key: 'B' },
  { id: 'pixelate', icon: 'pixelate', tip: '打码', key: 'I' },
  { id: 'spotlight', icon: 'spotlight', tip: '聚光灯', key: 'S' },
];

/** 工具条按「选择 / 标注 / 修饰」分组;分隔线是给眼睛的,不是给代码的 */
const TOOL_GROUPS: ReadonlyArray<ReadonlyArray<Tool>> = [
  ['select'],
  ['arrow', 'rect', 'ellipse', 'line', 'pencil', 'highlighter', 'text', 'counter'],
  ['blur', 'pixelate', 'spotlight', 'magnifier'],
];

const CAPTURE_MODE_ITEMS: Array<{
  mode: CaptureMode;
  label: string;
  icon: IconName;
  key: string;
}> = [
  { mode: 'region', label: '区域', icon: 'crop', key: '⇧⌘A' },
  { mode: 'window', label: '窗口', icon: 'window', key: '⇧⌘W' },
  { mode: 'fullscreen', label: '全屏', icon: 'monitor', key: '' },
  { mode: 'scroll', label: '滚动', icon: 'scrollCapture', key: '⇧⌘S' },
  { mode: 'recording', label: '录制', icon: 'record', key: '⇧⌘5' },
  { mode: 'ocr', label: '取字', icon: 'ocr', key: '' },
];

const DEST_OPTIONS: ReadonlyArray<{ value: Settings['afterCapture']; label: string }> = [
  { value: 'hud', label: '速览' },
  { value: 'editor', label: '编辑器' },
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
  ocrPanel: $('#ocrPanel'),
  ocrText: $<HTMLTextAreaElement>('#ocrText'),
  ocrStat: $('#ocrStat'),
  ocrError: $('#ocrError'),
  actions: $('#actions'),
  cropBar: $('#cropBar'),
  toast: $('#toast'),
};

/* ---------- 状态 ---------- */
let store: EditorStore | null = null;
let images = new Map<string, HTMLImageElement>();
let tool: Tool = 'arrow';
let settings: ToolSettings = loadToolSettings();
let counter = 1;
let draft: Shape | null = null;
let cropDraft: Rect | null = null;
let widths = [2, 4, 8];
let renderQueued = false;
/** 选择工具选中的对象(纯 UI 状态,不进文档/撤销栈) */
let selectedId: string | null = null;
/** 拖动选中的对象时的预览;松手才提交 updateShape */
let moveDraft: Shape | null = null;
let moving: { id: string; start: { x: number; y: number }; origin: Shape } | null = null;
/** 属性条拖动滑杆时的预览;change 才提交 updateShape(一次拖拽 = 一步撤销) */
let propDraft: Shape | null = null;
/** 正在二次编辑的文字 shape;提交时 updateShape 而不是 addShape */
let editingTextId: string | null = null;
/** 'fit' = 适应窗口;数字 = 画布显示比例(1 = 图像 1px 对屏幕 1px) */
let zoom: 'fit' | number = 'fit';
let zoomPill: HTMLDivElement | null = null;
let zoomLabel: HTMLButtonElement | null = null;
const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
/** 上一次渲染属性条时的工具:只有切工具才播换场动画 */
let lastOptionsTool: Tool | null = null;

const snap = window.snapmate;
const isTest = snap.testMode === true;

function loadToolSettings(): ToolSettings {
  try {
    return parseToolSettings(localStorage.getItem(TOOL_SETTINGS_KEY));
  } catch {
    return defaultToolSettings();
  }
}

/** 记住上次是增强,不是关键路径:localStorage 不可用时静默降级 */
function persistSettings(): void {
  try {
    localStorage.setItem(TOOL_SETTINGS_KEY, serializeToolSettings(settings));
  } catch {
    // 隐私模式或配额满:本次会话仍然生效
  }
}

function color(): string {
  return settings.color;
}
function isShapeTool(value: Tool): value is ShapeTool {
  return (SHAPE_TOOLS as readonly string[]).includes(value);
}
function strokeWidth(): number {
  const slot = isShapeTool(tool) ? settings.strokeWidthIdx[tool] : 1;
  return widths[slot] ?? widths[1];
}
function textFont(): string {
  return fontStack(settings.text.fontId);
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

/** 画布读不到 CSS 变量:取一次裁剪框颜色缓存住,和 UI 的冷光保持同源 */
let canvasCrop = '';
function canvasCropColor(): string {
  if (!canvasCrop) {
    canvasCrop = getComputedStyle(document.documentElement)
      .getPropertyValue('--canvas-crop')
      .trim();
  }
  return canvasCrop;
}

function render(): void {
  if (!store) return;
  let doc = bgDraft ? { ...store.doc, background: bgDraft } : store.doc;
  // 拖动选中的对象 / 二次编辑文字:预览用草稿,文档与撤销栈不动
  if (propDraft) {
    const styled = propDraft;
    doc = { ...doc, shapes: doc.shapes.map((s) => (s.id === styled.id ? styled : s)) };
  }
  if (moveDraft) {
    const draftShape = moveDraft;
    doc = { ...doc, shapes: doc.shapes.map((s) => (s.id === draftShape.id ? draftShape : s)) };
  }
  if (editingTextId) {
    const editing = editingTextId;
    doc = { ...doc, shapes: doc.shapes.filter((s) => s.id !== editing) };
  }
  const out = outputSize(doc);
  if (el.canvas.width !== out.width || el.canvas.height !== out.height) {
    el.canvas.width = out.width;
    el.canvas.height = out.height;
    applyZoom();
  }
  const ctx = el.canvas.getContext('2d');
  if (!ctx) return;
  renderDoc(ctx, doc, resolveImage, { draft });

  // 选择框:对象在图像坐标系里,画到画布要补留白/裁剪偏移
  const selected = tool === 'select' ? selectedShape() : null;
  if (selected && selected.id !== editingTextId) {
    const base =
      propDraft?.id === selected.id
        ? propDraft
        : moveDraft?.id === selected.id
          ? moveDraft
          : selected;
    const r = shapeBounds(base);
    if (r) {
      const offX = (doc.background?.padding ?? 0) - (doc.crop?.x ?? 0);
      const offY = (doc.background?.padding ?? 0) - (doc.crop?.y ?? 0);
      const w = el.canvas.width;
      const s = Math.max(5, w / 220);
      // 外扩一点,别和对象自身的描边叠在一起;先垫白边,亮图暗图都看得清
      const pad = Math.max(2, s * 0.7);
      const x = r.x + offX - pad;
      const y = r.y + offY - pad;
      const rw = r.width + pad * 2;
      const rh = r.height + pad * 2;
      ctx.save();
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = Math.max(3, w / 450);
      ctx.strokeRect(x, y, rw, rh);
      ctx.strokeStyle = canvasCropColor();
      ctx.lineWidth = Math.max(1.5, w / 700);
      ctx.strokeRect(x, y, rw, rh);
      ctx.fillStyle = '#ffffff';
      for (const [cx, cy] of [
        [x, y],
        [x + rw, y],
        [x, y + rh],
        [x + rw, y + rh],
      ]) {
        ctx.beginPath();
        ctx.rect(cx - s / 2, cy - s / 2, s, s);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // 裁剪草稿:选区外压暗 + 蓝框(cropDraft 是图像坐标,画到画布要补留白/裁剪偏移)
  if (cropDraft && tool === 'crop') {
    const w = el.canvas.width;
    const h = el.canvas.height;
    const offX = (doc.background?.padding ?? 0) - (doc.crop?.x ?? 0);
    const offY = (doc.background?.padding ?? 0) - (doc.crop?.y ?? 0);
    const x = cropDraft.x + offX;
    const y = cropDraft.y + offY;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(0, 0, w, y);
    ctx.fillRect(0, y + cropDraft.height, w, h - y - cropDraft.height);
    ctx.fillRect(0, y, x, cropDraft.height);
    ctx.fillRect(x + cropDraft.width, y, w - x - cropDraft.width, cropDraft.height);
    // 白线垫底:裁剪框要压在任意截图内容上,亮色图上靠深青,暗色图上靠白边
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = Math.max(3, w / 400);
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(x, y, cropDraft.width, cropDraft.height);
    ctx.strokeStyle = canvasCropColor();
    ctx.lineWidth = Math.max(1, w / 800);
    ctx.strokeRect(x, y, cropDraft.width, cropDraft.height);
    ctx.restore();
  }
  updateUiState();
}

/* ---------- UI 构建 ---------- */
function buildCaptureModes(): void {
  const row = $<HTMLDivElement>('#captureModes');
  row.innerHTML = '';
  for (const item of CAPTURE_MODE_ITEMS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mode';
    b.dataset.mode = item.mode;
    b.setAttribute('aria-label', `${item.label}${item.key ? ` ${item.key}` : ''}`);
    b.innerHTML = `${iconSvg(item.icon)}<span class="mode-label">${item.label}</span><span class="mode-key">${item.key}</span>`;
    b.addEventListener('click', () => snap.capture(item.mode));
    row.appendChild(b);
  }
}

/**
 * 分段控件:选中态只来自 main 的设置快照。
 * Tab 只停在当前值上,左右方向键切换并立即提交(与设置页同一套漫游焦点)。
 */
function segment<T>(
  root: HTMLElement,
  options: ReadonlyArray<{ value: T; label: string }>,
  onChoose: (value: T) => void,
): { render(value: T): void } {
  const buttons = options.map(({ value, label }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'radio');
    button.textContent = label;
    button.addEventListener('click', () => onChoose(value));
    root.appendChild(button);
    return button;
  });
  let checked = -1;

  function render(value: T): void {
    checked = options.findIndex((option) => option.value === value);
    for (const [index, button] of buttons.entries()) {
      const on = index === checked;
      button.setAttribute('aria-checked', String(on));
      button.tabIndex = on || (checked === -1 && index === 0) ? 0 : -1;
    }
  }

  root.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const from = checked === -1 ? 0 : checked;
    const next = (from + (event.key === 'ArrowLeft' ? -1 : 1) + options.length) % options.length;
    buttons[next].focus();
    onChoose(options[next].value);
  });

  return { render };
}

let renderDest: (value: Settings['afterCapture']) => void = () => {};

function renderCaptureSettings(settings: Settings): void {
  renderDest(settings.afterCapture);
}

async function updateCaptureSetting(patch: Partial<Settings>): Promise<void> {
  try {
    renderCaptureSettings(await snap.setSettings(patch));
  } catch (err) {
    console.error('[snapmate] 保存截图选项失败:', err);
    toast('保存设置失败,请重试');
  }
}

function buildCaptureOptions(): void {
  renderDest = segment<Settings['afterCapture']>(
    $<HTMLDivElement>('#destOptions'),
    DEST_OPTIONS,
    (afterCapture) => void updateCaptureSetting({ afterCapture }),
  ).render;
  snap.onSettingsChanged(renderCaptureSettings);
  void snap.getSettings().then(renderCaptureSettings).catch((err) => {
    console.error('[snapmate] 读取设置失败:', err);
  });
}

const RECENT_MAX = 6;

/** 命令中心的最近截图:缩略图来自历史,点击回到编辑器继续标注 */
async function refreshRecent(): Promise<void> {
  const grid = $<HTMLDivElement>('#recentGrid');
  let entries: HistoryEntry[] = [];
  try {
    entries = await snap.historyList();
  } catch (err) {
    console.error('[snapmate] 读取最近截图失败:', err);
  }
  grid.innerHTML = '';
  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'recent-empty';
    empty.innerHTML = `${iconSvg('image')}<span>还没有截图</span>`;
    grid.appendChild(empty);
    return;
  }
  for (const entry of entries.slice(0, RECENT_MAX)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'recent-item';
    const when = new Date(entry.createdAt).toLocaleString('zh-CN', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    button.title = `${SOURCE_LABEL[entry.source]} · ${when}`;
    const img = document.createElement('img');
    img.src = entry.thumb;
    img.alt = '';
    button.appendChild(img);
    button.addEventListener('click', () => void snap.openInEditor(entry.path));
    grid.appendChild(button);
  }
}

/* ---------- 工具条 ---------- */
function buildToolbar(): void {
  el.toolbar.innerHTML = '';
  for (const group of TOOL_GROUPS) {
    if (el.toolbar.childElementCount > 0) el.toolbar.appendChild(sep());
    for (const id of group) {
      const t = TOOLS.find((item) => item.id === id);
      if (t) el.toolbar.appendChild(toolButton(t.id, t.icon, `${t.tip} ${t.key}`));
    }
  }
  el.toolbar.appendChild(sep());
  el.toolbar.appendChild(toolButton('crop', 'crop', '裁剪 X'));
  const bgBtn = actionButton('backdrop', '背景', () => toggleBgPanel(), 'tb-bg');
  el.toolbar.appendChild(bgBtn);
  const ocrBtn = actionButton('ocr', '提取图中的文字 (OCR)', () => void doOcr(), 'tb-ocr');
  ocrBtn.setAttribute('aria-label', '提取图中的文字');
  ocrBtn.appendChild(spin());
  el.toolbar.appendChild(ocrBtn);
  el.toolbar.appendChild(sep());
  el.toolbar.appendChild(actionButton('undo', '撤销 ⌘Z', () => undo(), 'tb-undo'));
  el.toolbar.appendChild(actionButton('redo', '重做 ⇧⌘Z', () => redo(), 'tb-redo'));
  el.toolbar.appendChild(sep());
  const historyBtn = actionButton('history', '历史记录 ⌃⌘H', () => snap.openHistory(), 'tb-history');
  historyBtn.setAttribute('aria-label', '历史记录');
  el.toolbar.appendChild(historyBtn);

  buildToolOptions();
  buildBgPanel();
  buildZoomControl();
  el.actions.innerHTML = '';
  el.actions.appendChild(dragHandle());
  el.actions.appendChild(sep());
  el.actions.appendChild(actButton('copy', '复制', () => void doCopy(), 'act-copy', '复制 PNG  ⌘C'));
  el.actions.appendChild(actButton('pin', '贴图', () => void doPin(), 'act-pin', '钉在屏幕最前  ⌘P'));
  // 分享默认关闭:入口先占位,真正的云端配置在 M-82 接入
  const share = actButton(
    'share',
    '分享',
    () => toast('分享默认关闭:在设置里配置云端后启用'),
    'act-share',
    '分享 · 未配置',
  );
  share.disabled = true;
  el.actions.appendChild(share);
  el.actions.appendChild(sep());
  el.actions.appendChild(
    actButton('folder', '工程', () => void doSaveProject(), 'act-project', '保存为可编辑工程  ⌥⌘S'),
  );
  const save = actButton('save', '保存', () => void doSave(), 'act-save', '保存为文件  ⌘S');
  el.actions.appendChild(save);
  const done = actButton('check', '完成', () => void doDone(), 'act-done', '复制并关闭  ⌘⏎');
  done.classList.add('primary');
  el.actions.appendChild(done);
}

/* ---------- OCR 提取文字 ---------- */
let ocrSeq = 0; // 连点 / 换图时,在途的识别结果一律作废
let ocrBusy = false;

function setOcrState(state: 'busy' | 'done' | 'empty' | 'error'): void {
  el.ocrPanel.dataset.state = state;
  el.ocrPanel.hidden = false;
  ocrCopy.disabled = state !== 'done';
  $<HTMLButtonElement>('#tb-ocr').classList.toggle('busy', state === 'busy');
}

function closeOcr(): void {
  ocrSeq += 1;
  ocrBusy = false;
  el.ocrPanel.hidden = true;
  $<HTMLButtonElement>('#tb-ocr').classList.remove('busy');
}

async function doOcr(): Promise<void> {
  if (!store || ocrBusy) return;
  const doc = store.doc;
  const seq = ++ocrSeq;
  ocrBusy = true;
  setOcrState('busy');
  try {
    // 没改过的图直接认历史里的原图,省一次渲染落盘
    const path = isPristine(doc) ? doc.imageKey : await snap.stageFile(await encodeDoc(doc), 'ocr');
    const text = await snap.ocr(path);
    if (seq !== ocrSeq) return;
    ocrBusy = false;
    el.ocrText.value = text;
    const lines = text.split('\n').filter(Boolean).length;
    el.ocrStat.textContent = lines ? `${lines} 行 · ${text.replace(/\s/g, '').length} 字` : '';
    setOcrState(lines ? 'done' : 'empty');
    // 结果默认全选:识别完直接 ⌘C 就能拿走全文(正在输入标注文字时不抢焦点)
    if (lines && el.textEntry.hidden) {
      el.ocrText.focus();
      el.ocrText.select();
    }
  } catch (err) {
    if (seq !== ocrSeq) return;
    ocrBusy = false;
    el.ocrError.textContent = err instanceof Error ? err.message : String(err);
    el.ocrStat.textContent = '';
    setOcrState('error');
  }
}

/* ---------- Quick Access:把图拖到任意 app ----------
   原生拖拽必须在按下的一瞬间就有文件可交。没改过的文档直接交原图;
   改过的在文档静止 600ms 后后台渲染一份暂存图(同一个文件反复覆盖)。 */
let staged: { path: string | null; dirty: boolean } = { path: null, dirty: true };
let warmTimer: ReturnType<typeof setTimeout> | undefined;
let dragOutActive = false;

function isPristine(doc: Doc): boolean {
  return doc.shapes.length === 0 && !doc.crop && !doc.background;
}

function markDirty(): void {
  // 暂存文件已经不代表当前文档,先作废,等后台重新渲染
  staged = { path: null, dirty: true };
  clearTimeout(warmTimer);
  warmTimer = setTimeout(() => void warmStaged(), 600);
}

async function warmStaged(): Promise<void> {
  if (!store || !staged.dirty || dragOutActive) return;
  const snapshot = store.doc;
  try {
    const path = await snap.stageFile(await encodeDoc(snapshot));
    staged = { path, dirty: snapshot !== store.doc };
  } catch (err) {
    console.error('[snapmate] 暂存图渲染失败:', err);
  }
}

function dragHandle(): HTMLButtonElement {
  // 拖出是"拿着图"的工具,不是普通动作按钮:图标化并单独分组
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'tb tip-up';
  b.id = 'act-drag';
  b.dataset.tip = '按住拖到其他应用';
  b.setAttribute('aria-label', '拖出到其他应用');
  b.innerHTML = iconSvg('drag');
  b.draggable = true;
  b.addEventListener('dragstart', (e) => {
    e.preventDefault(); // HTML5 拖拽换成系统原生文件拖拽
    const path = store && isPristine(store.doc) ? store.doc.imageKey : staged.path;
    if (!path) {
      toast('正在准备图片,准备好后再拖一次');
      void warmStaged();
      return;
    }
    dragOutActive = true;
    void snap.dragOut(path);
  });
  b.addEventListener('dragend', () => {
    dragOutActive = false;
    if (staged.dirty) void warmStaged();
  });
  return b;
}

const ocrCopy = $<HTMLButtonElement>('#ocr-copy');
ocrCopy.innerHTML = `${iconSvg('copy')}<span>复制全部</span>`;
ocrCopy.addEventListener('click', () => {
  if (!el.ocrText.value) return;
  void navigator.clipboard
    .writeText(el.ocrText.value)
    .then(() => toast('已复制全部文字'))
    .catch((err: unknown) => toast(`复制失败:${err instanceof Error ? err.message : String(err)}`));
});
$('#ocrMark').innerHTML = iconSvg('ocr');
$('#ocrEmptyIcon').innerHTML = iconSvg('image');
const ocrRetry = $<HTMLButtonElement>('#ocr-retry');
ocrRetry.innerHTML = `${iconSvg('redo')}<span>重试</span>`;
ocrRetry.addEventListener('click', () => void doOcr());
$<HTMLButtonElement>('#ocr-close').innerHTML = iconSvg('close');
$<HTMLButtonElement>('#ocr-close').addEventListener('click', closeOcr);

/** 所有文档变更的唯一入口:撤销栈 + 让暂存图失效 */
function commit(cmd: Command): void {
  if (!store) return;
  store.commit(cmd);
  markDirty();
}

function toolButton(id: Tool, icon: IconName, tip: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'tb';
  b.id = `tb-${id}`;
  b.dataset.tool = id;
  b.dataset.tip = tip;
  b.innerHTML = iconSvg(icon);
  b.addEventListener('click', () => setTool(id));
  return b;
}

function spin(): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = 'spin';
  return s;
}

function actionButton(
  icon: IconName,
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
  icon: IconName,
  label: string,
  onClick: () => void,
  id?: string,
  tip?: string,
): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'act tip-up';
  if (id) b.id = id;
  if (tip) b.dataset.tip = tip;
  b.innerHTML = `${iconSvg(icon)}<span>${label}</span>`;
  b.addEventListener('click', () => void onClick());
  return b;
}

function sep(): HTMLDivElement {
  const d = document.createElement('div');
  d.className = 'tb-sep';
  return d;
}

/* ---------- 缩放 ---------- */
function displayedScale(): number {
  return el.canvas.width ? el.canvas.getBoundingClientRect().width / el.canvas.width : 1;
}

function applyZoom(): void {
  const canvas = el.canvas;
  if (!canvas.width) return;
  if (zoom === 'fit') {
    canvas.style.width = '';
    canvas.style.height = '';
  } else {
    canvas.style.width = `${Math.round(canvas.width * zoom)}px`;
    canvas.style.height = `${Math.round(canvas.height * zoom)}px`;
  }
  canvas.classList.toggle('zoomed', zoom !== 'fit');
  el.wrap.classList.toggle('zoomed', zoom !== 'fit');
  if (zoomLabel) zoomLabel.textContent = `${Math.round(displayedScale() * 100)}%`;
}

function setZoom(next: 'fit' | number): void {
  zoom = next;
  applyZoom();
}

function stepZoom(direction: 1 | -1): void {
  const current = zoom === 'fit' ? displayedScale() : zoom;
  const next =
    direction > 0
      ? ZOOM_STEPS.find((step) => step > current + 0.01)
      : [...ZOOM_STEPS].reverse().find((step) => step < current - 0.01);
  if (next !== undefined) setZoom(next);
}

function buildZoomControl(): void {
  if (zoomPill) return;
  const pill = document.createElement('div');
  pill.id = 'zoom';
  pill.className = 'glass';
  pill.hidden = true;
  const out = actionButton('zoomOut', '缩小 ⌘-', () => stepZoom(-1), 'zoom-out');
  const label = document.createElement('button');
  label.type = 'button';
  label.id = 'zoom-reset';
  label.className = 'zoom-pct';
  label.dataset.tip = '适应窗口 / 100%';
  label.addEventListener('click', () => setZoom(zoom === 'fit' ? 1 : 'fit'));
  const into = actionButton('zoomIn', '放大 ⌘+', () => stepZoom(1), 'zoom-in');
  for (const button of [out, label, into]) button.classList.add('tip-up');
  pill.append(out, label, into);
  document.body.appendChild(pill);
  zoomPill = pill;
  zoomLabel = label;
}

/**
 * 上下 chrome 固定占位:画布只使用剩余区域,工具条/属性条/动作区不再压住截图。
 * 属性条高度会随工具变化(文字属性两行),这里按实际高度让画布让位。
 */
function syncStageInsets(): void {
  if (!store || bgOpen) return;
  const chrome = el.toolOptions.hidden ? el.toolbar : el.toolOptions;
  // 用布局尺寸而不是 getBoundingClientRect:面板入场动画的 scale 会把 rect 测小
  const top = chrome.offsetTop + chrome.offsetHeight;
  document.documentElement.style.setProperty('--stage-top', `${Math.ceil(top + 12)}px`);
  applyZoom();
}

type OptionKind =
  | 'color'
  | 'width'
  | 'text'
  | 'counter'
  | 'magnifier'
  | 'spotlight'
  | 'effect'
  | 'selection';

/** 每个工具显示哪些上下文属性 */
const TOOL_OPTIONS: Record<Tool, OptionKind[]> = {
  select: ['selection'],
  arrow: ['color', 'width'],
  rect: ['color', 'width'],
  ellipse: ['color', 'width'],
  line: ['color', 'width'],
  pencil: ['color', 'width'],
  highlighter: ['color', 'width'],
  text: ['color', 'text'],
  counter: ['color', 'counter'],
  magnifier: ['color', 'magnifier'],
  spotlight: ['color', 'spotlight'],
  blur: ['effect'],
  pixelate: ['effect'],
  crop: [],
};

function optionLabel(text: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'opt-label';
  span.textContent = text;
  return span;
}

function buildColorOptions(target?: Shape): HTMLDivElement {
  const swatches = document.createElement('div');
  swatches.className = 'swatches';
  PALETTE.forEach((c, i) => {
    const s = document.createElement('button');
    s.type = 'button';
    s.className = 'swatch';
    s.id = `sw-${i}`;
    s.style.background = c;
    s.dataset.tip = c;
    s.addEventListener('click', () => {
      if (target) {
        commitSelectedPatch({ color: c });
        return;
      }
      settings.color = c;
      persistSettings();
      requestRender();
    });
    swatches.appendChild(s);
  });
  return swatches;
}

function buildWidthOptions(target?: Shape): HTMLDivElement {
  const widthsRow = document.createElement('div');
  widthsRow.className = 'widths';
  for (let i = 0; i < STROKE_WIDTH_COUNT; i += 1) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'width-opt';
    b.id = `wd-${i}`;
    const bar = document.createElement('i');
    bar.style.height = `${2 + i * 3}px`;
    bar.style.width = `${12 + i * 3}px`;
    b.appendChild(bar);
    b.dataset.tip = `线宽 ${i + 1}`;
    b.addEventListener('click', () => {
      if (target) {
        commitSelectedPatch({ strokeWidth: widths[i] });
        return;
      }
      if (!isShapeTool(tool)) return;
      settings.strokeWidthIdx[tool] = i;
      persistSettings();
      requestRender();
    });
    widthsRow.appendChild(b);
  }
  return widthsRow;
}

function buildSizeRange(
  id: string,
  value: number,
  onChange: (value: number) => void,
  min = MIN_FONT_SIZE,
  max = MAX_FONT_SIZE,
  format: (value: number) => string = String,
  onCommit?: (value: number) => void,
): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = 'opt-range';
  const input = document.createElement('input');
  input.type = 'range';
  input.id = id;
  input.min = String(min);
  input.max = String(max);
  input.step = '1';
  input.value = String(value);
  const out = document.createElement('span');
  out.className = 'opt-value';
  out.textContent = format(value);
  input.addEventListener('input', () => {
    const next = Number(input.value);
    out.textContent = format(next);
    onChange(next);
    requestRender();
  });
  if (onCommit) input.addEventListener('change', () => onCommit(Number(input.value)));
  wrap.append(input, out);
  return wrap;
}

function fontIdOf(stack: string | undefined): FontId {
  return FONT_CHOICES.find((face) => face.stack === stack)?.id ?? FONT_CHOICES[0].id;
}

function buildTextOptions(target?: Shape, compact = false): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = 'opt-group';
  wrap.append(optionLabel('字体'));
  const select = document.createElement('select');
  select.className = 'opt-select';
  select.id = 'opt-font';
  for (const face of FONT_CHOICES) {
    const option = document.createElement('option');
    option.value = face.id;
    option.textContent = face.label;
    select.appendChild(option);
  }
  select.value = target ? fontIdOf(target.fontFamily) : settings.text.fontId;
  select.addEventListener('change', () => {
    const face = FONT_CHOICES.find((item) => item.id === select.value);
    if (!face) return;
    if (target) {
      commitSelectedPatch({ fontFamily: face.stack });
      return;
    }
    settings.text.fontId = face.id;
    persistSettings();
    requestRender();
  });
  wrap.appendChild(select);
  wrap.append(optionLabel('字号'));
  wrap.appendChild(
    buildSizeRange(
      'opt-font-size',
      target ? (target.fontSize ?? DEFAULT_TEXT_SIZE) : settings.text.fontSize,
      (value) => {
        if (target) {
          previewSelected({ fontSize: value });
          return;
        }
        settings.text.fontSize = value;
        persistSettings();
      },
      MIN_FONT_SIZE,
      MAX_FONT_SIZE,
      String,
      target ? (value) => commitSelectedPatch({ fontSize: value }) : undefined,
    ),
  );

  // 选中态属性条保持单行:背景/圆角在放置文字前设定,避免选中文字时把画布顶下去
  if (!compact) {
    wrap.append(optionLabel('背景'));
    const bg = document.createElement('select');
    bg.className = 'opt-select';
    bg.id = 'opt-text-bg';
    for (const item of TEXT_BACKGROUNDS) {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      bg.appendChild(option);
    }
    const currentBg = target ? target.backgroundColor : settings.text.backgroundColor;
    bg.value = TEXT_BACKGROUNDS.find((item) => item.color === currentBg)?.id ?? 'none';
    bg.addEventListener('change', () => {
      const choice = TEXT_BACKGROUNDS.find((item) => item.id === bg.value);
      if (!choice) return;
      if (target) {
        commitSelectedPatch({ backgroundColor: choice.color ?? undefined });
        return;
      }
      settings.text.backgroundColor = choice.color;
      persistSettings();
      requestRender();
    });
    wrap.appendChild(bg);

    wrap.append(optionLabel('圆角'));
    wrap.appendChild(
      buildSizeRange(
        'opt-text-radius',
        target ? (target.cornerRadius ?? DEFAULT_TEXT_RADIUS) : settings.text.cornerRadius,
        (value) => {
          if (target) {
            previewSelected({ cornerRadius: value });
            return;
          }
          settings.text.cornerRadius = value;
          persistSettings();
        },
        0,
        MAX_TEXT_RADIUS,
        String,
        target ? (value) => commitSelectedPatch({ cornerRadius: value }) : undefined,
      ),
    );
  }
  return wrap;
}

function buildCounterOptions(target?: Shape): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = 'opt-group';
  wrap.append(optionLabel('尺寸'));
  wrap.appendChild(
    buildSizeRange(
      'opt-counter-size',
      target ? (target.fontSize ?? DEFAULT_COUNTER_SIZE) : settings.counter.fontSize,
      (value) => {
        if (target) {
          previewSelected({ fontSize: value });
          return;
        }
        settings.counter.fontSize = value;
        persistSettings();
      },
      MIN_FONT_SIZE,
      MAX_FONT_SIZE,
      String,
      target ? (value) => commitSelectedPatch({ fontSize: value }) : undefined,
    ),
  );
  if (!target) {
    const hint = document.createElement('span');
    hint.className = 'opt-hint';
    hint.textContent = '单击放置 · 拖动加箭头';
    wrap.appendChild(hint);
  }
  return wrap;
}

function buildMagnifierOptions(target?: Shape): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = 'opt-group';

  wrap.append(optionLabel('倍率'));
  const zoom = document.createElement('select');
  zoom.className = 'opt-select';
  zoom.id = 'opt-mag-zoom';
  for (let n = 1; n <= MAX_MAG_ZOOM; n += 1) {
    const option = document.createElement('option');
    option.value = String(n);
    option.textContent = `${n}x`;
    zoom.appendChild(option);
  }
  zoom.value = String(target ? (target.zoom ?? DEFAULT_MAG_ZOOM) : settings.magnifier.zoom);
  zoom.addEventListener('change', () => {
    if (target) {
      commitSelectedPatch({ zoom: Number(zoom.value) });
      return;
    }
    settings.magnifier.zoom = Number(zoom.value);
    persistSettings();
    requestRender();
  });
  wrap.appendChild(zoom);

  wrap.append(optionLabel('形状'));
  const lensRow = document.createElement('div');
  lensRow.className = 'lens-shapes';
  const currentLens = target ? (target.lensShape ?? 'circle') : settings.magnifier.lensShape;
  const choices: Array<{ value: LensShape; icon: IconName; label: string }> = [
    { value: 'circle', icon: 'ellipse', label: '圆形' },
    { value: 'square', icon: 'rect', label: '方形' },
  ];
  for (const choice of choices) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lens-opt';
    b.id = `opt-lens-${choice.value}`;
    b.dataset.tip = choice.label;
    b.innerHTML = iconSvg(choice.icon);
    b.classList.toggle('active', choice.value === currentLens);
    b.addEventListener('click', () => {
      if (target) {
        commitSelectedPatch({ lensShape: choice.value });
        return;
      }
      settings.magnifier.lensShape = choice.value;
      persistSettings();
      requestRender();
    });
    lensRow.appendChild(b);
  }
  wrap.appendChild(lensRow);

  wrap.append(optionLabel('描边'));
  wrap.appendChild(
    buildSizeRange(
      'opt-mag-stroke',
      target ? (target.strokeWidth ?? DEFAULT_MAG_STROKE) : settings.magnifier.strokeWidth,
      (value) => {
        if (target) {
          previewSelected({ strokeWidth: value });
          return;
        }
        settings.magnifier.strokeWidth = value;
        persistSettings();
      },
      1,
      MAX_MAG_STROKE,
      String,
      target ? (value) => commitSelectedPatch({ strokeWidth: value }) : undefined,
    ),
  );
  return wrap;
}

const BLEND_LABELS: Record<SpotlightBlend, string> = {
  normal: '正常',
  multiply: '正片叠底',
  'soft-light': '柔光',
  screen: '滤色',
};

function buildSpotlightOptions(target?: Shape): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = 'opt-group';
  const current = target
    ? {
        dim: target.dim ?? DEFAULT_SPOTLIGHT_DIM,
        strokeWidth: target.strokeWidth ?? 0,
        feather: target.feather ?? 0,
        blend: target.blend ?? 'normal',
      }
    : settings.spotlight;

  wrap.append(optionLabel('强度'));
  wrap.appendChild(
    buildSizeRange(
      'opt-spot-dim',
      Math.round(current.dim * 100),
      (value) => {
        if (target) {
          previewSelected({ dim: value / 100 });
          return;
        }
        settings.spotlight.dim = value / 100;
        persistSettings();
      },
      Math.round(MIN_SPOTLIGHT_DIM * 100),
      Math.round(MAX_SPOTLIGHT_DIM * 100),
      (value) => `${value}%`,
      target ? (value) => commitSelectedPatch({ dim: value / 100 }) : undefined,
    ),
  );

  wrap.append(optionLabel('描边'));
  wrap.appendChild(
    buildSizeRange(
      'opt-spot-stroke',
      current.strokeWidth,
      (value) => {
        if (target) {
          previewSelected({ strokeWidth: value });
          return;
        }
        settings.spotlight.strokeWidth = value;
        persistSettings();
      },
      0,
      MAX_SPOTLIGHT_STROKE,
      (value) => `${value}px`,
      target ? (value) => commitSelectedPatch({ strokeWidth: value }) : undefined,
    ),
  );

  wrap.append(optionLabel('羽化'));
  wrap.appendChild(
    buildSizeRange(
      'opt-spot-feather',
      current.feather,
      (value) => {
        if (target) {
          previewSelected({ feather: value });
          return;
        }
        settings.spotlight.feather = value;
        persistSettings();
      },
      0,
      MAX_SPOTLIGHT_FEATHER,
      (value) => `${value}px`,
      target ? (value) => commitSelectedPatch({ feather: value }) : undefined,
    ),
  );

  wrap.append(optionLabel('混合'));
  const blend = document.createElement('select');
  blend.className = 'opt-select';
  blend.id = 'opt-spot-blend';
  for (const value of SPOTLIGHT_BLENDS) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = BLEND_LABELS[value];
    blend.appendChild(option);
  }
  blend.value = current.blend;
  blend.addEventListener('change', () => {
    const next = SPOTLIGHT_BLENDS.find((value) => value === blend.value);
    if (!next) return;
    if (target) {
      commitSelectedPatch({ blend: next });
      return;
    }
    settings.spotlight.blend = next;
    persistSettings();
    requestRender();
  });
  wrap.appendChild(blend);
  return wrap;
}

function buildEffectOptions(target?: Shape): HTMLDivElement {
  const isBlur = target ? target.kind === 'blur' : tool === 'blur';
  const wrap = document.createElement('div');
  wrap.className = 'opt-group';
  wrap.append(optionLabel('强度'));
  wrap.appendChild(
    buildSizeRange(
      'opt-effect-strength',
      target
        ? (target.strength ?? MIN_EFFECT_STRENGTH)
        : isBlur
          ? settings.effects.blur
          : settings.effects.pixelate,
      (value) => {
        if (target) {
          previewSelected({ strength: value });
          return;
        }
        if (isBlur) settings.effects.blur = value;
        else settings.effects.pixelate = value;
        persistSettings();
      },
      MIN_EFFECT_STRENGTH,
      MAX_EFFECT_STRENGTH,
      (value) => `${value}x`,
      target ? (value) => commitSelectedPatch({ strength: value }) : undefined,
    ),
  );
  if (!target) {
    const hint = document.createElement('span');
    hint.className = 'opt-hint';
    hint.textContent = isBlur ? '框选区域模糊 · 强度按工具记忆' : '框选区域打码 · 强度按工具记忆';
    wrap.appendChild(hint);
  }
  return wrap;
}

const KIND_LABELS: Partial<Record<ShapeKind, string>> = {
  arrow: '箭头',
  rect: '矩形',
  ellipse: '椭圆',
  line: '直线',
  pencil: '铅笔',
  highlighter: '荧光笔',
  text: '文字',
  counter: '编号',
  magnifier: '放大镜',
  spotlight: '聚光灯',
  blur: '模糊',
  pixelate: '打码',
};

function selectedShape(): Shape | null {
  if (!store || !selectedId) return null;
  return store.doc.shapes.find((s) => s.id === selectedId) ?? null;
}

/** 滑杆拖动中:只改预览,不进撤销栈 */
function previewSelected(patch: Partial<Shape>): void {
  const shape = selectedShape();
  if (!shape) return;
  propDraft = { ...shape, ...patch };
  requestRender();
}

/** 属性条的每次落定都是一步可撤销的 updateShape */
function commitSelectedPatch(patch: Partial<Shape>): void {
  if (!selectedId) return;
  propDraft = null;
  commit({ type: 'updateShape', id: selectedId, patch });
  updateUiState();
  requestRender();
}

/** 选中对象没有槽位概念,按实际线宽找最近的按钮做激活态 */
function nearestWidthSlot(width: number | undefined): number {
  if (width === undefined) return -1;
  let best = 0;
  for (let i = 1; i < widths.length; i += 1) {
    if (Math.abs(widths[i] - width) < Math.abs(widths[best] - width)) best = i;
  }
  return best;
}

function deleteSelected(): void {
  if (!store || !selectedId) return;
  commit({ type: 'removeShape', id: selectedId });
  selectedId = null;
  propDraft = null;
  requestRender();
  if (tool === 'select') buildToolOptions();
}

function moveSelectedLayer(to: 'front' | 'back' | 'forward' | 'backward'): void {
  if (!store || !selectedId) return;
  const index = store.doc.shapes.findIndex((s) => s.id === selectedId);
  if (index < 0) return;
  const last = store.doc.shapes.length - 1;
  const target =
    to === 'front' ? last : to === 'back' ? 0 : to === 'forward' ? Math.min(last, index + 1) : Math.max(0, index - 1);
  if (target === index) return;
  commit({ type: 'moveShape', id: selectedId, index: target });
  requestRender();
}

function buildSelectionOptions(): HTMLDivElement {
  const bar = document.createElement('div');
  bar.className = 'sel-bar';
  const shape = selectedShape();
  if (!shape) {
    const hint = document.createElement('span');
    hint.className = 'opt-hint';
    hint.textContent = '点击对象选中 · Delete 删除 · Esc 取消';
    bar.appendChild(hint);
    return bar;
  }

  const row = document.createElement('div');
  row.className = 'opt-group';
  const label = document.createElement('span');
  label.className = 'opt-label';
  label.textContent = KIND_LABELS[shape.kind] ?? '对象';
  row.appendChild(label);

  // 选中即改:属性条写回对象本身,工具默认值保持不动。
  // 所有类型都保持单行高度,选中不同对象时画布不会上下跳。
  if ((SHAPE_TOOLS as readonly string[]).includes(shape.kind)) {
    row.append(buildColorOptions(shape), buildWidthOptions(shape));
  } else if (shape.kind === 'text') {
    // 文字选中态只放最常用的字体/字号/颜色 + 层级
    row.append(buildTextOptions(shape, true), buildColorOptions(shape));
  } else if (shape.kind === 'counter') {
    row.append(buildCounterOptions(shape), buildColorOptions(shape));
  } else if (shape.kind === 'magnifier') {
    row.append(buildMagnifierOptions(shape));
  } else if (shape.kind === 'spotlight') {
    row.append(buildSpotlightOptions(shape));
  } else {
    row.append(buildEffectOptions(shape));
  }

  const actions = document.createElement('div');
  actions.className = 'sel-actions';
  for (const [text, tip, to] of [
    ['置顶', '置顶 ⇧⌘]', 'front'],
    ['上移', '上移一层 ⌘]', 'forward'],
    ['下移', '下移一层 ⌘[', 'backward'],
    ['置底', '置底 ⇧⌘[', 'back'],
  ] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'act sel-act';
    button.textContent = text;
    button.dataset.tip = tip;
    button.addEventListener('click', () => moveSelectedLayer(to));
    actions.appendChild(button);
  }
  row.appendChild(actions);

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'tb sel-del';
  remove.id = 'sel-delete';
  remove.dataset.tip = '删除 Delete';
  remove.setAttribute('aria-label', '删除选中对象');
  remove.innerHTML = iconSvg('trash');
  remove.addEventListener('click', () => deleteSelected());
  row.appendChild(remove);

  bar.appendChild(row);
  return bar;
}

function buildToolOptions(): void {
  el.toolOptions.innerHTML = '';
  for (const kind of TOOL_OPTIONS[tool]) {
    if (kind === 'color') el.toolOptions.appendChild(buildColorOptions());
    else if (kind === 'width') el.toolOptions.appendChild(buildWidthOptions());
    else if (kind === 'text') el.toolOptions.appendChild(buildTextOptions());
    else if (kind === 'counter') el.toolOptions.appendChild(buildCounterOptions());
    else if (kind === 'magnifier') el.toolOptions.appendChild(buildMagnifierOptions());
    else if (kind === 'spotlight') el.toolOptions.appendChild(buildSpotlightOptions());
    else if (kind === 'selection') el.toolOptions.appendChild(buildSelectionOptions());
    else el.toolOptions.appendChild(buildEffectOptions());
  }
  updateUiState();
  if (lastOptionsTool !== null && lastOptionsTool !== tool) {
    el.toolOptions.classList.remove('swap');
    void el.toolOptions.offsetWidth; // 重启动画
    el.toolOptions.classList.add('swap');
  }
  lastOptionsTool = tool;
  syncStageInsets();
}

function updateUiState(): void {
  for (const b of el.toolbar.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
    b.classList.toggle('active', b.dataset.tool === tool);
  }
  // 选择工具下列表反映的是选中对象当前的样子,而不是工具默认值
  const sel = tool === 'select' ? (propDraft ?? selectedShape()) : null;
  const colorIndex = (PALETTE as readonly string[]).indexOf(sel?.color ?? settings.color);
  for (const b of el.toolOptions.querySelectorAll<HTMLButtonElement>('.swatch')) {
    b.classList.toggle('active', b.id === `sw-${colorIndex}`);
  }
  const widthSlot = sel
    ? nearestWidthSlot(sel.strokeWidth)
    : isShapeTool(tool)
      ? settings.strokeWidthIdx[tool]
      : -1;
  for (const b of el.toolOptions.querySelectorAll<HTMLButtonElement>('.width-opt')) {
    b.classList.toggle('active', b.id === `wd-${widthSlot}`);
  }
  const lens = sel ? (sel.lensShape ?? 'circle') : settings.magnifier.lensShape;
  for (const b of el.toolOptions.querySelectorAll<HTMLButtonElement>('.lens-opt')) {
    b.classList.toggle('active', b.id === `opt-lens-${lens}`);
  }
  const undoB = $<HTMLButtonElement>('#tb-undo');
  const redoB = $<HTMLButtonElement>('#tb-redo');
  if (store) {
    undoB.disabled = !store.canUndo();
    redoB.disabled = !store.canRedo();
  }
  el.canvas.dataset.tool = tool;
  el.toolOptions.hidden =
    bgOpen || el.toolOptions.childElementCount === 0 || tool === 'crop' || !store;
  // 背景面板是工具条的弹出层:开着的时候按钮本身要有激活/展开态
  const bgB = $<HTMLButtonElement>('#tb-bg');
  bgB.classList.toggle('active', bgOpen);
  bgB.setAttribute('aria-expanded', String(bgOpen));
  syncBgActive();
}

/* ---------- 背景衬底 ---------- */
let bgOpen = false;
let bgKind: BgKind = 'gradient';
let bgLibrary = parseBgLibrary(localStorage.getItem(BG_LIBRARY_KEY));
/** 滑杆拖动中的预览;松手 commit 后才进撤销栈 */
let bgDraft: BgStyle | null = null;
let bgLabel = '自定义';

function persistBgLibrary(): void {
  try {
    localStorage.setItem(BG_LIBRARY_KEY, serializeBgLibrary(bgLibrary));
  } catch {
    // 隐私模式或配额满:本次会话仍然生效
  }
}

function currentBg(): BgStyle | null {
  return bgDraft ?? store?.doc.background ?? null;
}

function autoPaddingFor(base: { width: number; height: number }): number {
  return Math.min(120, Math.max(16, Math.round(Math.min(base.width, base.height) * 0.06)));
}

function autoPadding(): number {
  const doc = store!.doc;
  return autoPaddingFor(doc.crop ?? doc.size);
}

function defaultBgStyle(): BgStyle {
  const doc = store!.doc;
  const base = doc.crop ?? doc.size;
  const radius = Math.max(8, Math.round(base.width / 80));
  return {
    colors: null,
    padding: bgLibrary.autoBalance ? autoPadding() : Math.max(16, Math.round(base.width / 24)),
    radius,
    outerRadius: Math.max(16, radius + 10),
    shadow: true,
  };
}

function applyBgStyle(style: BgStyle, label: string, kind: BgKind): void {
  if (!store) return;
  commit({ type: 'setBackground', background: style });
  bgDraft = null;
  bgLabel = label;
  const recipe = recipeOf(style, label, kind);
  bgLibrary.recent = [recipe, ...bgLibrary.recent.filter((r) => !sameLook(r, recipe))].slice(
    0,
    MAX_RECENT,
  );
  bgLibrary.last = recipe;
  persistBgLibrary();
  requestRender();
  syncBgPanel();
}

function applyBgPreset(p: BgPreset): void {
  if (!store) return;
  const base = currentBg() ?? defaultBgStyle();
  applyBgStyle(
    {
      ...base,
      colors: p.colors,
      wallpaper: p.wallpaper,
      blur: p.blur,
      padding: bgLibrary.autoBalance ? autoPadding() : base.padding,
    },
    p.label,
    p.kind,
  );
}

function applyBgRecipe(recipe: BgRecipe): void {
  applyBgStyle(styleOf(recipe), recipe.label, recipe.kind);
}

function removeBg(): void {
  if (!store) return;
  commit({ type: 'setBackground', background: null });
  bgDraft = null;
  requestRender();
  syncBgPanel();
}

function editBg(patch: Partial<BgStyle>): void {
  const base = currentBg();
  if (!base) return;
  bgDraft = { ...base, ...patch };
  if (bgLibrary.autoBalance && patch.padding === undefined) bgDraft.padding = autoPadding();
  requestRender();
}

function commitBgDraft(): void {
  if (!bgDraft) return;
  applyBgStyle(bgDraft, bgLabel, kindOfStyle(bgDraft));
}

function bgLook(colors: [string, string] | null, wallpaper?: string, blur?: number): string {
  if (blur) return `b:${blur}`;
  if (wallpaper) return `w:${wallpaper}`;
  return colors ? `c:${colors[0]}|${colors[1]}` : '';
}

function paintSwatch(
  node: HTMLElement,
  colors: [string, string] | null,
  wallpaper?: string,
  blur?: number,
): void {
  if (blur) {
    // 模糊预设用当前截图做样张:用户看到的就是自己的图糊掉的样子
    const img = store ? (resolveImage(store.doc.imageKey) as HTMLImageElement | undefined) : null;
    const canvas = document.createElement('canvas');
    canvas.width = 112;
    canvas.height = 76;
    const ctx = canvas.getContext('2d');
    if (ctx && img && img.naturalWidth > 0) {
      const scale = Math.max(canvas.width / img.naturalWidth, canvas.height / img.naturalHeight);
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      ctx.filter = `blur(${2 + blur * 2.5}px)`;
      ctx.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      ctx.filter = 'none';
      ctx.fillStyle = 'rgba(10, 12, 18, 0.12)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else if (ctx) {
      const g = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      g.addColorStop(0, '#5b6b8c');
      g.addColorStop(1, '#2b3244');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    node.appendChild(canvas);
    return;
  }
  const def = wallpaper ? WALLPAPERS[wallpaper] : undefined;
  if (def) {
    const canvas = document.createElement('canvas');
    canvas.width = 112;
    canvas.height = 76;
    const ctx = canvas.getContext('2d');
    if (ctx) paintWallpaper(ctx, def, canvas.width, canvas.height);
    node.appendChild(canvas);
    return;
  }
  if (!colors) return;
  node.style.background =
    colors[0] === colors[1]
      ? colors[0]
      : `linear-gradient(135deg, ${colors[0]}, ${colors[1]})`;
}

function toggleBgPanel(): void {
  bgOpen = !bgOpen;
  el.bgPanel.hidden = !bgOpen;
  if (bgOpen) syncBgPanel();
  updateUiState();
  syncStageInsets();
}

function bgSection(text: string, trailing?: HTMLElement): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'bg-section';
  const label = document.createElement('span');
  label.textContent = text;
  row.appendChild(label);
  if (trailing) row.appendChild(trailing);
  return row;
}

function bgRange(
  label: string,
  id: string,
  min: number,
  max: number,
  field: 'padding' | 'radius' | 'outerRadius',
): HTMLLabelElement {
  const row = document.createElement('label');
  row.className = 'bg-row';
  const name = document.createElement('span');
  name.className = 'bg-row-label';
  name.textContent = label;
  const input = document.createElement('input');
  input.type = 'range';
  input.id = id;
  input.min = String(min);
  input.max = String(max);
  input.step = '1';
  const out = document.createElement('span');
  out.className = 'bg-row-val';
  input.addEventListener('input', () => {
    const value = Number(input.value);
    out.textContent = String(value);
    editBg({ [field]: value });
  });
  input.addEventListener('change', () => commitBgDraft());
  row.append(name, input, out);
  return row;
}

function bgCheck(label: string, id: string, onChange: (on: boolean) => void): HTMLLabelElement {
  const wrap = document.createElement('label');
  wrap.className = 'bg-check';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = id;
  input.addEventListener('change', () => onChange(input.checked));
  wrap.append(input, document.createTextNode(label));
  return wrap;
}

function bgChip(recipe: BgRecipe, id: string): HTMLButtonElement {
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'bg-chip';
  chip.id = id;
  chip.dataset.tip = recipe.label;
  chip.dataset.look = bgLook(recipe.colors, recipe.wallpaper, recipe.blur);
  paintSwatch(chip, recipe.colors, recipe.wallpaper, recipe.blur);
  chip.addEventListener('click', () => applyBgRecipe(recipe));
  return chip;
}

function renderBgGrid(): void {
  const grid = $<HTMLDivElement>('#bg-grid');
  grid.innerHTML = '';
  grid.className = `bg-grid bg-grid-${bgKind}`;
  for (const p of BG_PRESETS[bgKind]) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'bg-cell';
    cell.id = `bg-${p.id}`;
    cell.dataset.tip = p.label;
    cell.dataset.look = bgLook(p.colors, p.wallpaper, p.blur);
    cell.setAttribute('aria-label', p.label);
    paintSwatch(cell, p.colors, p.wallpaper, p.blur);
    cell.addEventListener('click', () => applyBgPreset(p));
    grid.appendChild(cell);
  }
}

function bgNote(text: string): HTMLSpanElement {
  const note = document.createElement('span');
  note.className = 'bg-note';
  note.textContent = text;
  return note;
}

function renderBgStrips(): void {
  const recent = $<HTMLDivElement>('#bg-recent');
  recent.innerHTML = '';
  if (bgLibrary.recent.length === 0) recent.appendChild(bgNote('用过的背景会留在这里'));
  bgLibrary.recent.forEach((recipe, i) => {
    recent.appendChild(bgChip(recipe, `bg-recent-${i}`));
  });

  const saved = $<HTMLDivElement>('#bg-saved');
  saved.innerHTML = '';
  if (bgLibrary.saved.length === 0) saved.appendChild(bgNote('保存后可在新截图一键复用'));
  bgLibrary.saved.forEach((recipe, i) => {
    const item = document.createElement('div');
    item.className = 'bg-saved-item';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'bg-del';
    del.id = `bg-saved-del-${i}`;
    del.dataset.tip = '删除预设';
    del.innerHTML = iconSvg('close');
    del.addEventListener('click', () => {
      bgLibrary.saved.splice(i, 1);
      persistBgLibrary();
      syncBgPanel();
    });
    item.append(bgChip(recipe, `bg-saved-${i}`), del);
    saved.appendChild(item);
  });
}

function syncBgActive(): void {
  const bg = currentBg();
  const look = bg ? bgLook(bg.colors, bg.wallpaper, bg.blur) : '';
  for (const chip of el.bgPanel.querySelectorAll<HTMLElement>('.bg-cell, .bg-chip')) {
    const active = look !== '' && chip.dataset.look === look;
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-pressed', String(active));
  }
}

function syncBgPanel(): void {
  if (!bgOpen) return;
  const bg = currentBg();
  for (const kind of ['gradient', 'wallpaper', 'blur', 'solid'] as const) {
    $<HTMLButtonElement>(`#bg-tab-${kind}`).classList.toggle('active', bgKind === kind);
  }
  renderBgGrid();
  renderBgStrips();
  syncBgActive();

  const setRange = (id: string, value: number | null) => {
    const input = $<HTMLInputElement>(id);
    const out = input.parentElement?.querySelector('.bg-row-val');
    input.disabled = !bg || (id === '#bg-padding' && bgLibrary.autoBalance);
    input.value = String(value ?? 0);
    if (out) out.textContent = value === null ? '--' : String(value);
  };
  setRange('#bg-padding', bg?.padding ?? null);
  setRange('#bg-radius', bg?.radius ?? null);
  setRange('#bg-outer', bg?.outerRadius ?? null);

  const shadow = $<HTMLInputElement>('#bg-shadow');
  shadow.checked = bg?.shadow ?? true;
  shadow.disabled = !bg;
  $<HTMLInputElement>('#bg-auto-balance').checked = bgLibrary.autoBalance;
  $<HTMLInputElement>('#bg-auto-frame').checked = bgLibrary.autoFrame;
  $<HTMLButtonElement>('#bg-save').disabled = !bg;
  $<HTMLButtonElement>('#bg-reset').disabled = !bg;
}

function buildBgPanel(): void {
  el.bgPanel.innerHTML = '';

  const head = document.createElement('div');
  head.className = 'panel-head';
  const title = document.createElement('span');
  title.className = 'panel-title';
  title.textContent = '背景';
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'act bg-reset';
  reset.id = 'bg-reset';
  reset.dataset.tip = '移除背景';
  reset.textContent = '原图';
  reset.addEventListener('click', () => removeBg());
  const headActions = document.createElement('div');
  headActions.className = 'panel-actions';
  headActions.appendChild(reset);
  head.append(title, headActions);
  el.bgPanel.appendChild(head);

  const seg = document.createElement('div');
  seg.className = 'seg';
  for (const [kind, label] of [
    ['gradient', '渐变'],
    ['wallpaper', '壁纸'],
    ['blur', '模糊'],
    ['solid', '纯色'],
  ] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'seg-item';
    button.id = `bg-tab-${kind}`;
    button.textContent = label;
    button.addEventListener('click', () => {
      bgKind = kind;
      syncBgPanel();
    });
    seg.appendChild(button);
  }
  el.bgPanel.appendChild(seg);

  const grid = document.createElement('div');
  grid.className = 'bg-grid';
  grid.id = 'bg-grid';
  el.bgPanel.appendChild(grid);

  el.bgPanel.appendChild(bgSection('最近'));
  const recent = document.createElement('div');
  recent.className = 'bg-strip';
  recent.id = 'bg-recent';
  el.bgPanel.appendChild(recent);

  const saveButton = document.createElement('button');
  saveButton.type = 'button';
  saveButton.className = 'bg-add';
  saveButton.id = 'bg-save';
  saveButton.dataset.tip = '保存当前背景';
  saveButton.setAttribute('aria-label', '保存当前背景');
  saveButton.innerHTML = iconSvg('plus');
  saveButton.addEventListener('click', () => {
    const bg = currentBg();
    if (!bg) return;
    const recipe = recipeOf(bg, bgLabel, kindOfStyle(bg));
    bgLibrary.saved = [recipe, ...bgLibrary.saved.filter((r) => !sameLook(r, recipe))].slice(
      0,
      MAX_SAVED,
    );
    persistBgLibrary();
    syncBgPanel();
  });
  el.bgPanel.appendChild(bgSection('保存', saveButton));
  const saved = document.createElement('div');
  saved.className = 'bg-strip';
  saved.id = 'bg-saved';
  el.bgPanel.appendChild(saved);

  const controls = document.createElement('div');
  controls.className = 'bg-controls';
  controls.append(
    bgRange('边距', 'bg-padding', 0, 120, 'padding'),
    bgRange('圆角', 'bg-radius', 0, 48, 'radius'),
    bgRange('外框圆角', 'bg-outer', 0, 120, 'outerRadius'),
  );
  const toggles = document.createElement('div');
  toggles.className = 'bg-toggles';
  toggles.append(
    bgCheck('阴影', 'bg-shadow', (on) => {
      const bg = currentBg();
      if (!bg) return;
      applyBgStyle({ ...bg, shadow: on }, bgLabel, kindOfStyle(bg));
    }),
    bgCheck('自动平衡', 'bg-auto-balance', (on) => {
      bgLibrary.autoBalance = on;
      persistBgLibrary();
      const bg = currentBg();
      if (on && bg) applyBgStyle({ ...bg, padding: autoPadding() }, bgLabel, kindOfStyle(bg));
      else syncBgPanel();
    }),
    bgCheck('新截图自动套用', 'bg-auto-frame', (on) => {
      bgLibrary.autoFrame = on;
      persistBgLibrary();
    }),
  );
  controls.appendChild(toggles);
  el.bgPanel.appendChild(controls);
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

let loadSeq = 0;
/** 「取字」模式:图还在解码时先记下来,载入完成后再跑 OCR */
let ocrPending = false;

/** 打开工程后编号从已有最大值继续,不会和旧标注撞号 */
function nextCounter(doc: Doc): number {
  let max = 0;
  for (const shape of doc.shapes) {
    if (shape.kind === 'counter') max = Math.max(max, shape.counterValue ?? 0);
  }
  return max + 1;
}

/**
 * 载入底图。projectDoc 有值时是「打开工程」:保留裁剪/背景/标注,
 * 不走新截图的自动套用背景。底图尺寸必须和文档记录一致,否则坐标全错。
 */
async function loadIntoEditor(path: string, projectDoc?: Doc): Promise<void> {
  const seq = ++loadSeq;
  let img: HTMLImageElement;
  try {
    img = await loadImage(path);
  } catch (err) {
    console.error(err);
    return;
  }
  // 连续截图时解码可能乱序完成:只认最新发起的那一次
  if (seq !== loadSeq) return;
  closeOcr(); // 换了图,上一张的识别结果不再相关
  const size = { width: img.naturalWidth, height: img.naturalHeight };
  if (
    projectDoc &&
    (projectDoc.size.width !== size.width || projectDoc.size.height !== size.height)
  ) {
    toast('工程记录的底图尺寸与图片不一致,无法打开');
    return;
  }
  const doc = projectDoc ?? createDoc(path, size);
  doc.imageKey = path;
  doc.size = size;
  // 只有新截图才自动套用上次成品背景;工程文件保留自己的背景
  if (!projectDoc && bgLibrary.autoFrame && bgLibrary.last) {
    doc.background = styleOf(bgLibrary.last);
    if (bgLibrary.autoBalance) doc.background.padding = autoPaddingFor(size);
  }
  images = new Map([[path, img]]);
  store = new EditorStore(doc);
  staged = { path: isPristine(doc) ? path : null, dirty: !isPristine(doc) };
  counter = projectDoc ? nextCounter(doc) : 1;
  draft = null;
  cropDraft = null;
  bgDraft = null;

  // 线宽随图像分辨率自适应(4K 图上 3px 的线看不见);具体选哪一档由用户记忆决定
  const base = Math.max(2, Math.round(size.width / 960));
  widths = [base, base * 2, base * 4];

  el.empty.hidden = true;
  el.stage.hidden = false;
  el.toolbar.hidden = false;
  el.actions.hidden = false;
  if (zoomPill) zoomPill.hidden = false;
  zoom = 'fit';
  buildToolOptions();
  syncBgPanel();
  render();
  applyZoom();
  if (ocrPending) {
    ocrPending = false;
    void doOcr();
  }
}

/* ---------- 指针 → 图像坐标 ---------- */
window.addEventListener('resize', () => {
  syncStageInsets();
});

function imagePos(e: PointerEvent | MouseEvent): { x: number; y: number } {
  const rect = el.canvas.getBoundingClientRect();
  const fx = el.canvas.width / rect.width;
  const fy = el.canvas.height / rect.height;
  const crop = store?.doc.crop;
  // 画布 = 留白 + 图像 - 裁剪原点;标注坐标要减掉留白
  const pad = currentBg()?.padding ?? 0;
  return {
    x: (e.clientX - rect.left) * fx + (crop?.x ?? 0) - pad,
    y: (e.clientY - rect.top) * fy + (crop?.y ?? 0) - pad,
  };
}

/** 画布显示比例:1 文档像素对应多少 CSS 像素 */
function viewScale(): number {
  const rect = el.canvas.getBoundingClientRect();
  return el.canvas.width ? rect.width / el.canvas.width : 1;
}

/** 命中/拖动阈值都换算到屏幕像素;100% 与 400% 缩放下手感一致 */
function hitTolerance(): number {
  return 5 / viewScale();
}
function dragSlop(): number {
  return 3 / viewScale();
}

function cssFromImage(x: number, y: number): { left: number; top: number } {
  const rect = el.canvas.getBoundingClientRect();
  const fx = rect.width / el.canvas.width;
  const fy = rect.height / el.canvas.height;
  const crop = store?.doc.crop;
  const pad = currentBg()?.padding ?? 0;
  return {
    left: (x - (crop?.x ?? 0) + pad) * fx,
    top: (y - (crop?.y ?? 0) + pad) * fy,
  };
}

function beginDraft(pos: { x: number; y: number }): void {
  const shape: Shape = {
    id: newId('s'),
    kind: tool as ShapeKind,
    points: [pos, pos],
    color: color(),
    strokeWidth: strokeWidth(),
  };
  if (tool === 'pencil' || tool === 'highlighter') shape.points = [pos];
  if (tool === 'magnifier') {
    shape.zoom = settings.magnifier.zoom;
    shape.lensShape = settings.magnifier.lensShape;
    shape.strokeWidth = settings.magnifier.strokeWidth;
  }
  if (tool === 'spotlight') {
    shape.dim = settings.spotlight.dim;
    shape.feather = settings.spotlight.feather;
    shape.strokeWidth = settings.spotlight.strokeWidth;
    shape.blend = settings.spotlight.blend;
  }
  if (tool === 'blur' || tool === 'pixelate') {
    shape.strength = settings.effects[tool];
  }
  draft = shape;
}

function extendDraft(pos: { x: number; y: number }): void {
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
  if (d.kind === 'counter') {
    // 拉得太短当单击,不生成没有意义的引线
    if (d.points.length > 1) {
      const [a, b] = d.points;
      if (Math.hypot(a.x - b.x, a.y - b.y) < 4) d.points = [a];
    }
    commit({ type: 'addShape', shape: d });
    counter += 1;
    requestRender();
    return;
  }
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
  commit({ type: 'addShape', shape: d });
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
  document.body.classList.add('canvas-drag');
  if (tool === 'select') {
    const hit = hitTest(store.doc, pos, hitTolerance());
    selectedId = hit;
    const origin = hit ? store.doc.shapes.find((s) => s.id === hit) : undefined;
    moving = hit && origin ? { id: hit, start: pos, origin } : null;
    moveDraft = null;
    propDraft = null;
    buildToolOptions();
  } else if (tool === 'crop') {
    cropDraft = { x: pos.x, y: pos.y, width: 0, height: 0 };
  } else if (tool === 'counter') {
    // 单击落编号,拖动则从编号拉出引线箭头;统一在 pointerup 提交
    draft = {
      id: newId('s'),
      kind: 'counter',
      points: [pos],
      color: color(),
      fontSize: settings.counter.fontSize,
      strokeWidth: Math.max(2, Math.round(settings.counter.fontSize * 0.1)),
      counterValue: counter,
    };
  } else if (tool === 'text') {
    openTextEntry(pos);
  } else {
    beginDraft(pos);
  }
  requestRender();
});

el.canvas.addEventListener('pointermove', (e) => {
  // 拖拽期间只认按下的指针:窗口出现/移动时,系统会把物理光标所在位置补一条
  // buttons=0 的 pointermove,它不属于这次拖拽,混进来会把形状拉到一个无关的点
  if (!dragging || !store || e.buttons === 0) return;
  const pos = imagePos(e);
  if (tool === 'select' && moving) {
    const dx = pos.x - moving.start.x;
    const dy = pos.y - moving.start.y;
    // 滞回:越过阈值后整段拖拽保持有效,指针回到起点附近也不会突然取消
    if (moveDraft || Math.hypot(dx, dy) > dragSlop()) {
      moveDraft = {
        ...moving.origin,
        points: moving.origin.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
      };
    }
  } else if (tool === 'crop' && cropDraft) {
    const anchor = { x: cropDraft.x, y: cropDraft.y };
    cropDraft = normalizeRect(anchor, pos);
  } else if (tool === 'counter' && draft?.kind === 'counter') {
    // 与选区移动同一阈值:手抖几像素仍算单击,不生成引线
    const origin = draft.points[0];
    if (draft.points.length < 2) {
      if (Math.hypot(pos.x - origin.x, pos.y - origin.y) > dragSlop()) draft.points.push(pos);
    } else {
      draft.points[1] = pos;
    }
  } else if (tool === 'pencil' || tool === 'highlighter') {
    // 手写/荧光笔用合并事件:一帧内的中间采样点都收进来,快速划动不会断成折线
    const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const events: Array<PointerEvent | MouseEvent> = coalesced.length > 0 ? coalesced : [e];
    const minStep = 0.75 / viewScale();
    for (const ev of events) {
      const p = imagePos(ev);
      const last = draft?.points[draft.points.length - 1];
      if (last && Math.hypot(p.x - last.x, p.y - last.y) < minStep) continue;
      extendDraft(p);
    }
  } else {
    extendDraft(pos);
  }
  requestRender();
});

/**
 * pointerup 挂在 window 上:指针捕获偶尔会被系统释放(切窗/焦点变化),
 * 只监听 canvas 会漏掉松手,形状就永远悬在草稿态。
 */
window.addEventListener('pointerup', (e) => {
  if (!dragging) return;
  dragging = false;
  document.body.classList.remove('canvas-drag');
  const pos = imagePos(e);
  if (tool === 'select') {
    const source = moving;
    moving = null;
    if (source && moveDraft) {
      commit({ type: 'updateShape', id: source.id, patch: { points: moveDraft.points } });
      moveDraft = null;
      requestRender();
    }
    return;
  }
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

/** 系统手势/切换窗口打断拖拽:清掉草稿,别把半截形状留在画布上 */
function cancelPointerGesture(): void {
  if (!dragging) return;
  dragging = false;
  document.body.classList.remove('canvas-drag');
  draft = null;
  moveDraft = null;
  moving = null;
  if (cropDraft) {
    cropDraft = null;
    hideCropBar();
  }
  requestRender();
}
el.canvas.addEventListener('pointercancel', cancelPointerGesture);

// 双击文字进入二次编辑;选中工具下才有"对象"的概念
el.canvas.addEventListener('dblclick', (e) => {
  if (!store || tool !== 'select') return;
  const pos = imagePos(e);
  const hit = hitTest(store.doc, pos, hitTolerance());
  const shape = hit ? store.doc.shapes.find((s) => s.id === hit) : undefined;
  if (shape?.kind === 'text') {
    selectedId = shape.id;
    // 点击过程中属性条可能因第一次 pointerdown 的重建而变化,这里以最终选中的对象为准
    buildToolOptions();
    openTextEntry(shape.points[0], shape);
    requestRender();
  }
});

/* ---------- 文字输入 ---------- */
function openTextEntry(pos: { x: number; y: number }, existing?: Shape): void {
  editingTextId = existing?.id ?? null;
  const fontSize = existing?.fontSize ?? settings.text.fontSize;
  const fontFamily = existing?.fontFamily ?? textFont();
  const background = existing
    ? existing.backgroundColor ?? 'var(--panel)'
    : settings.text.backgroundColor ?? 'var(--panel)';
  const radius = existing?.cornerRadius ?? settings.text.cornerRadius;
  const { left, top } = cssFromImage(pos.x, pos.y);
  const scale = el.canvas.getBoundingClientRect().width / el.canvas.width;
  const cssSize = fontSize * scale;
  el.textEntry.style.left = `${left}px`;
  el.textEntry.style.top = `${top}px`;
  el.textEntry.style.fontSize = `${Math.max(12, cssSize)}px`;
  el.textEntry.style.fontFamily = fontFamily;
  el.textEntry.style.background = background;
  el.textEntry.style.borderRadius = `${Math.max(0, radius * scale)}px`;
  el.textEntry.hidden = false;
  el.textEntry.dataset.at = `${pos.x},${pos.y}`;
  el.textEntry.value = existing?.text ?? '';
  el.textEntry.focus();
  if (existing) el.textEntry.select();
}

el.textEntry.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    const text = el.textEntry.value.trim();
    const at = el.textEntry.dataset.at ?? '';
    const [x, y] = at.split(',').map(Number);
    const id = editingTextId;
    closeTextEntry();
    if (!store) return;
    if (id) {
      if (text) {
        commit({ type: 'updateShape', id, patch: { text } });
      } else {
        commit({ type: 'removeShape', id });
        selectedId = null;
      }
      if (tool === 'select') buildToolOptions();
      requestRender();
      return;
    }
    if (text) {
      commit({
        type: 'addShape',
        shape: {
          id: newId('s'),
          kind: 'text',
          points: [{ x, y }],
          text,
          color: color(),
          fontSize: settings.text.fontSize,
          fontFamily: textFont(),
          backgroundColor: settings.text.backgroundColor ?? undefined,
          cornerRadius: settings.text.cornerRadius,
        },
      });
      requestRender();
    }
  } else if (e.key === 'Escape') {
    closeTextEntry();
    requestRender();
  }
});

function closeTextEntry(): void {
  el.textEntry.hidden = true;
  el.textEntry.value = '';
  editingTextId = null;
  el.canvas.focus();
}

/* ---------- 裁剪 ---------- */
function showCropBar(): void {
  const rect = el.canvas.getBoundingClientRect();
  const f = rect.width / el.canvas.width;
  const crop = store?.doc.crop;
  const pad = currentBg()?.padding ?? 0;
  const left = (cropDraft!.x - (crop?.x ?? 0) + pad) * f + rect.left;
  const top = (cropDraft!.y + cropDraft!.height - (crop?.y ?? 0) + pad) * f + rect.top;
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
  commit({ type: 'setCrop', rect: cropDraft });
  cropDraft = null;
  hideCropBar();
  // 自动平衡的边距跟着裁剪后的短边走,不会因为裁掉一条边而失衡
  const bg = store.doc.background;
  if (bg && bgLibrary.autoBalance) {
    const padding = autoPadding();
    if (padding !== bg.padding) commit({ type: 'setBackground', background: { ...bg, padding } });
  }
  requestRender();
}

function cancelCrop(): void {
  cropDraft = null;
  hideCropBar();
  requestRender();
}

/* ---------- 撤销重做 / 导出 ---------- */
function pruneSelection(): void {
  if (selectedId && !store?.doc.shapes.some((s) => s.id === selectedId)) {
    selectedId = null;
    moveDraft = null;
    propDraft = null;
    moving = null;
    if (tool === 'select') buildToolOptions();
  }
}

function undo(): void {
  if (store?.undo()) markDirty();
  pruneSelection();
  requestRender();
}
function redo(): void {
  if (store?.redo()) markDirty();
  pruneSelection();
  requestRender();
}

/** 导出与预览同源:永远走 renderDoc */
async function encodeDoc(doc: Doc): Promise<Uint8Array> {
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
  if (!store) return;
  try {
    await snap.exportCopy(await encodeDoc(store.doc));
    toast('已复制 PNG');
  } catch (err) {
    toast(`复制失败:${String(err)}`);
  }
}

async function doSave(): Promise<{ path: string }> {
  if (!store) return { path: '' };
  try {
    const path = await snap.exportSaveAs(await encodeDoc(store.doc));
    if (path) {
      // 保存后把"文件在哪、还能做什么"说清楚;编辑器不关,继续编辑或点完成交付
      toast(`已保存 ${path.split('/').pop()} · 可继续编辑`, {
        label: '在访达中显示',
        run: () => void snap.reveal(path),
      });
    }
    return { path: path ?? '' };
  } catch (err) {
    toast(`保存失败:${String(err)}`);
    return { path: '' };
  }
}

/**
 * 保存工程:doc.json(标注 + 裁剪 + 背景)+ image.png 打进 .snapmate。
 * Doc 里的 imageKey 由 serializeProject 改写成包内成员名,换目录也能打开。
 */
async function doSaveProject(): Promise<string> {
  if (!store) return '';
  try {
    const path = await snap.saveProject(serializeProject(store.doc), store.doc.imageKey);
    if (path) {
      toast(`已保存工程 ${path.split('/').pop()}`, {
        label: '在访达中显示',
        run: () => void snap.reveal(path),
      });
    }
    return path ?? '';
  } catch (err) {
    toast(`工程保存失败:${String(err)}`);
    return '';
  }
}

/** 完成 = 复制最终画面并收起编辑器;从速览卡进来的会回到速览卡(CleanShot 的 Done) */
async function doDone(): Promise<void> {
  if (!store) return;
  try {
    await snap.finishEditor(await encodeDoc(store.doc));
  } catch (err) {
    toast(`完成失败:${String(err)}`);
  }
}

/** 贴的是标注后的样子,不是原图 */
async function doPin(): Promise<void> {
  if (!store) return;
  try {
    if (isPristine(store.doc)) await snap.pin(store.doc.imageKey);
    else await snap.pinRendered(await encodeDoc(store.doc));
    toast('已贴在屏幕最前');
  } catch (err) {
    toast(`贴图失败:${String(err)}`);
  }
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(msg: string, action?: { label: string; run: () => void }): void {
  el.toast.innerHTML = '';
  el.toast.appendChild(document.createTextNode(msg));
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-action';
    button.textContent = action.label;
    button.addEventListener('click', () => {
      action.run();
      el.toast.classList.remove('show');
    });
    el.toast.appendChild(button);
  }
  el.toast.classList.toggle('has-action', !!action);
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), action ? 4200 : 1600);
}

/* ---------- 工具切换 / 快捷键 ---------- */
function setTool(next: Tool): void {
  tool = next;
  if (tool !== 'crop') cancelCrop();
  closeTextEntry();
  selectedId = null;
  moveDraft = null;
  moving = null;
  propDraft = null;
  bgOpen = false;
  bgDraft = null;
  el.bgPanel.hidden = true;
  buildToolOptions();
  requestRender();
}

const TOOL_KEYS: Record<string, Tool> = {
  v: 'select',
  a: 'arrow',
  r: 'rect',
  o: 'ellipse',
  l: 'line',
  p: 'pencil',
  h: 'highlighter',
  t: 'text',
  c: 'counter',
  m: 'magnifier',
  b: 'blur',
  i: 'pixelate',
  s: 'spotlight',
  x: 'crop',
};

document.addEventListener('keydown', (e) => {
  if (!store || !el.textEntry.hidden) return;
  const meta = e.metaKey || e.ctrlKey;
  if (e.target === el.ocrText) {
    // 识别结果框里:带修饰键的按键(⌘C / ⌘A…)和方向键留给文本选择;
    // 无修饰键的单个字母对只读文本框没意义,当成工具快捷键并把焦点交还画布
    if (e.key === 'Escape') {
      closeOcr();
      return;
    }
    if (meta || e.altKey || e.key.length !== 1 || e.key === ' ') return;
    el.ocrText.blur();
  }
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
  if (meta && e.key === 'Enter') {
    e.preventDefault();
    void doDone();
    return;
  }
  if (meta && (e.key === '=' || e.key === '+')) {
    e.preventDefault();
    stepZoom(1);
    return;
  }
  if (meta && e.key === '-') {
    e.preventDefault();
    stepZoom(-1);
    return;
  }
  if (meta && e.key === '0') {
    e.preventDefault();
    setZoom('fit');
    return;
  }
  if (meta && e.key.toLowerCase() === 'c') {
    e.preventDefault();
    void doCopy();
    return;
  }
  if (meta && e.key.toLowerCase() === 'p') {
    e.preventDefault();
    void doPin();
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
    e.preventDefault();
    deleteSelected();
    return;
  }
  if (meta && (e.key === '[' || e.key === ']' || e.key === '{' || e.key === '}') && selectedId) {
    e.preventDefault();
    const forward = e.key === ']' || e.key === '}';
    const jump = e.shiftKey || e.key === '{' || e.key === '}';
    moveSelectedLayer(jump ? (forward ? 'front' : 'back') : forward ? 'forward' : 'backward');
    return;
  }
  if (e.key === 'Enter' && cropDraft) {
    e.preventDefault();
    applyCrop();
    return;
  }
  if (e.key === 'Escape') {
    if (bgOpen) {
      bgOpen = false;
      el.bgPanel.hidden = true;
      if (bgDraft) {
        bgDraft = null;
        requestRender();
      }
      return;
    }
    if (selectedId) {
      selectedId = null;
      propDraft = null;
      if (tool === 'select') buildToolOptions();
      requestRender();
      return;
    }
    if (cropDraft) cancelCrop();
    else draft = null;
    requestRender();
    return;
  }
  const t = TOOL_KEYS[e.key.toLowerCase()];
  if (t && !meta) {
    // 鼠标点过工具按钮后焦点还留在上面,再按快捷键会让它同时亮起 focus 环,像两个工具都激活
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.closest('#toolbar')) focused.blur();
    setTool(t);
  }
});

/* ---------- 入口 ---------- */
buildCaptureModes();
buildCaptureOptions();
buildToolbar();
$('#open-history').addEventListener('click', () => snap.openHistory());
const settingsBtn = $<HTMLButtonElement>('#open-settings');
settingsBtn.innerHTML = iconSvg('gear');
settingsBtn.dataset['tip'] = '设置';
settingsBtn.addEventListener('click', () => snap.openSettings());
void refreshRecent();
// 从其它窗口/应用回来时刷新最近截图(空状态才需要)
window.addEventListener('focus', () => {
  if (!el.empty.hidden) void refreshRecent();
});
snap.onImage((path) => void loadIntoEditor(path));
snap.onProject(({ imagePath, docJson }) => {
  let doc: Doc | null = null;
  try {
    doc = parseProject(JSON.parse(docJson));
  } catch {
    // JSON 坏了与结构不对同样处理
  }
  if (!doc) {
    toast('工程文件内容无效');
    return;
  }
  void loadIntoEditor(imagePath, doc);
});
snap.onSaveProjectRequest(() => void doSaveProject());

// 把 .snapmate 拖进窗口 = 打开工程;其它文件仍交给各窗口原有逻辑
const isProjectFile = (file: File | undefined): boolean =>
  Boolean(file && file.name.toLowerCase().endsWith('.snapmate'));
window.addEventListener('dragover', (event) => {
  if (isProjectFile(event.dataTransfer?.files[0])) event.preventDefault();
});
window.addEventListener('drop', (event) => {
  const file = event.dataTransfer?.files[0];
  if (!isProjectFile(file)) return;
  event.preventDefault();
  const path = snap.pathForFile(file);
  if (path) void snap.openProject(path);
});
// 主进程总是紧跟着 capture:image 发这一条;等新图载入完成再识别,不能拿旧 store 凑数
snap.onOcrRequest(() => {
  ocrPending = true;
});

if (isTest) {
  window.__snapmateEditor = {
    doc: () => store?.doc ?? null,
    tool: () => tool,
    settings: () => settings,
    save: () => doSave(),
    saveProject: () => doSaveProject(),
    copy: async () => {
      await doCopy();
    },
    stagedPath: () => staged.path,
    /** OCR 面板当前状态;面板关着时为空串 */
    ocrState: () => (el.ocrPanel.hidden ? '' : el.ocrPanel.dataset.state ?? ''),
    ocrStat: () => el.ocrStat.textContent ?? '',
    /** 视觉审计:把当前文档渲染成 base64 PNG(不走保存对话框) */
    renderPngBase64: async () => {
      if (!store) return '';
      const bytes = await encodeDoc(store.doc);
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    },
  };
}
