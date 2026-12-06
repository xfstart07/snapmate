/**
 * SnapMate 图标:18×18 线性风格,stroke 跟随 currentColor。
 * 所有窗口共用这一套,保证工具条 / 历史页 / 贴图是同一个产品。
 */
const S = 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';
const svg = (body: string) => `<svg viewBox="0 0 18 18" ${S}>${body}</svg>`;

export const ICONS = {
  /* ---- 标注工具 ---- */
  pointer: svg('<path d="M4.5 3.2l9.2 6.6-4.3.7 1.8 4.3-1.7.7-1.8-4.3-3.2 3z"/>'),
  arrow: svg('<path d="M4 14L14 4"/><path d="M8 4h6v6"/>'),
  rect: svg('<rect x="3" y="4.5" width="12" height="9" rx="1.5"/>'),
  ellipse: svg('<circle cx="9" cy="9" r="6"/>'),
  line: svg('<path d="M3.5 14.5L14.5 3.5"/>'),
  pencil: svg('<path d="M12.2 3.2a2 2 0 0 1 2.8 2.8L6.4 14.6l-3.9 1 1-3.9z"/>'),
  highlighter: svg('<path d="M10.2 3.4l4.4 4.4-6.2 6.2H5.2v-3.2z"/><path d="M3 15.5h12"/>'),
  text: svg('<path d="M4 4.5h10"/><path d="M9 4.5V14"/>'),
  counter: svg('<circle cx="9" cy="9" r="6"/><path d="M7.8 7.2L9.4 6v6"/>'),
  magnifier: svg(
    '<circle cx="7.6" cy="7.6" r="4.6"/><path d="M11 11l4.4 4.4"/><path d="M5.4 7.6h4.4M7.6 5.4v4.4"/>',
  ),
  crop: svg('<path d="M5.5 2v10a.5.5 0 0 0 .5.5h10"/><path d="M2 5.5h10a.5.5 0 0 1 .5.5v10"/>'),

  /* ---- 修饰 ---- */
  blur: svg('<path d="M9 2.8c2.6 3.1 4.2 5.2 4.2 7.2a4.2 4.2 0 1 1-8.4 0c0-2 1.6-4.1 4.2-7.2z"/>'),
  pixelate: svg(
    '<rect x="3" y="3" width="5" height="5" rx="1"/><rect x="10" y="3" width="5" height="5" rx="1"/><rect x="3" y="10" width="5" height="5" rx="1"/><rect x="10" y="10" width="5" height="5" rx="1"/>',
  ),
  spotlight: svg('<circle cx="9" cy="9" r="3.2"/><path d="M9 2v2.2M9 13.8V16M2 9h2.2M13.8 9H16"/>'),
  backdrop: svg('<rect x="5.5" y="2.5" width="10" height="10" rx="1.5"/><path d="M3 5.5v8A1.5 1.5 0 0 0 4.5 15h8"/>'),

  /* ---- 通用 ---- */
  undo: svg('<path d="M7 4.5L4 7.5l3 3"/><path d="M4 7.5h6.5a3.5 3.5 0 0 1 3.5 3.5v2"/>'),
  redo: svg('<path d="M11 4.5l3 3-3 3"/><path d="M14 7.5H7.5A3.5 3.5 0 0 0 4 11v2"/>'),
  copy: svg('<rect x="6" y="6" width="9" height="9" rx="1.5"/><path d="M4 12a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2"/>'),
  save: svg('<path d="M9 2.5V10"/><path d="M6 7.5l3 3 3-3"/><path d="M3 12v1.5A1.5 1.5 0 0 0 4.5 15h9a1.5 1.5 0 0 0 1.5-1.5V12"/>'),
  folder: svg('<path d="M2.5 5.8A1.8 1.8 0 0 1 4.3 4h2.4l1.5 1.7H14a1.5 1.5 0 0 1 1.5 1.5v6A1.5 1.5 0 0 1 14 14.7H4.3a1.8 1.8 0 0 1-1.8-1.8z"/>'),
  share: svg('<path d="M9 10.5V2.8"/><path d="M6 5.2l3-2.7 3 2.7"/><path d="M3.5 9.5v4A1.5 1.5 0 0 0 5 15h8a1.5 1.5 0 0 0 1.5-1.5v-4"/>'),
  check: svg('<path d="M3.5 9.5l3.5 3.5 7.5-8"/>'),
  close: svg('<path d="M4.5 4.5l9 9M13.5 4.5l-9 9"/>'),
  plus: svg('<path d="M9 3.5v11M3.5 9h11"/>'),
  trash: svg(
    '<path d="M3.5 5.5h11"/><path d="M7 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5"/><path d="M5 5.5l.7 8.2a1.5 1.5 0 0 0 1.5 1.4h3.6a1.5 1.5 0 0 0 1.5-1.4l.7-8.2"/><path d="M7.5 8.5v3.5M10.5 8.5v3.5"/>',
  ),
  history: svg(
    '<path d="M3.2 7.2A6.2 6.2 0 1 1 3 10.4"/><path d="M3 3.8v3.7h3.7"/><path d="M9 5.8V9.3l2.4 1.5"/>',
  ),
  pin: svg(
    '<path d="M6.5 3.5A1.5 1.5 0 0 1 8 2h2a1.5 1.5 0 0 1 1.5 1.5V7l2 2.2v1.3h-7V9.2L8.5 7V3.5"/><path d="M9 10.5V15.5"/>',
  ),
  mergeX: svg('<rect x="2.5" y="5" width="5.5" height="8" rx="1.4"/><rect x="10" y="5" width="5.5" height="8" rx="1.4"/>'),
  mergeY: svg('<rect x="5" y="2.5" width="8" height="5.5" rx="1.4"/><rect x="5" y="10" width="8" height="5.5" rx="1.4"/>'),
  zoomIn: svg('<circle cx="7.8" cy="7.8" r="5"/><path d="M11.5 11.5L15.5 15.5"/><path d="M5.6 7.8h4.4M7.8 5.6v4.4"/>'),
  zoomOut: svg('<circle cx="7.8" cy="7.8" r="5"/><path d="M11.5 11.5L15.5 15.5"/><path d="M5.6 7.8h4.4"/>'),
  opacity: svg('<circle cx="9" cy="9" r="6"/><path d="M9 3a6 6 0 0 1 0 12z" fill="currentColor" stroke="none"/>'),
  selectAll: svg('<rect x="2.8" y="2.8" width="12.4" height="12.4" rx="2" stroke-dasharray="2.4 2.2"/>'),
  image: svg(
    '<rect x="2.5" y="3.5" width="13" height="11" rx="1.8"/><circle cx="6.4" cy="7" r="1.2"/><path d="M3.2 13.2l3.6-3.6 2.6 2.6 2.4-2.4 3 3"/>',
  ),
  window: svg(
    '<rect x="2.5" y="4" width="13" height="10" rx="1.6"/><path d="M2.5 7h13"/><path d="M4.6 5.5h.1M6.4 5.5h.1M8.2 5.5h.1"/>',
  ),
  monitor: svg(
    '<rect x="2.5" y="3.5" width="13" height="9" rx="1.5"/><path d="M7 15h4M9 12.5V15"/>',
  ),
  record: svg('<circle cx="9" cy="9" r="6.2"/><circle cx="9" cy="9" r="2.8" fill="currentColor" stroke="none"/>'),
  ocr: svg('<path d="M3 4.5h7M6.5 4.5V13.5"/><path d="M11 6.5h4M11 10h4M11 13.5h4"/>'),
  gear: svg(
    '<path d="M6.82 3.73L7.61 1.83h2.78l.79 1.9 1.9-.78 1.97 1.97-.78 1.9 1.9.79v2.78l-1.9.79.78 1.9-1.97 1.97-1.9-.78-.79 1.9H7.61l-.79-1.9-1.9.78-1.97-1.97.78-1.9-1.9-.79V7.61l1.9-.79-.78-1.9 1.97-1.97z"/><circle cx="9" cy="9" r="2.3"/>',
  ),
  warning: svg('<path d="M9 3.2L16 14.6H2z"/><path d="M9 7.6v3.4"/><path d="M9 13.2v.1"/>'),
  search: svg('<circle cx="8" cy="8" r="4.8"/><path d="M11.6 11.6L15 15"/>'),
  importTo: svg(
    '<path d="M3 9.5v3A1.5 1.5 0 0 0 4.5 14h9a1.5 1.5 0 0 0 1.5-1.5v-3"/><path d="M9 2.8V10.5"/><path d="M6 7.8l3 3 3-3"/>',
  ),
  drag: svg('<path d="M6.5 3.2v3.6M9 2v4.8M11.5 3.2v3.6"/><path d="M4 8.2v2.6a5 5 0 0 0 10 0V8.2"/>'),
  play: svg('<path d="M6 3.6l8 5.4-8 5.4z" fill="currentColor" stroke="none"/>'),
  stop: svg('<rect x="4.5" y="4.5" width="9" height="9" rx="2" fill="currentColor" stroke="none"/>'),
  scrollCapture: svg(
    '<rect x="4" y="2.2" width="10" height="13.6" rx="1.8"/><path d="M7 5.6h4M7 8.4h4"/><path d="M9 10.4v3.4M7.6 12.4L9 13.8l1.4-1.4"/>',
  ),
} satisfies Record<string, string>;

export type IconName = keyof typeof ICONS;

export function iconSvg(name: IconName): string {
  return ICONS[name];
}

/** 生成一个带图标 + 悬停提示的图标按钮 */
export function iconButton(
  name: IconName,
  options: { id?: string; tip?: string; label: string; className?: string },
): HTMLButtonElement {
  const button = document.createElement('button');
  button.className = ['tb', options.className].filter(Boolean).join(' ');
  button.type = 'button';
  button.setAttribute('aria-label', options.label);
  if (options.id) button.id = options.id;
  if (options.tip) button.dataset.tip = options.tip;
  button.innerHTML = iconSvg(name);
  return button;
}
