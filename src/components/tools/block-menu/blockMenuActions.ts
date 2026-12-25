import { Fragment, type Node as ProseMirrorNode, type Schema } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";

import type { MediaUploadHandler } from "@/core/editorTypes";
import { showOverlayNotice } from "@/core/overlayFeedback";
import { resolveEmbedProvider } from "@/extensions/embed";
import { resolveMentionItems, type MentionItem } from "@/extensions/mention";
import { insertBlockMediaAndSelect } from "@/utils/blockMediaSelection";
import { executeImageUploadWorkflow } from "@/utils/imageUploadWorkflow";
import { resolveMediaUrl, type MediaKind } from "@/utils/mediaUpload";

import type { BlockInsertContext, BlockMenuItemId } from "./types";
import type { Editor } from "@tiptap/core";

function createInlineContent(schema: Schema, text: string): Fragment | null {
  return text.trim().length > 0 ? Fragment.from(schema.text(text)) : null;
}

function createParagraph(schema: Schema, text = ""): ProseMirrorNode {
  if (!schema.nodes.paragraph) throw new Error("paragraph node is not registered");
  return schema.nodes.paragraph.create(null, createInlineContent(schema, text));
}

function createHeading(schema: Schema, level: 1 | 2 | 3, text = ""): ProseMirrorNode {
  if (!schema.nodes.heading) throw new Error("heading node is not registered");
  return schema.nodes.heading.create({ level }, createInlineContent(schema, text));
}

function createCodeBlock(schema: Schema, text = ""): ProseMirrorNode {
  if (!schema.nodes.codeBlock) throw new Error("codeBlock node is not registered");
  return schema.nodes.codeBlock.create(null, createInlineContent(schema, text));
}

function createBlockquote(schema: Schema, text = ""): ProseMirrorNode {
  if (!schema.nodes.blockquote) throw new Error("blockquote node is not registered");
  return schema.nodes.blockquote.create(null, createParagraph(schema, text));
}

function createList(
  schema: Schema,
  type: "bulletList" | "orderedList" | "taskList",
  text = "",
): ProseMirrorNode {
  const listType = schema.nodes[type];
  const itemType = type === "taskList" ? schema.nodes.taskItem : schema.nodes.listItem;
  if (!listType || !itemType) throw new Error(`${type} node is not registered`);
  const attrs = type === "taskList" ? { checked: false } : null;

  return listType.create(null, itemType.create(attrs, createParagraph(schema, text)));
}

function createToggleBlock(schema: Schema, text = ""): ProseMirrorNode {
  if (!schema.nodes.toggleBlock) throw new Error("toggleBlock node is not registered");
  return schema.nodes.toggleBlock.create({ open: true }, createParagraph(schema, text));
}

function createCallout(schema: Schema, text = ""): ProseMirrorNode {
  if (!schema.nodes.callout) throw new Error("callout node is not registered");
  return schema.nodes.callout.create(
    { icon: "💡", color: "default" },
    createParagraph(schema, text),
  );
}

function wrapCurrentBlockInCallout(editor: Editor): boolean {
  const calloutType = editor.state.schema.nodes.callout;
  if (!calloutType) return false;

  const { state, view } = editor;
  const { $from } = state.selection;

  for (let depth = $from.depth; depth >= 1; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === "callout") {
      return editor.chain().focus().toggleCallout().run();
    }
    if (!node.isBlock) continue;

    const parent = $from.node(depth - 1);
    const index = $from.index(depth - 1);
    if (!parent.canReplaceWith(index, index + 1, calloutType)) continue;

    const pos = $from.before(depth);
    const callout = calloutType.create({ icon: "💡", color: "default" }, node.copy(node.content));
    view.dispatch(state.tr.replaceWith(pos, pos + node.nodeSize, callout).scrollIntoView());
    view.focus();
    return true;
  }

  return false;
}

function createColumnLayout(schema: Schema): ProseMirrorNode {
  if (!schema.nodes.columnLayout || !schema.nodes.column) {
    throw new Error("columnLayout node is not registered");
  }
  const column = () => schema.nodes.column.create(null, schema.nodes.paragraph.create());
  return schema.nodes.columnLayout.create(null, [column(), column()]);
}

function createNodeForInsert(schema: Schema, blockId: BlockMenuItemId): ProseMirrorNode | null {
  switch (blockId) {
    case "paragraph":
      return createParagraph(schema);
    case "heading1":
      return createHeading(schema, 1);
    case "heading2":
      return createHeading(schema, 2);
    case "heading3":
      return createHeading(schema, 3);
    case "bulletList":
      return createList(schema, "bulletList");
    case "orderedList":
      return createList(schema, "orderedList");
    case "taskList":
      return createList(schema, "taskList");
    case "blockquote":
      return createBlockquote(schema);
    case "codeBlock":
      return createCodeBlock(schema);
    case "toggleBlock":
      return createToggleBlock(schema);
    case "callout":
      return createCallout(schema);
    case "columnLayout":
      return createColumnLayout(schema);
    default:
      return null;
  }
}

