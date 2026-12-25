/**
 * 表格单元格选区状态读取工具（零 `@tiptap/pm/tables` 静态依赖）。
 *
 * `AlignDropdown` 同时被 `@yanivjs/yaniv-editor/inline` 导出，而 `inline` 与 `basic`
 * 不应静态引入 `prosemirror-tables`。因此这里通过 ProseMirror `CellSelection.forEachCell`
 * 协议与 `$from` 祖先链读取选中单元格，同时覆盖单格光标、单格文本选区与多格 `CellSelection`。
 */
import { ref, toValue, watch, type MaybeRefOrGetter, type Ref } from "vue";

import { normalizeColor } from "@/utils/color";
import {
  normalizeSafeCssColor,
  normalizeSafeVerticalAlign,
  type SafeVerticalAlign,
} from "@/utils/styleValuePolicy";

import type { Editor } from "@tiptap/core";

export interface TableCellNodeLike {
  type?: { name?: string };
  attrs?: Record<string, unknown>;
}

interface SelectionWithCellsLike {
  forEachCell?: (fn: (node: TableCellNodeLike, pos: number) => void) => void;
  $from?: {
    depth: number;
    node: (depth: number) => TableCellNodeLike;
  };
}

/**
 * 收集当前选区所作用的表格单元格节点列表：
 * - 多单元格 `CellSelection`：返回全部被选中单元格；
 * - 单单元格内光标或文本选区：返回最近的 `tableCell` / `tableHeader`；
 * - 选区不在表格内：返回空数组。
 */
export function collectSelectedTableCells(editor: Editor | null | undefined): TableCellNodeLike[] {
  if (!editor || editor.isDestroyed) return [];
  const selection = editor.state?.selection as SelectionWithCellsLike | undefined;
  if (!selection) return [];

  if (typeof selection.forEachCell === "function") {
    const cells: TableCellNodeLike[] = [];
    selection.forEachCell((node) => {
      cells.push(node);
    });
    return cells;
  }

  const $from = selection.$from;
  if (!$from || typeof $from.depth !== "number" || typeof $from.node !== "function") {
    return [];
  }

  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    const name = node?.type?.name;
    if (name === "tableCell" || name === "tableHeader") {
      return [node];
    }
  }

  return [];
}

/**
 * 读取选中单元格的共同垂直对齐值：
 * - 未显式设置的单元格默认按 `"top"` 计（与 `table.css` 默认 `vertical-align: top` 对齐）；
 * - 多格选区中各格取值不一致时返回 `null`（UI 呈混合未选中态）。
 */
export function getSelectedCellsVerticalAlign(
  cells: ReadonlyArray<TableCellNodeLike>,
): SafeVerticalAlign | null {
  if (cells.length === 0) return null;
  const first = normalizeSafeVerticalAlign(cells[0]?.attrs?.verticalAlign) ?? "top";
  for (let i = 1; i < cells.length; i += 1) {
    const current = normalizeSafeVerticalAlign(cells[i]?.attrs?.verticalAlign) ?? "top";
    if (current !== first) return null;
  }
  return first;
}

/**
 * 读取选中单元格的共同背景色：
 * - 全部选中单元格均设置了相同合法色值时返回归一化色值；
 * - 任一格未设或各格背景色不同时返回 `null`。
 */
export function getSelectedCellsBackgroundColor(
  cells: ReadonlyArray<TableCellNodeLike>,
): string | null {
  if (cells.length === 0) return null;
  const firstRaw = normalizeSafeCssColor(cells[0]?.attrs?.backgroundColor);
  if (!firstRaw) return null;
  const first = normalizeColor(firstRaw);
  for (let i = 1; i < cells.length; i += 1) {
    const raw = normalizeSafeCssColor(cells[i]?.attrs?.backgroundColor);
    if (!raw || normalizeColor(raw) !== first) return null;
  }
  return first;
}

export interface TableCellSelectionState {
  isInTable: Ref<boolean>;
  verticalAlign: Ref<SafeVerticalAlign | null>;
  backgroundColor: Ref<string | null>;
}

/**
 * 响应式跟踪当前选区所作用的表格单元格状态（通过 `transaction` 同步刷新，避免 `@tiptap/vue-3`
 * `useDebouncedRef` 的双帧 rAF 延迟，且遵循不变量 #24 / #37：由 `onCleanup` 捕获当次实例退订）。
 */
export function useTableCellSelection(
  editor: MaybeRefOrGetter<Editor | null | undefined>,
  onTransactionSync?: (editor: Editor | null) => void,
): TableCellSelectionState {
  const isInTable = ref(false);
  const verticalAlign = ref<SafeVerticalAlign | null>(null);
  const backgroundColor = ref<string | null>(null);

  watch(
    () => toValue(editor) ?? null,
    (e, _prev, onCleanup) => {
      const sync = () => {
        const cells = collectSelectedTableCells(e);
        isInTable.value = cells.length > 0;
        verticalAlign.value = getSelectedCellsVerticalAlign(cells);
        backgroundColor.value = getSelectedCellsBackgroundColor(cells);
        onTransactionSync?.(e);
      };

      sync();
      if (!e) return;

      e.on("transaction", sync);
      onCleanup(() => {
        e.off("transaction", sync);
      });
    },
    { immediate: true },
  );

  return { isInTable, verticalAlign, backgroundColor };
}
