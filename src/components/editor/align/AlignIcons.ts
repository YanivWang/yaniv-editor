import { createSvgIcon } from "@/shared/icons/createSvgIcon";

/** 表格单元格顶对齐图标（顶部基准线 + 向上箭头） */
export const AlignTopOutlined = /*#__PURE__*/ createSvgIcon("AlignTopOutlined", [
  ["line", { x1: 4, y1: 5, x2: 20, y2: 5 }],
  ["line", { x1: 12, y1: 9, x2: 12, y2: 20 }],
  ["polyline", { points: "8 13 12 9 16 13" }],
]);

/** 表格单元格垂直居中图标（中轴基准线 + 上下收敛箭头） */
export const AlignMiddleOutlined = /*#__PURE__*/ createSvgIcon("AlignMiddleOutlined", [
  ["line", { x1: 4, y1: 12, x2: 20, y2: 12 }],
  ["line", { x1: 12, y1: 3, x2: 12, y2: 9 }],
  ["polyline", { points: "9 6 12 9 15 6" }],
  ["line", { x1: 12, y1: 21, x2: 12, y2: 15 }],
  ["polyline", { points: "9 18 12 15 15 18" }],
]);

/** 表格单元格底对齐图标（底部基准线 + 向下箭头） */
export const AlignBottomOutlined = /*#__PURE__*/ createSvgIcon("AlignBottomOutlined", [
  ["line", { x1: 4, y1: 19, x2: 20, y2: 19 }],
  ["line", { x1: 12, y1: 4, x2: 12, y2: 15 }],
  ["polyline", { points: "8 11 12 15 16 11" }],
]);
