# 上下文 UI

除固定顶栏/底栏外，编辑器根据选区与 preset 显示上下文工具。

## 固定布局（Layout Chrome）

由 preset 的 `layout` 决定；页眉/页脚/浮动菜单/快捷键提示**不能**仅靠 `features` 重新打开。表格上下文条还额外要求 `features.table`（`uiFlags.tableTools = layout.tableTools && gates.table`）。

| 组件         | basic | full | notion | 备注                                   |
| ------------ | :---: | :--: | :----: | -------------------------------------- |
| 顶栏 Header  |  ✅   |  ✅  |   ❌   | preset layout                          |
| 底栏 Footer  |  ✅   |  ✅  |   ❌   | preset layout                          |
| 浮动文本菜单 |  ❌   |  ✅  |   ✅   | preset layout                          |
| 链接气泡     |  ✅   |  ✅  |   ✅   | preset layout                          |
| 表格工具     | ❌\*  |  ✅  |   ✅   | 需 `gates.table`；\*basic 默认关 table |
| 快捷键提示   |  ❌   |  ✅  |   ❌   | preset layout                          |

\* basic 在 `:features="{ table: true }"` 时也会显示表格上下文条（layout 已开 `tableTools`）。

底栏（basic / full）：缩放 50–200%、页数、字符数（窄屏下自动安全左对齐支持横向滚动，不裁切两侧控件）；full 含快捷键提示。

## 浮动文本菜单

仅在**存在非空文本选区**时出现（`shouldShowFloatingTextToolbar`），位置跟随选区；空行光标不触发。以下情形也会抑制它：选中的是 NodeSelection、光标位于代码块 / 表格 / 图片 / 视频 / 链接内、选区贴着媒体节点，或块拖拽进行中（`isBubbleMenuBlocked`）。

内容：标题下拉、粗/斜/下划线/删除线、文字色与高亮、链接、列表；AI gate 开启时追加 `AiMenuButton`。**不含**对齐与清除格式。

## 气泡 / 上下文条

| 选区类型   | UI                                                                                                                    |
| ---------- | --------------------------------------------------------------------------------------------------------------------- |
| 链接       | 链接气泡 — 折叠光标单击链接或选中链接即唤起；支持编辑 URL、在新标签打开、取消链接（编辑态 `Cmd/Ctrl+Click` 安全跳转） |
| 图片       | 图片上下文条 — 对齐、预览、删除（拖拽缩放来自块级节点手柄，不在此条内）                                               |
| 视频       | 视频上下文条 — 播放预览、删除                                                                                         |
| 表格单元格 | 表格上下文条 — 增删行列、合并/拆分、表头行/列、删除整表（单行紧凑胶囊；多格拖选自动抑制原生光标竖条）                 |

## 块菜单

斜杠命令与拖拽手柄触发的 BlockPickerMenu（见 [块编辑](./block-editing.md)）。菜单通过 overlay portal 挂载，继承 `.yaniv-editor` 的 z-index token。

## 浮层挂载

bubble menu、BlockPicker、mention 建议、AI popover 等均挂载在 `EditorShell` 内的 `.yaniv-editor__overlay-portal`，不使用 `document.body`。层级配置见 [Z-Index 与浮层](../guide/z-index.md)。

## 移动端与窄屏自适应

视口 ≤768px 时（`matchMedia("(width <= 768px)")`），`ToolbarNav` 按需异步加载 `toolbarOverflowController`，锁定主工具栏为单行并将超出宽度的末尾分组无损收纳进右侧「更多（`···`）」溢出托盘：

- **完整保留所有已开启能力**：不再通过裁剪配置隐藏表格、查找替换、颜色、Word 或大纲等工具；同时严格遵守各能力 gate（`preset="basic"` 下关闭的能力依然不会渲染）。
- **宽屏无损归位**：视口恢复 >768px 时溢出分组自动按原顺序归位；托盘内支持打开二级下拉菜单与 `Esc` 关闭。

Inline 模式工具栏（`InlineToolbar`）按历史 / 标题字体 / 文本格式 / 列表对齐 / 插入分为 5 组展示轻量组间竖线，折行时自动裁切行首分隔线且不为关闭项渲染空分组。

## Session Loading

`sessionKey` 变化重建期间显示 skeleton 占位，避免 chrome 白屏闪烁。

## 相关

- [预览模式](../guide/preview-mode.md)
- [架构设计 — ChromePolicy](../contributing/architecture.md#chromepolicy)
