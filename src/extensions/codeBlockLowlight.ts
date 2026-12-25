/**
 * Code Block Lowlight - 语法高亮代码块扩展
 * @description 使用 lowlight + highlight.js 提供语法高亮，并补齐主流代码块键盘体验：
 * - Tab / Shift-Tab：单行插入 2 空格或多行缩进/反缩进，阻止浏览器焦点逃逸；
 * - Mod-a：首按全选当前代码块内容，已全选时再按交还 ProseMirror 全选整篇文档；
 * - ArrowDown：位于文档末块代码块最后一行时优雅退出到下方新段落。
 */

import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { TextSelection } from "@tiptap/pm/state";
import { createLowlight, common } from "lowlight";

import { DEFAULT_CODE_BLOCK_LANGUAGE } from "@/configs/editorConstants";

import type { Editor } from "@tiptap/core";

export { DEFAULT_CODE_BLOCK_LANGUAGE };

const INDENT = "  ";
const lowlight = createLowlight(common);

// common 含 xml 但无 html 键，注册为 html 别名供语言选择器使用
lowlight.register("html", common.xml);

function getActiveCodeBlockRange(editor: Editor) {
  const { $from, $to } = editor.state.selection;
  if (!$from.sameParent($to) || $from.parent.type.name !== "codeBlock") return null;
  const start = $from.start();
  const end = $from.end();
  return { start, end, text: $from.parent.textContent, $from };
}

function handleCodeBlockTab(editor: Editor, outdent: boolean): boolean {
  const ctx = getActiveCodeBlockRange(editor);
  if (!ctx) return false;

  const { state, view } = editor;
  const { from, to } = state.selection;
  const relFrom = from - ctx.start;
  const relTo = to - ctx.start;

  if (!outdent && from === to) {
    view.dispatch(state.tr.insertText(INDENT, from, to));
    return true;
  }

  const lineStart = ctx.text.lastIndexOf("\n", Math.max(0, relFrom - 1)) + 1;
  const sliceEnd = relTo > relFrom && ctx.text[relTo - 1] === "\n" ? relTo - 1 : relTo;
  const nextNewline = ctx.text.indexOf("\n", sliceEnd);
  const lineEnd = nextNewline === -1 ? ctx.text.length : nextNewline;
  const segment = ctx.text.slice(lineStart, lineEnd);
  const lines = segment.split("\n");

  let firstDelta = 0;
  let totalDelta = 0;
  const nextLines = lines.map((line, index) => {
    if (!outdent) {
      if (index === 0) firstDelta = INDENT.length;
      totalDelta += INDENT.length;
      return `${INDENT}${line}`;
    }
    const removed = line.startsWith("\t")
      ? 1
      : line.startsWith(INDENT)
        ? 2
        : line.startsWith(" ")
          ? 1
          : 0;
    if (index === 0) firstDelta = -removed;
    totalDelta -= removed;
    return line.slice(removed);
  });

  if (totalDelta === 0) return true;

  const tr = state.tr.insertText(nextLines.join("\n"), ctx.start + lineStart, ctx.start + lineEnd);
  const nextFrom = Math.max(ctx.start + lineStart, from + firstDelta);
  const nextTo = Math.max(nextFrom, to + totalDelta);
  tr.setSelection(TextSelection.create(tr.doc, nextFrom, nextTo));
  view.dispatch(tr);
  return true;
}

const EnhancedCodeBlockLowlight = CodeBlockLowlight.extend({
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      Tab: ({ editor }) => handleCodeBlockTab(editor, false),
      "Shift-Tab": ({ editor }) => handleCodeBlockTab(editor, true),
      "Mod-a": ({ editor }) => {
        const ctx = getActiveCodeBlockRange(editor);
        if (!ctx) return false;
        const { from, to } = editor.state.selection;
        if (from === ctx.start && to === ctx.end) return false;
        editor.view.dispatch(
          editor.state.tr.setSelection(TextSelection.create(editor.state.doc, ctx.start, ctx.end)),
        );
        return true;
      },
      ArrowDown: ({ editor }) => {
        const ctx = getActiveCodeBlockRange(editor);
        if (!ctx || !editor.state.selection.empty) return false;
        const relPos = editor.state.selection.from - ctx.start;
        // 仅当光标位于代码块最后一行且该代码块是文档末块时，按 ArrowDown 在下方补出新段落
        if (ctx.text.indexOf("\n", relPos) !== -1) return false;
        if (ctx.$from.after() !== editor.state.doc.content.size) return false;
        return editor.commands.exitCode();
      },
    };
  },
});

export const codeBlockLowlightExtension = EnhancedCodeBlockLowlight.configure({
  lowlight,
  defaultLanguage: DEFAULT_CODE_BLOCK_LANGUAGE,
  languageClassPrefix: "language-",
});
