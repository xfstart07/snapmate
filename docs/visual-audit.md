# 视觉审计

每个 UI 交付在真机上留截图,与 CleanShot 参考并排检查。**截图只存本地**:`docs/visual-audit/` 已忽略,不把真实屏幕内容提交到公开仓库。

## 怎么跑

```bash
pnpm --filter snapmate-desktop visual:audit
```

产物:`docs/visual-audit/<YYYY-MM-DD>/` 下的 9 张 PNG(capture center / editor / editor-selection / editor-text-selection / background / OCR / HUD / history / Pin),外加 `bg-samples/` 里 6 张"预设 → 导出"样张(渐变 ×2 / 壁纸 ×2 / 模糊 ×1 / 纯色 ×1)。
需要屏幕已解锁并授予 SnapMate 屏幕录制权限,否则用例会显式跳过。

## 记录模板

每轮重做新增一节:

```markdown
## 2026-12-06 · 基线

| 界面 | 参考 | 当前 | 差距 | 修复后 |
|---|---|---|---|---|
| capture center | CleanShot 宣传图 | `2026-12-06/capture-center.png` | 模式少、无尺寸/比例 | — |
| editor | … | `editor.png` | … | — |
| editor-selection | … | `editor-selection.png` | … | — |
| editor-text-selection | … | `editor-text-selection.png` | … | — |
| background | … | `background.png` | … | — |
| HUD | … | `hud.png` | … | — |
| history | … | `history.png` | … | — |
| Pin | … | `pin.png` | … | — |
| OCR | … | `ocr.png` | … | — |
```

## 检查清单

- [ ] 参考图与当前图并排看:第一眼像精致 Mac 应用,不是开发者工具
- [ ] 字体层级/圆角/阴影/间距与 `docs/design-system.md` 一致
- [ ] 所有图标是内联 SVG,没有 emoji/文字占位
- [ ] hover / press / active / disabled / focus-visible 五态可见
- [ ] 快捷键提示齐全;tooltip 不遮挡正在操作的内容
- [ ] reduced motion 下没有位移/缩放动画
- [ ] 暗色截图内容上文字与面板仍可读
- [ ] 本轮新增交互有 e2e 证明

## 当前差距(基线)

- capture center:M-89 已完成(六入口 + 去向 + 最近截图);剩余是比例锁定/尺寸输入的选区增强
- 编辑器:选择/层级/属性编辑、工具条分组、100% 缩放、Drag Me、Done/分享占位已落地;余下是工具条细节与动效打磨
- 背景:M-91 已完成。预设网格放大、模糊底图提饱和、空状态与 aria-pressed 齐备;样张见下节
- HUD:M-92、历史:M-93、Pin:M-95、OCR:M-94 均已完成;M7 的窗口重做只剩 M-97 对标拆解

## 2026-12-06 · 基线(Design System 2.0 落地当天)

产物在本地 `docs/visual-audit/2026-12-06/`(已忽略)。

| 界面 | 当前 | 差距 | 修复后 |
|---|---|---|---|
| capture center | `capture-center.png` | M-89 已重做:六入口(含取字)、截图去向、最近截图;差比例锁定与 retake | — |
| editor | `editor.png` | 工具条已分组;缩放/Done/分享占位已落地 | — |
| editor-selection | `editor-selection.png` | 选择/层级/颜色线宽属性条已成形 | — |
| editor-text-selection | `editor-text-selection.png` | 选中文字时只留字体/字号/颜色/层级单行;背景与圆角在文字工具下编辑 | — |
| background | `background.png` | 网格与样张对照未做;参数齐全 | — |
| OCR | `ocr.png` | M-94 已重做:标题芯片 + 行/字统计 + 重试 + 主按钮复制全部 | — |
| HUD | `hud.png` | 待 M-92 完成卡重做 | — |
| history | `history.png` | M-93 已重做:标题栏 + 导入 + 按天分组 + 吸顶日期 | — |
| Pin | `pin.png` | M-95 已重做:底部工具坞 + 缩放读数复位 + 边缘内描边 | — |

## 2026-12-06 · M-91 背景工具

- 面板:344px 宽;渐变 3 列 44px、壁纸/模糊 2 列 62px;hover 抬升 1px。选中项 2px 冷光 outline + `aria-pressed`;最近/保存为空时给虚线说明;没应用背景时"重置"禁用。
- 背景按钮随面板开合进入 active/`aria-expanded`;用快捷键切工具时清掉工具条上残留的 focus 环,避免"两个工具同时激活"的错觉。
- 样张不是截窗口,而是 `renderPngBase64()` 走真实导出路径(与保存/复制同一条 `renderDoc`)生成,见 `bg-samples/`:

| 文件 | 预设 | 检查点 |
|---|---|---|
| `01-blue-purple.png` | 渐变 #4 | 渐变方向、衬底圆角与外投影 |
| `02-warm-orange.png` | 渐变 #13 | 暖色边缘不糊、前景对比度 |
| `03-aurora.png` | 壁纸 aurora | 深色壁纸下细边框与圆角 |
| `04-candy.png` | 壁纸 candy | 高饱和壁纸不抢标注 |
| `05-blur-standard.png` | 模糊 2 档 | 模糊衬底提饱和 1.35、13% 压暗,边缘无透明 |
| `06-solid-ink.png` | 纯色 ink | 纯色衬底与阴影层次 |

