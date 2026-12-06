# 不变量目录

这份文档列出系统里"没有写进类型、但必须一直成立"的规则,以及每条规则在哪里被强制执行、被哪个测试证明。新增功能时先看这里:违反任何一条都会在真机上表现为焦点被抢、挡板残留、数据丢失或 UI 错位。

约定:

- **强制点** 是生产代码里负责维持它的位置。
- **证明** 是能变红的测试(单测 / 属性测试 / 真机 e2e)。没有测试的不变量视为未验证。
- 属性测试统一用 `fast-check`,文件以 `*.properties.test.ts` 命名。

## 1. 指针挡板只有一个所有者

- 任意时刻最多一个 owner(`'overlay'` 或 `'hud'`)占据挡板;后发起的 `cover` 接管。
- `uncover(owner)` 只在 owner 匹配时生效;不传 owner 才是强制收起(展示前清场、退出)。
- HUD 收起、选区结束都不能拆掉对方刚建立的挡板:否则全屏失去保护,真实点击会激活应用。
- **强制点**:`apps/desktop/src/main/shield.ts` 的 `owner` + `epoch`;`overlay.ts` 用 `'overlay'`,`hud.ts` 用 `HUD_TAG`。
- **证明**:`shield.test.ts` 的「挡板所有权」;`hud.properties.test.ts` 的「show 不强制收起别人的挡板」;`e2e/hud.spec.ts` 的「HUD 的自动收起不会拆掉新一轮选区的挡板」(去掉 owner 判断会红,已验证)。

## 2. HUD 状态机与窗口、挡板同生共死

- `hidden ⇔ 窗口已收起`;收起后挡板没有 owner。
- `hidden` 时不会残留 tick/feedback 定时器;时间再走不产生任何动作。
- `hidden` 状态不接受动作;`busy` 状态允许关闭(逃生门)。
- 只有 `shown` 状态暂停/恢复倒计时;拖拽期间暂停,拖拽结束收起。
- HUD 窗口不可聚焦,收不到键盘:`⌘C` / `⌘S` / `Esc` 由**临时全局快捷键**承接,只在 HUD 展示期间注册,收起或销毁即注销——常驻会吞掉其他应用的复制与保存。
- 截图交付先写系统剪贴板,再进 HUD/编辑器;写剪贴板失败只记日志,不阻断交付,用户仍可手动复制。
- **强制点**:`apps/desktop/src/main/hud.ts`(唯一状态 owner,不 import electron);`renderer/hud` 只画状态;快捷键的绑定时机在 `hud.ts` 的 `shortcuts.bind/unbind`。
- **证明**:`hud.properties.test.ts`(随机操作序列 + 虚拟时钟)、`hud.test.ts`(含「展示期间绑定 ⌘C/⌘S/Esc,收起后注销」)、`e2e/hud.spec.ts`(含「HUD 显示时 ⌘C 直接复制、Esc 收起」与「截图完成即自动复制」)。

## 3. 设置是不可信输入的汇聚点

- 任意 JSON 输入经 `sanitizeSettings` 后一定合法;再洗一遍不变(幂等);未知键不进入结果。
- 磁盘文件坏了只用默认值,不覆盖用户文件;写盘 tmp+rename,成功后才提交内存并广播。
- **强制点**:`apps/desktop/src/main/settings.ts` 的 FIELDS 表。
- **证明**:`settings.test.ts`、`settings.properties.test.ts`、`e2e/settings.spec.ts`。

## 4. 历史:文件即真相,缓存必须与目录一致

- id = 文件名里的时间戳,同一毫秒内连存也必须严格递增、唯一。
- 列表缓存以目录 `mtime+size` 为版本戳;应用内增删、外部写入都会失效。
- `list()` 返回拷贝;调用方改不应污染缓存。
- 删除进废纸篓(测试环境直接删);保留期清理只删过期内容,孤儿缩略图顺手清。
- **强制点**:`apps/desktop/src/main/history.ts` 的 `cache/cacheStamp/invalidate`。
- **证明**:`history.test.ts`(同毫秒 200 张、缓存失效、外部写入、删除/清空/保留期)。

## 5. 每一个文档变更都是可逆命令

- `apply(doc, cmd).undo` 应用后必须把文档结构还原到应用前。
- `crop/background` 是显式的 `null`,不是缺省 `undefined`:否则 undo 无法区分"没有"与"取消"。
- 撤销栈:提交 N 次 → 撤销 N 次 = 初始文档;重做 N 次 = 提交后的文档;提交新命令清空重做栈。
- **强制点**:`packages/annotator/src/index.ts` 的 `apply`;`Doc.crop/background` 必填。
- **证明**:`packages/annotator/src/properties.test.ts`(属性测试发现了 null/undefined 与空点形状两个反例,已修)。

