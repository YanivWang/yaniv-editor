/**
 * Capability Registry — 能力定义的唯一真源（闭环 H8、H10、H11、H12、L2）。
 *
 * - 每个 `CapabilityDefinition` 显式声明 `hosts: ["full" | "inline"]` 与可选 `kind: "ui-only"`，
 *   彻底移除靠 `id.startsWith("inline-")` 字符串前缀区分宿主的历史耦合；
 * - Full `notion` 与 Inline 共享同一 `image` 与 `mention` 扩展工厂，杜绝重复注册或把其余 Notion 块带入 Inline；
 * - `YanivPlaceholder` 与 `MaxLengthGuard` 在双宿主核心扩展中常驻并通过动态 getter 取值，
 *   修改 `placeholder` 或 `maxLength` 零 Session 重建。
 */
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";
import { TextStyle } from "@tiptap/extension-text-style";
import { Underline } from "@tiptap/extension-underline";
import StarterKit from "@tiptap/starter-kit";

import { FontSize } from "@/extensions/fontSize";
import { createLinkExtension } from "@/extensions/linkExtension";
import { MaxLengthGuard } from "@/extensions/maxLengthGuard";
import {
  SafeColor,
  SafeFontFamily,
  SafeHighlight,
  SafeTextAlign,
} from "@/extensions/safeStyleExtensions";
import { resolveMessage } from "@/locales/resolveMessage";
import { escapeHtml } from "@/utils/escapeHtml";
import { AttributeStyleGuard } from "@/utils/styleValuePolicy";

