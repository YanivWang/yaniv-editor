/**
 * Yaniv Editor Inline entry.
 *
 * 注意（闭环 M2 分包可达图保护）：
 * 仅重导出基础排版按钮与轻量纯函数推导工具；可选评论重型积木（如 EmojiPickerButton、ImageUpload、
 * ImageToolbar、MentionSuggestionMenu）通过 `InlineToolbar` / `InlineEditChrome` 按 gate 动态异步分包，
 * 不在此处做顶层静态重导出，确保最小配置 `<YanivInlineEditor>` 的首屏下载体积。
 */

export { default as YanivInlineEditor } from "./core/YanivInlineEditor.vue";
export { InlineToolbar } from "./components/tools/inline-toolbar";

export { UndoRedoButton } from "./components/editor/undo-redo";
export { HeadingControl } from "./components/editor/heading";
export { TextFormatButtons } from "./components/editor/text-format";
export { ListTools } from "./components/editor/list";
export { AlignDropdown } from "./components/editor/align";
export { LinkButton } from "./components/editor/link";
export { ClearFormatButton } from "./components/editor/format-clear";
export { FontSizeSelect, FontFamilySelect } from "./components/editor/font";
export { CodeBlockDropdown } from "./components/editor/code-block";

export { DEFAULT_INLINE_TOOLBAR } from "./configs/inlineToolbar";
export type {
  ContentSyncDiagnostic,
  EditorSessionErrorDiagnostic,
  ExtraExtensionDescriptor,
  ExtraExtensionEntry,
  InlineToolbarConfig,
  MaxLengthExceedPayload,
  SafeHostEditorProps,
  YanivInlineEditorProps,
  YanivInlineEditorExpose,
} from "./configs/inlineTypes";

export { provideYanivEditor, useYanivEditor } from "./core/editorContext";
export { resolveInlineGates } from "./core/runtime/resolveInlineGates";
export { resolveShowInlineToolbar } from "./capabilities/resolveShowInlineToolbar";
export { CAPABILITIES } from "./capabilities/registry";
export { buildExtensions, resolveEnabledCapabilities } from "./capabilities/buildExtensions";
export type {
  BaseBuildExtensionsCtx,
  BuildExtensionsCtx,
  CapabilityDefinition,
} from "./capabilities/types";
export { countDocumentGraphemes, countGraphemes } from "./utils/graphemeCount";
export type { EditorShellHost, ExtensionGates, InlineChromePolicy } from "./core/runtime/types";

export type { HeadingLevel } from "./configs/toolbarTypes";
export type { MentionItem, MentionType } from "./extensions/mention";
export type { MarkdownPasteConfig } from "./extensions/markdownPaste";
export type {
  InsertMarkdownCommandOptions,
  MarkdownProfile,
  MarkdownTransformWarning,
  MarkdownWarningCode,
  MentionResolver,
} from "./markdown/types";
export type { Editor } from "@tiptap/core";
