import { closeHistory } from "@tiptap/pm/history";
import { Fragment, Slice } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";

import { parseMarkdownToSlice } from "./parser";

import type { InsertMarkdownCommandOptions, ParseMarkdownSliceResult } from "./types";
import type { Editor } from "@tiptap/core";

function clampDocPos(pos: number, docSize: number): number {
  return Math.max(0, Math.min(Math.trunc(pos), docSize));
}

function insertSliceAtPos(tr: Transaction, slice: Slice, rawPos: number): Transaction {
  const pos = clampDocPos(rawPos, tr.doc.content.size);
  const $pos = tr.doc.resolve(pos);
  if ($pos.parent.inlineContent) {
    return tr.setSelection(TextSelection.create(tr.doc, pos)).replaceSelection(slice);
  }
  const closedFragment = Fragment.from(slice.content);
  let match = $pos.parent.contentMatchAt($pos.index());
  let canInsert = closedFragment.childCount > 0;
  for (let i = 0; canInsert && i < closedFragment.childCount; i += 1) {
    const next = match.matchType(closedFragment.child(i).type);
    if (!next) canInsert = false;
    else match = next;
  }
  const nextTr = canInsert
    ? tr.insert(pos, closedFragment)
    : tr.replace(pos, pos, new Slice(closedFragment, 0, 0));
  const endPos = clampDocPos(nextTr.mapping.map(pos, 1), nextTr.doc.content.size);
  return nextTr.setSelection(TextSelection.near(nextTr.doc.resolve(endPos), -1));
}

export function buildAtomicMarkdownInsertTransaction(
  state: EditorState,
  slice: Slice,
  insertAt?: number,
  deleteRange?: { from: number; to: number },
): Transaction {
  let tr = closeHistory(state.tr);
  if (deleteRange) {
    const delFrom = clampDocPos(deleteRange.from, tr.doc.content.size);
    const delTo = Math.max(delFrom, clampDocPos(deleteRange.to, tr.doc.content.size));
    if (delTo > delFrom) tr = tr.delete(delFrom, delTo);
    return insertSliceAtPos(tr, slice, tr.mapping.map(delFrom, -1)).scrollIntoView();
  }
  if (typeof insertAt === "number" && Number.isFinite(insertAt)) {
    return insertSliceAtPos(tr, slice, insertAt).scrollIntoView();
  }
  return tr.replaceSelection(slice).scrollIntoView();
}

function isEditorReady(editor: Editor): boolean {
  return Boolean(editor && !editor.isDestroyed && editor.isEditable && editor.view?.editable);
}

export function insertMarkdown(
  editor: Editor,
  markdown: string,
  options: InsertMarkdownCommandOptions = {},
): boolean {
  if (!isEditorReady(editor) || !markdown) return false;
  const parsed: ParseMarkdownSliceResult = parseMarkdownToSlice(markdown, {
    schema: editor.state.schema,
    profile: options.profile ?? "default",
    mentionResolver: options.mentionResolver,
  });
  options.onWarnings?.(parsed.warnings);
  if (parsed.slice.size === 0) return false;

  const prevDoc = editor.state.doc;
  const prevState = editor.state;
  editor.view.dispatch(
    buildAtomicMarkdownInsertTransaction(
      editor.state,
      parsed.slice,
      options.insertAt,
      options.deleteRange,
    ),
  );
  if (editor.isDestroyed || editor.state === prevState || editor.state.doc === prevDoc)
    return false;
  editor.view?.dispatch(closeHistory(editor.state.tr).setMeta("addToHistory", false));
  return true;
}

async function notifyClipboardFeedback(
  editor: Editor,
  descKey: "messages.clipboardReadFailed" | "messages.clipboardEmpty",
  getLocaleText?: (key: string) => string,
): Promise<void> {
  if (!editor || editor.isDestroyed) return;
  try {
    const { showEditorNotice } = await import("@/core/overlayFeedback");
    if (editor.isDestroyed) return;
    const t = (key: string, fb: string) => {
      const v = getLocaleText?.(key);
      return v && v !== key ? v : fb;
    };
    showEditorNotice(editor, {
      message: t("editor.pasteAsMarkdown", "Paste as Markdown"),
      description: t(
        descKey,
        descKey === "messages.clipboardEmpty"
          ? "Clipboard has no readable text."
          : "Unable to read clipboard.",
      ),
      kind: "warning",
      duration: 3,
    });
  } catch {
    // headless / SSR 静默
  }
}

export async function pasteClipboardAsMarkdown(
  editor: Editor,
  markdownText?: string,
  options: InsertMarkdownCommandOptions = {},
): Promise<boolean> {
  if (!isEditorReady(editor)) return false;
  if (markdownText !== undefined) {
    return markdownText ? insertMarkdown(editor, markdownText, options) : false;
  }
  if (typeof navigator === "undefined" || !navigator.clipboard?.readText) {
    await notifyClipboardFeedback(editor, "messages.clipboardReadFailed", options.getLocaleText);
    return false;
  }

  let bookmark = editor.state.selection.getBookmark();
  let insertAt = options.insertAt;
  let deleteRange = options.deleteRange ? { ...options.deleteRange } : undefined;
  const onTr = ({ transaction }: { transaction: Transaction }) => {
    if (!transaction.docChanged) return;
    bookmark = bookmark.map(transaction.mapping);
    if (typeof insertAt === "number" && Number.isFinite(insertAt)) {
      insertAt = transaction.mapping.map(insertAt, 1);
    }
    if (deleteRange) {
      deleteRange = {
        from: transaction.mapping.map(deleteRange.from, 1),
        to: transaction.mapping.map(deleteRange.to, -1),
      };
    }
  };

  editor.on("transaction", onTr);
  let sourceText = "";
  let readFailed = false;
  try {
    sourceText = await navigator.clipboard.readText();
  } catch {
    readFailed = true;
  } finally {
    if (!editor.isDestroyed) editor.off("transaction", onTr);
  }

  if (!isEditorReady(editor)) return false;
  if (readFailed || !sourceText.trim()) {
    await notifyClipboardFeedback(
      editor,
      readFailed ? "messages.clipboardReadFailed" : "messages.clipboardEmpty",
      options.getLocaleText,
    );
    return false;
  }

  if (insertAt === undefined && deleteRange === undefined) {
    try {
      const sel = bookmark.resolve(editor.state.doc);
      if (!sel.eq(editor.state.selection)) {
        editor.view.dispatch(editor.state.tr.setSelection(sel).setMeta("addToHistory", false));
      }
    } catch {
      // 回退当前有效选区
    }
  }
  return insertMarkdown(editor, sourceText, { ...options, insertAt, deleteRange });
}
