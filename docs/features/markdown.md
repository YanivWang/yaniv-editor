# Markdown 双向引擎与剪贴板路由

`@yanivjs/yaniv-editor/markdown` 提供**零 DOM 依赖、纯同构（浏览器 + Node 22 SSR）**的双向 Markdown AST 编译引擎，以及默认开启的多源剪贴板优先级路由（`MarkdownPaste` 扩展）。

## 支持的语法与 Schema 矩阵

| 语法域                                                                         | 解析（MD → PM Doc/Slice） | 序列化（Doc/JSON → MD）     | 说明                                                  |
| ------------------------------------------------------------------------------ | ------------------------- | --------------------------- | ----------------------------------------------------- |
| 标题 `#`–`######` / Setext                                                     | ✅ 无损                   | ✅ 无损                     | 双向严格等价                                          |
| 段落、硬换行、加粗/斜体/删除线/行内代码/安全链接                               | ✅ 无损                   | ✅ 无损                     | 合并相邻同效 Mark，防定界符粘连                       |
| 无序 / 有序（含自定义 `start`）/ GFM 任务列表（嵌套）                          | ✅ 无损                   | ✅ 无损                     | 混合列表自动拆分并输出诊断告警                        |
| 引用块 & GitHub Alert Callout（`> [!NOTE\|TIP\|IMPORTANT\|WARNING\|CAUTION]`） | ✅ 无损                   | ✅ 映射 + 诊断              | 非默认图标或颜色回报 `LOSSY_CALLOUT_ATTRS`            |
| 围栏代码块（自适应反引号）与 GFM 对齐表格                                      | ✅ 无损                   | ✅ 表格合并/样式降级 + 诊断 | 自动避开 `$...$` / `[...](...)` 内竖线                |
| 行内 `$...$` 与块级 `$$...$$` LaTeX 公式（含货币避让）                         | ✅ 无损                   | ✅ 无损                     | 块级 `$$...$$` 自动包裹进段落 `math({ block: true })` |
| 图片 / 视频 / 嵌入 / `@mention`                                                | ✅ 安全白名单             | ✅ 降级 + 诊断              | 未传 `mentionResolver` 时不伪造用户 ID                |

## 安全沙箱与防线

- **`allowDangerousHtml: false`**：Markdown 中的原始 HTML 标签（如 `<script>`、`<iframe>`）一律按纯文本保留；导出时对普通文本与链接目的地编码/转义 `<`、`>`，杜绝下游 CommonMark Raw HTML XSS 与链接逃逸。
- **`profile: "ai-strict"`**：强制剥离全部自动加载媒体节点（`image`、`video`、`embed`），供 AI 建议浮层与采纳零外链防外带沙箱使用。
- **DoS 防护**：块级与行内嵌套递归深度钳制上限 `32`，表格 `colspan`/`rowspan` 上限 `128`，剪贴板置信度扫描采样前 `32KB` 严格 `O(N)` 线性收敛。

## 多源剪贴板路由（`MarkdownPaste`）

当用户执行 `Ctrl/Cmd+V` 时，按确定性优先级路由：

1. **内部 ProseMirror 切片**（`data-pm-slice`）→ 原生完整粘贴；
2. **媒体文件 / Office HTML** → 礼让 `OfficePaste`（`priority: 1000`）与 `PasteImage`（`priority: 100`）；
3. **代码上下文 / `Cmd/Ctrl+Shift+V` 纯文本粘贴** → 保持原始源码纯文本；
4. **网页渲染的语义富文本 HTML** → 保留原富文本结构；
5. **纯文本或 VS Code / AI 对话框复制的代码壳 HTML** → 命中保守高置信度评分后自动转换为结构化块并单步可撤销。

### 显式命令与快捷键

- 快捷键：`Cmd/Ctrl + Alt + V`（从系统剪贴板显式按 Markdown 粘贴，读取失败或为空时弹出本地化提示）
- 斜杠命令与 `+` 块菜单：**粘贴为 Markdown**（单步可撤销，读取失败时不误删 `/md`）
- 编辑器 Prop：`<YanivEditor :markdown-paste="false" />` 或 `<YanivEditor :markdown-paste="{ autoDetect: true, mentionResolver }" />`（支持动态更新，免重建 Session）

## 相关

- [Markdown 子包 API](../api/markdown.md)
- [AI 辅助](./ai.md)
- [Office 粘贴](./office-paste.md)