- 与 CleanShot 背景宣传图对照:圆角/外投影/边距滑杆/cover 模糊衬底一致;CleanShot 的"阴影强度"独立滑杆与窗口截图去背(SFX)未做,留待后续。

## 2026-12-06 · M-89 命令中心

- 布局:标题下是一整块玻璃命令中心。左侧六宫格(区域/窗口/全屏/滚动/录制/取字),每格图标 + 名称 + 快捷键;下面一行分段控件(截后去 速览/编辑器)。右侧"最近截图"两列缩略图 + 全部/设置入口;没有记录时是虚线空态。
- 状态:分段控件 `aria-checked` 漫游焦点,选中态只来自 main 的设置快照;最近缩略图点击回到编辑器;设置齿轮走与托盘菜单同一个 `openSettingsWindow()`。
- 截图倒计时已按用户 2026-12-06 决定移除(录屏以后可以再做);命令中心不再有定时控件。
- 「取字」:与区域截图共用 overlay;选区确认后把图例送进编辑器并自动跑 OCR(不自动复制图片),复用编辑器现成的识别面板与四态。
- 质量修正:区域/窗口/全屏/录屏在开始前收起自己的窗口(隐藏后等 120ms 再冻结底图),取消则把窗口放回;此前命令中心会出现在选区底图里。

## 2026-12-06 · M-93 历史工作台

- 顶栏:左侧标题"截图历史" + 操作提示,右侧搜索框与「导入图片」(系统多选对话框,逐张进历史并排队 OCR)。
- 来源筛选仍在第二行,保留计数徽标;空态/搜索无结果文案不变。
- 网格按天分组:今天 / 昨天 / M月D日(跨年带年份);日期是吸顶胶囊,滚动时始终知道在看哪一天。卡片内的时间只留 HH:MM。
- 卡片本身保留原有扫描密度与悬停动作条;多选、拼接、删除、拖出、整窗拖入导入全部沿用。键盘方向键改为在当天分组内计算列数。

## 2026-12-06 · M-95 Pin 工具坞

- 工具坞从顶部瞬间出现改为底部浮起:透明/位移/缩放 140~180ms,离开后收回;视觉审计改为悬停态截图。
- 缩放读数变成按钮:点一下回到 100%;`⌘0` 同一行为。
- 贴图窗口铺一圈 1px 内描边,浅色截图贴在浅色桌面上也有边界。
- 工具坞贴屏幕底,所有 tooltip 改为向上展开;窄贴图仍裁切而不是溢出。
- e2e 增补"点缩放读数回到 100%",workflow 5 条全绿。

## 2026-12-06 · M-94 OCR 面板

- 头部:功能色芯片 + "识别文字" + "N 行 · N 字"统计;标题与统计上下排,不再和关闭按钮挤一行。
- 四种状态同一位置:识别中(转圈)/ 没文字(图标 + 换一张提示)/ 失败(红色可选中错误)/ 结果。
- 底部:左侧"选中一段可单独复制",右侧「重试」(done/empty/error 可见)与实心主按钮「复制全部」;按钮 nowrap,窄面板也不折行。
- 面板加宽到 368px,结果框内阴影 + 聚焦冷光描边;动画改为上浮 8px 缩放入场,reduced motion 关闭。
- e2e:保留原有识别/复制/关闭链路,新增重试 busy→done 与统计不变断言。

## 2026-12-06 · M-85 录屏增强

- 设置面板新增「录屏」分组:麦克风 / 摄像头气泡 / 点击高亮 / 按键显示四个开关;开关整块可点,`role="switch"` + `aria-checked`,焦点环与 reduced-motion 与现有分段控件一致。设置窗口加高到 600,内容可滚动。
- 摄像头气泡:168pt 圆形窗口,铺 3px 白边 + 内描边,自拍镜像;整块可拖动。摄像头帧先画进 canvas 再上屏——`video` 图层会让透明窗口整块变成不透明(实测录屏里出现 168×168 的系统灰方块,见下条),canvas 只画圆内像素,圆外保持 alpha 0。
- 输入高亮:独立的透明、点击穿透叠加层,严格盖住录制选区。点击画白色扩散圆环(右键为冷蓝),按键在底部中央显示玻璃键帽(⌘⇧⌥⌃ + 键名),1.4s 淡出。
- 录制助手新增 `--exclude-pid` / `--keep`:按宿主 pid 排除控制条/编辑器,摄像头与输入叠加层按 CGWindowID 例外保留。此前按助手自己的 pid 过滤,实际过滤不到 Electron 的窗口。
- 控制条加 `setContentProtection(true)`,与 `--exclude-pid` 双保险。
- 麦克风首次开启时走 `systemPreferences.askForMediaAccess`;未授权时继续录制并在日志里说明,不阻断。

验证状态(2026-12-06 15:20):页面层已由 `e2e/recording.spec.ts` 断言(摄像头 canvas 中心有像素、圆外 alpha=0、输入叠加层收到点击/按键并渲染、停止后两个叠加层窗口关闭);实时入画帧验证被锁屏挡住(锁屏时 SCK `shareable displays` 为空,与 memory 中的已知限制一致),解锁后补一次带叠加层的录屏抽帧。
