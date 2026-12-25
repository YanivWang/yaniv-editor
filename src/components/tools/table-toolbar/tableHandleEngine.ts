/**
 * 表格边缘行列句柄与快捷增删引擎（基于 ProseMirror `TableMap`）。
 *
 * 设计要点：
 * 1. 所有逻辑行列索引均以 `TableMap.get(table)` 为唯一真相源，天然兼容 `rowspan`/`colspan` 合并单元格；
 * 2. 整行/整列选中通过 `CellSelection.rowSelection` / `colSelection` 触发，无缝联动 Phase 1 的 `TableToolbar`；
 * 3. 行/列插入直接调用 `prosemirror-tables` 原生 `addRow` / `addColumn` 单事务原子执行，
 *    自动处理跨行列合并格的 span 自增并保持单步 Undo 历史，插入后光标自动落入新行/新列首格。
 */
import { TextSelection } from "@tiptap/pm/state";
import { addColumn, addRow, CellSelection, TableMap } from "@tiptap/pm/tables";

import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export interface TableNodeInfo {
  table: ProseMirrorNode;
  tablePos: number;
  tableStart: number;
  map: TableMap;
}

export interface HoveredTableCellInfo {
  tablePos: number;
  tableStart: number;
  rowCount: number;
  colCount: number;
  /** 逻辑行区间 `[rowTop, rowBottom)`（覆盖合并格全部跨行） */
  rowTop: number;
  rowBottom: number;
  /** 逻辑列区间 `[colLeft, colRight)`（覆盖合并格全部跨列） */
  colLeft: number;
  colRight: number;
  cellPos: number;
}

export interface RectBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface SelectedRowColState {
  /** 若当前选区为该表的整行选区，给出逻辑行区间 `[top, bottom)` */
  rowRange: { top: number; bottom: number } | null;
  /** 若当前选区为该表的整列选区，给出逻辑列区间 `[left, right)` */
  colRange: { left: number; right: number } | null;
}

/** 安全解析表格节点及其 `TableMap` */
export function resolveTableNodeInfo(
  editor: Editor | null | undefined,
  tablePos: number,
): TableNodeInfo | null {
  if (!editor || editor.isDestroyed) return null;
  const doc = editor.state?.doc;
  if (!doc || tablePos < 0 || tablePos >= doc.content.size) return null;
  const node = doc.nodeAt(tablePos);
  if (!node || node.type.name !== "table") return null;
  try {
    const map = TableMap.get(node);
    if (map.width <= 0 || map.height <= 0) return null;
    return { table: node, tablePos, tableStart: tablePos + 1, map };
  } catch {
    return null;
  }
}

/** 根据文档中某个单元格 DOM（`<td>` / `<th>`）反查其在 `TableMap` 中的逻辑行列区间 */
export function resolveTableCellInfoFromDom(
  editor: Editor | null | undefined,
  cellDom: HTMLElement,
): HoveredTableCellInfo | null {
  if (!editor || editor.isDestroyed) return null;
  let view: Editor["view"];
  try {
    view = editor.view;
  } catch {
    return null;
  }
  if (!view?.dom?.contains(cellDom)) return null;

  let domPos: number;
  try {
    domPos = view.posAtDOM(cellDom, 0);
  } catch {
    return null;
  }

  const { doc } = editor.state;
  if (domPos < 0 || domPos > doc.content.size) return null;
  const $pos = doc.resolve(domPos);

  let cellPos = -1;
  let tablePos = -1;
  let tableNode: ProseMirrorNode | null = null;

  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    const name = node.type.name;
    if (cellPos < 0 && (name === "tableCell" || name === "tableHeader")) {
      cellPos = $pos.before(depth);
    } else if (name === "table") {
      tablePos = $pos.before(depth);
      tableNode = node;
      break;
    }
  }

  if (cellPos < 0 || tablePos < 0 || !tableNode) return null;

  const tableStart = tablePos + 1;
  let map: TableMap;
  let cellRect: { top: number; bottom: number; left: number; right: number };
  try {
    map = TableMap.get(tableNode);
    cellRect = map.findCell(cellPos - tableStart);
  } catch {
    return null;
  }

  return {
    tablePos,
    tableStart,
    rowCount: map.height,
    colCount: map.width,
    rowTop: cellRect.top,
    rowBottom: cellRect.bottom,
    colLeft: cellRect.left,
    colRight: cellRect.right,
    cellPos,
  };
}

