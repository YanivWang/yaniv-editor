/**
 * TrailingBlock — 零 AST 污染的虚拟文末尾随点击区扩展
 *
 * 设计原则（对标现代块级文档编辑器最佳实践）：
 * 1. **零数据污染**：绝不通过 `appendTransaction` 往文档 AST 强塞多余 `<p></p>`；
 *    导出 HTML/Markdown/DOCX、受控 `doc.eq` 同步与只读 `preview` 态均保持 100% 干净；
 * 2. **按需创建段落**：仅在编辑态、且文档最后一个顶层块不是空段落（如块级 `image`、`video`、
 *    `table`、`codeBlock`、`horizontalRule`、`callout` 或非空段落/标题）时，于文末挂载透明
 *    `Decoration.widget` 热区；当用户点击该热区或其下方 `.ProseMirror` 空白纸面时，即时在文末
 *    插入真实空段落并聚焦落入标准高度光标；
 * 3. **零事件泄漏**：所有点击均由 ProseMirror `handleDOMEvents.mousedown` 统一委托处理，不在
 *    widget DOM 上散绑监听器。
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, Selection, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";

export const TRAILING_BLOCK_CLASS = "ye-trailing-block";

export const trailingBlockPluginKey = new PluginKey<TrailingBlockState>("trailingBlock");

export interface TrailingBlockOptions {
  /** 虚拟尾随点击区高度（px），Full 文档模式默认 36，Inline 紧凑模式可设 16 */
  height: number;
}

interface TrailingBlockState {
  deco: DecorationSet;
  active: boolean;
  needsTrailing: boolean;
}

/** 文档最后一个顶层块不是空段落时，需要提供文末点击区以支持在块下方起新段 */
export function docNeedsTrailingBlock(doc: ProseMirrorNode): boolean {
  const last = doc.lastChild;
  if (!last) return false;
  return !(last.type.name === "paragraph" && last.content.size === 0);
}

function isAuxiliaryOverlayElement(el: Element): boolean {
  return (
    el.classList.contains(TRAILING_BLOCK_CLASS) ||
    el.classList.contains("ProseMirror-gapcursor") ||
    el.classList.contains("ProseMirror-widget") ||
    el.classList.contains("ProseMirror-dropcursor")
  );
}

function findLastRealBlockElement(root: HTMLElement): HTMLElement | null {
  let cursor = root.lastElementChild;
  while (cursor) {
    if (cursor instanceof HTMLElement && !isAuxiliaryOverlayElement(cursor)) {
      return cursor;
    }
    cursor = cursor.previousElementSibling;
  }
  return null;
}

function createTrailingDecoration(doc: ProseMirrorNode, height: number): DecorationSet {
  const pos = doc.content.size;
  const widget = Decoration.widget(
    pos,
    () => {
      const el = document.createElement("div");
      el.className = TRAILING_BLOCK_CLASS;
      el.setAttribute("contenteditable", "false");
      el.setAttribute("aria-hidden", "true");
      el.style.height = `${height}px`;
      el.style.cursor = "text";
      el.style.userSelect = "none";
      return el;
    },
    { side: 1, key: TRAILING_BLOCK_CLASS },
  );
  return DecorationSet.create(doc, [widget]);
}

function appendOrFocusTrailingParagraph(view: EditorView, event: MouseEvent): boolean {
  const { state } = view;
  const { doc } = state;

  if (!docNeedsTrailingBlock(doc)) {
    const tr = state.tr.setSelection(Selection.atEnd(doc));
    event.preventDefault();
    view.dispatch(tr.scrollIntoView());
    view.focus();
    return true;
  }

  const paragraph = state.schema.nodes.paragraph;
  if (!paragraph) return false;
  if (!doc.canReplaceWith(doc.childCount, doc.childCount, paragraph)) {
    return false;
  }

  const insertPos = doc.content.size;
  const tr = state.tr.insert(insertPos, paragraph.create());
  tr.setSelection(TextSelection.near(tr.doc.resolve(insertPos + 1)));

  event.preventDefault();
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

export const TrailingBlock = Extension.create<TrailingBlockOptions>({
  name: "trailingBlock",

  addOptions() {
    return {
      height: 36,
    };
  },

  addProseMirrorPlugins() {
    const { editor, options } = this;
    const height = Math.max(12, Math.round(options.height || 36));

    const buildState = (doc: ProseMirrorNode, active: boolean): TrailingBlockState => {
      const needsTrailing = active && docNeedsTrailingBlock(doc);
      return {
        deco: needsTrailing ? createTrailingDecoration(doc, height) : DecorationSet.empty,
        active,
        needsTrailing,
      };
    };

    return [
      new Plugin<TrailingBlockState>({
        key: trailingBlockPluginKey,
        state: {
          init(_cfg, state) {
            return buildState(state.doc, Boolean(editor.options.editable));
          },
          apply(tr, prev, _old, next) {
            const active = editor.isEditable;
            if (!active) {
              return !prev.active && prev.deco === DecorationSet.empty
                ? prev
                : { deco: DecorationSet.empty, active: false, needsTrailing: false };
            }
            const needsTrailing = docNeedsTrailingBlock(next.doc);
            if (!tr.docChanged && prev.active === active && prev.needsTrailing === needsTrailing) {
              return prev;
            }
            if (!needsTrailing) {
              return { deco: DecorationSet.empty, active: true, needsTrailing: false };
            }
            if (tr.docChanged && prev.active && prev.needsTrailing) {
              const mapped = prev.deco.map(tr.mapping, next.doc);
              const existing = mapped.find(next.doc.content.size, next.doc.content.size);
              if (existing.length === 1) {
                return { deco: mapped, active: true, needsTrailing: true };
              }
            }
            return buildState(next.doc, true);
          },
        },
        props: {
          decorations(state) {
            if (!editor.isEditable) return null;
            const ps = trailingBlockPluginKey.getState(state);
            if (ps?.active) return ps.deco;
            return docNeedsTrailingBlock(state.doc)
              ? createTrailingDecoration(state.doc, height)
              : DecorationSet.empty;
          },
          handleDOMEvents: {
            mousedown(view, event) {
              if (
                !view.editable ||
                event.button !== 0 ||
                event.shiftKey ||
                event.metaKey ||
                event.ctrlKey ||
                event.altKey
              ) {
                return false;
              }

              const target = event.target instanceof HTMLElement ? event.target : null;
              if (!target) return false;

              const widgetEl = target.closest(`.${TRAILING_BLOCK_CLASS}`);
              if (widgetEl && view.dom.contains(widgetEl)) {
                return appendOrFocusTrailingParagraph(view, event);
              }

              if (target === view.dom) {
                const lastBlockEl = findLastRealBlockElement(view.dom);
                if (lastBlockEl) {
                  const rect = lastBlockEl.getBoundingClientRect();
                  if (rect.height > 0 && event.clientY > rect.bottom) {
                    return appendOrFocusTrailingParagraph(view, event);
                  }
                }
              }

              return false;
            },
          },
        },
      }),
    ];
  },
});