function insertNodeAt(editor: Editor, insertPos: number, node: ProseMirrorNode): void {
  const { view } = editor;
  const tr = view.state.tr.insert(insertPos, node);
  const selectionPos = Math.min(insertPos + 1, tr.doc.content.size);
  tr.setSelection(TextSelection.near(tr.doc.resolve(selectionPos), 1));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

function focusInsertPos(editor: Editor, insertPos: number): void {
  const { view } = editor;
  const tr = view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(insertPos), 1));
  view.dispatch(tr);
  view.focus();
}

export type MediaBlockId = "image" | "video";

const MEDIA_BLOCK_IDS = new Set<MediaBlockId>(["image", "video"]);

export function isMediaBlockId(blockId: BlockMenuItemId): blockId is MediaBlockId {
  return MEDIA_BLOCK_IDS.has(blockId as MediaBlockId);
}

export function isAsyncBlockId(blockId: BlockMenuItemId): boolean {
  return isMediaBlockId(blockId) || blockId === "embed" || blockId === "pasteMarkdown";
}

function pickLocalFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.style.cssText = "position:fixed;left:-9999px;opacity:0";

    const cleanup = () => input.remove();

    input.addEventListener(
      "change",
      () => {
        const file = input.files?.[0] ?? null;
        cleanup();
        resolve(file);
      },
      { once: true },
    );

    // 用户直接关掉文件选择器时不会有 change 事件：必须监听 cancel 回收隐藏 <input>
    input.addEventListener(
      "cancel",
      () => {
        cleanup();
        resolve(null);
      },
      { once: true },
    );

    document.body.appendChild(input);
    input.click();
  });
}

/** 打开系统文件选择器，并通过统一受控图片上传管线（含 MIME 白名单、大小上限、锚点实时映射与只读守卫）插入图片 */
export async function pickAndInsertBlockImage(options: {
  editor: Editor;
  insertPos?: number;
  /** 在系统文件对话框选图返回后动态求值映射后的插入偏移；返回 `null` 表示目标块已失效（闭环 Blocker-1） */
  resolveInsertPos?: () => number | null;
  upload?: MediaUploadHandler;
  maxBytes?: number;
  translate: (key: string) => string;
  overlayPortal?: HTMLElement | null;
  registerSessionBlobUrl?: ((blobUrl: string) => void) | null;
}): Promise<void> {
  const file = await pickLocalFile("image/*");
  if (!file) return;
  const resolvedPos = options.resolveInsertPos
    ? options.resolveInsertPos()
    : (options.insertPos ?? null);
  if (resolvedPos === null) return;
  const result = await executeImageUploadWorkflow({
    editor: options.editor,
    file,
    upload: options.upload,
    maxBytes: options.maxBytes,
    initialRange: { from: resolvedPos, to: resolvedPos },
    translate: options.translate,
    overlayPortal: options.overlayPortal,
    registerSessionBlobUrl: options.registerSessionBlobUrl,
  });
  if (result.ok && !options.editor.isDestroyed && options.editor.isEditable) {
    options.editor.commands.focus();
  }
}

/** 打开系统文件选择器，上传或按策略读取为可插入 URL */
export async function pickMediaUrl(
  accept: string,
  kind: MediaKind,
  upload: MediaUploadHandler | undefined,
  translate: (key: string) => string,
  overlayPortal: HTMLElement,
): Promise<string | null> {
  const file = await pickLocalFile(accept);
  if (!file) return null;
  try {
    return await resolveMediaUrl({ file, kind, upload, translate, overlayPortal });
  } catch (error: unknown) {
    console.error(`[BlockMenu] ${kind} upload failed:`, error);
    showOverlayNotice(overlayPortal, {
      message: translate(`messages.${kind}UploadFailed`),
      kind: "error",
      duration: 5,
    });
    return null;
  }
}

export function promptEmbedUrl(translate: (key: string) => string): Promise<string | null> {
  const url = window.prompt(translate("slashCommand.embedUrlPrompt"));
  if (!url?.trim()) return Promise.resolve(null);
  return Promise.resolve(url.trim());
}

/** 在指定文档位置插入图片/视频块（+ 号菜单） */
export function insertBlockMediaAt(
  editor: Editor,
  insertPos: number,
  blockId: MediaBlockId,
  src: string,
): void {
  if (!editor.state.schema.nodes[blockId]) return;
  editor
    .chain()
    .command(({ tr, commands }) =>
      insertBlockMediaAndSelect(
        { tr, commands },
        { type: blockId, attrs: { src } },
        insertPos,
        blockId,
      ),
    )
    .focus()
    .run();
}