/** 判断当前选区是否为目标表的整行或整列选区，用于驱动句柄激活高亮态 */
export function getSelectedRowColState(
  editor: Editor | null | undefined,
  tablePos: number,
): SelectedRowColState {
  const empty: SelectedRowColState = { rowRange: null, colRange: null };
  if (!editor || editor.isDestroyed) return empty;
  const { selection } = editor.state;
  if (!(selection instanceof CellSelection)) return empty;

  const info = resolveTableNodeInfo(editor, tablePos);
  if (!info) return empty;

  const anchorTablePos = selection.$anchorCell.before(-1);
  if (anchorTablePos !== tablePos) return empty;

  try {
    const rect = info.map.rectBetween(
      selection.$anchorCell.pos - info.tableStart,
      selection.$headCell.pos - info.tableStart,
    );
    return {
      rowRange: selection.isRowSelection() ? { top: rect.top, bottom: rect.bottom } : null,
      colRange: selection.isColSelection() ? { left: rect.left, right: rect.right } : null,
    };
  } catch {
    return empty;
  }
}

/** 选中逻辑行区间 `[rowStart, rowEndExclusive)` 的全部单元格（触发 `CellSelection` 联动 `TableToolbar`） */
export function selectTableRows(
  editor: Editor | null | undefined,
  tablePos: number,
  rowStart: number,
  rowEndExclusive = rowStart + 1,
): boolean {
  if (!editor || editor.isDestroyed || !editor.isEditable) return false;
  const info = resolveTableNodeInfo(editor, tablePos);
  if (!info) return false;

  const { map, tableStart } = info;
  const clampedStart = Math.max(0, Math.min(rowStart, map.height - 1));
  const clampedEnd = Math.max(clampedStart, Math.min(rowEndExclusive - 1, map.height - 1));

  const anchorOffset = map.map[clampedStart * map.width];
  const headOffset = map.map[clampedEnd * map.width + (map.width - 1)];
  if (anchorOffset === undefined || headOffset === undefined) return false;

  const { state, view } = editor;
  const $anchor = state.doc.resolve(tableStart + anchorOffset);
  const $head = state.doc.resolve(tableStart + headOffset);
  const selection = CellSelection.rowSelection($anchor, $head);
  view.dispatch(state.tr.setSelection(selection));
  view.focus();
  return true;
}

/** 选中逻辑列区间 `[colStart, colEndExclusive)` 的全部单元格（触发 `CellSelection` 联动 `TableToolbar`） */
export function selectTableColumns(
  editor: Editor | null | undefined,
  tablePos: number,
  colStart: number,
  colEndExclusive = colStart + 1,
): boolean {
  if (!editor || editor.isDestroyed || !editor.isEditable) return false;
  const info = resolveTableNodeInfo(editor, tablePos);
  if (!info) return false;

  const { map, tableStart } = info;
  const clampedStart = Math.max(0, Math.min(colStart, map.width - 1));
  const clampedEnd = Math.max(clampedStart, Math.min(colEndExclusive - 1, map.width - 1));

  const anchorOffset = map.map[clampedStart];
  const headOffset = map.map[(map.height - 1) * map.width + clampedEnd];
  if (anchorOffset === undefined || headOffset === undefined) return false;

  const { state, view } = editor;
  const $anchor = state.doc.resolve(tableStart + anchorOffset);
  const $head = state.doc.resolve(tableStart + headOffset);
  const selection = CellSelection.colSelection($anchor, $head);
  view.dispatch(state.tr.setSelection(selection));
  view.focus();
  return true;
}

/** 在插入事务的 `tr.doc` 上原子定位目标 `(rowIndex, colIndex)` 单元格并设置选区 */
function setSelectionToCellInTransaction(
  tr: ReturnType<Editor["state"]["tr"]["setSelection"]>,
  tablePos: number,
  rowIndex: number,
  colIndex: number,
): void {
  const nextTable = tr.doc.nodeAt(tablePos);
  if (!nextTable || nextTable.type.name !== "table") return;
  try {
    const nextMap = TableMap.get(nextTable);
    if (nextMap.width <= 0 || nextMap.height <= 0) return;
    const r = Math.max(0, Math.min(rowIndex, nextMap.height - 1));
    const c = Math.max(0, Math.min(colIndex, nextMap.width - 1));
    const cellOffset = nextMap.map[r * nextMap.width + c];
    if (cellOffset === undefined) return;
    const targetPos = tablePos + 1 + cellOffset + 1;
    tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
  } catch {
    // 忽略边界异常，保留插入结果
  }
}

/**
 * 在指定逻辑行索引 `insertRowIndex`（范围 `0..rowCount`）原子插入新行，
 * 并在同一事务中将光标落入新行首格（单步 Undo）。
 */
