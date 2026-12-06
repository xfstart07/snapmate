# SnapMate Design System 2.0

所有窗口共用一套语言:**浅色 Aurora 基线 + Quiet 的密度 + Studio 冷光只用于编辑器/标注状态**。
新面板只能用这里的 token 与组件;窗口 CSS 只放布局和该窗口独有的视觉。

## 原则

1. **内容是主角**:截图/录屏画面最大,chrome 后退;面板不遮住正在操作的内容。
2. **一个产品**:capture center、编辑器、HUD、历史、Pin、OCR 共享字体层级、圆角、阴影和强调色。
3. **安静但有反馈**:hover / press / active / disabled / focus-visible 五态齐全;动效短、可降级。
4. **键盘优先**:可操作项带快捷键提示;tooltip 用 `data-tip`,不用 emoji 或纯文字占位。

## 颜色

| Token | 值 | 用途 |
|---|---|---|
| `--bg` | `#eef1f7` | 窗口底色 |
| `--wallpaper` | 极光渐变 | capture center 空状态 |
| `--panel` | `rgba(255,255,255,.76)` | 玻璃面板 |
| `--panel-solid` | `rgba(255,255,255,.94)` | 浮层、tooltip、分段选中 |
| `--line` / `--line-strong` | 墨色 9% / 16% | 1px 分隔与描边 |
| `--text` | `#1b1b1f` | 正文 |
| `--dim` | `#5e5f68` | 次级文字、图标默认 |
| `--accent` | `#6250f0` | 全局强调、焦点环 |
| `--accent-press` | `#4f3fd6` | 主按钮按下 |
| `--accent-fill` | `#6250f0` | 主按钮底色(白字 5.4:1) |
| `--accent-soft` | 紫 12% | 选中底 |
| `--danger` / `--danger-soft` | `#d70015` / 8% | 删除、错误 |
| `--hover` | 墨色 5.5% | 悬停底 |
| `--tool-accent` | `#0e7490` | 编辑器工具激活态(Studio 冷光) |
| `--tool-accent-soft` | 青 12% | 工具选中底 |
| `--canvas-crop` | `#0891b2` | 画布裁剪框 |

## 字体

- 字体栈:`--font-ui` = `-apple-system, 'SF Pro Text', 'PingFang SC', sans-serif`
- 字号:`--fs-xs 11` / `--fs-sm 12` / `--fs-md 13` / `--fs-lg 15` / `--fs-xl 17`
- 字重:`--weight-regular 400` / `--weight-medium 500` / `--weight-semibold 600`
- 数字用 `font-variant-numeric: tabular-nums`(尺寸、计数、时间)

## 间距

4pt 网格:`--space-1 4` / `--space-2 8` / `--space-3 12` / `--space-4 16` / `--space-6 24` / `--space-8 32`。
控件高度:图标按钮 32,紧凑按钮/分段 24–28,动作按钮 32。

## 圆角

`--radius-xs 4` / `--radius-sm 6` / `--radius-md 8` / `--radius-lg 12` / `--radius-xl 16` / `--radius-pill 999`。
面板用 `lg`,按钮/选中块用 `md`,tooltip 用 `sm`。

## 阴影

| Token | 用途 |
|---|---|
| `--shadow-sm` | 卡片、分段选中 |
| `--shadow-md` | tooltip、popover |
| `--shadow-panel` | 玻璃面板(内高光 + 投影) |
| `--shadow-lg` | 画布、浮层强调 |

## 层级

`--z-toolbar 20` < `--z-panel 30` < `--z-popover 40` < `--z-tip 60` < `--z-toast 80`。
同一层内按 DOM 顺序;不要用大于 80 的值。

## 动效

- 时长:`--dur-fast 120ms`(状态色)/ `--dur-base 180ms`(进出场)/ `--dur-slow 240ms`(大面板)
- 曲线:`--ease`(常规)/ `--ease-out`(进场)
- `prefers-reduced-motion: reduce` 时取消位移/缩放,只保留透明度或瞬时。

## 组件

| 组件 | 类 | 说明 |
|---|---|---|
| 图标按钮 | `.tb` | 32×32,18px 内联 SVG,`data-tip` 提示 |
| 动作按钮 | `.act` / `.act.primary` | 32 高,图标 15px;主按钮平涂紫、白字 |
| 玻璃面板 | `.glass` | 所有浮动面板的底 |
| 面板头 | `.panel-head` / `.panel-title` / `.panel-actions` | 标题左、操作右 |
| 分段 | `.seg` / `.seg-item` | 2px 内衬,选中抬到 `--panel-solid` |
| 卡片 | `.card` / `.card.interactive` | 细边 + 轻阴影;交互卡片有 hover 边界 |
| 浮层 | `.popover` | 不透明底 + `--shadow-md`,用于 tooltip/菜单 |
| 上下文行 | `.ctx-row` / `.ctx-label` / `.ctx-value` | 编辑器属性条、滑杆行 |
| 提示 | `[data-tip]` | 0.3s 延迟向下展开;贴底控件加 `.tip-up` |
| 键帽 | `kbd` | 快捷键提示,不用纯文本括号 |
| Toast | `.toast` | 底部居中的一次性反馈 |

## 图标

18×18 视框,`stroke-width 1.6`,`stroke="currentColor"`,圆角端点;全部内联 SVG(`shared/icons.ts`)。
禁止 emoji、字体图标、纯文字占位。新增图标先补进 `ICONS`,再按语义命名。

## 窗口配方

- **Capture center**:壁纸 + 居中幽灵框;五种以上模式排成一条玻璃分格;快捷键常驻。
- **编辑器**:画布居中,顶部浮动工具条 + 上下文属性条,底部右侧动作;标注用 Studio 冷光。
- **背景面板**:面板头 + 分段 + 网格 + 最近/保存 + 参数行;网格选中用 `--tool-accent`。
- **HUD**:右下角完成卡,缩略图 + 动作条 + 倒计时;不抢焦点。
- **历史**:顶部筛选/搜索,大卡片网格,主操作 Restore。
- **Pin**:轻边框、柔影、悬停工具条;叠层不互相遮挡关键信息。
- **OCR**:结果面板用 `--panel-solid` 输入区,状态(识别中/空/错误/完成)同位切换。

## 采用规则

1. 新 UI 只允许使用本文件的 token 与组件;缺组件先补 kit.css,不在窗口里另起一套。
2. 现有窗口在 M-89 ~ M-95 重做时逐步迁移;迁移时删除窗口内重复的按钮/面板/分段样式。
3. 每个窗口交付前用 `pnpm --filter snapmate-desktop visual:audit` 留真机截图,填写 `docs/visual-audit.md`。
