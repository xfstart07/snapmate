# 视觉审计

每个 UI 交付在真机上留截图,与 CleanShot 参考并排检查。**截图只存本地**:`docs/visual-audit/` 已忽略,不把真实屏幕内容提交到公开仓库。

## 怎么跑

```bash
pnpm --filter snapmate-desktop visual:audit
```

产物:`docs/visual-audit/<YYYY-MM-DD>/` 下的 9 张 PNG(capture center / editor / editor-selection / editor-text-selection / background / OCR / HUD / history / Pin)。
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

- capture center:五种模式,缺定时/OCR,无尺寸输入、比例锁定与 retake
- 编辑器:选择工具(选中/拖动/层级/删除/文字再编辑/选中即改属性)已落地;缺缩放与 Drag Me,工具条分组与动效待 M-90 收尾
- 背景:功能齐,网格与样张对照未做
- HUD / 历史 / Pin / OCR:功能可用,视觉仍是 M-92 ~ M-94 重做前状态

## 2026-12-06 · 基线(Design System 2.0 落地当天)

产物在本地 `docs/visual-audit/2026-12-06/`(已忽略)。

| 界面 | 当前 | 差距 | 修复后 |
|---|---|---|---|
| capture center | `capture-center.png` | 5 模式;无定时/OCR、尺寸输入、比例锁定、retake | — |
| editor | `editor.png` | 无缩放、Drag Me;工具条分组待 M-90 收尾 | — |
| editor-selection | `editor-selection.png` | 选择/层级/颜色线宽属性条已成形 | — |
| editor-text-selection | `editor-text-selection.png` | 字体/字号/背景/圆角 + 颜色两行属性条 | — |
| background | `background.png` | 网格与样张对照未做;参数齐全 | — |
| OCR | `ocr.png` | 面板待 M-94 重做 | — |
| HUD | `hud.png` | 待 M-92 完成卡重做 | — |
| history | `history.png` | 待 M-93 工作台重做 | — |
| Pin | `pin.png` | 待 M-95 卡片/叠层重做 | — |
