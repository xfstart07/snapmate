import type { PermissionKind, PermissionState, PermissionStatus, SnapmateBridge } from '@snapmate/shared';

declare global {
  interface Window {
    snapmate: SnapmateBridge;
  }
}

const snap = window.snapmate;
const labels: Record<PermissionState, string> = {
  granted: '已授权',
  denied: '未授权',
  'not-determined': '未请求',
};
const states = new Map<PermissionKind, PermissionState>();

function render(entries: PermissionStatus[]): void {
  for (const entry of entries) states.set(entry.kind, entry.state);
  for (const row of document.querySelectorAll<HTMLElement>('[data-permission]')) {
    const kind = row.dataset['permission'] as PermissionKind;
    const state = states.get(kind);
    if (!state) continue;
    const chip = row.querySelector<HTMLElement>('.state')!;
    chip.dataset['state'] = state;
    chip.textContent = labels[state];
  }
}

async function refresh(): Promise<void> {
  try {
    render(await snap.permissionsStatus());
  } catch {
    // 查询失败就保持上次状态;按钮仍可把用户送去系统设置
  }
}

for (const row of document.querySelectorAll<HTMLElement>('[data-permission]')) {
  const kind = row.dataset['permission'] as PermissionKind;
  row.querySelector<HTMLButtonElement>('.btn')!.addEventListener('click', () => {
    snap.openPermissionSettings(kind);
  });
}

document.querySelector('#done')!.addEventListener('click', () => window.close());

void refresh();
setInterval(() => void refresh(), 1600);