export function insertBlockEmbedAt(editor: Editor, insertPos: number, url: string): void {
  if (!editor.state.schema.nodes.embed) return;
  editor
    .chain()
    .command(({ tr, commands }) =>
      insertBlockMediaAndSelect(
        { tr, commands },
        {
          type: "embed",
          attrs: {
            url,
            title: url,
            provider: resolveEmbedProvider(url),
          },
        },
        insertPos,
        "embed",
      ),
    )
    .focus()
    .run();
}

/**
 * 块菜单「页面链接」插入的提及节点。
 *
 * @param item 省略时取宿主经 `mention-items` prop 注入的第一条候选项；若宿主未注入任何候选项，
 * 则在目标位置插入 `@` 唤起提及搜索浮层（绝不向业务文档塞入伪造占位数据，闭环 H9）。
 */
export function insertBlockMentionAt(
  editor: Editor,
  insertPos: number,
  item: MentionItem | undefined = resolveMentionItems(editor)[0],
): void {
  if (!editor.state.schema.nodes.mention) return;
  if (!item) {
    focusInsertPos(editor, insertPos);
    editor.chain().focus().insertContent("@").run();
    return;
  }
  editor
    .chain()
    .insertContentAt(insertPos, {
      type: "mention",
      attrs: {
        id: item.id,
        label: item.label,
        href: item.href ?? null,
        mentionType: item.type ?? "page",
      },
    })
    .insertContent(" ")
    .focus()
    .run();
}

export function applyBlockTransform(editor: Editor, blockId: BlockMenuItemId): void {
  const chain = editor.chain().focus();

  switch (blockId) {
    case "paragraph":
      chain.setParagraph().run();
      return;
    case "heading1":
      chain.toggleHeading({ level: 1 }).run();
      return;
    case "heading2":
      chain.toggleHeading({ level: 2 }).run();
      return;
    case "heading3":
      chain.toggleHeading({ level: 3 }).run();
      return;
    case "bulletList":
      chain.toggleBulletList().run();
      return;
    case "orderedList":
      chain.toggleOrderedList().run();
      return;
    case "taskList":
      chain.toggleTaskList().run();
      return;
    case "blockquote":
      chain.toggleBlockquote().run();
      return;
    case "codeBlock":
      chain.toggleCodeBlock().run();
      return;
    case "toggleBlock":
      if (!editor.state.schema.nodes.toggleBlock) return;
      chain.setToggleBlock().run();
      return;
    case "callout":
      if (!editor.state.schema.nodes.callout) return;
      wrapCurrentBlockInCallout(editor);
      return;
    case "columnLayout":
      if (!editor.state.schema.nodes.columnLayout) return;
      chain.setColumnLayout(2).run();
      return;
    case "mention": {
      if (!editor.state.schema.nodes.mention) return;
      const firstCandidate = resolveMentionItems(editor)[0];
      if (firstCandidate) {
        chain.insertMention(firstCandidate).run();
      } else {
        chain.insertContent("@").run();
      }
      return;
    }
    case "table":
      if (!editor.state.schema.nodes.table) return;
      chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
      return;
    case "math":
      if (!editor.state.schema.nodes.math) return;
      chain.insertBlockMath().run();
      return;
    case "horizontalRule":
      chain.setHorizontalRule().run();
      return;
    default:
      return;
  }
}

export function applyBlockInsert(
  editor: Editor,
  context: BlockInsertContext,
  blockId: BlockMenuItemId,
): void {
  const insertPos = context.resolveInsertPos ? context.resolveInsertPos() : context.insertPos;
  if (insertPos === null) return;
  const { schema } = editor.state;

  switch (blockId) {
    case "table":
      if (!schema.nodes.table) return;
      focusInsertPos(editor, insertPos);
      editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
      return;
    case "math":
      if (!schema.nodes.math) return;
      focusInsertPos(editor, insertPos);
      editor.chain().focus().insertBlockMath().run();
      return;
    case "horizontalRule":
      focusInsertPos(editor, insertPos);
      editor.chain().focus().setHorizontalRule().run();
      return;
    case "columnLayout":
      if (!schema.nodes.columnLayout) return;
      focusInsertPos(editor, insertPos);
      editor.chain().focus().setColumnLayout(2).run();
      return;
    case "mention":
      insertBlockMentionAt(editor, insertPos);
      return;
    default: {
      const node = createNodeForInsert(schema, blockId);
      if (node) insertNodeAt(editor, insertPos, node);
      return;
    }
  }
}
