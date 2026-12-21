import { closeHistory } from "@tiptap/pm/history";
import { Slice, type Schema } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";

import { parseMarkdownToSlice } from "./parser";

import type { InsertMarkdownCommandOptions, ParseMarkdownSliceResult } from "./types";
import type { Editor } from "@tiptap/core";

/**
 * 在给定的 ProseMirror `EditorState` 上构造一笔前后经 `closeHistory` 封口的单事务原子 Markdown 插入 Transaction。
 * 保证一次 `Undo` / `Redo` 精确对应整次 Markdown 插入，绝不连带撤回前后的正常打字历史。
 */
export function buildAtomicMarkdownInsertTransaction(
  state: EditorState,
  slice: Slice,
  insertAt?: number,
): Transaction {
  let tr = closeHistory(state.tr);
  if (typeof insertAt === "number" && Number.isFinite(insertAt)) {
    const clampedPos = Math.max(0, Math.min(Math.trunc(insertAt), tr.doc.content.size));
    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(clampedPos), 1));
  }
  tr = tr.replaceSelection(slice);
  tr = closeHistory(tr);
  return tr.scrollIntoView();
}

/**
 * 将 Markdown 文本作为用户可撤销编辑操作插入目标 `Editor` 当前选区（或 `options.insertAt` 指定位置）。
 *
 * - `preview` 只读态（`!editor.isEditable || !editor.view.editable`）硬拦截返回 `false`；
 * - 前后以 `closeHistory` 封口并以唯一一笔事务提交，100% 支持单次 `Undo` 回退。
 */
export function insertMarkdown(
  editor: Editor,
  markdown: string,
  options: InsertMarkdownCommandOptions = {},
): boolean {
  if (!editor || editor.isDestroyed || !editor.isEditable || !editor.view?.editable) {
    return false;
  }
  if (!markdown) {
    return false;
  }

  const schema: Schema = editor.state.schema;
  const parsed: ParseMarkdownSliceResult = parseMarkdownToSlice(markdown, {
    schema,
    profile: options.profile ?? "default",
    mentionResolver: options.mentionResolver,
  });

  options.onWarnings?.(parsed.warnings);

  if (parsed.slice.size === 0) {
    return false;
  }

  const tr = buildAtomicMarkdownInsertTransaction(editor.state, parsed.slice, options.insertAt);
  editor.view.dispatch(tr);
  return true;
}

/**
 * 显式「粘贴为 Markdown」辅助函数：
 * - 若直接传入 `markdownText`，立即忽略任何 HTML 格式将其按 Markdown 解析插入；
 * - 若未传入文本且浏览器支持 `navigator.clipboard.readText()`，异步读取系统剪贴板纯文本并按 Markdown 插入。
 */
export async function pasteClipboardAsMarkdown(
  editor: Editor,
  markdownText?: string,
  options: InsertMarkdownCommandOptions = {},
): Promise<boolean> {
  if (!editor || editor.isDestroyed || !editor.isEditable || !editor.view?.editable) {
    return false;
  }

  let sourceText = markdownText;
  if (sourceText === undefined) {
    if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
      try {
        sourceText = await navigator.clipboard.readText();
      } catch {
        return false;
      }
    }
  }

  if (!sourceText) return false;
  return insertMarkdown(editor, sourceText, options);
}