## 6. 渲染同源且对任意文档不抛

- 预览与导出走同一条 `renderDoc`;同一文档两次渲染的绘制调用序列完全一致。
- 任意 `Doc`(包括只有 0/1 个点的区域效果草稿)都不能让渲染抛错。
- **强制点**:`packages/annotator/src/render.ts` 的 `regionOf` 空点守卫。
- **证明**:`properties.test.ts` 的「渲染同源」与「没有点的形状」。

## 7. 助手进程的输出是不可信数据

- 任意一行 JSON 都不能让主进程抛错;合法帧解析后原样往返。
- 转发坐标 = 全局坐标 − 窗口原点(四舍五入);右键 `context` → 右键 `mouseUp`;拖动 → `mouseMove` + `leftbuttondown`;拖拽会话事件不转发。
- **强制点**:`shieldProtocol.ts` 的 `parseShieldFrame` / `toInputSpec`。
- **证明**:`shieldProtocol.properties.test.ts`、`shieldProtocol.test.ts`。

## 8. 截图流程不改变前台应用

- 选区与 HUD 都使用非激活 `panel` 窗口 + 原生挡板转发鼠标;真实点击不能让应用变为前台。
- 只有截图开始前本应用就在前台时,才在 HUD 结束后还回焦点;用户主动切走的应用不能被抢回来。
- 同一时刻只有一条截图流程:选区/窗口选择/滚动截图进行中,其余截图入口直接忽略。
- **强制点**:`overlay.ts` / `hudWindow.ts` 的 panel 窗口;`index.ts` 的 `rememberCaptureFocus/restoreFocusAfterHud` 与 `overlayManager.active` 守卫。
- **证明**:`e2e/focus.spec.ts`、`e2e/hud.spec.ts`、真机脚本 `verify-c.mjs`(Canary 应用作为前台,真实 CGEvent 点击/拖出)。

## 9. 状态 owner 唯一

- 历史、贴图、录制、设置、HUD、挡板的状态都在 main;renderer 只发意图、只画快照。
- renderer 之间不直接通信,只走 `packages/shared` 的类型化 IPC。
- **强制点**:目录结构本身;`ipc.ts` 是唯一注册面。
- **证明**:e2e 覆盖跨窗口行为(历史页随截图刷新、设置广播)。

## 10. 不默认外传数据

- 没有任何上传/遥测代码路径;分享能力默认关闭,需要用户显式配置。
- **强制点**:当前代码里不存在网络客户端;新增分享插件时必须保持默认关闭。
- **证明**:代码审查 + 依赖清单。

## 11. 几何常量 main ↔ CSS 对齐

- 窗口 bounds 由 main 计算,CSS 负责画面;两边没有运行时纠错回路,数值必须一致。
- **强制点**:`hud.ts` 导出的 `WINDOW_* / PANEL_* / TOOLBAR_HEIGHT / HUD_EXIT_MS`。
- **证明**:`hudGeometry.test.ts` 直接读 `style.css` 做 parity 校验。

## 12. 生命周期收口

- 挡板助手 stdin EOF 即退出;`uncover` 无应答时主进程杀掉助手,透明面板不会留在屏幕上。
- `dispose()` 清定时器、取消订阅、撤挡板;窗口关闭释放单例与监听。
- **强制点**:`shield.ts` 的 `killTransport`;`hud.ts` 的 `dispose`;`index.ts` 的 `will-quit`。
- **证明**:`shield.test.ts`、`hud.test.ts`、e2e 收尾断言(窗口数、`mainErrors` 为空)。

## 13. 滚动拼接只追加真实新内容

