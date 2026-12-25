import type { Component } from "vue";

export type BlockMenuItemId =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "blockquote"
  | "codeBlock"
  | "table"
  | "image"
  | "video"
  | "math"
  | "horizontalRule"
  | "toggleBlock"
  | "callout"
  | "columnLayout"
  | "embed"
  | "mention"
  | "pasteMarkdown";

export type BlockMenuGroupId = "basicBlocks" | "lists" | "advanced" | "notionBlocks";

export interface BlockMenuItemDef {
  id: BlockMenuItemId;
  title: string;
  description: string;
  icon: Component;
  keywords: string[];
  group: BlockMenuGroupId;
}

export interface BlockMenuGroupDef {
  id: BlockMenuGroupId;
  title: string;
  items: BlockMenuItemDef[];
}

export type BlockPickerMode = "slash" | "insert";

export interface BlockInsertContext {
  targetPos: number;
  targetNodeSize: number;
  insertPos: number;
  /** 动态解析随 `tr.mapping` 映射且通过身份复核的最新插入位置；目标失效时返回 `null`（闭环 G1） */
  resolveInsertPos?: () => number | null;
  /** 为异步插入动作（选文件/上传/弹窗）延长目标书签生命周期，返回幂等释放函数（闭环 Blocker-1） */
  retainInsertBookmark?: () => () => void;
  /** 通知 `DragHandleExtension` `+` 插入浮层自身已关闭，立即复位 `aria-expanded` 与 UI 书签租约（闭环 High-3） */
  notifyInsertMenuClosed?: () => void;
  /** + 按钮位置，用于水平定位 */
  anchorRect: DOMRect;
  /** 当前块 DOM 位置，用于垂直顶对齐（默认向下展开） */
  blockRect: DOMRect;
  /** 滚动或视口变化时重算 + 按钮与目标块的最新屏幕坐标；目标失效时返回 null */
  resolveLiveRects?: () => { anchorRect: DOMRect; blockRect: DOMRect } | null;
}
