import type { MentionItem, MentionType } from "@/extensions/mention";

import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode, Schema, Slice } from "@tiptap/pm/model";

/**
 * Markdown 转换安全配置档：
 * - `"default"`：标准安全模式（`allowDangerousHtml: false`，图片走静态安全媒体白名单拒绝 `blob:` 与 `data:image/svg+xml`，外链走 `normalizeSafeUrl`）；
 * - `"ai-strict"`：供 AI 子系统复用的最严防外带零媒体沙箱（一律剥离图片/视频/Embed 等一切自动加载媒体，仅保留经 `normalizeSafeUrl` 校验的可视文本超链接）。
 */
export type MarkdownProfile = "default" | "ai-strict";

export type MarkdownWarningCode =
  | "LOSSY_IMAGE_ATTRS"
  | "UNSAFE_MEDIA_URL_REJECTED"
  | "STRICT_MEDIA_STRIPPED"
  | "LOSSY_TABLE_STRUCTURE"
  | "LOSSY_TABLE_STYLE"
  | "LOSSY_CALLOUT_ATTRS"
  | "LOSSY_TOGGLE_FLATTENED"
  | "LOSSY_COLUMN_FLATTENED"
  | "LOSSY_MENTION_METADATA"
  | "LOSSY_MEDIA_DOWNGRADED"
  | "LOSSY_VISUAL_MARK"
  | "LOSSY_BLOCK_STYLE"
  | "LOSSY_MIXED_LIST_SPLIT"
  | "SCHEMA_NODE_UNSUPPORTED"
  | "SCHEMA_MARK_UNSUPPORTED"
  | "UNSAFE_LINK_URL_STRIPPED";

export interface MarkdownTransformWarning {
  /** 结构化告警分类码 */
  code: MarkdownWarningCode;
  /** 触发告警的 AST / 文档节点路径（如 `doc.content[1]`、`mdast.children[0]`） */
  path: string;
  /** 关联的节点或 Mark 名称 */
  nodeOrMark: string;
  /** 面向开发者/宿主的可读损失诊断描述 */
  message: string;
}

/**
 * 可选受权 `@mention` 解析器。
 *
 * 安全铁律（闭环 B5）：未注入此解析器时，Markdown 读入**严禁**从普通文本 `@xxx` 反向臆造 `Mention` 节点或伪造用户 ID。
 */
export type MentionResolver = (
  handle: string,
) => (Pick<MentionItem, "id" | "label"> & { href?: string; type?: MentionType }) | null | undefined;

export interface ParseMarkdownOptions {
  /** 目标 ProseMirror Schema；未传时使用内置全能力同构无 DOM Schema */
  schema?: Schema;
  /** 安全与媒体允许策略，默认 `"default"` */
  profile?: MarkdownProfile;
  /** 可选受权 `@handle` 身份解析回调 */
  mentionResolver?: MentionResolver;
}

export interface ParseMarkdownResult {
  /** 构建完成的 ProseMirror 文档根节点（`type: "doc"`） */
  doc: ProseMirrorNode;
  /** 对应的 Tiptap / ProseMirror `JSONContent` */
  json: JSONContent;
  /** 解析期间产生的降级、拦截或 Schema 裁剪诊断列表 */
  warnings: MarkdownTransformWarning[];
}

export interface ParseMarkdownSliceResult {
  /** 可直接用于 `tr.replaceSelection(slice)` 的闭合 `Slice` */
  slice: Slice;
  /** 解析期间产生的结构化诊断列表 */
  warnings: MarkdownTransformWarning[];
}

export interface SerializeMarkdownOptions {
  /** 安全策略档，`"ai-strict"` 下剥离全部媒体链接，默认 `"default"` */
  profile?: MarkdownProfile;
}

export interface SerializeMarkdownResult {
  /** 规范化 GFM + LaTeX Math + GitHub Alert Callout Markdown 文本 */
  markdown: string;
  /** 写出期间记录的有损样式/结构展平诊断列表 */
  warnings: MarkdownTransformWarning[];
}

export type ClipboardHtmlClassification =
  "empty" | "prosemirror-slice" | "office-html" | "code-editor-wrapper" | "semantic-rich-html";

export interface ClipboardMarkdownRouteInput {
  plainText: string;
  html?: string;
  hasFiles?: boolean;
  inCodeContext?: boolean;
  isPlainTextShortcut?: boolean;
  autoDetect?: boolean;
}

export interface ClipboardMarkdownRouteDecision {
  shouldParseAsMarkdown: boolean;
  reason:
    | "empty-plain-text"
    | "auto-detect-disabled"
    | "in-code-context"
    | "plain-text-shortcut"
    | "has-media-files"
    | "prosemirror-internal-slice"
    | "office-clipboard"
    | "semantic-rich-html-preserved"
    | "low-markdown-confidence"
    | "matched-markdown";
  htmlKind: ClipboardHtmlClassification;
  confidenceScore: number;
}

export interface InsertMarkdownCommandOptions {
  profile?: MarkdownProfile;
  mentionResolver?: MentionResolver;
  /** 可选定点插入文档位置（用于斜杠命令或 `+` 块菜单异步定点插入，与内容写入合并在同一笔单步可撤销事务内） */
  insertAt?: number;
  /** 可选先行删除的文档区间（如斜杠命令 `/md` 触发区间），与 Markdown 插入合并在唯一一笔原子撤销事务内 */
  deleteRange?: { from: number; to: number };
  /** 可选自定义文案翻译器（异步剪贴板读取失败/为空时经实例 overlay 给出本地化可见提示） */
  getLocaleText?: (key: string) => string;
  onWarnings?: (warnings: MarkdownTransformWarning[]) => void;
}
