// @vitest-environment jsdom

import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  TableCellWithBackground,
  TableHeaderWithBackground,
} from "@/extensions/table/TableCellWithBackground";
import { installBrowserStubs } from "@/testing/mountEditor";

import {
  detectBetweenInsertTarget,
  getSelectedRowColState,
  insertTableColumnAt,
  insertTableRowAt,
  intersectRects,
  resolveTableCellInfoFromDom,
  resolveTableNodeInfo,
  selectTableColumns,
  selectTableRows,
} from "./tableHandleEngine";

beforeAll(installBrowserStubs);

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
});

function createTableEditor(content: string, editable = true): Editor {
  const host = document.createElement("div");
  document.body.append(host);
  editor = new Editor({
    element: host,
    editable,
    editorProps: {
      handleScrollToSelection: () => true,
    },
    extensions: [
      StarterKit,
      Table.configure({ resizable: true }),
      TableRow,
      TableHeaderWithBackground,
      TableCellWithBackground,
    ],
    content,
  });
  return editor;
}

function getFirstTablePos(e: Editor): number {
  let pos = -1;
  e.state.doc.descendants((node, p) => {
    if (pos < 0 && node.type.name === "table") {
      pos = p;
      return false;
    }
    return true;
  });
  return pos;
}

function getTableDimensions(e: Editor, tablePos: number): { rows: number; cols: number } {
  const node = e.state.doc.nodeAt(tablePos);
  if (!node) return { rows: 0, cols: 0 };
  const map = TableMap.get(node);
  return { rows: map.height, cols: map.width };
}

