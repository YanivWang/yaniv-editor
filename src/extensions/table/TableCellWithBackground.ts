/**
 * TableCellWithBackground & TableHeaderWithBackground — 带全属性文法白名单的表格单元格扩展
 *
 * 除自定义 `backgroundColor` / `textAlign` 外，同步接管上游 `@tiptap/extension-table` 内置的
 * `align` 与 `colwidth` 属性（上游默认未做边界与类型清洗，`colwidth` 非数字数组会在 `createColGroup`
 * 中经 JS 字符串加法直接注入 `<table style="width: ...">`）。
 */
import { TableCell } from "@tiptap/extension-table";
import { TableHeader } from "@tiptap/extension-table-header";

import {
  createStyleAndAttrGuardPlugin,
  normalizeSafeColwidthArray,
  normalizeSafeCssColor,
  normalizeSafePixelDimension,
  normalizeSafeTextAlign,
  normalizeSafeVerticalAlign,
} from "@/utils/styleValuePolicy";

function parseSafeTableColwidth(element: HTMLElement): number[] | null {
  const rawAttr = element.getAttribute("colwidth") || element.getAttribute("data-colwidth");
  if (rawAttr) {
    const parts = rawAttr.split(",").map((s) => s.trim());
    return normalizeSafeColwidthArray(parts, 4096);
  }
  const row = element.parentElement;
  const table = element.closest("table");
  if (!row || !table) return null;
  const cellIndex = Array.from(row.children).indexOf(element);
  if (cellIndex < 0) return null;
  const col = table.querySelectorAll("colgroup > col")[cellIndex];
  const widthAttr = col?.getAttribute("width");
  const px = widthAttr ? normalizeSafePixelDimension(widthAttr, 4096) : null;
  return px ? [px] : null;
}

function buildSafeTableCellAttributes(parentAttrs: Record<string, any> = {}) {
  return {
    ...parentAttrs,
    colwidth: {
      default: null,
      parseHTML: (element: HTMLElement) => parseSafeTableColwidth(element),
      renderHTML: (attributes: Record<string, any>) => {
        const safe = normalizeSafeColwidthArray(attributes.colwidth, 4096);
        return safe ? { colwidth: safe.join(",") } : {};
      },
    },
    align: {
      default: null,
      parseHTML: (element: HTMLElement) =>
        normalizeSafeTextAlign(element.style.textAlign || element.getAttribute("align")),
      renderHTML: (attributes: Record<string, any>) => {
        const safe = normalizeSafeTextAlign(attributes.align);
        return safe ? { style: `text-align: ${safe}` } : {};
      },
    },
    backgroundColor: {
      default: null,
      parseHTML: (element: HTMLElement) =>
        normalizeSafeCssColor(
          element.getAttribute("data-background-color") || element.style.backgroundColor,
        ),
      renderHTML: (attributes: Record<string, any>) => {
        const safe = normalizeSafeCssColor(attributes.backgroundColor);
        if (!safe) {
          return {};
        }
        return {
          "data-background-color": safe,
          style: `background-color: ${safe}`,
        };
      },
    },
    textAlign: {
      default: null,
      parseHTML: (element: HTMLElement) =>
        normalizeSafeTextAlign(element.getAttribute("data-text-align") || element.style.textAlign),
      renderHTML: (attributes: Record<string, any>) => {
        const safe = normalizeSafeTextAlign(attributes.textAlign);
        if (!safe) {
          return {};
        }
        return {
          "data-text-align": safe,
          style: `text-align: ${safe}`,
        };
      },
    },
    verticalAlign: {
      default: null,
      parseHTML: (element: HTMLElement) =>
        normalizeSafeVerticalAlign(
          element.getAttribute("data-vertical-align") ||
            element.style.verticalAlign ||
            element.getAttribute("valign"),
        ),
      renderHTML: (attributes: Record<string, any>) => {
        const safe = normalizeSafeVerticalAlign(attributes.verticalAlign);
        if (!safe) {
          return {};
        }
        return {
          "data-vertical-align": safe,
          style: `vertical-align: ${safe}`,
        };
      },
    },
  };
}

export const TableCellWithBackground = TableCell.extend({
  addAttributes() {
    return buildSafeTableCellAttributes(this.parent?.());
  },

  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      createStyleAndAttrGuardPlugin({ nodes: ["tableCell", "tableHeader"] }),
    ];
  },
});

export const TableHeaderWithBackground = TableHeader.extend({
  addAttributes() {
    return buildSafeTableCellAttributes(this.parent?.());
  },
});
