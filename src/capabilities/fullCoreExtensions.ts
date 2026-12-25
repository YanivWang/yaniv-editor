/**
 * Full 编辑器 `core` 能力独有的必加载基础扩展合包。
 *
 * 将 Full 初始化 100% 必加载的微碎核心扩展合并为单一异步 chunk，
 * 既维持与 `inline` 入口的物理隔离，又消除多路首屏微 chunk 请求与分片字典开销。
 * `codeBlockLowlight` 仍保持独立按需 chunk，供 `inline-codeBlock` 单独复用。
 */
export { CharacterCount } from "@tiptap/extension-character-count";
export { Subscript } from "@tiptap/extension-subscript";
export { Superscript } from "@tiptap/extension-superscript";
export { LineHeight } from "@/extensions/lineHeight";
export { ListShortcuts } from "@/extensions/listShortcuts";
