import { desktopCapturer, dialog, systemPreferences } from 'electron';

/**
 * 屏幕录制权限(macOS TCC):
 * - getMediaAccessStatus('screen') 查询本应用的授权状态
 * - 没有 'screen' 的直接申请 API;触发一次 screen 枚举会弹系统授权框
 * 权限归属的是应用本体;开发期是 node_modules 里的 Electron.app,
 * 授权一次后本机的 dev/e2e 都可用。
 */
export function screenAccessStatus(): 'granted' | 'undetermined' | 'denied' {
  const status = systemPreferences.getMediaAccessStatus('screen');
  if (status === 'granted') return 'granted';
  return status === 'not-determined' ? 'undetermined' : 'denied';
}

export async function requestScreenAccess(): Promise<boolean> {
  if (screenAccessStatus() === 'granted') return true;
  try {
    await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1, height: 1 },
    });
  } catch {
    // 枚举失败不作为判据,以下探测为准
  }
  return screenAccessStatus() === 'granted';
}

/** 静默探测(不弹窗):供 e2e 判断是否跳过截屏用例 */
export function screenAccessProbe(): boolean {
  return screenAccessStatus() === 'granted';
}

/** 权限缺失时给出可操作的指引对话框(非测试环境) */
export async function warnNoScreenAccess(): Promise<void> {
  await dialog.showMessageBox({
    type: 'warning',
    title: 'SnapMate 需要屏幕录制权限',
    message: 'SnapMate 需要屏幕录制权限才能截屏',
    detail:
      '请在 系统设置 → 隐私与安全性 → 屏幕录制 中勾选本应用(开发期为 Electron),然后重试。',
    buttons: ['好'],
    noLink: true,
  });
}
