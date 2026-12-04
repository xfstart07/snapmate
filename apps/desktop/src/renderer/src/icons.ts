/** SnapMate 编辑器图标:18×18 线性风格,stroke 跟随 currentColor */
export const ICONS: Record<string, string> = {
  arrow: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14L14 4"/><path d="M8 4h6v6"/></svg>`,
  rect: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="12" height="9" rx="1.5"/></svg>`,
  ellipse: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="9" cy="9" r="6"/></svg>`,
  line: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3.5 14.5L14.5 3.5"/></svg>`,
  pencil: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12.2 3.2a2 2 0 0 1 2.8 2.8L6.4 14.6l-3.9 1 1-3.9z"/></svg>`,
  highlighter: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10.2 3.4l4.4 4.4-6.2 6.2H5.2v-3.2z"/><path d="M3 15.5h12"/></svg>`,
  text: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4.5h10"/><path d="M9 4.5V14"/></svg>`,
  counter: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="9" r="6"/><path d="M7.8 7.2L9.4 6v6"/></svg>`,
  crop: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 2v10a.5.5 0 0 0 .5.5h10"/><path d="M2 5.5h10a.5.5 0 0 1 .5.5v10"/></svg>`,
  undo: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4.5L4 7.5l3 3"/><path d="M4 7.5h6.5a3.5 3.5 0 0 1 3.5 3.5v2"/></svg>`,
  redo: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4.5l3 3-3 3"/><path d="M14 7.5H7.5A3.5 3.5 0 0 0 4 11v2"/></svg>`,
  copy: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="9" height="9" rx="1.5"/><path d="M4 12a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2"/></svg>`,
  save: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2.5V10"/><path d="M6 7.5l3 3 3-3"/><path d="M3 12v1.5A1.5 1.5 0 0 0 4.5 15h9a1.5 1.5 0 0 0 1.5-1.5V12"/></svg>`,
  check: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 9.5l3.5 3.5 7.5-8"/></svg>`,
  close: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4.5 4.5l9 9M13.5 4.5l-9 9"/></svg>`,
};

export function iconSvg(name: keyof typeof ICONS): string {
  return ICONS[name] ?? '';
}

// M2:区域效果与背景
Object.assign(ICONS, {
  blur: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2.8c2.6 3.1 4.2 5.2 4.2 7.2a4.2 4.2 0 1 1-8.4 0c0-2 1.6-4.1 4.2-7.2z"/></svg>`,
  pixelate: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="3" width="5" height="5" rx="1"/><rect x="10" y="3" width="5" height="5" rx="1"/><rect x="3" y="10" width="5" height="5" rx="1"/><rect x="10" y="10" width="5" height="5" rx="1"/></svg>`,
  spotlight: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="9" cy="9" r="3.2"/><path d="M9 2v2.2M9 13.8V16M2 9h2.2M13.8 9H16"/></svg>`,
  backdrop: `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="2.5" width="10" height="10" rx="1.5"/><path d="M3 5.5v8A1.5 1.5 0 0 0 4.5 15h8"/></svg>`,
});