describe("tableHandleEngine — 基于 TableMap 的行列解析、选区与原子插入", () => {
  it("从单元格 DOM 精确反查合并单元格的逻辑行列区间", () => {
    const e = createTableEditor(
      `<table><tbody>
        <tr><th rowspan="2"><p>跨行表头</p></th><th colspan="2"><p>跨列表头</p></th></tr>
        <tr><td><p>B2</p></td><td><p>C2</p></td></tr>
      </tbody></table>`,
    );

    const cells = Array.from(e.view.dom.querySelectorAll<HTMLElement>("th, td"));
    expect(cells).toHaveLength(4);

    // 第 1 格：rowspan=2, 第 0 列
    const spanRowInfo = resolveTableCellInfoFromDom(e, cells[0]);
    expect(spanRowInfo).not.toBeNull();
    expect(spanRowInfo).toMatchObject({
      rowCount: 2,
      colCount: 3,
      rowTop: 0,
      rowBottom: 2,
      colLeft: 0,
      colRight: 1,
    });

    // 第 2 格：colspan=2, 第 0 行，列区间 [1, 3)
    const spanColInfo = resolveTableCellInfoFromDom(e, cells[1]);
    expect(spanColInfo).toMatchObject({
      rowTop: 0,
      rowBottom: 1,
      colLeft: 1,
      colRight: 3,
    });

    // 第 3 格：B2（虽然是第 2 行 DOM 第 0 个 td，逻辑列应为 1！）
    const b2Info = resolveTableCellInfoFromDom(e, cells[2]);
    expect(b2Info).toMatchObject({
      rowTop: 1,
      rowBottom: 2,
      colLeft: 1,
      colRight: 2,
    });
  });

  it("selectTableRows / selectTableColumns 触发整行与整列 CellSelection 并驱动选中态查询", () => {
    const e = createTableEditor(
      `<table><tbody>
        <tr><th><p>H1</p></th><th><p>H2</p></th></tr>
        <tr><td><p>A1</p></td><td><p>B1</p></td></tr>
      </tbody></table>`,
    );
    const tablePos = getFirstTablePos(e);

    expect(selectTableRows(e, tablePos, 1, 2)).toBe(true);
    expect(e.state.selection).toBeInstanceOf(CellSelection);
    expect((e.state.selection as CellSelection).isRowSelection()).toBe(true);
    expect(getSelectedRowColState(e, tablePos)).toEqual({
      rowRange: { top: 1, bottom: 2 },
      colRange: null,
    });

    expect(selectTableColumns(e, tablePos, 0, 1)).toBe(true);
    expect(e.state.selection).toBeInstanceOf(CellSelection);
    expect((e.state.selection as CellSelection).isColSelection()).toBe(true);
    expect(getSelectedRowColState(e, tablePos)).toEqual({
      rowRange: null,
      colRange: { left: 0, right: 1 },
    });
  });

  it("insertTableRowAt / insertTableColumnAt 原子插入任意位置（含穿过合并格）并支持单步 Undo", () => {
    const e = createTableEditor(
      `<table><tbody>
        <tr><td rowspan="2"><p>M</p></td><td><p>B1</p></td></tr>
        <tr><td><p>B2</p></td></tr>
      </tbody></table>`,
    );
    const tablePos = getFirstTablePos(e);
    expect(getTableDimensions(e, tablePos)).toEqual({ rows: 2, cols: 2 });

    // 在合并格中间（row=1）插入一行：总行数 2 -> 3，跨行格自动扩展 rowspan=3
    expect(insertTableRowAt(e, tablePos, 1)).toBe(true);
    expect(getTableDimensions(e, tablePos)).toEqual({ rows: 3, cols: 2 });
    expect(e.getHTML()).toContain('rowspan="3"');

    // 单步 Undo 完整撤回
    expect(e.commands.undo()).toBe(true);
    expect(getTableDimensions(e, tablePos)).toEqual({ rows: 2, cols: 2 });

    // 表尾追加一行
    expect(insertTableRowAt(e, tablePos, 2)).toBe(true);
    expect(getTableDimensions(e, tablePos)).toEqual({ rows: 3, cols: 2 });

    // 表右追加一列
    expect(insertTableColumnAt(e, tablePos, 2)).toBe(true);
    expect(getTableDimensions(e, tablePos)).toEqual({ rows: 3, cols: 3 });

    // 单步 Undo 撤回加列
    expect(e.commands.undo()).toBe(true);
    expect(getTableDimensions(e, tablePos)).toEqual({ rows: 3, cols: 2 });
  });

  it("只读模式与非法参数安全拒绝且不抛错", () => {
    const e = createTableEditor("<table><tbody><tr><td><p>A</p></td></tr></tbody></table>", false);
    const tablePos = getFirstTablePos(e);

    expect(selectTableRows(e, tablePos, 0)).toBe(false);
    expect(selectTableColumns(e, tablePos, 0)).toBe(false);
    expect(insertTableRowAt(e, tablePos, 1)).toBe(false);
    expect(insertTableColumnAt(e, tablePos, 1)).toBe(false);
    expect(resolveTableNodeInfo(e, 9999)).toBeNull();
    expect(resolveTableNodeInfo(null, 0)).toBeNull();
  });

  it("intersectRects 与 detectBetweenInsertTarget 精确判定裁剪交集与缝隙插入点", () => {
    expect(
      intersectRects(
        { left: 0, top: 0, right: 100, bottom: 100 },
        { left: 20, top: 10, right: 80, bottom: 50 },
      ),
    ).toEqual({ left: 20, top: 10, right: 80, bottom: 50, width: 60, height: 40 });

    expect(
      intersectRects(
        { left: 0, top: 0, right: 10, bottom: 10 },
        { left: 20, top: 20, right: 30, bottom: 30 },
      ),
    ).toBeNull();

    const tableRect = { left: 100, top: 100, right: 400, bottom: 220 };
    const cellRect = { left: 100, top: 100, right: 250, bottom: 160 };
    const firstCellInfo = {
      tablePos: 0,
      tableStart: 1,
      rowCount: 2,
      colCount: 2,
      rowTop: 0,
      rowBottom: 1,
      colLeft: 0,
      colRight: 1,
      cellPos: 2,
    };

    // 靠近行底边界（且非末行）+ 位于左侧 rail：命中行间插入 index=1
    expect(
      detectBetweenInsertTarget({
        clientX: 110,
        clientY: 158,
        cellRect,
        tableRect,
        cellInfo: firstCellInfo,
      }).rowInsert,
    ).toEqual({ index: 1, y: 160 });

    // 指针位于单元格中部右侧：不产生行间/列间噪音
    expect(
      detectBetweenInsertTarget({
        clientX: 200,
        clientY: 158,
        cellRect,
        tableRect,
        cellInfo: firstCellInfo,
      }),
    ).toEqual({ rowInsert: null, colInsert: null });

    // 末行底边界不重复触发行间 `+`（交由底部扩展条承担）
    const lastRowCellInfo = { ...firstCellInfo, rowTop: 1, rowBottom: 2 };
    expect(
      detectBetweenInsertTarget({
        clientX: 110,
        clientY: 218,
        cellRect: { left: 100, top: 160, right: 250, bottom: 220 },
        tableRect,
        cellInfo: lastRowCellInfo,
      }).rowInsert,
    ).toBeNull();

    // 靠近列右边界（且非末列）+ 位于顶部 rail：命中列间插入 index=1
    expect(
      detectBetweenInsertTarget({
        clientX: 248,
        clientY: 108,
        cellRect,
        tableRect,
        cellInfo: firstCellInfo,
      }).colInsert,
    ).toEqual({ index: 1, x: 250 });
  });
});
