<template>
  <Teleport v-if="portalTarget && geometry" :to="portalTarget">
    <!-- 仅用于指针/键盘焦点在浮层内部移动时维持可见态，实际交互均由内部原生 button 承担 -->
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
    <div
      ref="overlayRef"
      class="ye-table-handles"
      :class="appearanceClass"
      :data-color-mode="resolvedColorMode"
      @mouseenter="cancelHide"
      @mouseleave="scheduleHide"
      @focusin="cancelHide"
      @focusout="scheduleHide"
    >
      <!-- 左侧行句柄：单击选中整行并唤出 TableToolbar -->
      <button
        v-if="geometry.rowHandle"
        type="button"
        class="ye-th-handle ye-th-handle--row"
        :class="{ 'is-active': geometry.rowHandle.active }"
        :style="toFixedStyle(geometry.rowHandle.x, geometry.rowHandle.y)"
        :title="t('table.selectRow')"
        :aria-label="t('table.selectRow')"
        @mousedown.prevent
        @click="onSelectRow"
      >
        <GripVerticalIcon />
      </button>

      <!-- 顶部列句柄：单击选中整列并唤出 TableToolbar -->
      <button
        v-if="geometry.colHandle"
        type="button"
        class="ye-th-handle ye-th-handle--col"
        :class="{ 'is-active': geometry.colHandle.active }"
        :style="toFixedStyle(geometry.colHandle.x, geometry.colHandle.y)"
        :title="t('table.selectColumn')"
        :aria-label="t('table.selectColumn')"
        @mousedown.prevent
        @click="onSelectColumn"
      >
        <GripHorizontalIcon />
      </button>

      <!-- 行间快捷插入点 + 悬停插入预览线 -->
      <div
        v-if="geometry.rowInsert && hoveringInsert === 'row'"
        class="ye-th-line ye-th-line--row"
        aria-hidden="true"
        :style="
          toFixedBoxStyle(
            geometry.rowInsert.lineLeft,
            geometry.rowInsert.y - 1,
            geometry.rowInsert.lineWidth,
            2,
          )
        "
      />
      <button
        v-if="geometry.rowInsert"
        type="button"
        class="ye-th-dot"
        :style="toFixedStyle(geometry.rowInsert.x, geometry.rowInsert.y)"
        :title="t('table.insertRowHere')"
        :aria-label="t('table.insertRowHere')"
        @mouseenter="hoveringInsert = 'row'"
        @mouseleave="hoveringInsert = null"
        @focus="hoveringInsert = 'row'"
        @blur="hoveringInsert = null"
        @mousedown.prevent
        @click="onInsertRowBetween"
      >
        <PlusSmallIcon />
      </button>

      <!-- 列间快捷插入点 + 悬停插入预览线 -->
      <div
        v-if="geometry.colInsert && hoveringInsert === 'col'"
        class="ye-th-line ye-th-line--col"
        aria-hidden="true"
        :style="
          toFixedBoxStyle(
            geometry.colInsert.x - 1,
            geometry.colInsert.lineTop,
            2,
            geometry.colInsert.lineHeight,
          )
        "
      />
      <button
        v-if="geometry.colInsert"
        type="button"
        class="ye-th-dot"
        :style="toFixedStyle(geometry.colInsert.x, geometry.colInsert.y)"
        :title="t('table.insertColumnHere')"
        :aria-label="t('table.insertColumnHere')"
        @mouseenter="hoveringInsert = 'col'"
        @mouseleave="hoveringInsert = null"
        @focus="hoveringInsert = 'col'"
        @blur="hoveringInsert = null"
        @mousedown.prevent
        @click="onInsertColumnBetween"
      >
        <PlusSmallIcon />
      </button>

      <!-- 底部快速追加行细条 -->
      <button
        v-if="geometry.extendRow"
        type="button"
        class="ye-th-extend ye-th-extend--row"
        :style="
          toFixedBoxStyle(
            geometry.extendRow.left,
            geometry.extendRow.top,
            geometry.extendRow.width,
            geometry.extendRow.height,
          )
        "
        :title="t('table.addRowAtEnd')"
        :aria-label="t('table.addRowAtEnd')"
        @mousedown.prevent
        @click="onAppendRow"
      >
        <PlusSmallIcon />
      </button>

      <!-- 右侧快速追加列细条 -->
      <button
        v-if="geometry.extendCol"
        type="button"
        class="ye-th-extend ye-th-extend--col"
        :style="
          toFixedBoxStyle(
            geometry.extendCol.left,
            geometry.extendCol.top,
            geometry.extendCol.width,
            geometry.extendCol.height,
          )
        "
        :title="t('table.addColumnAtEnd')"
        :aria-label="t('table.addColumnAtEnd')"
        @mousedown.prevent
        @click="onAppendColumn"
      >
        <PlusSmallIcon />
      </button>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * TableHandles - 无侵入式表格边缘行列句柄与快捷增行列浮层（Phase 2A）
 *
 * 挂载于 `OverlayPortal` 避免被 `.tableWrapper { overflow-x: auto }` 裁切，
 * 不侵入 `@tiptap/extension-table` 原生 `TableView`（保留列宽拖拽与外部排版零变化）。
 */
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { getAppearanceClassName, useInjectEditorAppearance } from "@/appearance";
import { isBlockDragging } from "@/components/tools/drag-handle/isBlockDragging";
import { useOverlayMountTarget } from "@/composables/useOverlayMount";
import { useEditorRootOptional, useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { createSvgIcon } from "@/shared/icons/createSvgIcon";
import {
  getEffectiveViewportBounds,
  viewportToFixedStylePosition,
} from "@/utils/floatingMenuPosition";
import {
  collectEditorClippingBoundaries,
  subscribeEditorScroll,
} from "@/utils/overlayScrollFollow";

import {
  detectBetweenInsertTarget,
  getSelectedRowColState,
  insertTableColumnAt,
  insertTableRowAt,
  intersectRects,
  resolveTableCellInfoFromDom,
  selectTableColumns,
  selectTableRows,
  type HoveredTableCellInfo,
  type RectBox,
} from "./tableHandleEngine";

import type { Editor } from "@tiptap/core";

const GripVerticalIcon = /*#__PURE__*/ createSvgIcon("TableGripVerticalIcon", [
  ["circle", { cx: 9, cy: 6, r: 1.5, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 15, cy: 6, r: 1.5, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 9, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 15, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 9, cy: 18, r: 1.5, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 15, cy: 18, r: 1.5, fill: "currentColor", stroke: "none" }],
]);

const GripHorizontalIcon = /*#__PURE__*/ createSvgIcon("TableGripHorizontalIcon", [
  ["circle", { cx: 6, cy: 9, r: 1.5, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 12, cy: 9, r: 1.5, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 18, cy: 9, r: 1.5, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 6, cy: 15, r: 1.5, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 12, cy: 15, r: 1.5, fill: "currentColor", stroke: "none" }],
  ["circle", { cx: 18, cy: 15, r: 1.5, fill: "currentColor", stroke: "none" }],
]);

const PlusSmallIcon = /*#__PURE__*/ createSvgIcon("TablePlusSmallIcon", [
  ["line", { x1: 12, y1: 5, x2: 12, y2: 19 }],
  ["line", { x1: 5, y1: 12, x2: 19, y2: 12 }],
]);

interface HandleGeometry {
  rowHandle: { x: number; y: number; active: boolean } | null;
  colHandle: { x: number; y: number; active: boolean } | null;
  rowInsert: { index: number; x: number; y: number; lineLeft: number; lineWidth: number } | null;
  colInsert: { index: number; x: number; y: number; lineTop: number; lineHeight: number } | null;
  extendRow: { left: number; top: number; width: number; height: number } | null;
  extendCol: { left: number; top: number; width: number; height: number } | null;
}

interface ActiveTableTarget {
  tableDom: HTMLTableElement;
  wrapperDom: HTMLElement | null;
  cellDom: HTMLElement;
  cellInfo: HoveredTableCellInfo;
  rowInsertIndex: number | null;
  rowInsertY: number | null;
  colInsertIndex: number | null;
  colInsertX: number | null;
}

const HIDE_DELAY_MS = 140;
const HOT_ZONE_PADDING = 34;
const HANDLE_GAP = 4;
const EXTEND_BAR_THICKNESS = 16;
const EXTEND_BAR_GAP = 5;

const t = useEditorT();
const editor = useYanivEditor();
const editorRoot = useEditorRootOptional();
const getMountTarget = useOverlayMountTarget();
const portalTarget = computed(() => getMountTarget.value());

const appearanceCtx = useInjectEditorAppearance();
const appearanceClass = computed(() =>
  getAppearanceClassName(appearanceCtx?.appearance.value ?? "default"),
);
const resolvedColorMode = computed(() => appearanceCtx?.resolvedMode.value ?? "light");

const overlayRef = ref<HTMLElement | null>(null);
const geometry = ref<HandleGeometry | null>(null);
const hoveringInsert = ref<"row" | "col" | null>(null);

let activeTarget: ActiveTableTarget | null = null;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
let pointerDownInEditor = false;
let lastPointer: { x: number; y: number } | null = null;

function cancelHide(): void {
  if (hideTimer !== null) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
}

function hideNow(): void {
  cancelHide();
  activeTarget = null;
  hoveringInsert.value = null;
  geometry.value = null;
}

function scheduleHide(): void {
  cancelHide();
  hideTimer = setTimeout(() => {
    hideTimer = null;
    hideNow();
  }, HIDE_DELAY_MS);
}

function toFixedStyle(x: number, y: number): Record<string, string> {
  const pos = viewportToFixedStylePosition(overlayRef.value, x, y);
  return {
    left: `${Math.round(pos.x)}px`,
    top: `${Math.round(pos.y)}px`,
  };
}

function toFixedBoxStyle(
  left: number,
  top: number,
  width: number,
  height: number,
): Record<string, string> {
  const pos = viewportToFixedStylePosition(overlayRef.value, left, top);
  return {
    left: `${Math.round(pos.x)}px`,
    top: `${Math.round(pos.y)}px`,
    width: `${Math.max(0, Math.round(width))}px`,
    height: `${Math.max(0, Math.round(height))}px`,
  };
}

/** 计算编辑器与视口的交集裁剪边界，避免句柄滚出编辑区盖到顶栏 */
function computeClipRect(): RectBox {
  const vp = getEffectiveViewportBounds();
  let box: RectBox = {
    left: vp.left,
    top: vp.top,
    right: vp.left + vp.width,
    bottom: vp.top + vp.height,
    width: vp.width,
    height: vp.height,
  };

  const root = editorRoot?.value ?? null;
  const boundaries = collectEditorClippingBoundaries(root);
  if (Array.isArray(boundaries)) {
    for (const el of boundaries) {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const next = intersectRects(box, r);
      if (next) box = next;
    }
  }
  return box;
}

/** 在表格左/上外沿 gutter 移动时，无需回到格子内即可按坐标直接定位对应行首/列首单元格 */
function findNearestCellInTable(
  tableDom: HTMLTableElement,
  clientX: number,
  clientY: number,
): HTMLElement | null {
  const rows = Array.from(tableDom.rows);
  if (rows.length === 0) return null;

  const tableRect = tableDom.getBoundingClientRect();

  // 左侧外沿 gutter：按 Y 坐标匹配对应行的第一格
  if (clientX < tableRect.left) {
    for (const row of rows) {
      const firstCell = row.cells[0];
      if (!firstCell) continue;
      const r = firstCell.getBoundingClientRect();
      if (clientY >= r.top - 10 && clientY <= r.bottom + 10) {
        return firstCell;
      }
    }
  }

  // 顶部外沿 gutter：按 X 坐标匹配首行对应列格
  if (clientY < tableRect.top) {
    const firstRowCells = Array.from(rows[0].cells);
    for (const cell of firstRowCells) {
      const r = cell.getBoundingClientRect();
      if (clientX >= r.left - 10 && clientX <= r.right + 10) {
        return cell;
      }
    }
  }

  return null;
}

function findCellDomFromEventTarget(
  target: EventTarget | null,
  viewDom: Element,
): HTMLElement | null {
  if (!(target instanceof Element) || !viewDom.contains(target)) return null;
  const cell = target.closest("td, th");
  if (cell instanceof HTMLElement && viewDom.contains(cell)) {
    return cell;
  }
  return null;
}

function isPointInsideHotZone(
  rect: Pick<DOMRect, "left" | "top" | "right" | "bottom">,
  x: number,
  y: number,
): boolean {
  return (
    x >= rect.left - HOT_ZONE_PADDING &&
    x <= rect.right + HOT_ZONE_PADDING &&
    y >= rect.top - HOT_ZONE_PADDING &&
    y <= rect.bottom + HOT_ZONE_PADDING
  );
}

/** 重新测量当前命中表格与单元格的最新屏幕坐标并输出所有可见句柄几何 */
function recomputeGeometry(e: Editor | null): void {
  if (!e || e.isDestroyed || !e.isEditable || isBlockDragging(e) || !activeTarget) {
    geometry.value = null;
    return;
  }

  const { tableDom, wrapperDom, cellDom } = activeTarget;
  if (!tableDom.isConnected || !cellDom.isConnected) {
    hideNow();
    return;
  }

  // 事务后表格 pos 可能移动，每次重算从实时 DOM 反查最新 TableMap 索引
  const freshInfo = resolveTableCellInfoFromDom(e, cellDom);
  if (!freshInfo) {
    hideNow();
    return;
  }
  activeTarget.cellInfo = freshInfo;

  const tableRect = tableDom.getBoundingClientRect();
  const cellRect = cellDom.getBoundingClientRect();
  if (
    tableRect.width <= 0 ||
    tableRect.height <= 0 ||
    cellRect.width <= 0 ||
    cellRect.height <= 0
  ) {
    geometry.value = null;
    return;
  }

  const clipRect = computeClipRect();
  const wrapperRect = wrapperDom?.isConnected ? wrapperDom.getBoundingClientRect() : tableRect;
  const tableInWrapper = intersectRects(tableRect, wrapperRect);
  if (!tableInWrapper) {
    geometry.value = null;
    return;
  }
  const visibleTable = intersectRects(tableInWrapper, clipRect);
  if (!visibleTable) {
    geometry.value = null;
    return;
  }

  const selState = getSelectedRowColState(e, freshInfo.tablePos);

  const rowMidY = (cellRect.top + cellRect.bottom) / 2;
  const rowVisible = rowMidY >= clipRect.top && rowMidY <= clipRect.bottom;
  const rowActive = Boolean(
    selState.rowRange &&
    freshInfo.rowTop >= selState.rowRange.top &&
    freshInfo.rowBottom <= selState.rowRange.bottom,
  );
  const rowHandle = rowVisible
    ? {
        x: visibleTable.left - HANDLE_GAP - 12,
        y: rowMidY - 11,
        active: rowActive,
      }
    : null;

  const colMidX = (cellRect.left + cellRect.right) / 2;
  const colVisible =
    colMidX >= visibleTable.left &&
    colMidX <= visibleTable.right &&
    tableRect.top >= clipRect.top - 4 &&
    tableRect.top <= clipRect.bottom;
  const colActive = Boolean(
    selState.colRange &&
    freshInfo.colLeft >= selState.colRange.left &&
    freshInfo.colRight <= selState.colRange.right,
  );
  const colHandle = colVisible
    ? {
        x: colMidX - 11,
        y: visibleTable.top - HANDLE_GAP - 12,
        active: colActive,
      }
    : null;

  // 行间 / 列间快捷 `+` 插入点（圆心与行/列句柄中轴线对齐：`left - 10` / `top - 10`）
  let rowInsert: HandleGeometry["rowInsert"] = null;
  let colInsert: HandleGeometry["colInsert"] = null;
  if (lastPointer) {
    const between = detectBetweenInsertTarget({
      clientX: lastPointer.x,
      clientY: lastPointer.y,
      cellRect,
      tableRect: visibleTable,
      cellInfo: freshInfo,
    });
    if (
      between.rowInsert &&
      between.rowInsert.y >= clipRect.top &&
      between.rowInsert.y <= clipRect.bottom
    ) {
      activeTarget.rowInsertIndex = between.rowInsert.index;
      activeTarget.rowInsertY = between.rowInsert.y;
      rowInsert = {
        index: between.rowInsert.index,
        x: visibleTable.left - 10,
        y: between.rowInsert.y,
        lineLeft: visibleTable.left,
        lineWidth: visibleTable.width,
      };
    } else if (hoveringInsert.value !== "row") {
      activeTarget.rowInsertIndex = null;
      activeTarget.rowInsertY = null;
    } else if (activeTarget.rowInsertIndex !== null && activeTarget.rowInsertY !== null) {
      rowInsert = {
        index: activeTarget.rowInsertIndex,
        x: visibleTable.left - 10,
        y: activeTarget.rowInsertY,
        lineLeft: visibleTable.left,
        lineWidth: visibleTable.width,
      };
    }

    if (
      between.colInsert &&
      between.colInsert.x >= visibleTable.left &&
      between.colInsert.x <= visibleTable.right &&
      tableRect.top >= clipRect.top - 4 &&
      tableRect.top <= clipRect.bottom
    ) {
      activeTarget.colInsertIndex = between.colInsert.index;
      activeTarget.colInsertX = between.colInsert.x;
      colInsert = {
        index: between.colInsert.index,
        x: between.colInsert.x,
        y: visibleTable.top - 10,
        lineTop: visibleTable.top,
        lineHeight: visibleTable.height,
      };
    } else if (hoveringInsert.value !== "col") {
      activeTarget.colInsertIndex = null;
      activeTarget.colInsertX = null;
    } else if (activeTarget.colInsertIndex !== null && activeTarget.colInsertX !== null) {
      colInsert = {
        index: activeTarget.colInsertIndex,
        x: activeTarget.colInsertX,
        y: visibleTable.top - 10,
        lineTop: visibleTable.top,
        lineHeight: visibleTable.height,
      };
    }
  }

  // 极矮行 / 极窄列或悬停插入点时让位，防止 `+` 圆点与句柄重叠
  const hideRowHandleForInsert = Boolean(
    rowInsert && (hoveringInsert.value === "row" || cellRect.height < 36),
  );
  const hideColHandleForInsert = Boolean(
    colInsert && (hoveringInsert.value === "col" || cellRect.width < 44),
  );

  // 底部 `+` 追加行细条：仅表格底边位于裁剪区内时显示
  const bottomVisible =
    tableRect.bottom + EXTEND_BAR_GAP + EXTEND_BAR_THICKNESS <= clipRect.bottom + 12 &&
    tableRect.bottom >= clipRect.top;
  const extendRow =
    bottomVisible && visibleTable.width >= 24
      ? {
          left: visibleTable.left,
          top: tableRect.bottom + EXTEND_BAR_GAP,
          width: visibleTable.width,
          height: EXTEND_BAR_THICKNESS,
        }
      : null;

  // 右侧 `+` 追加列细条：仅表格右缘未被 .tableWrapper 横向裁切时显示
  const rightEdgeVisible =
    tableRect.right <= wrapperRect.right + 2 &&
    tableRect.right + EXTEND_BAR_GAP + EXTEND_BAR_THICKNESS <= clipRect.right + 12 &&
    visibleTable.height >= 24;
  const extendCol = rightEdgeVisible
    ? {
        left: tableRect.right + EXTEND_BAR_GAP,
        top: visibleTable.top,
        width: EXTEND_BAR_THICKNESS,
        height: visibleTable.height,
      }
    : null;

  geometry.value = {
    rowHandle: hideRowHandleForInsert ? null : rowHandle,
    colHandle: hideColHandleForInsert ? null : colHandle,
    rowInsert,
    colInsert,
    extendRow,
    extendCol,
  };
}

function onSelectRow(): void {
  const e = editor.value;
  if (!e || !activeTarget) return;
  const { tablePos, rowTop, rowBottom } = activeTarget.cellInfo;
  if (selectTableRows(e, tablePos, rowTop, rowBottom)) {
    recomputeGeometry(e);
  }
}

function onSelectColumn(): void {
  const e = editor.value;
  if (!e || !activeTarget) return;
  const { tablePos, colLeft, colRight } = activeTarget.cellInfo;
  if (selectTableColumns(e, tablePos, colLeft, colRight)) {
    recomputeGeometry(e);
  }
}

function onInsertRowBetween(): void {
  const e = editor.value;
  if (!e || !activeTarget || activeTarget.rowInsertIndex === null) return;
  const targetRow = activeTarget.rowInsertIndex;
  const tablePos = activeTarget.cellInfo.tablePos;
  hoveringInsert.value = null;
  if (insertTableRowAt(e, tablePos, targetRow)) {
    recomputeGeometry(e);
  }
}

function onInsertColumnBetween(): void {
  const e = editor.value;
  if (!e || !activeTarget || activeTarget.colInsertIndex === null) return;
  const targetCol = activeTarget.colInsertIndex;
  const tablePos = activeTarget.cellInfo.tablePos;
  hoveringInsert.value = null;
  if (insertTableColumnAt(e, tablePos, targetCol)) {
    recomputeGeometry(e);
  }
}

function onAppendRow(): void {
  const e = editor.value;
  if (!e || !activeTarget) return;
  const { tablePos, rowCount } = activeTarget.cellInfo;
  if (insertTableRowAt(e, tablePos, rowCount)) {
    recomputeGeometry(e);
  }
}

function onAppendColumn(): void {
  const e = editor.value;
  if (!e || !activeTarget) return;
  const { tablePos, colCount } = activeTarget.cellInfo;
  if (insertTableColumnAt(e, tablePos, colCount)) {
    recomputeGeometry(e);
  }
}

watch(
  editor,
  (e, _prev, onCleanup) => {
    hideNow();
    if (!e || typeof window === "undefined") return;

    const handleMouseMove = (event: MouseEvent) => {
      if (e.isDestroyed || !e.isEditable || isBlockDragging(e)) {
        hideNow();
        return;
      }

      // 拖选文本、拖选多格或拖拽列宽期间隐藏句柄，避免遮挡选区与 resize 蓝线
      if (pointerDownInEditor || e.view.dom.classList.contains("resize-cursor")) {
        if (geometry.value) hideNow();
        return;
      }

      lastPointer = { x: event.clientX, y: event.clientY };

      // 指针位于浮层句柄按钮上时保持当前状态不闪烁
      if (event.target instanceof Node && overlayRef.value?.contains(event.target)) {
        cancelHide();
        return;
      }

      const directCell = findCellDomFromEventTarget(event.target, e.view.dom);
      if (directCell) {
        const tableDom = directCell.closest("table");
        if (tableDom instanceof HTMLTableElement && e.view.dom.contains(tableDom)) {
          const cellInfo = resolveTableCellInfoFromDom(e, directCell);
          if (cellInfo) {
            cancelHide();
            const wrapperEl = tableDom.closest(".tableWrapper");
            activeTarget = {
              tableDom,
              wrapperDom: wrapperEl instanceof HTMLElement ? wrapperEl : null,
              cellDom: directCell,
              cellInfo,
              rowInsertIndex: activeTarget?.rowInsertIndex ?? null,
              rowInsertY: activeTarget?.rowInsertY ?? null,
              colInsertIndex: activeTarget?.colInsertIndex ?? null,
              colInsertX: activeTarget?.colInsertX ?? null,
            };
            recomputeGeometry(e);
            return;
          }
        }
      }

      // 指针处于当前表格周边热区（左/上/右/下外沿）时：保持显示并随外沿滑动丝滑切换行/列
      if (activeTarget && activeTarget.tableDom.isConnected) {
        const tableRect = activeTarget.tableDom.getBoundingClientRect();
        if (isPointInsideHotZone(tableRect, event.clientX, event.clientY)) {
          cancelHide();
          const gutterCell = findNearestCellInTable(
            activeTarget.tableDom,
            event.clientX,
            event.clientY,
          );
          if (gutterCell && gutterCell !== activeTarget.cellDom) {
            const nextInfo = resolveTableCellInfoFromDom(e, gutterCell);
            if (nextInfo) {
              activeTarget.cellDom = gutterCell;
              activeTarget.cellInfo = nextInfo;
            }
          }
          recomputeGeometry(e);
          return;
        }
      }

      if (activeTarget) {
        scheduleHide();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && overlayRef.value?.contains(event.target)) {
        return;
      }
      if (event.target instanceof Node && e.view.dom.contains(event.target)) {
        pointerDownInEditor = true;
      }
    };

    const handlePointerUp = () => {
      pointerDownInEditor = false;
    };

    const handleTransaction = () => {
      if (!e.isEditable) {
        hideNow();
        return;
      }
      if (activeTarget) {
        recomputeGeometry(e);
      }
    };

    const stopScroll = subscribeEditorScroll(
      () => editorRoot?.value ?? null,
      () => {
        if (activeTarget) recomputeGeometry(e);
      },
    );

    e.on("transaction", handleTransaction);
    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    window.addEventListener("pointerdown", handlePointerDown, { capture: true, passive: true });
    window.addEventListener("pointerup", handlePointerUp, { passive: true });
    window.addEventListener("blur", hideNow);

    onCleanup(() => {
      e.off("transaction", handleTransaction);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("blur", hideNow);
      stopScroll();
      pointerDownInEditor = false;
      hideNow();
    });
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  hideNow();
});
</script>

<style>
.ye-table-handles {
  position: fixed;
  inset: 0;
  z-index: var(--ye-z-overlay-backdrop);
  pointer-events: none;
}

.ye-th-handle,
.ye-th-dot,
.ye-th-extend {
  position: fixed;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  color: var(--ye-text-muted);
  appearance: none;
  pointer-events: auto;
  cursor: pointer;
  background: var(--ye-bg);
  border: var(--ye-border-width) solid var(--ye-border);
  transition:
    background var(--ye-transition-fast),
    border-color var(--ye-transition-fast),
    color var(--ye-transition-fast);
}

.ye-th-handle {
  border-radius: var(--ye-radius-sm);
}

.ye-th-handle--row {
  width: 12px;
  height: 22px;
  font-size: 11px;
}

.ye-th-handle--col {
  width: 22px;
  height: 12px;
  font-size: 11px;
}

.ye-th-handle:hover,
.ye-th-extend:hover {
  color: var(--ye-primary);
  background: var(--ye-primary-light);
  border-color: var(--ye-primary);
}

.ye-th-handle.is-active,
.ye-th-dot:hover {
  color: var(--ye-primary-foreground);
  background: var(--ye-primary);
  border-color: var(--ye-primary);
}

.ye-th-dot {
  z-index: 2;
  width: 16px;
  height: 16px;
  font-size: 11px;
  border-radius: 999px;
  transform: translate(-50%, -50%);
}

.ye-th-line {
  position: fixed;
  z-index: 1;
  pointer-events: none;
  background: var(--ye-primary);
}

.ye-th-extend {
  font-size: 12px;
  background: var(--ye-bg-secondary);
  border-radius: var(--ye-radius-sm);
}

@media (hover: none), (pointer: coarse) {
  .ye-table-handles {
    display: none;
  }
}
</style>
