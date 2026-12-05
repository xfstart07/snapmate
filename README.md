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
| 全屏截图 → 编辑器 | M0 | ✅ |
| 区域截图 overlay(冻结底图 + 拖选 + 尺寸 HUD) | M0 | ✅ |
| 窗口截图(Swift `winlist` 枚举 + 整屏裁剪) | M0 | ✅ |
| 标注引擎:箭头/矩形/椭圆/直线/铅笔/荧光笔/文字/计数器 | M1 | ✅ |
| 裁剪 + 撤销重做 + 调色板 + 导出(剪贴板 / 另存为) | M1 | ✅ |
| 模糊/像素化打码(可回编辑) | M2 | ✅ |
| Spotlight 聚焦 | M2 | ✅ |
| 背景工具(边距/圆角/阴影/渐变/预设) | M2 | ✅ |
| 多图拼接(横向 / 纵向,结果作为新条目回到历史) | M3 | ✅ |
| 贴图 Pin(置顶浮动;滚轮 / 快捷键 / 右键菜单缩放,透明度,方向键微移) | M3 | ✅ |
| Quick Access 拖出(编辑器 / 历史卡片直接拖给任意 app) | M3 | ✅ |
| 截图历史(缩略图、来源筛选、批量操作、废纸篓删除、30 天滚动保留) | M3 | ✅ |
| 截图后速览 HUD(缩略图 + 一键动作,不抢焦点) | 后续 | ⬜ |
| 区域录屏(ScreenCaptureKit → MP4/H.264,系统音频,控制条计时) | M4 | ✅ |
| 点击高亮 / 按键 HUD | M4 | 🚧 点击圆圈属性已开但本系统未渲染,待换实现;按键 HUD 未做 |
| MP4 落盘 + GIF 导出(结果页预览,12fps 逐帧编码) | M4 | ✅ |
| 摄像头气泡 | M4 | ⬜ |
| 滚动截图(Swift helper + 拼接) | M5 | ⬜ |
| OCR(Apple Vision) | M5 | ⬜ |
| 分享(ShareTarget 插件:S3/R2 兼容、自建端点) | M5 | ⬜ |
| 设置面板 / 权限引导 / 自动更新 / 打包公证 | M5 | ⬜ |
| URL scheme API | M6(超出项) | ⬜ |
| annotator npm 包发布 | M6(超出项) | ⬜ |
| 可回编辑文件格式 + 查看器 | M6(超出项) | ⬜ |

✅ = 实现 + 真机 e2e 通过。当前 e2e:`pnpm e2e` 共 18 条。

## 快捷键

| 场景 | 按键 |
|---|---|
| 全局 | `⇧⌘A` 区域截图 · `⇧⌘W` 窗口截图 · `⇧⌘5` 录制区域 |
| 编辑器工具 | `A` 箭头 · `R` 矩形 · `O` 椭圆 · `L` 直线 · `P` 铅笔 · `H` 荧光笔 · `T` 文字 · `C` 计数器 · `B` 模糊 · `I` 像素化 · `S` 聚光灯 · `X` 裁剪 |
| 编辑器操作 | `⌘Z` / `⇧⌘Z` 撤销重做 · `⌘C` 复制 PNG · `⌘S` 另存为 · `⌘P` 贴图 · `⏎` 应用裁剪 · `Esc` 取消 |
| 贴图 | 滚轮 / `⌘+` / `⌘−` 缩放 · `⌘0` 实际大小 · 方向键微移(`⇧` ×10) · `⌘C` 复制 · `⌘S` 另存为 · `⌘E` 进编辑器 · `Esc` 关闭 |
| 历史 | `⌘A` 全选 · `Esc` 取消选择 · `⌫` 移进废纸篓 · `⏎` 进编辑器 · 方向键移动焦点 · `空格` 选中 |

## 架构

**每份状态只有一个 owner:main 进程持有服务,renderer 只是视图。**

```
snapmate/
├─ apps/desktop/              Electron 应用(electron-vite)
│  ├─ src/main/              services:窗口/托盘/热键/截屏/录制/贴图/历史/分享
│  ├─ src/preload/           contextBridge 类型化 IPC 契约
│  └─ src/renderer/          视图:editor / overlay / picker / history / pin(shared/ 为共用设计系统)
├─ packages/annotator/        纯 TS 标注引擎(model + commands + render + export)
├─ packages/shared/           IPC 契约与共享类型
└─ tools/                     原生小助手(Swift CLI):winlist(窗口枚举)、screenrec(录屏),按里程碑加入
```

铁律:`packages/annotator` **永远不引入** DOM、Electron、Node API——它是引擎,壳只是宿主。

## 验证策略

- **单元测试**(vitest):引擎命令可逆性、服务纯函数、参数构建
- **E2E**(Playwright 驱动 Electron,本地真机):启动 → 捕获 → 标注 → 导出全链路
- **完成定义**:一个功能 = 实现代码 + 单元或 e2e 证明 + 在真机演示过。三者缺一不算 Done。
- **主进程零未捕获异常**:每条 e2e 结束时断言主进程没有未捕获异常。Electron 默认只弹一个模态框并把事件循环卡死,测试侧只表现为超时,所以把它做成硬断言。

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
