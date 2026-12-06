import { app, desktopCapturer, dialog, shell, systemPreferences } from 'electron';
import { APP_NAME, type PermissionKind, type PermissionState } from '@snapmate/shared';

/**
 * 屏幕录制权限(macOS TCC):
 * - getMediaAccessStatus('screen') 查询本应用的授权状态
 * - 没有 'screen' 的直接申请 API;触发一次 screen 枚举会弹系统授权框
 * 权限归属的是应用本体;开发期是 node_modules 里的 Electron.app,
 * 授权一次后本机的 dev/e2e 都可用。
 */
function screenAccessStatus(): 'granted' | 'undetermined' | 'denied' {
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
  // 「屏幕录制」列表里登记的是应用本体:开发期跑的是 Electron.app,打包后才是 SnapMate
  const listedAs = app.isPackaged ? APP_NAME : 'Electron';
  await dialog.showMessageBox({
    type: 'warning',
    title: `${APP_NAME} 需要屏幕录制权限`,
    message: `${APP_NAME} 需要屏幕录制权限才能截屏`,
    detail: `请在 系统设置 → 隐私与安全性 → 屏幕录制 中勾选 ${listedAs},然后重试。`,
    buttons: ['好'],
    noLink: true,
  });
}

/**
 * 四类权限的统一快照。屏幕录制/麦克风/摄像头走 TCC 查询,
 * 辅助功能没有“未决定”状态:没被信任就是 denied,点按钮去系统设置里勾选。
 */
export function permissionSnapshot(): Array<{ kind: PermissionKind; state: PermissionState }> {
  const media = (kind: 'screen' | 'microphone' | 'camera'): PermissionState => {
    const status = systemPreferences.getMediaAccessStatus(kind);
    return status === 'granted' ? 'granted' : status === 'not-determined' ? 'not-determined' : 'denied';
  };
  return [
    { kind: 'screen', state: media('screen') },
    {
      kind: 'accessibility',
      state: systemPreferences.isTrustedAccessibilityClient(false) ? 'granted' : 'denied',
    },
    { kind: 'microphone', state: media('microphone') },
    { kind: 'camera', state: media('camera') },
  ];
}

const PRIVACY_PANES: Record<PermissionKind, string> = {
  screen: 'Privacy_ScreenCapture',
  accessibility: 'Privacy_Accessibility',
  microphone: 'Privacy_Microphone',
  camera: 'Privacy_Camera',
};

/** 打开系统设置的对应隐私面板,省得用户自己在列表里找 */
export function openPermissionSettings(kind: PermissionKind): void {
  void shell.openExternal(
    `x-apple.systempreferences:com.apple.preference.security?${PRIVACY_PANES[kind]}`,
  );
}

export async function requestMediaAccess(kind: 'microphone' | 'camera'): Promise<boolean> {
  return systemPreferences.askForMediaAccess(kind);
}