- 重叠取「分数最低」的候选,而不是第一个达标的:周期内容(等宽行/交替底色)在错位候选上也能凑出低平均差,先到先得会选中假重叠(真机实测 640px 步长只追加 28px)。
- 匹配忽略顶部 15%(粘性表头)与右缘 5%(滚动条滑块每帧都在动,且与内容无关)。
- 画布高度单调不减;`appended ∈ [0, frame.height - minO]`;触顶(30000px)后 `appended = 0`;原样重投同一帧 `appended = 0`。
- 滚动截图是模态流程:控制条窗口开启内容保护(NSWindowSharingNone),截屏不会包含它;控制条不抢前台(非激活 panel + 挡板);离开待命/错误态必须交还全局 Esc 与挡板;picker 被系统关闭按钮关掉时 pick 必须落定为取消,否则守卫会锁死所有截图入口。
- 控制条窗口跨会话复用,每次 show 必须清掉上一次收起的淡出状态。
- **强制点**:`stitch.ts` 的 `overlapScore/stitchAppend`;`scrollCapture.ts` 的 `ScrollController`;`scrollPanelWindow.ts` 的 `setContentProtection(true)`;`renderer/scroll/src/main.ts` 的 `render()` 清 `out` 类;`windowCapture.ts` picker 的 `closed` 落定;`index.ts` 各截图入口的 `scrollCapture.active` 守卫。
- **证明**:`stitch.test.ts`(周期行内容回归 + 属性测试、滚动条移动、触顶/幂等/扩容快照)、`scrollCapture.test.ts`(17 条状态机)、`e2e/scroll.spec.ts`(独立目标应用 + 真实 CGEvent;OCR 行号 0→119 单调不减、首尾正确;二次会话控制条 opacity=1;picker 原生关闭后入口恢复;滚轮符号翻转会让用例变红)。内容保护本身由 `setContentProtection` 语义保证,不靠 e2e。

## 14. 浮在全屏之上,但不交出 Dock 图标

- 选区、HUD、贴图、录制控制条、滚动控制条都要浮在全屏应用之上;同时应用必须保持常规激活策略(Dock 有图标,⌘Tab 里可见)。
- Electron 的 `win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` 内部会 `app.dock.hide()`,把应用切成 accessory(`native_window_mac.mm` 的 `SetVisibleOnAllWorkspaces`)。HUD 预热窗口在启动时就建,所以只要有一处这样的调用,整个应用就一直没有 Dock 图标。
- 需要浮在全屏之上的窗口只走 `floatOverFullscreen(win)`:带未公开的 `skipTransformProcessType`,只设 `CanJoinAllSpaces | FullScreenAuxiliary` 集合行为,不动激活策略。
- **强制点**:`apps/desktop/src/main/fullscreenWindow.ts`;单测直接读源码,helper 之外出现 `visibleOnFullScreen` 即红。
- **证明**:`fullscreenWindow.test.ts`。真机(macOS 26):全屏 Finder 上触发 ⇧⌘A,选区与 HUD 均可见,`lsappinfo` 报 `Foreground`,Dock 列表含本应用。

## 15. 打到 .app 里的资源必须有真实的磁盘路径

- 可执行文件不能从 asar 里启动:四个 Swift 助手和菜单栏模板图走 `extraResources`,落在 `Contents/Resources/` 下;其它构建产物走 asar。
- 开发期同样几份文件在 `apps/desktop/{native,resources}/`。两边只由 `resourcePath()` 一处换算,调用方不得自己拼 `__dirname/../../native/...`。
- 原生助手的 `-target` 与安装包 `LSMinimumSystemVersion` 都从 electron-builder.cjs 的 `minimumSystemVersion` 读:助手按编译机的系统版本编出来时,低版本系统会直接拒绝启动。
- 运行时依赖必须为空:electron-vite 已经把 `gifenc` / `@snapmate/*` 打进 `out/`,若写回 `dependencies`,electron-builder 会把它们的源码与测试原样塞进 asar。
- **强制点**:`apps/desktop/src/main/resourcePath.ts`、`scripts/build-native.mjs`、`apps/desktop/electron-builder.cjs`、`apps/desktop/package.json`。
- **证明**:`resourcePath.test.ts`(含源码守卫,突变验证过)、`e2e/packaged.spec.ts`(检查助手存在/可执行/minos、package.json 无 dependencies;`pnpm e2e:packaged` 64 条全绿)。真机:从 `open -a` 启动打包 .app,`lsappinfo` 报 `Foreground`,Dock tile 存在,AX 读到的菜单为 `SnapMate / 文件 / 编辑 / 窗口`。

## 16. 项目范围:只做 macOS 应用,不发布 annotator npm 包

- 用户 2026-12-05 明确决定:`@snapmate/annotator` 不作为独立 npm 包发布,Windows / Linux 跨平台路线也不做。
- 这**不改变**架构边界:`packages/annotator` 仍是零 DOM / Electron / Node API 的纯 TS 引擎,只是只作为本仓库内部包维护。
- 发布物只有 macOS Apple Silicon 的 DMG;新增功能不为跨平台预留抽象层。
- **强制点**:`packages/annotator/package.json` 保持 private / workspace 依赖;`README.md` 的 200% 目标与路线图。
