# SnapMate

> CleanShot X 风格的开源截图 · 标注 · 录屏工具(macOS 先行)

SnapMate 复刻 CleanShot X 的核心体验:一键截屏 → 即时标注 → 处处可用(复制/保存/拖拽/贴图),并在此之上做得更多。

## 目标:200%

**第一个 100% — 对标范围,每项功能 100% 正常。**
"正常"的定义不是"能跑",而是**有真机 e2e 测试证明**。没有 e2e 的功能视为未完成。

**第二个 100% — 超出对标的部分:**

1. `@snapmate/annotator` 标注引擎作为**壳无关的独立 npm 包**发布(零 DOM/Electron 依赖,可迁 Tauri/任意壳)
2. CleanShot 式 **URL scheme API**(`snapmate://capture` 等),可供自动化与第三方集成
3. **可回编辑的开放文件格式**(底图 + 标注 JSON,zip 打包),标注永远可改
4. Windows / Linux 跨平台路线(架构预留,不作为首期验收)

## 功能清单与里程碑

| 功能 | 里程碑 | 状态 |
|---|---|---|
| 全屏截图 → 编辑器(M0 骨架) | M0 | 🚧 |
| 区域截图 overlay(冻结底图 + 拖选 + 尺寸 HUD) | M0 | ⬜ |
| 窗口截图(desktopCapturer 枚举 + `screencapture -l`) | M0 | ⬜ |
| 标注引擎:箭头/矩形/椭圆/直线/铅笔/荧光笔/文字/计数器 | M1 | ⬜ |
| 裁剪 + 撤销重做 + 调色板 + 导出 PNG/剪贴板 | M1 | ⬜ |
| 模糊/像素化打码(可回编辑) | M2 | ⬜ |
| Spotlight 聚焦 | M2 | ⬜ |
| 背景工具(边距/圆角/阴影/渐变/预设) | M2 | ⬜ |
| 多图合并 | M2 | ⬜ |
| 贴图 Pin(置顶浮动,缩放/透明度) | M3 | ⬜ |
| Quick Access Overlay(拖拽到任意 app) | M3 | ⬜ |
| 截图历史(文件存储,滚动保留) | M3 | ⬜ |
| 录屏(desktopCapturer + MediaRecorder) | M4 | ⬜ |
| 点击高亮 / 按键 HUD | M4 | ⬜ |
| MP4 / GIF 导出 | M4 | ⬜ |
| 摄像头气泡 | M4 | ⬜ |
| 滚动截图(Swift helper + 拼接) | M5 | ⬜ |
| OCR(Apple Vision CLI) | M5 | ⬜ |
| 分享(ShareTarget 插件:S3/R2 兼容、自建端点) | M5 | ⬜ |
| 设置面板 / 权限引导 / 自动更新 / 打包公证 | M5 | ⬜ |
| URL scheme API | M6(超出项) | ⬜ |
| annotator npm 包发布 | M6(超出项) | ⬜ |
| 可回编辑文件格式 + 查看器 | M6(超出项) | ⬜ |

## 架构

**每份状态只有一个 owner:main 进程持有服务,renderer 只是视图。**

```
snapmate/
├─ apps/desktop/              Electron 应用(electron-vite)
│  ├─ src/main/              services:窗口/托盘/热键/截屏/录制/贴图/历史/分享
│  ├─ src/preload/           contextBridge 类型化 IPC 契约
│  └─ src/renderer/          视图:editor / overlay / pins / settings / history
├─ packages/annotator/        纯 TS 标注引擎(model + commands + render + export)
├─ packages/shared/           IPC 契约与共享类型
└─ tools/                     原生小助手(Swift CLI:OCR / 滚动截图),按里程碑加入
```

铁律:`packages/annotator` **永远不引入** DOM、Electron、Node API——它是引擎,壳只是宿主。

## 验证策略

- **单元测试**(vitest):引擎命令可逆性、服务纯函数、参数构建
- **E2E**(Playwright 驱动 Electron,本地真机):启动 → 捕获 → 标注 → 导出全链路
- **完成定义**:一个功能 = 实现代码 + 单元或 e2e 证明 + 在真机演示过。三者缺一不算 Done。

## 开发

```bash
pnpm install
pnpm dev      # 启动 Electron 开发模式
pnpm test     # 全部单元测试
pnpm e2e      # 构建 + 本地 e2e(Playwright 驱动真实 Electron)
pnpm build    # 全量构建
```

E2E 说明:截屏相关用例需要终端宿主拥有 macOS「屏幕录制」权限;无权限的用例会显式跳过,而不是静默变黑。

## License

MIT