import type { BuildExtensionsCtx, CapabilityDefinition } from "./types";
import type { AnyExtension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

function resolveDynamicPlaceholder(
  ctx: BuildExtensionsCtx,
  host: "full" | "inline",
  node: ProseMirrorNode,
): string {
  const custom = ctx.placeholder ? ctx.placeholder() : ctx.inlinePlaceholder;
  // 显式传空字符串 `""` 时禁用所有占位符装饰器（闭环 H12）
  if (custom === "") return "";

  if (node.type.name === "heading") {
    if (host === "inline" && custom === undefined) return "";
    return ctx.locale.placeholder.heading;
  }
  if (node.type.name === "codeBlock") {
    if (host === "inline" && custom === undefined) return "";
    return ctx.locale.placeholder.codeBlock;
  }

  if (typeof custom === "string" && custom.length > 0) {
    return custom;
  }

  if (host === "inline") {
    return "";
  }

  return ctx.gates.slashCommand
    ? ctx.locale.placeholder.paragraphWithSlash
    : ctx.locale.placeholder.paragraph;
}

/** Full 与 Inline 共享的单一图片扩展异步工厂（按需加载，不污染最小 Inline 首屏静态闭包，闭环 H8、H10 & M2） */
async function createSharedImageExtensions(ctx: BuildExtensionsCtx): Promise<AnyExtension[]> {
  const [{ ResizableImage }, { PasteImage }] = await Promise.all([
    import("@/extensions/resizableImage"),
    import("@/extensions/pasteImage"),
  ]);
  return [
    ResizableImage.configure({ inline: false, allowBase64: true, enableResize: true }),
    PasteImage.configure({
      getUploadImage: () => ctx.upload?.image(),
      getMaxImageBytes: () => ctx.upload?.maxImageBytes?.(),
      registerSessionBlobUrl: ctx.upload?.registerSessionBlobUrl,
      getIsEditable: () => ctx.isEditable.value,
      getLocaleText: (key: string) => resolveMessage(ctx.locale, key) ?? key,
      getOverlayPortal: () => ctx.overlayPortal?.() ?? null,
    }),
  ];
}

/** Full `notion` 与 Inline 共享的单一 `@` 提及扩展异步工厂（闭环 H8 & H9） */
async function createSharedMentionExtensions(ctx: BuildExtensionsCtx): Promise<AnyExtension[]> {
  const { Mention } = await import("@/extensions/mention");
  return [Mention.configure({ getSuggestionItems: () => ctx.mentionItems?.() })];
}

export const CAPABILITIES: CapabilityDefinition[] = [
  {
    id: "core",
    hosts: ["full"],
    tier: "core",
    order: 0,
    extensions: async (ctx) => {
      const [
        { codeBlockLowlightExtension },
        { CharacterCount },
        { Subscript },
        { Superscript },
        { LineHeight },
        { ListShortcuts },
        { TrailingBlock },
        { YanivPlaceholder },
      ] = await Promise.all([
        import("@/extensions/codeBlockLowlight"),
        import("@tiptap/extension-character-count"),
        import("@tiptap/extension-subscript"),
        import("@tiptap/extension-superscript"),
        import("@/extensions/lineHeight"),
        import("@/extensions/listShortcuts"),
        import("@/extensions/trailingBlock"),
        import("@/extensions/yanivPlaceholder"),
      ]);
      return [
        StarterKit.configure({
          heading: { levels: [1, 2, 3, 4, 5, 6] },
          link: false,
          underline: false,
          dropcursor: { width: 6, color: false },
          codeBlock: false,
          trailingNode: false,
        }),
        codeBlockLowlightExtension,
        YanivPlaceholder.configure({
          includeChildren: true,
          placeholder: ({ node }: { node: ProseMirrorNode }) =>
            resolveDynamicPlaceholder(ctx, "full", node),
        }),
        SafeTextAlign.configure({ types: ["heading", "paragraph"] }),
        Underline,
        SafeColor,
        TextStyle,
        SafeHighlight.configure({ multicolor: true }),
        createLinkExtension(),
        TaskList,
        TaskItem.configure({ nested: true }),
        SafeFontFamily,
        FontSize,
        Subscript,
        Superscript,
        LineHeight,
        CharacterCount,
        MaxLengthGuard.configure({
          getMaxLength: () => ctx.maxLength?.(),
          onExceed: ctx.onMaxLengthExceed,
        }),
        ListShortcuts,
        TrailingBlock.configure({ height: 36 }),
        AttributeStyleGuard,
      ];
    },
  },
  {
    id: "image",
    hosts: ["full", "inline"],
    tier: "content",
    order: 10,
    featureKey: "image",
    schemaSignature: () => "image",
    fullToolbarSlugs: ["image", "gallery"],
    inlineToolbarSlugs: ["image"],
    extensions: (ctx) => createSharedImageExtensions(ctx),
  },
  {
    id: "table",
    hosts: ["full"],
    tier: "content",
    order: 40,
    featureKey: "table",
    schemaSignature: () => "table",
    fullToolbarSlugs: ["table"],
    extensions: async () => {
      const [{ Table }, { TableRow }, { TableCellWithBackground, TableHeaderWithBackground }] =
        await Promise.all([
          import("@tiptap/extension-table"),
          import("@tiptap/extension-table-row"),
          import("@/extensions/table/TableCellWithBackground"),
        ]);
      return [
        Table.configure({ resizable: true }),
        TableRow,
        TableCellWithBackground,
        TableHeaderWithBackground,
      ];
    },
  },
  {
    id: "video",
    hosts: ["full"],
    tier: "content",
    order: 50,
    featureKey: "video",
    schemaSignature: () => "video",
    fullToolbarSlugs: ["video"],
    extensions: async () => {
      const { Video } = await import("@/extensions/video");
      return [Video.configure({ inline: false, allowBase64: true })];
    },
  },
  {
    id: "outline",
    hosts: ["full"],
    tier: "chromeCoupled",
    order: 60,
    featureKey: "outline",
    schemaSignature: () => "outline",
    fullToolbarSlugs: ["outline"],
    extensions: async (ctx) => {
      const [
        { default: UniqueID },
        { default: TableOfContents },
        { createOutlineScrollParentBinder },
      ] = await Promise.all([
        import("@tiptap/extension-unique-id"),
        import("@tiptap/extension-table-of-contents"),
        import("@/extensions/outlineScrollParentBinder"),
      ]);
      return [
        UniqueID.configure({ types: ["heading"] }),
        TableOfContents.configure({
          anchorTypes: ["heading"],
          scrollParent: () =>
            ctx.outline?.scrollParent() ??
            (typeof window !== "undefined" ? window : (null as unknown as Window)),
        }),
        createOutlineScrollParentBinder({
          bindScrollParent: (el) => ctx.outline?.bindScrollParent(el),
        }),
      ];
    },
  },
  {
    id: "officePaste",
    hosts: ["full"],
    tier: "content",
    order: 70,
    featureKey: "officePaste",
    extensions: async (ctx) => {
      const { OfficePaste } = await import("@/extensions/office-paste");
      return [
        OfficePaste.configure({
          onPasteFromOfficeWithImages: () => {
            ctx.officePaste?.onPasteFromOfficeWithImages()?.();
          },
          imagePlaceholderHtml: `<span data-office-paste-image>${escapeHtml(
            ctx.locale.editor.officePasteImagePlaceholder,
          )}</span>`,
          getUploadImage: () => ctx.upload?.image?.(),
          getMaxImageSizeBytes: () => ctx.upload?.maxImageBytes?.(),
          registerSessionBlobUrl: ctx.upload?.registerSessionBlobUrl,
          getLocaleText: (key: string) => resolveMessage(ctx.locale, key) ?? key,
        }),
      ];
    },
  },
  {
    id: "markdownPaste",
    hosts: ["full", "inline"],
    tier: "content",
    order: 75,
    inlineAlways: true,
    extensions: async (ctx) => {
      const { MarkdownPaste } = await import("@/extensions/markdownPaste");
      return [
        MarkdownPaste.configure({
          getConfig: () => ctx.markdownPaste?.(),
          getLocaleText: (key: string) => resolveMessage(ctx.locale, key) ?? key,
        }),
      ];
    },
  },
  {
    id: "searchReplace",
    hosts: ["full"],
    tier: "auxiliary",
    order: 80,
    featureKey: "searchReplace",
    fullToolbarSlugs: ["searchReplace"],
    extensions: async () => {
      const { SearchReplace } = await import("@/extensions/search-replace");
      return [SearchReplace.configure({ scrollIntoViewOnNavigate: true })];
    },
  },
  {
    id: "formatPainter",
    hosts: ["full"],
    tier: "interaction",
    order: 90,
    featureKey: "formatPainter",
    fullToolbarSlugs: ["formatPainter"],
    extensions: async () => {
      const { FormatPainter } = await import("@/extensions/formatPainter");
      return [FormatPainter];
    },
  },
  {
    id: "math",
    hosts: ["full"],
    tier: "content",
    order: 100,
    featureKey: "math",
    schemaSignature: () => "math",
    fullToolbarSlugs: ["math"],
    extensions: async () => {
      const { MathExtension } = await import("@/extensions/math");
      return [MathExtension];
    },
  },
  {
    id: "ai",
    hosts: ["full"],
    tier: "content",
    order: 110,
    featureKey: "ai",
    schemaSignature: (profile) => (profile.gates.ai ? "ai" : ""),
    fullToolbarSlugs: ["ai"],
    extensions: async (ctx) => {
      const aiOpts = {
        getProvider: () => ctx.aiConfig?.()?.provider,
        getApiKey: () => ctx.aiConfig?.()?.apiKey,
        getModel: () => ctx.aiConfig?.()?.model,
        getEndpoint: () => ctx.aiConfig?.()?.endpoint,
        getTimeout: () => ctx.aiConfig?.()?.timeout,
        getStorageMode: () => ctx.aiConfig?.()?.storageMode,
        getDemoMode: () => ctx.aiConfig?.()?.demoMode,
        getDocumentContextLimit: () => ctx.aiConfig?.()?.documentContextLimit,
        getLocaleText: (key: string) => resolveMessage(ctx.locale, key) ?? key,
      };
      const {
        AiSessionExtension,
        CustomAiExtension,
        ContinueWritingExtension,
        PolishExtension,
        SummarizeExtension,
        TranslationExtension,
      } = await import("@/features/ai");

      return [
        AiSessionExtension.configure({ getLocaleText: aiOpts.getLocaleText }),
        CustomAiExtension.configure(aiOpts),
        ContinueWritingExtension.configure(aiOpts),
        PolishExtension.configure(aiOpts),
        SummarizeExtension.configure(aiOpts),
        TranslationExtension.configure(aiOpts),
      ];
    },
  },
  {
    id: "notionBlocks",
    hosts: ["full"],
    tier: "content",
    order: 115,
    featureKey: "slashCommand",
    schemaSignature: (profile) => (profile.gates.slashCommand ? "notionBlocks" : ""),
    extensions: async (ctx) => {
      const [
        { ToggleBlock },
        { Callout },
        { Column, ColumnLayout },
        { Embed },
        { NotionMarkdownInput },
      ] = await Promise.all([
        import("@/extensions/toggle"),
        import("@/extensions/callout"),
        import("@/extensions/column"),
        import("@/extensions/embed"),
        import("@/extensions/markdownInput/NotionMarkdownInput"),
      ]);
      const getLocaleText = (key: string) => resolveMessage(ctx.locale, key) ?? key;
      return [
        ToggleBlock.configure({ getLocaleText }),
        Callout.configure({ getLocaleText }),
        Column,
        ColumnLayout,
        Embed,
        NotionMarkdownInput,
      ];
    },
  },
  {
    id: "mention",
    hosts: ["full", "inline"],
    tier: "content",
    order: 116,
    featureKey: "slashCommand",
    inlineToolbarSlugs: ["mention"],
    schemaSignature: () => "mention",
    extensions: (ctx) => createSharedMentionExtensions(ctx),
  },
  {
    id: "dragHandle",
    hosts: ["full"],
    tier: "interaction",
    order: 200,
    featureKey: "dragHandle",
    extensions: async (ctx) => {
      const { DragHandleExtension } = await import("@/extensions/dragHandle");
      return [
        DragHandleExtension.configure({
          onOpenInsertMenu: (context) => {
            if (!ctx.isEditable.value) return;
            ctx.blockMenuHost?.openInsert(context);
          },
          onCloseInsertMenu: () => ctx.blockMenuHost?.hide(),
          getMenuLabel: (key: string) => resolveMessage(ctx.locale, key) ?? key,
        }),
      ];
    },
  },
  {
    id: "slashCommand",
    hosts: ["full"],
    tier: "interaction",
    order: 210,
    featureKey: "slashCommand",
    extensions: async (ctx) => {
      const { SlashCommandExtension } = await import("@/extensions/slashCommand");
      return [
        SlashCommandExtension.configure({
          onActivate: (state) => {
            if (!ctx.isEditable.value) return;
            ctx.blockMenuHost?.activate(state);
          },
          onDeactivate: () => ctx.blockMenuHost?.hide(),
          onQueryChange: (query) => ctx.blockMenuHost?.updateQuery(query),
        }),
      ];
    },
  },
  // ── Inline 专属轻量分组与 ui-only 能力 ──
  {
    id: "inline-starter",
    hosts: ["inline"],
    tier: "core",
    order: 0,
    inlineAlways: true,
    inlineToolbarSlugs: ["undoRedo", "heading", "clearFormat"],
    extensions: async (ctx) => {
      const g = ctx.gates;
      const [{ YanivPlaceholder }, { TrailingBlock }] = await Promise.all([
        import("@/extensions/yanivPlaceholder"),
        import("@/extensions/trailingBlock"),
      ]);
      return [
        StarterKit.configure({
          heading: g.heading ? { levels: [1, 2, 3, 4, 5, 6] } : false,
          bulletList: g.list ? {} : false,
          orderedList: g.list ? {} : false,
          bold: g.textFormat ? {} : false,
          italic: g.textFormat ? {} : false,
          strike: g.textFormat ? {} : false,
          // 键盘 Mod-z / Mod-Shift-z 基础历史在可编辑评论框中始终可用（StarterKit 已内置 0 额外字节），
          // `toolbar.undoRedo` 仅控制是否在工具栏渲染可见的撤销/重做按钮
          undoRedo: {},
          link: false,
          underline: false,
          codeBlock: false,
          trailingNode: false,
          dropcursor: { width: 4, color: false },
        }),
        YanivPlaceholder.configure({
          placeholder: ({ node }: { node: ProseMirrorNode }) =>
            resolveDynamicPlaceholder(ctx, "inline", node),
        }),
        MaxLengthGuard.configure({
          getMaxLength: () => ctx.maxLength?.(),
          onExceed: ctx.onMaxLengthExceed,
        }),
        TrailingBlock.configure({ height: 16 }),
        AttributeStyleGuard,
      ];
    },
  },
  {
    id: "inline-underline",
    hosts: ["inline"],
    tier: "core",
    order: 5,
    inlineToolbarSlugs: ["textFormat"],
    extensions: (ctx) => (ctx.gates.textFormat ? [Underline] : []),
  },
  {
    id: "inline-list",
    hosts: ["inline"],
    tier: "core",
    order: 6,
    inlineToolbarSlugs: ["list"],
    extensions: (ctx) => (ctx.gates.list ? [TaskList, TaskItem.configure({ nested: true })] : []),
  },
  {
    id: "inline-align",
    hosts: ["inline"],
    tier: "core",
    order: 7,
    inlineToolbarSlugs: ["align"],
    extensions: (ctx) =>
      ctx.gates.align ? [SafeTextAlign.configure({ types: ["heading", "paragraph"] })] : [],
  },
  {
    id: "inline-link",
    hosts: ["inline"],
    tier: "content",
    order: 11,
    inlineToolbarSlugs: ["link"],
    extensions: (ctx) => (ctx.gates.link ? [createLinkExtension()] : []),
  },
  {
    id: "inline-font",
    hosts: ["inline"],
    tier: "content",
    order: 12,
    inlineToolbarSlugs: ["font"],
    extensions: (ctx) => (ctx.gates.font ? [TextStyle, SafeFontFamily, FontSize] : []),
  },
  {
    id: "inline-codeBlock",
    hosts: ["inline"],
    tier: "content",
    order: 13,
    inlineToolbarSlugs: ["codeBlock"],
    extensions: async (ctx) => {
      if (!ctx.gates.codeBlock) return [];
      const { codeBlockLowlightExtension } = await import("@/extensions/codeBlockLowlight");
      return [codeBlockLowlightExtension];
    },
  },
  {
    id: "inline-emoji",
    hosts: ["inline"],
    kind: "ui-only",
    tier: "interaction",
    order: 14,
    inlineToolbarSlugs: ["emoji"],
    extensions: () => [],
  },
];
