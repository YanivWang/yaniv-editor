import { NodeSelection, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";

import type { Content, Editor, Range, SingleCommands } from "@tiptap/core";

/**
 * 定位当前事务从 `prevStepCount` 起新写入的所有 Step 中，最后一个指定类型节点在 `tr.doc` 中的位置。
 *
 * 相比粗糙地按插入前的 `from` 猜测位置：
 * - 空段落中插入块级媒体时，ProseMirror 会先替换空段（真实 `pos = from - 1`）；
 * - 非空段落中间/末尾插入块级媒体时，ProseMirror 会拆段再插入（真实 `pos > from`）；
 * - 一次性插入多个媒体（如图库多选）时，应命中本次插入的**最后一个**。
 *
 * 这里不向区间外扩张边界（避免误扫紧邻的新节点后方旧节点），仅将新增 Step 的 `StepMap` 写入区间
 * `[newStart, newEnd]` 映射至最终 `tr.doc` 后执行 `nodesBetween`，可精确命中新插入的目标节点。
 */
export function findLastInsertedNodePos(
  tr: Transaction,
  prevStepCount: number,
  nodeTypeName: string,
): number | null {
  if (tr.steps.length <= prevStepCount) return null;

  const docSize = tr.doc.content.size;
  let minFrom = Number.POSITIVE_INFINITY;
  let maxTo = -1;

  for (let i = prevStepCount; i < tr.steps.length; i += 1) {
    const map = tr.mapping.maps[i];
    const restMapping = tr.mapping.slice(i + 1);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      const mappedFrom = restMapping.map(newStart, -1);
      const mappedTo = restMapping.map(newEnd, 1);
      if (mappedFrom < minFrom) minFrom = mappedFrom;
      if (mappedTo > maxTo) maxTo = mappedTo;
    });
  }

  if (minFrom === Number.POSITIVE_INFINITY || maxTo < 0) return null;

  const from = Math.max(0, Math.min(minFrom, docSize));
  const to = Math.max(from, Math.min(maxTo, docSize));
  if (from === to) return null;

  let lastPos: number | null = null;
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === nodeTypeName) {
      lastPos = pos;
    }
  });
  return lastPos;
}

/**
 * 在同一事务中将选区原子切换为刚插入的最后一个指定类型节点的 `NodeSelection`。
 * 若未找到或节点不可选，保持原有选区不变并返回 `false`。
 */
export function selectInsertedNode(
  tr: Transaction,
  prevStepCount: number,
  nodeTypeName: string,
): boolean {
  const pos = findLastInsertedNodePos(tr, prevStepCount, nodeTypeName);
  if (pos === null) return false;

  const node = tr.doc.nodeAt(pos);
  if (!node || !NodeSelection.isSelectable(node)) return false;

  tr.setSelection(NodeSelection.create(tr.doc, pos));
  return true;
}

/**
 * 单事务插入块级媒体内容（图片 / 视频，单条或多条）并自动选中最后插入的媒体节点。
 * 供 `editor.chain().command(...)` 调用，保证插入与选中在同一事务内完成（单步历史、零光标闪烁）。
 */
export function insertBlockMediaAndSelect(
  props: { tr: Transaction; commands: SingleCommands },
  content: Content,
  position?: number | Range,
  nodeTypeName = "image",
): boolean {
  const { tr, commands } = props;
  const prevStepCount = tr.steps.length;
  const inserted =
    position !== undefined
      ? commands.insertContentAt(position, content)
      : commands.insertContent(content);
  if (!inserted) return false;

  selectInsertedNode(tr, prevStepCount, nodeTypeName);
  return true;
}

export type BlockMediaDeleteDirection = "backward" | "forward";

