# Markdown 子包 API (`@yanivjs/yaniv-editor/markdown`)

零 DOM 依赖、ESM/CJS 双格式同构导出的双向 Markdown 引擎与剪贴板路由 API。

## 核心导入

```ts
import {
  parseMarkdownToDoc,
  parseMarkdownToSlice,
  serializeDocToMarkdown,
  createDefaultMarkdownSchema,
  DEFAULT_MARKDOWN_SCHEMA,
  classifyClipboardForMarkdown,
  classifyClipboardHtml,
  computeMarkdownConfidenceScore,
  insertMarkdown,
  pasteClipboardAsMarkdown,
  MarkdownPaste,
} from "@yanivjs/yaniv-editor/markdown";
```

## 解析与序列化

### `parseMarkdownToDoc(markdown, options?)`

将 Markdown 源文本解析为指定 Schema 的 ProseMirror `Node`、`JSONContent` 与结构/安全诊断 `warnings`：

```ts
const { doc, json, warnings } = parseMarkdownToDoc("# 标题\n\n- [x] 完成", {
  schema: DEFAULT_MARKDOWN_SCHEMA, // 可传入 editor.state.schema
  profile: "default", // "default" | "ai-strict"
  mentionResolver: (handle) => (handle === "ada" ? { id: "u-1", label: "Ada" } : null),
});
```

### `parseMarkdownToSlice(markdown, options?)`

解析为可直接插入当前选区的 ProseMirror `Slice`（单段落无块级前缀时自动设 `openStart = 1, openEnd = 1` 无缝融入光标所在行）。

### `serializeDocToMarkdown(docOrJson, options?)`

将 ProseMirror `Node` 或 Tiptap `JSONContent` 序列化为规范 GFM + LaTeX + Callout Markdown 文本，并回报全部有损样式/结构降级 `warnings`：

```ts
const { markdown, warnings } = serializeDocToMarkdown(editor.getJSON(), {
  profile: "default", // 传入 "ai-strict" 时剥离一切媒体并静默忽略历史 aiHighlight
});
```

## 编辑器命令与扩展

### `insertMarkdown(editor, markdown, options?)`

将给定 Markdown 文本以单步可撤销原子事务（前后 `closeHistory` 封口）写入编辑器，返回是否真实提交成功（`boolean`）：

```ts
insertMarkdown(editor, "## 插入小节\n\n正文内容", {
  insertAt: pos, // 可选：块间边界安全插入不越界钻入表格
  profile: "default",
  onWarnings: (warnings) => console.debug(warnings),
});
```

### `pasteClipboardAsMarkdown(editor, markdownText?, options?)`

异步读取系统剪贴板文本（或消费传入文本）并以单步原子事务按 Markdown 插入，自动跟踪异步期间 `SelectionBookmark` 映射并在读取失败/为空时给出本地化浮层提示。

### `MarkdownPaste` 扩展命令

注册 `MarkdownPaste` 后，可通过 `editor.commands` 调用：

- `editor.commands.insertMarkdown(markdown, options?)`
- `editor.commands.pasteAsMarkdown(markdown?, options?)`
