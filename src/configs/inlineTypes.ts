/**
 * Inline Editor types — lightweight shell separate from Full Editor FeatureConfig
 */
import type {
  ExtraExtensionDescriptor,
  ExtraExtensionEntry,
} from "@/capabilities/extraExtensionsGuard";
import type { ToolbarToolsConfig } from "@/components/tools/header-nav/toolbarConfig";
import type { EditorAppearance, EditorColorMode, ShadcnColorFormat } from "@/configs/editorConfig";
import type { MarkdownPasteConfig, MediaUploadHandler } from "@/core/editorTypes";
import type { SafeHostEditorProps } from "@/core/session/mergeSafeEditorProps";
import type { ContentSyncDiagnostic, EditorSessionErrorDiagnostic } from "@/core/session/types";
import type { MaxLengthExceedPayload } from "@/extensions/maxLengthGuard";
import type { MentionItem } from "@/extensions/mention";

import type { JSONContent } from "@tiptap/core";
import type { Editor } from "@tiptap/vue-3";

export type {
  ContentSyncDiagnostic,
  EditorSessionErrorDiagnostic,
  ExtraExtensionDescriptor,
  ExtraExtensionEntry,
  MarkdownPasteConfig,
  MaxLengthExceedPayload,
  SafeHostEditorProps,
};

/**
 * Inline 工具栏能力开关（含按需异步加载的评论扩展 `emoji` / `image` / `mention`）。
 * 注意：在 `<YanivInlineEditor>` 中，`toolbar` 同时裁剪运行期 ProseMirror Schema（关闭的节点/标记不会注册）；
 * 若业务场景仅需只读展示含图/含提及等完整富文本，请优先使用零编辑器内核的 `<YanivContentView>`。
 */
export type InlineToolbarConfig = Pick<
  ToolbarToolsConfig,
  | "undoRedo"
  | "heading"
  | "textFormat"
  | "list"
  | "align"
  | "link"
  | "clearFormat"
  | "font"
  | "codeBlock"
  | "image"
> & {
  /** 是否开启零依赖无障碍 Emoji 选择器（`ui-only`，不注册空扩展） */
  emoji?: boolean;
  /** 是否开启 `@` 提及能力与工具栏触发按钮 */
  mention?: boolean;
};

export interface YanivInlineEditorProps {
  /** 受控 `v-model:content` — HTML 字符串（`undefined` 为非受控空文档，`""` 为受控清空） */
  content?: string;
  mode?: "edit" | "preview";
  locale?: string;
  toolbar?: InlineToolbarConfig;
  /** 普通段落占位文案（`""` 显式禁用占位；动态修改零 Session 重建） */
  placeholder?: string;
  /** 可见字素簇（`Intl.Segmenter` grapheme）上限（零静默裁剪，动态修改零 Session 重建） */
  maxLength?: number;
  /** 是否在行内编辑器底部显示字素计数角标（传了有效 `maxLength` 时默认自动开启） */
  showCharacterCount?: boolean;
  /** 图片上传函数（`toolbar.image: true` 时用于选图、拖拽与粘贴上传；未传时回退 `blob:` 本地预览） */
  uploadImage?: MediaUploadHandler;
  /** 单张上传图片字节上限（默认 10 MB） */
  maxImageSizeBytes?: number;
  /** `@` 提及候选项（`toolbar.mention: true` 时生效；未传或 `[]` 显示本地化「无匹配结果」，变更免重建） */
  mentionItems?: MentionItem[];
  /** 自定义附加扩展或稳定描述符 `{ key, revision, create }` */
  extraExtensions?: ReadonlyArray<ExtraExtensionEntry>;
  /** 安全 ProseMirror EditorProps 子集（深合并保留 `inline-prose`，动态委托免重建） */
  editorProps?: SafeHostEditorProps;
  /** 视觉外观（默认 `"default"`，支持 `"shadcn"` / `"notion"` / `"word"` / `"custom"`） */
  appearance?: EditorAppearance;
  /** `appearance="shadcn"` 时消费宿主 CSS 变量的颜色格式，默认 `"css-color"` */
  shadcnColorFormat?: ShadcnColorFormat;
  /** `appearance="custom"` 时的实例级 CSS 变量覆盖 */
  customAppearanceVars?: Record<string, string>;
  colorMode?: EditorColorMode;
  /**
   * 浮层 z-index 基准值，映射为编辑器根节点上的 `--ye-z-base`，默认 1000。
   */
  zIndexBase?: number;
  /**
   * 剪贴板 Markdown 自动识别与粘贴策略（`false` 或 `{ autoDetect: false }` 关闭自动识别；动态更新零 Session 重建）。
   */
  markdownPaste?: boolean | MarkdownPasteConfig;
}

export interface YanivInlineEditorExpose {
  getEditor: () => Editor | null;
  getJSON: () => JSONContent | null;
  getHTML: () => string;
  getText: () => string;
  getCharacterCount: () => number;
}
