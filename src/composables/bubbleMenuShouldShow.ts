import { NodeSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";

import { isBubbleMenuBlocked } from "./useBubbleMenuGuard";

import type { Editor } from "@tiptap/core";

export interface BubbleMenuShowProps {
  editor: Editor;
  state: {
    selection: unknown;
    doc: {
      resolve: (pos: number) => {
        marks: () => Iterable<{ type?: { name: string }; attrs?: { href?: string } }>;
      };
      nodesBetween: (
        from: number,
        to: number,
        f: (
          node: {
            isText?: boolean;
            marks?: { type?: { name: string }; attrs?: { href?: string } }[];
          },
          pos: number,
        ) => boolean | void,
      ) => void;
    };
  };
  from: number;
  to: number;
}

const MEDIA_NODE_TYPES = ["image", "video"] as const;

/** 通用前置：编辑器存在且未被禁用，也不处于块拖拽拦截中 */
export function isBubbleMenuVisible(props: BubbleMenuShowProps, disabled: boolean): boolean {
  if (!props.editor) return false;
  if (isBubbleMenuBlocked(props.editor, disabled)) return false;
  return true;
}

export function hasTextSelection(props: Pick<BubbleMenuShowProps, "from" | "to">): boolean {
  return props.from !== props.to;
}

export function isEmptyTextSelection(props: Pick<BubbleMenuShowProps, "from" | "to">): boolean {
  return props.from === props.to;
}

function selectionTouchesMedia(state: BubbleMenuShowProps["state"]): boolean {
  const { selection } = state;
  if (selection instanceof NodeSelection) return true;

  const sel = selection as {
    node?: { type: { name: string } };
    $anchor: { nodeAfter?: { type: { name: string } }; nodeBefore?: { type: { name: string } } };
  };

  if (
    sel.node &&
    MEDIA_NODE_TYPES.includes(sel.node.type.name as (typeof MEDIA_NODE_TYPES)[number])
  ) {
    return true;
  }

  const { nodeAfter, nodeBefore } = sel.$anchor;
  return Boolean(
    (nodeAfter &&
      MEDIA_NODE_TYPES.includes(nodeAfter.type.name as (typeof MEDIA_NODE_TYPES)[number])) ||
    (nodeBefore &&
      MEDIA_NODE_TYPES.includes(nodeBefore.type.name as (typeof MEDIA_NODE_TYPES)[number])),
  );
}

/** 选中文本时的浮动格式化工具栏 */
export function shouldShowFloatingTextToolbar(
  props: BubbleMenuShowProps,
  disabled: boolean,
): boolean {
  if (!isBubbleMenuVisible(props, disabled)) return false;
  if (props.state.selection instanceof NodeSelection) return false;
  if (!hasTextSelection(props)) return false;

  const e = props.editor;
  if (
    e.isActive("codeBlock") ||
    props.state.selection instanceof CellSelection ||
    e.isActive("image") ||
    e.isActive("video") ||
    e.isActive("link") ||
    selectionTouchesMedia(props.state) ||
    (e.storage as { searchReplace?: { searchTerm?: string } })?.searchReplace?.searchTerm?.trim()
  ) {
    return false;
  }

  return true;
}

export function shouldShowImageBubbleMenu(props: BubbleMenuShowProps, disabled: boolean): boolean {
  if (!isBubbleMenuVisible(props, disabled)) return false;
  return props.editor.isActive("image");
}

export function shouldShowVideoBubbleMenu(props: BubbleMenuShowProps, disabled: boolean): boolean {
  if (!isBubbleMenuVisible(props, disabled)) return false;
  return props.editor.isActive("video");
}

export function shouldShowTableBubbleMenu(
  props: BubbleMenuShowProps,
  disabled: boolean,
  showMode: 1 | 2,
): boolean {
  if (!isBubbleMenuVisible(props, disabled)) return false;

  if (showMode === 1) {
    if (props.state.selection instanceof CellSelection) return true;
    if (!props.editor.isActive("table")) return false;
    // 单格内划选可格式化文本时让位给文本悬浮栏，避免两条位于选区上方的气泡条重叠
    return !shouldShowFloatingTextToolbar(props, disabled);
  }

  return props.state.selection instanceof CellSelection;
}

/** 选中范围内或折叠光标处是否为同一链接；无链接时返回 null */
export function findLinkHrefInSelection(
  state: BubbleMenuShowProps["state"],
  from: number,
  to: number,
): string | null {
  if (state.selection instanceof NodeSelection) return null;

  try {
    const findLinkMark = (
      marks: Iterable<{ type?: { name: string }; attrs?: { href?: string } }>,
    ) => {
      for (const mark of marks) {
        if (mark.type?.name === "link" && mark.attrs?.href) return mark;
      }
      return null;
    };

    if (isEmptyTextSelection({ from, to })) {
      const $pos = state.doc.resolve(from);
      return findLinkMark($pos.marks())?.attrs?.href ?? null;
    }

    const start = Math.min(from, to);
    const end = Math.max(from, to);
    const $from = state.doc.resolve(start);
    const $to = state.doc.resolve(end);

    const linkMarkAtStart = findLinkMark($from.marks());
    const linkMarkAtEnd = findLinkMark($to.marks());

    if (
      linkMarkAtStart?.attrs?.href &&
      linkMarkAtEnd?.attrs?.href &&
      linkMarkAtStart.attrs.href === linkMarkAtEnd.attrs.href
    ) {
      return linkMarkAtStart.attrs.href;
    }

    let allNodesHaveLink = false;
    let linkHref = "";
    let hasNonLinkText = false;

    state.doc.nodesBetween(start, end, (node) => {
      if (!node.isText) return;

      const linkMark = node.marks?.find((mark) => mark.type?.name === "link" && mark.attrs?.href);

      if (linkMark?.attrs?.href) {
        if (!linkHref) {
          linkHref = linkMark.attrs.href;
        } else if (linkHref !== linkMark.attrs.href) {
          hasNonLinkText = true;
          return false;
        }
        allNodesHaveLink = true;
      } else {
        hasNonLinkText = true;
        return false;
      }
    });

    if (allNodesHaveLink && !hasNonLinkText && linkHref) {
      return linkHref;
    }
  } catch {
    // 忽略 resolve 边界异常
  }

  return null;
}

export function shouldShowLinkBubbleMenu(
  props: BubbleMenuShowProps,
  disabled: boolean,
  onLinkFound?: (href: string) => void,
): boolean {
  if (!isBubbleMenuVisible(props, disabled)) return false;

  const href = findLinkHrefInSelection(props.state, props.from, props.to);
  if (href) {
    onLinkFound?.(href);
    return true;
  }

  return false;
}
