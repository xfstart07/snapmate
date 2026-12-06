// electron-builder 配置。本地打包:pnpm dist(产物在 apps/desktop/dist/)。
// 最低系统版本只写在这里:scripts/build-native.mjs 读同一个值去定原生助手的编译目标。
const productName = 'SnapMate';
// 录屏助手用的 SCRecordingOutput 从 macOS 15 才有;助手与安装包必须认同一个下限
const minimumSystemVersion = '15.0';

module.exports = {
  appId: 'com.xfstart07.snapmate',
  productName,
  copyright: 'Copyright © 2026 xfstart07',
  directories: {
    output: 'dist',
  },
  npmRebuild: false, // 依赖里没有需要按 Electron 头文件重编的原生 node 模块
  // 只带构建产物。源码、e2e、图标的 SVG 源文件都不该出现在用户机器上
  files: ['out/**'],
  // 可执行文件没法从 asar 里启动,原生助手与菜单栏图标放 Resources/ 下的真实目录
  extraResources: [
    { from: 'native', to: 'native' },
    { from: 'resources', to: 'resources', filter: ['trayTemplate*.png'] },
  ],
  // 双击 .snapmate 用 SnapMate 打开:工程包是 zip,扩展名独立,不与普通 PNG 抢关联
  fileAssociations: [
    { ext: 'snapmate', name: 'SnapMate 工程', role: 'Editor', mimeType: 'application/x-snapmate' },
  ],
  // Electron 用 package.json 的 productName 决定 app.getName() 与
  // ~/Library/Application Support/<名字>;不注入的话会落成包名 snapmate-desktop
  extraMetadata: { productName },
  mac: {
    category: 'public.app-category.productivity',
    target: [{ target: 'dmg', arch: ['arm64'] }],
    icon: 'resources/icon.icns',
    minimumSystemVersion,
    // Electron 默认给的是英文套话,系统的权限弹窗会原样显示这几句
    extendInfo: {
      NSAudioCaptureUsageDescription: 'SnapMate 录制屏幕时需要录制系统声音',
      NSMicrophoneUsageDescription: 'SnapMate 录屏时需要使用麦克风',
      NSCameraUsageDescription: 'SnapMate 的摄像头气泡需要使用摄像头',
    },
    // 没有 Developer ID 证书,只能 ad-hoc 签名(Apple Silicon 上完全不签名会被系统直接杀掉)。
    // 代价:别的机器首次打开要手动放行,换新版本后系统权限要重新授予,见 README「安装」
    identity: '-',
    // ad-hoc 签名 + hardened runtime 会让系统拒绝加载 Electron 自带的框架
    hardenedRuntime: false,
  },
  // 自动更新还没做,不生成 latest-mac.yml / blockmap
  publish: null,
};
