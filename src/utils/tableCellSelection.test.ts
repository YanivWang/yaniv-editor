import { describe, expect, it } from "vitest";

import {
  collectSelectedTableCells,
  getSelectedCellsBackgroundColor,
  getSelectedCellsVerticalAlign,
} from "./tableCellSelection";

import type { Editor } from "@tiptap/core";

describe("tableCellSelection 单元格选区状态提取", () => {
  it("空编辑器、已销毁编辑器或缺失选区时返回空列表", () => {
    expect(collectSelectedTableCells(null)).toEqual([]);
    expect(collectSelectedTableCells(undefined)).toEqual([]);
    expect(collectSelectedTableCells({ isDestroyed: true } as unknown as Editor)).toEqual([]);
    expect(
      collectSelectedTableCells({ isDestroyed: false, state: {} } as unknown as Editor),
    ).toEqual([]);
  });

  it("getSelectedCellsVerticalAlign 处理空列表、默认值、全一致与混合态", () => {
    expect(getSelectedCellsVerticalAlign([])).toBeNull();
    expect(getSelectedCellsVerticalAlign([{ attrs: {} }])).toBe("top");
    expect(
      getSelectedCellsVerticalAlign([
        { attrs: { verticalAlign: "middle" } },
        { attrs: { verticalAlign: "middle" } },
      ]),
    ).toBe("middle");
    expect(
      getSelectedCellsVerticalAlign([
        { attrs: { verticalAlign: "middle" } },
        { attrs: { verticalAlign: "bottom" } },
      ]),
    ).toBeNull();
  });

  it("getSelectedCellsBackgroundColor 处理空列表、全一致、未设与混合态", () => {
    expect(getSelectedCellsBackgroundColor([])).toBeNull();
    expect(getSelectedCellsBackgroundColor([{ attrs: {} }])).toBeNull();
    expect(
      getSelectedCellsBackgroundColor([
        { attrs: { backgroundColor: "#FEF3C7" } },
        { attrs: { backgroundColor: "#fef3c7" } },
      ]),
    ).toBe("#fef3c7");
    expect(
      getSelectedCellsBackgroundColor([
        { attrs: { backgroundColor: "#fef3c7" } },
        { attrs: { backgroundColor: "#eff6ff" } },
      ]),
    ).toBeNull();
    expect(
      getSelectedCellsBackgroundColor([{ attrs: { backgroundColor: "#fef3c7" } }, { attrs: {} }]),
    ).toBeNull();
  });
});