/**
 * 在同一事务中删除位于 `pos` 的块级媒体节点（图片 / 视频），并按删除方向精确落点选区：
 * - `backward`（`Backspace` / 浮栏删除）：优先退回同一父容器内上一块末尾；若已是父容器首块，则落在同一父容器内下一块开头；
 * - `forward`（`Delete`）：优先落到同一父容器内下一块开头；若已是父容器末块，则退回同一父容器内上一块末尾；
 * - 若为父容器唯一子节点（如空文档或表格单元格内唯一媒体），删除后稳稳留在原地新补出的空段落内，绝不越界跳到隔壁单元格。
 */
export function deleteBlockMediaAndMoveSelection(
  tr: Transaction,
  pos: number,
  direction: BlockMediaDeleteDirection = "backward",
): boolean {
  const node = tr.doc.nodeAt(pos);
  if (!node || !node.isBlock) return false;

  const $from = tr.doc.resolve(pos);
  const indexBefore = $from.index();
  const parentChildCountBefore = $from.parent.childCount;
  const hasPrevSibling = indexBefore > 0;
  const hasNextSibling = indexBefore < parentChildCountBefore - 1;

  const preferredBias: -1 | 1 =
    !hasPrevSibling && !hasNextSibling
      ? 1
      : direction === "backward"
        ? hasPrevSibling
          ? -1
          : 1
        : hasNextSibling
          ? 1
          : -1;

  const prevStepCount = tr.steps.length;
  tr.delete(pos, pos + node.nodeSize);
  const mappedPos = Math.max(
    0,
    Math.min(tr.mapping.slice(prevStepCount).map(pos, -1), tr.doc.content.size),
  );
  tr.setSelection(Selection.near(tr.doc.resolve(mappedPos), preferredBias));
  return true;
}

/**
 * 选中块级媒体节点后按 `Enter`：在其正下方插入新空段落并落入光标（不改写下方已有内容）。
 */
export function insertParagraphAfterSelectedBlockMedia(
  editor: Editor,
  nodeTypeName: string,
): boolean {
  const { state, view } = editor;
  const { selection } = state;
  if (
    !(selection instanceof NodeSelection) ||
    selection.node.type.name !== nodeTypeName ||
    !selection.node.isBlock
  ) {
    return false;
  }
  const paragraph = state.schema.nodes.paragraph;
  if (!paragraph) return false;

  const insertPos = selection.to;
  const $pos = state.doc.resolve(insertPos);
  if (!$pos.parent.canReplaceWith($pos.index(), $pos.index(), paragraph)) {
    return false;
  }

  const tr = state.tr.insert(insertPos, paragraph.create());
  tr.setSelection(TextSelection.near(tr.doc.resolve(insertPos + 1)));
  view.dispatch(tr.scrollIntoView());
  return true;
}

/**
 * 为块级原子媒体节点（`image` / `video`）生成统一的键盘快捷键映射：
 * - `Backspace` / `Shift-Backspace`：删除并退回上一块末尾；
 * - `Delete`：删除并落到下一块开头；
 * - `Enter`：在媒体正下方插入新空段落并聚焦。
 */
export function createBlockMediaKeyboardShortcuts(
  nodeTypeName: string,
): Record<string, (props: { editor: Editor }) => boolean> {
  const deleteSelected = (editor: Editor, direction: BlockMediaDeleteDirection): boolean => {
    const { state, view } = editor;
    const { selection } = state;
    if (
      !(selection instanceof NodeSelection) ||
      selection.node.type.name !== nodeTypeName ||
      !selection.node.isBlock
    ) {
      return false;
    }
    const tr = state.tr;
    if (!deleteBlockMediaAndMoveSelection(tr, selection.from, direction)) {
      return false;
    }
    view.dispatch(tr.scrollIntoView());
    return true;
  };

  return {
    Backspace: ({ editor }) => deleteSelected(editor, "backward"),
    "Shift-Backspace": ({ editor }) => deleteSelected(editor, "backward"),
    Delete: ({ editor }) => deleteSelected(editor, "forward"),
    Enter: ({ editor }) => insertParagraphAfterSelectedBlockMedia(editor, nodeTypeName),
  };
}