export function insertTableRowAt(
  editor: Editor | null | undefined,
  tablePos: number,
  insertRowIndex: number,
): boolean {
  if (!editor || editor.isDestroyed || !editor.isEditable) return false;
  const info = resolveTableNodeInfo(editor, tablePos);
  if (!info) return false;

  const { map, table, tableStart } = info;
  if (insertRowIndex < 0 || insertRowIndex > map.height) return false;

  const rect = {
    left: 0,
    right: map.width,
    top: 0,
    bottom: map.height,
    map,
    tableStart,
    table,
  };
  const tr = addRow(editor.state.tr, rect, insertRowIndex);
  if (!tr.docChanged) return false;

  setSelectionToCellInTransaction(tr, tablePos, insertRowIndex, 0);
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}

/**
 * 在指定逻辑列索引 `insertColIndex`（范围 `0..colCount`）原子插入新列，
 * 并在同一事务中将光标落入新列首格（单步 Undo）。
 */
export function insertTableColumnAt(
  editor: Editor | null | undefined,
  tablePos: number,
  insertColIndex: number,
): boolean {
  if (!editor || editor.isDestroyed || !editor.isEditable) return false;
  const info = resolveTableNodeInfo(editor, tablePos);
  if (!info) return false;

  const { map, table, tableStart } = info;
  if (insertColIndex < 0 || insertColIndex > map.width) return false;

  const rect = {
    left: 0,
    right: map.width,
    top: 0,
    bottom: map.height,
    map,
    tableStart,
    table,
  };
  const tr = addColumn(editor.state.tr, rect, insertColIndex);
  if (!tr.docChanged) return false;

  setSelectionToCellInTransaction(tr, tablePos, 0, insertColIndex);
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}

/** 计算两个矩形的交集；无交集或零尺寸时返回 `null` */
export function intersectRects(
  a: Pick<DOMRect, "left" | "top" | "right" | "bottom">,
  b: Pick<DOMRect, "left" | "top" | "right" | "bottom">,
): RectBox | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return null;
  return { left, top, right, bottom, width, height };
}

/**
 * 检测指针是否靠近单元格的上下行边界或左右列边界，用于唤出行间/列间 `+` 快捷插入点。
 *
 * 约定：
 * - 表底最后边界（`rowBottom === rowCount`）交由底部 `+` 细条承担，避免双 `+` 重叠；
 * - 表右最后边界（`colRight === colCount`）交由右侧 `+` 细条承担，避免双 `+` 重叠；
 * - 行边界热区仅在指针位于单元格左半边或左外缘扩展区时触发，减少单元格内日常划字时的视觉噪音；
 * - 列边界热区同理仅在指针位于表格上边缘附近或单元格上部时触发。
 */
export function detectBetweenInsertTarget(input: {
  clientX: number;
  clientY: number;
  cellRect: Pick<DOMRect, "left" | "top" | "right" | "bottom">;
  tableRect: Pick<DOMRect, "left" | "top" | "right" | "bottom">;
  cellInfo: HoveredTableCellInfo;
  edgeThresholdPx?: number;
}): {
  rowInsert: { index: number; y: number } | null;
  colInsert: { index: number; x: number } | null;
} {
  const threshold = input.edgeThresholdPx ?? 9;
  const { clientX, clientY, cellRect, tableRect, cellInfo } = input;

  let rowInsert: { index: number; y: number } | null = null;
  let colInsert: { index: number; x: number } | null = null;

  // 行间插入点：仅当指针贴近表格左边缘区（或在表格左侧外部 gutter 内）且贴近行上/下边界
  const nearLeftRail = clientX >= tableRect.left - 34 && clientX <= tableRect.left + 48;
  if (nearLeftRail) {
    if (Math.abs(clientY - cellRect.top) <= threshold) {
      rowInsert = { index: cellInfo.rowTop, y: cellRect.top };
    } else if (
      Math.abs(clientY - cellRect.bottom) <= threshold &&
      cellInfo.rowBottom < cellInfo.rowCount
    ) {
      rowInsert = { index: cellInfo.rowBottom, y: cellRect.bottom };
    }
  }

  // 列间插入点：仅当指针贴近表格顶边缘区（或在表格顶部外部 gutter 内）且贴近列左/右边界
  const nearTopRail = clientY >= tableRect.top - 30 && clientY <= tableRect.top + 36;
  if (nearTopRail) {
    if (Math.abs(clientX - cellRect.left) <= threshold) {
      colInsert = { index: cellInfo.colLeft, x: cellRect.left };
    } else if (
      Math.abs(clientX - cellRect.right) <= threshold &&
      cellInfo.colRight < cellInfo.colCount
    ) {
      colInsert = { index: cellInfo.colRight, x: cellRect.right };
    }
  }

  return { rowInsert, colInsert };
}
