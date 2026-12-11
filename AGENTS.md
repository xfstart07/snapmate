# SnapMate 协作规范(面向 AI/人类贡献者)

## 目标

CleanShot X 风格的截图·标注·录屏工具,目标 200%:对标功能 100% 正常(以真机 e2e 为准)+ 超出项(见 README 清单)。

## 架构铁律

1. `packages/annotator` 是纯 TS 引擎:零 DOM、零 Electron、零 Node API 依赖。它不 import 壳,壳 import 它。
2. 状态 owner 唯一:历史/贴图/录制/设置归 main 进程服务;文档模型归编辑器 store;renderer 之间不互访,只走 `packages/shared` 里的类型化 IPC 契约。
3. 渲染同源:编辑器预览与导出必须走同一条 `renderDoc` 渲染路径,不允许出现两套绘制代码。
4. 每个变更都是可逆命令(addShape/removeShape/updateShape),撤销栈由调用方持有。
5. 不经用户同意,任何功能不得默认外传数据(分享默认关闭,上传需显式配置)。

## 命令

```bash
pnpm dev / build / test / e2e / typecheck
```

- 单元测试:vitest,各包自带配置(desktop 只收 `src/**/*.test.ts`,不得误跑 e2e)
- e2e:Playwright `_electron.launch` 驱动真实产物,本地真机执行

## 完成定义

实现 + 测试证明 + 真机验证,三者齐备才算完成。每次提交前必跑 `pnpm typecheck && pnpm test`,以及**本次改动对应的 e2e spec**(见下)。e2e 因权限跳过时,必须在输出中显式说明,不得静默。

## e2e 执行策略(用户明确要求:只跑修改的功能,禁止每次全量)

默认只跑本次改动直接覆盖的 spec。功能开发中**禁止**跑全量 `pnpm e2e` 或 `pnpm e2e:packaged`;全量只在发布前执行。

1. **动手前列出测试范围**:根据改动文件写下这次要跑的 spec 清单,收尾报告里写明「跑了哪些 spec、结果如何」;有 spec 没跑要说明原因。
2. **按改动选最小范围**:

   | 改动 | 必须跑的 spec |
   |---|---|
   | 标注引擎 / 渲染 (`packages/annotator`, 编辑器绘制/导出) | `annotation` `effects` |
   | 编辑器 UI / 工具条 / 属性条 / 工程 | `annotation` `project` `workflow` |
   | HUD / 速览卡 | `hud` |
   | 历史 / 搜索 / 导入 | `history` `workflow` |
   | 设置 / 权限 / 快捷键 | `settings` `smoke` |
   | 截图入口 / 选区 / 窗口 | `region` `window` `smoke` |
   | 焦点 / 挡板 | `focus` |
   | 滚动截图 | `scroll` |
   | 录屏 / 摄像头 / 输入层 | `recording` |
   | OCR | `ocr` |
   | 打包 / 原生助手 / 文件关联 | `smoke` `packaged`(只打包 dir,不跑全量) |

3. **一次改多个功能**:跑这些功能对应 spec 的并集,仍不跑全量。
4. **阶段收尾**:默认仍只跑受影响 spec;只有用户明确要求,或改动横跨 3 个以上窗口且没有明确映射时,才跑一次全量 `pnpm e2e`。
5. **发布**:推送 `v*` tag 触发 `.github/workflows/release.yml`,在 GitHub Actions 的 macOS arm64 runner 上构建 DMG 并创建 Release;本地不再手工打包上传。CI 跑 typecheck 与单元测试,不跑 e2e(macOS runner 无法授予屏幕录制/辅助功能)。全量打包 e2e 只在用户要求时由维护者在本机执行。
6. UI 变更仍需真机截图;截图流程见 `docs/visual-audit.md`。

命令示例:`pnpm --filter snapmate-desktop e2e e2e/settings.spec.ts`(需要多个时并列传多个文件)。

## 质量铁律(用户明确要求:200% 于 CleanShot)

1. 功能不是"能跑"就完:对齐 CleanShot 的交互细节(工具条出现方式、子面板、快捷键、Esc/Enter 语义),每期再叠加超出项。
2. UI 标准:浅色 Aurora 半透明面板 + backdrop blur、圆角、1px 细边框、悬停/按下态、tooltip + 快捷键提示。Aurora 做整体基线,Quiet 的信息密度与键盘提示,Studio 冷光只用于编辑器/标注工具。**图标一律内联 SVG,禁止 emoji/纯文字占位上线**。
3. 渲染同源原则同样适用于 UI 状态:工具激活态、按钮禁用态必须反映真实 store 状态。
4. 每个 UI 交付前真机看过(e2e 截图或手动),不靠脑补。

## 风格

- 直接、简洁;拒绝过度抽象,能用平台 API 就不自造
- 注释解释"为什么",不解释"是什么"
- 中文交流与文档;标识符用英文
