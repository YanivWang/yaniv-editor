/**
 * Yaniv Editor Markdown entry (@yanivjs/yaniv-editor/markdown)
 * 同构双向 Markdown AST 转换、多源剪贴板分类与编辑器粘贴路由公开入口。
 */

export * from "./markdown/index";
export {
  MarkdownPaste,
  markdownPastePluginKey,
  type MarkdownPasteConfig,
  type MarkdownPasteExtensionOptions,
} from "./extensions/markdownPaste";
