/**
 * Yaniv Placeholder（G6 基于 StepMap 与顶层块范围的增量装饰维护）
 * @description 段落仅在光标所在空块显示 placeholder；标题、代码块等空块始终显示。
 * Notion 容器（toggle/callout/columnLayout）在内容视觉为空时，decoration 打在容器节点上。
 */
import { isNodeEmpty } from "@tiptap/core";
import { Placeholder } from "@tiptap/extension-placeholder";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { CONTAINER_PLACEHOLDER_TYPES, isVisuallyEmpty } from "@/extensions/shared/isVisuallyEmpty";
import {
  collectChangedRanges,
  collectTopLevelBlockRanges,
  type DocRange,
} from "@/utils/changedRanges";

import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

const FOCUS_ONLY = new Set(["paragraph"]);
const PLUGIN_KEY = new PluginKey<PlaceholderState>("placeholder");
const REFRESH_META = "yaniv:placeholderRefresh";

interface PlaceholderState {
  deco: DecorationSet;
  active: boolean;
  emptyDoc: boolean;
  anchor: number;
}

function isDocEmptyFast(doc: ProseMirrorNode): boolean {
  for (let i = 0; i < doc.childCount; i += 1) {
    if (!isNodeEmpty(doc.child(i))) return false;
  }
  return true;
}

export const YanivPlaceholder = Placeholder.extend({
  addProseMirrorPlugins() {
    const { editor, options } = this;

    const collectInRange = (
      doc: ProseMirrorNode,
      from: number,
      to: number,
      anchor: number,
      emptyDoc: boolean,
    ): Decoration[] => {
      const list: Decoration[] = [];
      if (from >= to) return list;
      doc.nodesBetween(from, to, (node, pos) => {
        const end = pos + node.nodeSize;
        if (pos < from || end > to) return options.includeChildren;
        const hasAnchor = anchor >= pos && anchor <= end;
        const isContainer = CONTAINER_PLACEHOLDER_TYPES.has(node.type.name);
        if (
          isVisuallyEmpty(node, CONTAINER_PLACEHOLDER_TYPES) &&
          (!FOCUS_ONLY.has(node.type.name) || hasAnchor)
        ) {
          const text =
            typeof options.placeholder === "function"
              ? options.placeholder({ editor, node, pos, hasAnchor })
              : options.placeholder;
          if (text) {
            const nodeCls =
              typeof options.emptyNodeClass === "function"
                ? options.emptyNodeClass({ editor, node, pos, hasAnchor })
                : options.emptyNodeClass;
            list.push(
              Decoration.node(pos, end, {
                class: emptyDoc ? `${nodeCls} ${options.emptyEditorClass}` : nodeCls,
                "data-placeholder": text,
              }),
            );
            // 容器节点（callout / toggleBlock / columnLayout）已挂载容器级占位符时停止向下遍历，
            // 防止内部空段落再次挂出第二份重叠 placeholder。
            if (isContainer) return false;
          }
        }
        return options.includeChildren;
      });
      return list;
    };

    const buildFull = (doc: ProseMirrorNode, anchor: number, emptyDoc: boolean): DecorationSet => {
      const size = doc.content.size;
      return size > 0
        ? DecorationSet.create(doc, collectInRange(doc, 0, size, anchor, emptyDoc))
        : DecorationSet.empty;
    };

    const fullState = (
      doc: ProseMirrorNode,
      anchor: number,
      emptyDoc: boolean,
    ): PlaceholderState => ({
      deco: buildFull(doc, anchor, emptyDoc),
      active: true,
      emptyDoc,
      anchor,
    });

    const isActive = () => editor.isEditable || !options.showOnlyWhenEditable;

    return [
      new Plugin<PlaceholderState>({
        key: PLUGIN_KEY,
        state: {
          init(_cfg, state) {
            const anchor = state.selection.anchor;
            // Tiptap 3 初始化期间 `editor.view` 尚未挂载导致 `editor.isEditable` 为 falsy，
            // 首帧按 `editor.options.editable` 初始化缓存，避免首拍及首次事务前重复全树重建
            const initActive = Boolean(editor.options.editable) || !options.showOnlyWhenEditable;
            return initActive
              ? fullState(state.doc, anchor, isDocEmptyFast(state.doc))
              : { deco: DecorationSet.empty, active: false, emptyDoc: false, anchor };
          },
          apply(tr, prev, _old, next) {
            const anchor = next.selection.anchor;
            if (!isActive()) {
              return !prev.active && prev.deco === DecorationSet.empty && prev.anchor === anchor
                ? prev
                : { deco: DecorationSet.empty, active: false, emptyDoc: false, anchor };
            }

            const emptyDoc = isDocEmptyFast(next.doc);
            if (!prev.active || tr.getMeta(REFRESH_META) || prev.emptyDoc !== emptyDoc) {
              return fullState(next.doc, anchor, emptyDoc);
            }
            if (!tr.docChanged && prev.anchor === anchor) return prev;

            const size = next.doc.content.size;
            let deco = tr.docChanged ? prev.deco.map(tr.mapping, next.doc) : prev.deco;
            const dirty: DocRange[] = tr.docChanged ? collectChangedRanges([tr], next.doc) : [];
            const prevAnchor = Math.max(
              0,
              Math.min(size, tr.docChanged ? tr.mapping.map(prev.anchor, 1) : prev.anchor),
            );
            if (tr.docChanged || prevAnchor !== anchor) {
              dirty.push({ from: prevAnchor, to: prevAnchor }, { from: anchor, to: anchor });
            }

            const blocks = collectTopLevelBlockRanges(next.doc, dirty);
            if (blocks.length === 1 && blocks[0].from === 0 && blocks[0].to >= size) {
              return fullState(next.doc, anchor, emptyDoc);
            }

            for (const b of blocks) {
              const stale = deco.find(b.from, b.to).filter((d) => d.from >= b.from && d.to <= b.to);
              if (stale.length) deco = deco.remove(stale);
              const added = collectInRange(next.doc, b.from, b.to, anchor, emptyDoc);
              if (added.length) deco = deco.add(next.doc, added);
            }
            return { deco, active: true, emptyDoc, anchor };
          },
        },
        props: {
          decorations: (state) => {
            if (!isActive()) return null;
            const ps = PLUGIN_KEY.getState(state);
            return ps?.active
              ? ps.deco
              : buildFull(state.doc, state.selection.anchor, isDocEmptyFast(state.doc));
          },
        },
      }),
    ];
  },
});
