/**
 * DragHandle Extension
 * @description Adds Notion-like left-side block controls for inserting, moving and transforming blocks.
 *
 * 已治理（v0.5.0-alpha.2）：
 * - G1：实例 Plugin State 维护随 `tr.mapping` 映射与区间覆盖检测的目标 bookmark，执行动作前二次复核节点身份；
 * - G2：统一缩放逆变换坐标系（50%–200% `transform: scale()` 下 gutter 探测与局部 `left/top` 零偏移）；
 * - G3：隐藏态 `tabindex="-1"` + `aria-hidden="true"` 退出 Tab 序，块菜单无嵌套按钮 + 完整 WAI-ARIA Menu 键盘状态机 + 虚拟锚点翻转避让；
 * - G10：显式登记并在 `closeMenu` / `destroy` 取消定位 `requestAnimationFrame` 句柄。
 */

import { Extension } from "@tiptap/core";
import {
  DOMSerializer,
  Fragment,
  type Node as ProseMirrorNode,
  type Schema,
} from "@tiptap/pm/model";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";

import {
  EDITOR_ROOT_CLASS,
  OVERLAY_PORTAL_CLASS,
  resolveOverlayPortal,
} from "@/core/overlayPortal";
import {
  FLOATING_MENU_VIEWPORT_MARGIN,
  getBlockMenuAnchorPosition,
  isRectOutsideEditorClip,
  resolveFloatingMenuPosition,
  shouldFlipSubmenuLeft,
  viewportToFixedStylePosition,
} from "@/utils/floatingMenuPosition";
import { subscribeEditorScroll } from "@/utils/overlayScrollFollow";
import { getElementVisualScale, viewportToContainerLocal } from "@/utils/zoomCoordinates";

import type { EditorView } from "@tiptap/pm/view";

const APPEARANCE_MENU_CLASSES = [
  "appearance-default",
  "appearance-word",
  "appearance-notion",
  "appearance-shadcn",
  "appearance-custom",
] as const;

const SUBMENU_ESTIMATED_WIDTH = 196;

/**
 * Editor 构造时 view.dom 可能尚未挂入 `.yaniv-editor`（Vue EditorContent 后挂载）。
 * 延迟把菜单挂到 overlay portal，避免 session rebuild 抛错。
 */
function mountMenuWhenPortalReady(menu: HTMLElement, view: EditorView): () => void {
  let cancelled = false;
  let rafId = 0;

  const tryMount = () => {
    if (cancelled) return;
    if (menu.parentElement?.classList.contains(OVERLAY_PORTAL_CLASS)) return;

    const root = view.dom.closest(`.${EDITOR_ROOT_CLASS}`);
    if (root instanceof HTMLElement) {
      resolveOverlayPortal(root).appendChild(menu);
      return;
    }

    rafId = requestAnimationFrame(tryMount);
  };

  tryMount();

  return () => {
    cancelled = true;
    cancelAnimationFrame(rafId);
  };
}

function syncDragHandleMenuAppearance(menu: HTMLElement, view: EditorView): void {
  const editorRoot = view.dom.closest(`.${EDITOR_ROOT_CLASS}`);
  menu.classList.remove(...APPEARANCE_MENU_CLASSES);
  const matched = APPEARANCE_MENU_CLASSES.find((cls) => editorRoot?.classList.contains(cls));
  menu.classList.add(matched ?? "appearance-default");

  const colorMode = editorRoot?.getAttribute("data-color-mode");
  if (colorMode) {
    menu.setAttribute("data-color-mode", colorMode);
  } else {
    menu.removeAttribute("data-color-mode");
  }
}

export interface DragInsertMenuContext {
  targetPos: number;
  targetNodeSize: number;
  insertPos: number;
  /** 动态解析随 `tr.mapping` 实时映射并通过身份复核的插入偏移；目标失效时返回 `null` */
  resolveInsertPos?: () => number | null;
  /** 为异步插入动作（选文件/上传/弹窗）延长目标书签租约，返回幂等释放回调（闭环 Blocker-1） */
  retainInsertBookmark?: () => () => void;
  /** 外部 `+` 菜单自身收起时同步通知复位 `plusButton` `aria-expanded` 与 UI 书签租约（闭环 High-3） */
  notifyInsertMenuClosed?: () => void;
  anchorRect: DOMRect;
  blockRect: DOMRect;
  /** 滚动或视口变化时重算 + 按钮与目标块的最新屏幕坐标；目标失效时返回 `null` */
  resolveLiveRects?: () => { anchorRect: DOMRect; blockRect: DOMRect } | null;
}

export interface DragHandleOptions {
  onOpenInsertMenu?: (context: DragInsertMenuContext) => void;
  onCloseInsertMenu?: () => void;
  getMenuLabel?: (key: string) => string;
}

export interface DragHandleTargetBookmark {
  token: symbol;
  surface: "actions" | "insert";
  pos: number;
  nodeSize: number;
  nodeType: string;
  initialNode: ProseMirrorNode;
  invalidated: boolean;
}

export interface DragHandlePluginState {
  bookmarks: ReadonlyMap<symbol, DragHandleTargetBookmark>;
}

interface RetainedBookmarkSeed {
  bookmark: DragHandleTargetBookmark;
  baseDoc: ProseMirrorNode;
  refCount: number;
}

declare module "@tiptap/core" {
  interface Storage {
    dragHandle: {
      isDragging: boolean;
      insertMenuOpen: boolean;
    };
  }
}

export const dragHandleKey = new PluginKey<DragHandlePluginState>("dragHandle");

function mapTargetBookmarkThroughTransaction(
  bookmark: DragHandleTargetBookmark,
  tr: Transaction,
): DragHandleTargetBookmark {
  if (bookmark.invalidated || !tr.docChanged) {
    return bookmark;
  }

  let curPos = bookmark.pos;
  const curSize = bookmark.nodeSize;

  for (let i = 0; i < tr.mapping.maps.length; i += 1) {
    const stepMap = tr.mapping.maps[i];
    let touched = false;
    stepMap.forEach((oldStart, oldEnd) => {
      // 任何与目标块半开区间 [curPos, curPos + curSize) 存在非空交集的删除/替换（含整文档替换）均使书签立即失效；
      // 发生在目标块前方的纯插入（oldStart === oldEnd <= curPos）或后方变更均零交集，仅平滑映射坐标。
      if (Math.max(oldStart, curPos) < Math.min(oldEnd, curPos + curSize)) {
        touched = true;
      }
    });

    if (touched) {
      return { ...bookmark, invalidated: true };
    }
    curPos = stepMap.map(curPos, 1);
  }

  if (curPos < 0 || curPos > tr.doc.content.size) {
    return { ...bookmark, invalidated: true };
  }

  const liveNode = tr.doc.nodeAt(curPos);
  if (!liveNode || liveNode.type.name !== bookmark.nodeType || !liveNode.eq(bookmark.initialNode)) {
    return { ...bookmark, invalidated: true };
  }

  if (curPos === bookmark.pos && liveNode.nodeSize === bookmark.nodeSize) {
    return bookmark;
  }

  return {
    ...bookmark,
    pos: curPos,
    nodeSize: liveNode.nodeSize,
  };
}

const DRAGGABLE_NODE_TYPES = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "codeBlock",
  "orderedList",
  "bulletList",
  "taskList",
  "table",
  "image",
  "video",
  "horizontalRule",
  "math",
  "toggleBlock",
  "callout",
  "columnLayout",
  "embed",
]);

const MEDIA_NODE_TYPES = new Set(["image", "video", "embed"]);
const LIST_NODE_TYPES = new Set(["orderedList", "bulletList", "taskList"]);

interface DragTarget {
  node: ProseMirrorNode;
  pos: number;
  dom: HTMLElement;
}

type BlockMenuKind = "actions";

interface BlockMenuItem {
  id: string;
  label: string;
  danger?: boolean;
  dividerBefore?: boolean;
  submenu?: BlockMenuItem[];
  run?: () => void;
}

function isDraggableNode(node: ProseMirrorNode): boolean {
  return DRAGGABLE_NODE_TYPES.has(node.type.name);
}

function getDomElement(view: EditorView, pos: number): HTMLElement | null {
  const dom = view.nodeDOM(pos);
  if (dom instanceof HTMLElement) return dom;
  if (dom instanceof Text) return dom.parentElement;
  return null;
}

function resolveNodeAtDom(view: EditorView, element: HTMLElement): DragTarget | null {
  try {
    const pos = view.posAtDOM(element, 0);
    const $pos = view.state.doc.resolve(pos);

    for (let depth = $pos.depth; depth >= 1; depth -= 1) {
      const node = $pos.node(depth);
      if (!isDraggableNode(node)) continue;

      const nodePos = $pos.before(depth);
      const dom = getDomElement(view, nodePos);
      if (dom && (dom === element || dom.contains(element))) {
        return { node, pos: nodePos, dom };
      }
    }
  } catch {
    return null;
  }

  return null;
}

function findTargetFromElement(view: EditorView, element: HTMLElement): DragTarget | null {
  let current: HTMLElement | null = element;

  while (current && current !== view.dom) {
    const resolved = resolveNodeAtDom(view, current);
    if (resolved) return resolved;
    current = current.parentElement;
  }

  return null;
}

function getEditorVisualPaddingLeft(view: EditorView): { paddingVisual: number; scaleX: number } {
  const rawPaddingLeft = Number.parseFloat(window.getComputedStyle(view.dom).paddingLeft) || 0;
  const { scaleX } = getElementVisualScale(view.dom);
  return {
    paddingVisual: rawPaddingLeft * scaleX,
    scaleX,
  };
}

function isInEditorGutter(view: EditorView, clientX: number): boolean {
  const rect = view.dom.getBoundingClientRect();
  const { paddingVisual } = getEditorVisualPaddingLeft(view);
  return clientX < rect.left + paddingVisual;
}

function getContentProbePoint(view: EditorView, clientY: number): { left: number; top: number } {
  const rect = view.dom.getBoundingClientRect();
  const { paddingVisual, scaleX } = getEditorVisualPaddingLeft(view);
  return {
    left: rect.left + paddingVisual + 8 * scaleX,
    top: clientY,
  };
}

const HANDLE_ZONE_SLOP = 12;

function isPointerInHandleZone(
  handle: HTMLElement,
  plusButton: HTMLElement,
  target: DragTarget,
  clientX: number,
  clientY: number,
): boolean {
  const targetRect = target.dom.getBoundingClientRect();
  const handleRect = handle.getBoundingClientRect();
  const plusRect = plusButton.getBoundingClientRect();
  const slop = HANDLE_ZONE_SLOP;

  if (clientY < targetRect.top - slop || clientY > targetRect.bottom + slop) {
    return false;
  }

  const zoneLeft = Math.min(handleRect.left, plusRect.left) - slop;
  const zoneRight = targetRect.right + slop;

  return clientX >= zoneLeft && clientX <= zoneRight;
}

/** + 号唤起的块选择器由 `BlockPickerMenu` 渲染，同样属于本扩展弹出的浮层 */
const BLOCK_PICKER_SELECTOR = ".block-picker-menu, .block-picker-backdrop";

function isPointerOverOwnSurfaces(
  handle: HTMLElement,
  plusButton: HTMLElement,
  menu: HTMLElement,
  target: EventTarget | null,
): boolean {
  if (!(target instanceof Node)) return false;
  if (handle.contains(target) || plusButton.contains(target) || menu.contains(target)) {
    return true;
  }

  return target instanceof Element && target.closest(BLOCK_PICKER_SELECTOR) !== null;
}

function findMediaTarget(view: EditorView, event: MouseEvent): DragTarget | null {
  const target = event.target as HTMLElement | null;
  if (!target) return null;

  const mediaWrapper = target.closest<HTMLElement>(
    ".resizable-image-wrapper, .video-wrapper, .embed-wrapper, .embed-block, img, video",
  );

  if (!mediaWrapper || !view.dom.contains(mediaWrapper)) return null;

  let current: HTMLElement | null = mediaWrapper;
  while (current && current !== view.dom) {
    const resolved = resolveNodeAtDom(view, current);
    if (resolved && MEDIA_NODE_TYPES.has(resolved.node.type.name)) {
      return resolved;
    }
    current = current.parentElement;
  }

  return null;
}

function findTargetFromCoords(view: EditorView, event: MouseEvent): DragTarget | null {
  const mediaTarget = findMediaTarget(view, event);
  if (mediaTarget) return mediaTarget;

  if (isInEditorGutter(view, event.clientX)) {
    const probePoint = getContentProbePoint(view, event.clientY);
    const element = document.elementFromPoint(probePoint.left, probePoint.top);

    if (element instanceof HTMLElement && view.dom.contains(element)) {
      const targetFromElement = findTargetFromElement(view, element);
      if (targetFromElement) return targetFromElement;
    }
  }

  const posAtCoords = view.posAtCoords(
    isInEditorGutter(view, event.clientX)
      ? getContentProbePoint(view, event.clientY)
      : { left: event.clientX, top: event.clientY },
  );

  if (!posAtCoords) return null;

  const $pos = view.state.doc.resolve(posAtCoords.pos);
  const candidates: DragTarget[] = [];

  for (let depth = 1; depth <= $pos.depth; depth += 1) {
    const node = $pos.node(depth);
    if (!isDraggableNode(node)) continue;

    const pos = $pos.before(depth);
    const dom = getDomElement(view, pos);
    if (dom) {
      candidates.push({ node, pos, dom });
    }
  }

  const table = candidates.find((candidate) => candidate.node.type.name === "table");
  if (table) return table;

  const list = [...candidates]
    .reverse()
    .find((candidate) => LIST_NODE_TYPES.has(candidate.node.type.name));
  if (list) return list;

  if (candidates.length > 0) {
    return candidates[candidates.length - 1];
  }

  const { nodeAfter, nodeBefore } = $pos;
  if (nodeAfter && isDraggableNode(nodeAfter)) {
    const dom = getDomElement(view, posAtCoords.pos);
    if (dom) return { node: nodeAfter, pos: posAtCoords.pos, dom };
  }

  if (nodeBefore && isDraggableNode(nodeBefore)) {
    const pos = posAtCoords.pos - nodeBefore.nodeSize;
    const dom = getDomElement(view, pos);
    if (dom) return { node: nodeBefore, pos, dom };
  }

  return null;
}

function createPlusButtonElement(ariaLabel: string): HTMLButtonElement {
  const plusButton = document.createElement("button");
  plusButton.type = "button";
  plusButton.className = "drag-handle-plus";
  plusButton.contentEditable = "false";
  plusButton.tabIndex = -1;
  plusButton.setAttribute("aria-hidden", "true");
  plusButton.setAttribute("aria-label", ariaLabel);
  plusButton.setAttribute("aria-haspopup", "listbox");
  plusButton.setAttribute("aria-expanded", "false");
  plusButton.innerHTML =
    '<svg class="drag-handle-plus__icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/></svg>';
  return plusButton;
}

function createHandleElement(ariaLabel: string): HTMLElement {
  const handle = document.createElement("div");
  handle.className = "drag-handle";
  handle.contentEditable = "false";
  handle.draggable = true;
  handle.setAttribute("aria-label", ariaLabel);
  handle.setAttribute("role", "button");
  handle.setAttribute("aria-haspopup", "menu");
  handle.setAttribute("aria-expanded", "false");
  handle.setAttribute("tabindex", "-1");
  handle.setAttribute("aria-hidden", "true");

  for (let index = 0; index < 6; index += 1) {
    const dot = document.createElement("span");
    dot.className = "drag-handle__dot";
    handle.appendChild(dot);
  }

  return handle;
}

function createBlockMenuElement(): HTMLElement {
  const menu = document.createElement("div");
  menu.className = "drag-handle-menu";
  menu.contentEditable = "false";
  menu.tabIndex = -1;
  // 外层浮层仅作为定位卡片外壳（role="none"），内部并列放置一级与二级同级兄弟 [role="menu"]，杜绝 menu > menu 嵌套违规（闭环 High-6）
  menu.setAttribute("role", "none");
  return menu;
}

function serializeDragData(view: EditorView, selection: NodeSelection): string {
  const serializer = DOMSerializer.fromSchema(view.state.schema);
  const container = document.createElement("div");
  container.appendChild(serializer.serializeFragment(selection.content().content));
  return container.innerHTML;
}

const DRAG_IMAGE_STYLE_PROPS = [
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "color",
  "text-align",
  "text-decoration",
  "text-transform",
  "padding",
  "border",
  "border-radius",
  "background",
  "background-color",
  "list-style-type",
  "list-style-position",
  "white-space",
  "width",
  "height",
  "max-width",
  "max-height",
  "object-fit",
] as const;

function copyComputedStyles(source: Element, clone: Element): void {
  if (!(source instanceof HTMLElement) || !(clone instanceof HTMLElement)) {
    return;
  }

  const computed = window.getComputedStyle(source);
  for (const prop of DRAG_IMAGE_STYLE_PROPS) {
    clone.style.setProperty(prop, computed.getPropertyValue(prop));
  }

  clone.style.margin = "0";
  clone.style.boxShadow = "none";

  const sourceChildren = source.children;
  const cloneChildren = clone.children;
  for (let index = 0; index < sourceChildren.length; index += 1) {
    copyComputedStyles(sourceChildren[index], cloneChildren[index]);
  }
}

function createTransparentDragImage(source: HTMLElement): HTMLElement {
  const rect = source.getBoundingClientRect();
  const scale = getElementVisualScale(source);
  const layoutWidth =
    source.offsetWidth > 0 ? source.offsetWidth : Math.round(rect.width / scale.scaleX);
  const dragImage = source.cloneNode(true) as HTMLElement;

  copyComputedStyles(source, dragImage);

  dragImage.classList.add("drag-handle__drag-image");
  dragImage.style.width = `${layoutWidth}px`;
  if (Math.abs(scale.scaleX - 1) > 0.001 || Math.abs(scale.scaleY - 1) > 0.001) {
    dragImage.style.transformOrigin = "top left";
    dragImage.style.transform = `scale(${scale.scaleX}, ${scale.scaleY})`;
  }
  dragImage.style.background = "transparent";
  dragImage.style.backgroundColor = "transparent";
  dragImage.style.boxShadow = "none";

  document.body.appendChild(dragImage);
  return dragImage;
}

function collectInlineRuns(node: ProseMirrorNode): Fragment[] {
  if (node.inlineContent) return [node.content];

  const runs: Fragment[] = [];
  node.descendants((child) => {
    if (!child.inlineContent) return true;
    runs.push(child.content);
    return false;
  });
  return runs;
}

function normalizeRun(schema: Schema, run: Fragment): Fragment {
  const hardBreak = schema.nodes.hardBreak;
  if (!hardBreak) return run;

  const nodes: ProseMirrorNode[] = [];
  let changed = false;

  run.forEach((child) => {
    if (!child.isText || !child.text?.includes("\n")) {
      nodes.push(child);
      return;
    }

    changed = true;
    child.text.split("\n").forEach((part, index) => {
      if (index > 0) nodes.push(hardBreak.create());
      if (part.length > 0) nodes.push(schema.text(part, child.marks));
    });
  });

  return changed ? Fragment.fromArray(nodes) : run;
}

function prepareRuns(schema: Schema, runs: Fragment[]): Fragment[] {
  const ensured = runs.length > 0 ? runs : [Fragment.empty];
  return ensured.map((run) => normalizeRun(schema, run));
}

function runsToText(runs: Fragment[]): string {
  return runs
    .map((run) =>
      run.textBetween(0, run.size, "\n", (leaf) => (leaf.type.name === "hardBreak" ? "\n" : "")),
    )
    .join("\n");
}

function createParagraphs(schema: Schema, runs: Fragment[]): ProseMirrorNode[] {
  return prepareRuns(schema, runs).map((run) => schema.nodes.paragraph.create(null, run));
}

function createHeadings(schema: Schema, level: 1 | 2 | 3, runs: Fragment[]): ProseMirrorNode[] {
  return prepareRuns(schema, runs).map((run) => schema.nodes.heading.create({ level }, run));
}

function createCodeBlock(schema: Schema, runs: Fragment[]): ProseMirrorNode {
  const text = runsToText(runs);
  return schema.nodes.codeBlock.create(null, text.length > 0 ? schema.text(text) : null);
}

function createBlockContainer(
  schema: Schema,
  typeName: string,
  attrs: Record<string, unknown> | null,
  runs: Fragment[],
): ProseMirrorNode {
  return schema.nodes[typeName].create(attrs, createParagraphs(schema, runs));
}

function createList(
  schema: Schema,
  type: "bulletList" | "orderedList" | "taskList",
  runs: Fragment[],
): ProseMirrorNode {
  const listNode = schema.nodes[type];
  const itemNode = type === "taskList" ? schema.nodes.taskItem : schema.nodes.listItem;
  if (!listNode || !itemNode) {
    return createParagraphs(schema, runs)[0];
  }
  const attrs = type === "taskList" ? { checked: false } : null;
  return listNode.create(
    null,
    prepareRuns(schema, runs).map((run) =>
      itemNode.create(attrs, schema.nodes.paragraph.create(null, run)),
    ),
  );
}

function insertNodeAfter(
  view: EditorView,
  target: { node: ProseMirrorNode; pos: number },
  node: ProseMirrorNode,
): void {
  const insertPos = target.pos + target.node.nodeSize;
  const tr = view.state.tr.insert(insertPos, node);
  const selectionPos = Math.min(insertPos + 1, tr.doc.content.size);
  tr.setSelection(TextSelection.near(tr.doc.resolve(selectionPos), 1));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

function replaceTargetNode(
  view: EditorView,
  target: { node: ProseMirrorNode; pos: number },
  replacement: ProseMirrorNode | readonly ProseMirrorNode[],
): void {
  const tr = view.state.tr.replaceWith(target.pos, target.pos + target.node.nodeSize, replacement);
  const selectionPos = Math.min(target.pos + 1, tr.doc.content.size);
  tr.setSelection(TextSelection.near(tr.doc.resolve(selectionPos), 1));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

function deleteTargetNode(view: EditorView, target: { node: ProseMirrorNode; pos: number }): void {
  const tr = view.state.tr.delete(target.pos, target.pos + target.node.nodeSize);
  const selectionPos = Math.min(target.pos, tr.doc.content.size);
  tr.setSelection(TextSelection.near(tr.doc.resolve(selectionPos), -1));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

function duplicateTargetNode(
  view: EditorView,
  target: { node: ProseMirrorNode; pos: number },
): void {
  insertNodeAfter(view, target, target.node.copy(target.node.content));
}

function createTransformItems(
  view: EditorView,
  resolveLive: () => { node: ProseMirrorNode; pos: number } | null,
  getMenuLabel: (key: string) => string,
): BlockMenuItem[] {
  const withLiveRuns = (
    buildReplacement: (
      schema: Schema,
      runs: Fragment[],
    ) => ProseMirrorNode | readonly ProseMirrorNode[],
  ) => {
    const live = resolveLive();
    if (!live) return;
    const { schema } = view.state;
    const runs = collectInlineRuns(live.node);
    replaceTargetNode(view, live, buildReplacement(schema, runs));
  };

  const transforms: Array<{ id: string; slashKey: string; run: () => void }> = [
    {
      id: "paragraph",
      slashKey: "paragraph",
      run: () => withLiveRuns((schema, runs) => createParagraphs(schema, runs)),
    },
    {
      id: "heading1",
      slashKey: "heading1",
      run: () => withLiveRuns((schema, runs) => createHeadings(schema, 1, runs)),
    },
    {
      id: "heading2",
      slashKey: "heading2",
      run: () => withLiveRuns((schema, runs) => createHeadings(schema, 2, runs)),
    },
    {
      id: "heading3",
      slashKey: "heading3",
      run: () => withLiveRuns((schema, runs) => createHeadings(schema, 3, runs)),
    },
    {
      id: "blockquote",
      slashKey: "blockquote",
      run: () =>
        withLiveRuns((schema, runs) => createBlockContainer(schema, "blockquote", null, runs)),
    },
    {
      id: "bulletList",
      slashKey: "bulletList",
      run: () => withLiveRuns((schema, runs) => createList(schema, "bulletList", runs)),
    },
    {
      id: "orderedList",
      slashKey: "orderedList",
      run: () => withLiveRuns((schema, runs) => createList(schema, "orderedList", runs)),
    },
    {
      id: "taskList",
      slashKey: "taskList",
      run: () => withLiveRuns((schema, runs) => createList(schema, "taskList", runs)),
    },
    {
      id: "codeBlock",
      slashKey: "codeBlock",
      run: () => withLiveRuns((schema, runs) => createCodeBlock(schema, runs)),
    },
    {
      id: "toggleBlock",
      slashKey: "toggleBlock",
      run: () =>
        withLiveRuns((schema, runs) =>
          schema.nodes.toggleBlock
            ? createBlockContainer(schema, "toggleBlock", { open: true }, runs)
            : createParagraphs(schema, runs),
        ),
    },
    {
      id: "callout",
      slashKey: "callout",
      run: () =>
        withLiveRuns((schema, runs) =>
          schema.nodes.callout
            ? createBlockContainer(schema, "callout", { icon: "💡", color: "default" }, runs)
            : createBlockContainer(schema, "blockquote", null, runs),
        ),
    },
  ];

  return transforms.map(({ id, slashKey, run }) => ({
    id,
    label: getMenuLabel(`slashCommand.${slashKey}`),
    run,
  }));
}

function createActionItems(
  view: EditorView,
  resolveLive: () => { node: ProseMirrorNode; pos: number } | null,
  getMenuLabel: (key: string) => string,
): BlockMenuItem[] {
  return [
    {
      id: "duplicate",
      label: getMenuLabel("dragMenu.duplicateBlock"),
      run: () => {
        const live = resolveLive();
        if (live) duplicateTargetNode(view, live);
      },
    },
    {
      id: "delete",
      label: getMenuLabel("dragMenu.deleteBlock"),
      danger: true,
      run: () => {
        const live = resolveLive();
        if (live) deleteTargetNode(view, live);
      },
    },
    {
      id: "turnInto",
      label: getMenuLabel("dragMenu.transformTo"),
      dividerBefore: true,
      submenu: createTransformItems(view, resolveLive, getMenuLabel),
    },
  ];
}

interface RenderedBlockMenuController {
  focusFirstTopItem: () => void;
}

/**
 * 渲染遵循 WAI-ARIA 1.2 Menu Pattern 的动态块菜单：
 * - 无嵌套交互 `<button>`；
 * - 一级 `[role="menu"]` 与二级 `[role="menu"]` 作为外壳 `[role="none"]` 的平级兄弟互不嵌套（闭环 High-6）；
 * - 二级显隐唯一由 JS `.is-open` 驱动，消除 `:hover` 状态撕裂与 `mouseleave` 焦点丢失（闭环 High-4 / High-5）。
 */
function renderBlockMenu(
  menuShell: HTMLElement,
  items: BlockMenuItem[],
  options: {
    ariaLabel: string;
    openedViaKeyboard: boolean;
    closeMenu: (restoreFocusToHandle?: boolean) => void;
    hideHandleAfterClose: () => void;
    onUpdateSubmenuFlip: () => void;
  },
): RenderedBlockMenuController {
  menuShell.replaceChildren();
  const menuBatchId = Math.random().toString(36).slice(2, 8);
  let localSubmenuCount = 0;

  const primaryMenu = document.createElement("div");
  primaryMenu.className = "drag-handle-menu__primary";
  primaryMenu.setAttribute("role", "menu");
  primaryMenu.setAttribute("aria-label", options.ariaLabel);
  menuShell.appendChild(primaryMenu);

  const topButtons: HTMLButtonElement[] = [];
  const submenuControllers = new Map<
    HTMLButtonElement,
    {
      submenu: HTMLDivElement;
      subButtons: HTMLButtonElement[];
      isOpen: () => boolean;
      open: (focusFirst?: boolean) => void;
      close: (restoreParentFocus?: boolean) => void;
    }
  >();

  const setRovingFocus = (list: HTMLButtonElement[], targetIdx: number) => {
    if (list.length === 0) return;
    const clamped = ((targetIdx % list.length) + list.length) % list.length;
    list.forEach((btn, idx) => {
      btn.tabIndex = idx === clamped ? 0 : -1;
    });
    list[clamped].focus();
  };

  const closeAllSubmenus = (restoreFocusIfInside = false) => {
    for (const ctrl of submenuControllers.values()) {
      if (!ctrl.isOpen()) continue;
      const focusInside =
        restoreFocusIfInside &&
        document.activeElement instanceof Node &&
        ctrl.submenu.contains(document.activeElement);
      ctrl.close(focusInside);
    }
  };

  const createLeafButton = (item: BlockMenuItem): HTMLButtonElement => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "drag-handle-menu__item";
    btn.setAttribute("role", "menuitem");
    btn.dataset.itemId = item.id;
    btn.tabIndex = -1;

    if (item.danger) {
      btn.classList.add("is-danger");
    }

    const label = document.createElement("span");
    label.className = "drag-handle-menu__label";
    label.textContent = item.label;
    btn.appendChild(label);

    btn.addEventListener("mousedown", (event) => {
      event.preventDefault();
    });
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      item.run?.();
      options.closeMenu(false);
    });

    return btn;
  };

  for (const item of items) {
    if (item.dividerBefore) {
      const divider = document.createElement("div");
      divider.className = "drag-handle-menu__divider";
      divider.setAttribute("role", "separator");
      primaryMenu.appendChild(divider);
    }

    if (!item.submenu) {
      const btn = createLeafButton(item);
      btn.addEventListener("mouseenter", () => {
        closeAllSubmenus(true);
      });
      topButtons.push(btn);
      primaryMenu.appendChild(btn);
      continue;
    }

    localSubmenuCount += 1;
    const submenuId = `yaniv-drag-submenu-${menuBatchId}-${localSubmenuCount}`;

    const triggerBtn = document.createElement("button");
    triggerBtn.type = "button";
    triggerBtn.className = "drag-handle-menu__item has-submenu";
    triggerBtn.setAttribute("role", "menuitem");
    triggerBtn.setAttribute("aria-haspopup", "menu");
    triggerBtn.setAttribute("aria-expanded", "false");
    triggerBtn.setAttribute("aria-controls", submenuId);
    triggerBtn.dataset.itemId = item.id;
    triggerBtn.tabIndex = -1;

    const label = document.createElement("span");
    label.className = "drag-handle-menu__label";
    label.textContent = item.label;
    triggerBtn.appendChild(label);

    const arrow = document.createElement("span");
    arrow.className = "drag-handle-menu__arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "›";
    triggerBtn.appendChild(arrow);

    const submenu = document.createElement("div");
    submenu.id = submenuId;
    submenu.className = "drag-handle-menu__submenu";
    submenu.setAttribute("role", "menu");
    submenu.setAttribute("aria-label", item.label);

    const subButtons: HTMLButtonElement[] = [];
    for (const subItem of item.submenu) {
      const subBtn = createLeafButton(subItem);
      subButtons.push(subBtn);
      submenu.appendChild(subBtn);
    }

    const isOpen = () => submenu.classList.contains("is-open");

    const openSubmenu = (focusFirst = false) => {
      for (const [key, ctrl] of submenuControllers.entries()) {
        if (key !== triggerBtn) ctrl.close(false);
      }
      options.onUpdateSubmenuFlip();
      submenu.classList.add("is-open");
      triggerBtn.setAttribute("aria-expanded", "true");
      if (focusFirst && subButtons.length > 0) {
        setRovingFocus(subButtons, 0);
      }
    };

    const closeSubmenu = (restoreParentFocus = false) => {
      submenu.classList.remove("is-open");
      triggerBtn.setAttribute("aria-expanded", "false");
      subButtons.forEach((b) => {
        b.tabIndex = -1;
      });
      if (restoreParentFocus) {
        const parentIdx = topButtons.indexOf(triggerBtn);
        setRovingFocus(topButtons, parentIdx >= 0 ? parentIdx : 0);
      }
    };

    triggerBtn.addEventListener("mouseenter", () => {
      openSubmenu(false);
    });

    triggerBtn.addEventListener("mousedown", (event) => {
      event.preventDefault();
    });
    triggerBtn.addEventListener("click", (event) => {
      event.preventDefault();
      if (isOpen()) {
        closeSubmenu(true);
      } else {
        openSubmenu(true);
      }
    });

    submenu.addEventListener("keydown", (event: KeyboardEvent) => {
      const currentSubIdx = subButtons.indexOf(document.activeElement as HTMLButtonElement);
      switch (event.key) {
        case "ArrowDown":
          event.preventDefault();
          event.stopPropagation();
          setRovingFocus(subButtons, currentSubIdx + 1);
          break;
        case "ArrowUp":
          event.preventDefault();
          event.stopPropagation();
          setRovingFocus(
            subButtons,
            currentSubIdx <= 0 ? subButtons.length - 1 : currentSubIdx - 1,
          );
          break;
        case "Home":
          event.preventDefault();
          event.stopPropagation();
          setRovingFocus(subButtons, 0);
          break;
        case "End":
          event.preventDefault();
          event.stopPropagation();
          setRovingFocus(subButtons, subButtons.length - 1);
          break;
        case "ArrowLeft":
        case "Escape":
          event.preventDefault();
          event.stopPropagation();
          closeSubmenu(true);
          break;
        case "Tab":
          event.stopPropagation();
          // 先同步将焦点归还 handle 再摘除菜单 DOM，让浏览器原生 Tab 从 handle 顺畅推进，不跳回文档顶端
          options.closeMenu(true);
          break;
        default:
          break;
      }
    });

    submenuControllers.set(triggerBtn, {
      submenu,
      subButtons,
      isOpen,
      open: openSubmenu,
      close: closeSubmenu,
    });

    topButtons.push(triggerBtn);
    primaryMenu.appendChild(triggerBtn);
    // 平级挂入外壳 menuShell，与 primaryMenu 构成兄弟节点（不嵌套于 role="menu" 内）
    menuShell.appendChild(submenu);
  }

  menuShell.onmouseleave = () => {
    closeAllSubmenus(true);
  };

  if (topButtons.length > 0) {
    topButtons[0].tabIndex = 0;
  }

  menuShell.onkeydown = (event: KeyboardEvent) => {
    const activeEl = document.activeElement as HTMLButtonElement | null;
    const topIdx = activeEl ? topButtons.indexOf(activeEl) : -1;

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        event.stopPropagation();
        setRovingFocus(topButtons, topIdx + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        event.stopPropagation();
        setRovingFocus(topButtons, topIdx <= 0 ? topButtons.length - 1 : topIdx - 1);
        break;
      case "Home":
        event.preventDefault();
        event.stopPropagation();
        setRovingFocus(topButtons, 0);
        break;
      case "End":
        event.preventDefault();
        event.stopPropagation();
        setRovingFocus(topButtons, topButtons.length - 1);
        break;
      case "ArrowRight":
      case "Enter":
      case " ": {
        if (activeEl && submenuControllers.has(activeEl)) {
          event.preventDefault();
          event.stopPropagation();
          submenuControllers.get(activeEl)!.open(true);
        }
        break;
      }
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        if (options.openedViaKeyboard) {
          options.closeMenu(true);
        } else {
          options.closeMenu(false);
          options.hideHandleAfterClose();
        }
        break;
      case "Tab":
        options.closeMenu(true);
        break;
      default:
        break;
    }
  };

  return {
    focusFirstTopItem: () => {
      if (topButtons.length > 0) {
        setRovingFocus(topButtons, 0);
      }
    },
  };
}

export const DragHandleExtension = Extension.create<DragHandleOptions>({
  name: "dragHandle",

  addOptions() {
    return {
      onOpenInsertMenu: undefined,
      onCloseInsertMenu: undefined,
      getMenuLabel: undefined,
    };
  },

  addStorage() {
    return {
      isDragging: false,
      insertMenuOpen: false,
      teardownInstance: null as (() => void) | null,
    };
  },

  onDestroy() {
    this.storage.teardownInstance?.();
    this.storage.teardownInstance = null;
  },

  addProseMirrorPlugins() {
    const extensionOptions = this.options;
    const storage = this.storage;
    const getMenuLabel = extensionOptions.getMenuLabel ?? ((key: string) => key);

    // 实例级跨 Plugin View 存活的按 token 引用计数书签表（严格遵守不变量 #38：
    // 动态挂载/卸载 BubbleMenu 等引起 Plugin View 重建时绝不丢失在途 + 菜单或异步文件选择/上传的目标书签）。
    const activeSeeds = new Map<symbol, RetainedBookmarkSeed>();
    let activeInsertUiToken: symbol | null = null;
    let releaseInsertUiLease: (() => void) | null = null;
    let syncLiveViewInsertState: (() => void) | null = null;
    let getLiveView: (() => EditorView | null) | null = null;
    let getLivePlusButton: (() => HTMLElement | null) | null = null;

    const createBookmarkLease = (
      surface: "actions" | "insert",
      baseDoc: ProseMirrorNode,
      target: DragTarget,
    ): { token: symbol; retain: () => () => void; releaseInitial: () => void } => {
      const token = Symbol(`dragHandle:${surface}`);
      const record: RetainedBookmarkSeed = {
        baseDoc,
        refCount: 1,
        bookmark: {
          token,
          surface,
          pos: target.pos,
          nodeSize: target.node.nodeSize,
          nodeType: target.node.type.name,
          initialNode: target.node,
          invalidated: false,
        },
      };
      activeSeeds.set(token, record);

      const decrement = () => {
        const cur = activeSeeds.get(token);
        if (!cur) return;
        cur.refCount -= 1;
        if (cur.refCount <= 0) {
          activeSeeds.delete(token);
        }
      };

      let initialReleased = false;
      const releaseInitial = () => {
        if (initialReleased) return;
        initialReleased = true;
        decrement();
      };

      const retain = () => {
        const cur = activeSeeds.get(token);
        if (!cur) return () => {};
        cur.refCount += 1;
        let released = false;
        return () => {
          if (released) return;
          released = true;
          decrement();
        };
      };

      return { token, retain, releaseInitial };
    };

    const closeInsertSessionFromInstance = (notifyHost: boolean) => {
      releaseInsertUiLease?.();
      releaseInsertUiLease = null;
      activeInsertUiToken = null;
      const wasOpen = storage.insertMenuOpen;
      storage.insertMenuOpen = false;
      syncLiveViewInsertState?.();
      if (notifyHost && wasOpen) {
        extensionOptions.onCloseInsertMenu?.();
      }
    };

    storage.teardownInstance = () => {
      closeInsertSessionFromInstance(true);
      storage.isDragging = false;
      activeSeeds.clear();
      getLiveView = null;
      getLivePlusButton = null;
    };

    const resolveEffectiveBookmark = (
      state: EditorState,
      token: symbol,
    ): DragHandleTargetBookmark | null => {
      const seed = activeSeeds.get(token);
      if (!seed) return null;
      const inState = dragHandleKey.getState(state)?.bookmarks.get(token);
      if (inState) {
        return inState;
      }
      if (state.doc === seed.baseDoc || state.doc.eq(seed.baseDoc)) {
        return seed.bookmark;
      }
      return null;
    };

    const resolveVerifiedLiveTarget = (
      state: EditorState,
      expectedToken: symbol,
    ): { node: ProseMirrorNode; pos: number } | null => {
      const bookmark = resolveEffectiveBookmark(state, expectedToken);
      if (!bookmark || bookmark.token !== expectedToken || bookmark.invalidated) {
        return null;
      }
      if (bookmark.pos < 0 || bookmark.pos > state.doc.content.size) {
        return null;
      }
      const liveNode = state.doc.nodeAt(bookmark.pos);
      if (
        !liveNode ||
        liveNode.type.name !== bookmark.nodeType ||
        !liveNode.eq(bookmark.initialNode)
      ) {
        return null;
      }
      return { node: liveNode, pos: bookmark.pos };
    };

    const EMPTY_BOOKMARKS: ReadonlyMap<symbol, DragHandleTargetBookmark> = new Map();

    return [
      new Plugin<DragHandlePluginState>({
        key: dragHandleKey,

        state: {
          init: () => ({ bookmarks: EMPTY_BOOKMARKS }),
          apply(tr, prev, oldState) {
            if (activeSeeds.size === 0) {
              return prev.bookmarks.size === 0 ? prev : { bookmarks: EMPTY_BOOKMARKS };
            }
            const nextMap = new Map<symbol, DragHandleTargetBookmark>();
            let changed = prev.bookmarks.size !== activeSeeds.size;

            for (const [token, seed] of activeSeeds.entries()) {
              const prevEntry = prev.bookmarks.get(token);
              const baseBookmark =
                prevEntry ??
                (oldState.doc === seed.baseDoc || oldState.doc.eq(seed.baseDoc)
                  ? seed.bookmark
                  : null);
              if (!baseBookmark) {
                changed = true;
                continue;
              }
              const mapped = mapTargetBookmarkThroughTransaction(baseBookmark, tr);
              nextMap.set(token, mapped);
              if (mapped !== prevEntry) {
                changed = true;
              }
            }

            return changed ? { bookmarks: nextMap } : prev;
          },
        },

        view(view) {
          const plusButton = createPlusButtonElement(getMenuLabel("editor.dragHandleAddBlock"));
          const handle = createHandleElement(getMenuLabel("editor.dragHandleOpenMenu"));
          const menu = createBlockMenuElement();
          const handleRoot = view.dom.parentElement ?? view.dom;

          let currentTarget: DragTarget | null = null;
          let pointerInZone = false;
          let isDragging = false;
          let activeMenuKind: BlockMenuKind | null = null;
          let activeMenuOpenedViaKeyboard = false;
          let activeMenuToken: symbol | null = null;
          let releaseActionsLease: (() => void) | null = null;
          let dragImage: HTMLElement | null = null;
          let menuPositionRafId: number | null = null;

          // Plugin View 重建时自动继承跨 View 存活的 + 菜单展开态（不变量 #38）
          const syncPlusAria = () => {
            plusButton.setAttribute(
              "aria-expanded",
              storage.insertMenuOpen && activeInsertUiToken !== null ? "true" : "false",
            );
          };
          syncLiveViewInsertState = syncPlusAria;
          const liveViewGetter = () => view;
          const livePlusButtonGetter = () => plusButton;
          getLiveView = liveViewGetter;
          getLivePlusButton = livePlusButtonGetter;
          syncPlusAria();

          let stopActionsScrollFollow: (() => void) | null = null;
          const clearActionsScrollFollow = () => {
            stopActionsScrollFollow?.();
            stopActionsScrollFollow = null;
          };

          const getEditorRoot = () => {
            const root = view.dom.closest(`.${EDITOR_ROOT_CLASS}`);
            return root instanceof HTMLElement ? root : null;
          };

          const cancelMenuPositionRaf = () => {
            if (menuPositionRafId !== null) {
              cancelAnimationFrame(menuPositionRafId);
              menuPositionRafId = null;
            }
          };

          const setControlsVisible = (visible: boolean) => {
            if (visible) {
              plusButton.classList.add("is-visible");
              handle.classList.add("is-visible");
              plusButton.tabIndex = 0;
              handle.setAttribute("tabindex", "0");
              plusButton.removeAttribute("aria-hidden");
              handle.removeAttribute("aria-hidden");
            } else {
              plusButton.classList.remove("is-visible");
              handle.classList.remove("is-visible");
              plusButton.tabIndex = -1;
              handle.setAttribute("tabindex", "-1");
              plusButton.setAttribute("aria-hidden", "true");
              handle.setAttribute("aria-hidden", "true");
            }
          };

          const removeDragImage = () => {
            dragImage?.remove();
            dragImage = null;
          };

          const setDraggingState = (dragging: boolean) => {
            isDragging = dragging;
            storage.isDragging = dragging;
          };

          const syncSubmenuFlipDirection = () => {
            if (!menu.isConnected) return;
            const rect = menu.getBoundingClientRect();
            menu.classList.toggle(
              "is-submenu-left",
              shouldFlipSubmenuLeft(rect, SUBMENU_ESTIMATED_WIDTH),
            );
            // 默认向下展开（top: 0）；仅当视口下方剩余空间不足且上方空间更大时才向上翻展，防止在顶部块打开子菜单冲出视口顶边被裁切
            const spaceBelow = window.innerHeight - rect.top - FLOATING_MENU_VIEWPORT_MARGIN;
            const spaceAbove = rect.bottom - FLOATING_MENU_VIEWPORT_MARGIN;
            const openUp = spaceBelow < 260 && spaceAbove > spaceBelow;
            menu.classList.toggle("is-submenu-up", openUp);
            const submenu = menu.querySelector<HTMLElement>(".drag-handle-menu__submenu");
            if (submenu) {
              const available = Math.max(
                120,
                Math.min(360, Math.floor(openUp ? spaceAbove : spaceBelow)),
              );
              submenu.style.maxHeight = `${available}px`;
            }
          };

          const positionBlockMenu = (target: DragTarget, anchor?: HTMLElement) => {
            cancelMenuPositionRaf();
            const anchorRect =
              anchor?.getBoundingClientRect() ?? target.dom.getBoundingClientRect();
            const targetRect = target.dom.getBoundingClientRect();
            const initial = getBlockMenuAnchorPosition(anchorRect, targetRect.top);
            const clipRoot = getEditorRoot();

            if (menu.isConnected && menu.classList.contains("is-visible")) {
              const currentRect = menu.getBoundingClientRect();
              if (currentRect.width > 0 && currentRect.height > 0) {
                const resolved = resolveFloatingMenuPosition({
                  x: initial.x,
                  y: initial.y,
                  menuWidth: currentRect.width,
                  menuHeight: currentRect.height,
                  floatingEl: menu,
                  clipRoot,
                });
                menu.style.left = `${resolved.x}px`;
                menu.style.top = `${resolved.y}px`;
                syncSubmenuFlipDirection();
                return;
              }
            }

            const initialFixed = viewportToFixedStylePosition(
              menu,
              Math.max(FLOATING_MENU_VIEWPORT_MARGIN, initial.x),
              Math.max(FLOATING_MENU_VIEWPORT_MARGIN, initial.y),
            );

            menu.style.left = `${initialFixed.x}px`;
            menu.style.top = `${initialFixed.y}px`;

            menuPositionRafId = requestAnimationFrame(() => {
              menuPositionRafId = null;
              if (!menu.isConnected || activeMenuKind !== "actions") return;
              const rect = menu.getBoundingClientRect();
              const resolved = resolveFloatingMenuPosition({
                x: initial.x,
                y: initial.y,
                menuWidth: rect.width,
                menuHeight: rect.height,
                floatingEl: menu,
                clipRoot,
              });

              menu.style.left = `${resolved.x}px`;
              menu.style.top = `${resolved.y}px`;
              syncSubmenuFlipDirection();
            });
          };

          const closeMenu = (restoreFocusToHandle = false) => {
            cancelMenuPositionRaf();
            clearActionsScrollFollow();
            releaseActionsLease?.();
            releaseActionsLease = null;
            activeMenuToken = null;
            activeMenuKind = null;
            activeMenuOpenedViaKeyboard = false;
            handle.setAttribute("aria-expanded", "false");
            menu.classList.remove(
              "is-visible",
              "is-actions-menu",
              "is-submenu-left",
              "is-submenu-up",
            );
            menu.onkeydown = null;
            menu.onmouseleave = null;

            if (restoreFocusToHandle && handle.isConnected && view.editable) {
              setControlsVisible(true);
              handle.focus();
            }
            menu.replaceChildren();
          };

          const closeInsertMenu = () => {
            closeInsertSessionFromInstance(true);
          };

          const deactivateInteractive = () => {
            closeMenu(false);
            closeInsertMenu();
            if (isDragging) {
              setDraggingState(false);
              handle.classList.remove("is-dragging");
              removeDragImage();
            }
            currentTarget = null;
            setControlsVisible(false);
          };

          const hideHandle = (force = false) => {
            if (isDragging || activeMenuKind || storage.insertMenuOpen) return;
            if (
              !force &&
              (document.activeElement === handle || document.activeElement === plusButton)
            ) {
              return;
            }
            currentTarget = null;
            setControlsVisible(false);
          };

          const updateHandlePosition = (target: DragTarget) => {
            const targetRect = target.dom.getBoundingClientRect();
            // 视口视觉坐标逆变换为缩放容器 handleRoot 内的局部 CSS 布局坐标（闭环 G2）
            const localAnchor = viewportToContainerLocal(
              handleRoot,
              targetRect.left,
              targetRect.top + targetRect.height / 2,
            );

            plusButton.style.left = `${localAnchor.x - 54}px`;
            plusButton.style.top = `${localAnchor.y}px`;
            handle.style.left = `${localAnchor.x - 30}px`;
            handle.style.top = `${localAnchor.y}px`;
            setControlsVisible(true);

            if (activeMenuKind === "actions") {
              positionBlockMenu(target, handle);
            }
          };

          const shouldTrackPointer = (event: MouseEvent): boolean => {
            const { clientX, clientY } = event;
            const eventTarget = event.target;

            if (eventTarget instanceof Node && view.dom.contains(eventTarget)) {
              return true;
            }

            if (
              currentTarget &&
              isPointerInHandleZone(handle, plusButton, currentTarget, clientX, clientY)
            ) {
              return true;
            }

            return false;
          };

          const handleMouseMove = (event: MouseEvent) => {
            if (!view.editable) {
              deactivateInteractive();
              return;
            }

            if (isDragging) return;

            if (isPointerOverOwnSurfaces(handle, plusButton, menu, event.target)) {
              pointerInZone = true;
              return;
            }

            if (!shouldTrackPointer(event)) {
              pointerInZone = false;
              hideHandle();
              return;
            }

            const target =
              findTargetFromCoords(view, event) ??
              (currentTarget &&
              isPointerInHandleZone(handle, plusButton, currentTarget, event.clientX, event.clientY)
                ? currentTarget
                : null);

            if (
              (activeMenuKind || storage.insertMenuOpen) &&
              (!target ||
                !currentTarget ||
                target.pos !== currentTarget.pos ||
                target.dom !== currentTarget.dom)
            ) {
              closeMenu(false);
              closeInsertMenu();
            }

            if (!target) {
              pointerInZone = false;
              hideHandle();
              return;
            }

            pointerInZone = true;
            currentTarget = target;
            updateHandlePosition(target);
          };

          const handleMouseLeave = (event: MouseEvent) => {
            const relatedTarget = event.relatedTarget;
            if (isPointerOverOwnSurfaces(handle, plusButton, menu, relatedTarget)) return;
            if (relatedTarget instanceof Node && relatedTarget === handleRoot) return;
            if (relatedTarget instanceof Node && handleRoot.contains(relatedTarget)) return;

            if (
              currentTarget &&
              isPointerInHandleZone(handle, plusButton, currentTarget, event.clientX, event.clientY)
            ) {
              return;
            }

            pointerInZone = false;
            hideHandle();
          };

          const keepHandleVisible = () => {
            pointerInZone = true;
            if (!currentTarget) return;
            updateHandlePosition(currentTarget);
          };

          const openActionsMenu = (viaKeyboard = false) => {
            if (!view.editable || !currentTarget) return;

            closeInsertMenu();
            releaseActionsLease?.();
            const target = currentTarget;
            const lease = createBookmarkLease("actions", view.state.doc, target);
            activeMenuToken = lease.token;
            releaseActionsLease = lease.releaseInitial;
            activeMenuKind = "actions";
            activeMenuOpenedViaKeyboard = viaKeyboard;
            handle.setAttribute("aria-expanded", "true");
            syncDragHandleMenuAppearance(menu, view);
            menu.classList.add("is-actions-menu");

            const menuCtrl = renderBlockMenu(
              menu,
              createActionItems(
                view,
                () => resolveVerifiedLiveTarget(view.state, lease.token),
                getMenuLabel,
              ),
              {
                ariaLabel: getMenuLabel("editor.dragHandleOpenMenu"),
                openedViaKeyboard: viaKeyboard,
                closeMenu,
                hideHandleAfterClose: () => hideHandle(true),
                onUpdateSubmenuFlip: syncSubmenuFlipDirection,
              },
            );
            positionBlockMenu(target, handle);
            menu.classList.add("is-visible");
            clearActionsScrollFollow();
            stopActionsScrollFollow = subscribeEditorScroll(getEditorRoot, () => {
              if (activeMenuKind !== "actions" || !currentTarget) return;
              if (!currentTarget.dom.isConnected) {
                closeMenu(false);
                return;
              }
              const targetRect = currentTarget.dom.getBoundingClientRect();
              if (isRectOutsideEditorClip(targetRect, getEditorRoot())) {
                closeMenu(false);
                return;
              }
              positionBlockMenu(currentTarget, handle);
            });
            menuCtrl.focusFirstTopItem();
          };

          const toggleActionsMenu = () => {
            if (activeMenuKind === "actions") {
              closeMenu(false);
              return;
            }
            openActionsMenu(false);
          };

          const openInsertMenu = () => {
            if (!view.editable || !currentTarget || !extensionOptions.onOpenInsertMenu) return;

            if (storage.insertMenuOpen) {
              closeInsertMenu();
              return;
            }

            closeMenu(false);
            releaseInsertUiLease?.();
            const target = currentTarget;
            const lease = createBookmarkLease("insert", view.state.doc, target);
            activeInsertUiToken = lease.token;
            releaseInsertUiLease = lease.releaseInitial;
            storage.insertMenuOpen = true;
            syncPlusAria();

            extensionOptions.onOpenInsertMenu({
              targetPos: target.pos,
              targetNodeSize: target.node.nodeSize,
              insertPos: target.pos + target.node.nodeSize,
              resolveInsertPos: () => {
                const live = resolveVerifiedLiveTarget(view.state, lease.token);
                if (!live) {
                  if (activeInsertUiToken === lease.token) {
                    closeInsertSessionFromInstance(true);
                  }
                  return null;
                }
                return live.pos + live.node.nodeSize;
              },
              retainInsertBookmark: lease.retain,
              notifyInsertMenuClosed: () => {
                if (activeInsertUiToken === lease.token) {
                  closeInsertSessionFromInstance(false);
                }
              },
              anchorRect: plusButton.getBoundingClientRect(),
              blockRect: target.dom.getBoundingClientRect(),
              resolveLiveRects: () => {
                const liveView = getLiveView?.() ?? view;
                if (!liveView?.dom?.isConnected) return null;
                const live = resolveVerifiedLiveTarget(liveView.state, lease.token);
                if (!live) return null;
                const dom = getDomElement(liveView, live.pos);
                if (!dom || !dom.isConnected) return null;
                const blockRect = dom.getBoundingClientRect();
                const livePlus = getLivePlusButton?.();
                const anchorRect =
                  livePlus && livePlus.isConnected
                    ? livePlus.getBoundingClientRect()
                    : ({
                        left: blockRect.left,
                        right: blockRect.left,
                        top: blockRect.top,
                        bottom: blockRect.bottom,
                        x: blockRect.left,
                        y: blockRect.top,
                        width: 0,
                        height: blockRect.height,
                        toJSON: () => ({}),
                      } as DOMRect);
                return { anchorRect, blockRect };
              },
            });
          };

          const handleControlBlur = (event: FocusEvent) => {
            const nextFocused = event.relatedTarget;
            if (isPointerOverOwnSurfaces(handle, plusButton, menu, nextFocused)) return;
            if (!activeMenuKind && !storage.insertMenuOpen && !pointerInZone) {
              hideHandle(true);
            }
          };

          plusButton.addEventListener("mousedown", (event) => {
            event.preventDefault();
            event.stopPropagation();
          });

          plusButton.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            openInsertMenu();
          });

          plusButton.addEventListener("blur", handleControlBlur);

          handle.addEventListener("mousedown", (event) => {
            if (event.button !== 0) return;
            event.stopPropagation();
          });

          handle.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            toggleActionsMenu();
          });

          handle.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" && event.key !== " " && event.key !== "ArrowDown") return;
            event.preventDefault();
            event.stopPropagation();
            openActionsMenu(true);
          });

          handle.addEventListener("blur", handleControlBlur);

          handle.addEventListener("dragstart", (event: DragEvent) => {
            if (!view.editable || !currentTarget || !event.dataTransfer) {
              event.preventDefault();
              return;
            }

            const liveNode = view.state.doc.nodeAt(currentTarget.pos);
            if (!liveNode || liveNode.type.name !== currentTarget.node.type.name) {
              event.preventDefault();
              hideHandle(true);
              return;
            }

            const selection = NodeSelection.create(view.state.doc, currentTarget.pos);
            const targetRect = currentTarget.dom.getBoundingClientRect();
            removeDragImage();
            dragImage = createTransparentDragImage(currentTarget.dom);

            setDraggingState(true);
            closeMenu(false);
            closeInsertMenu();
            view.dragging = {
              slice: selection.content(),
              move: true,
            };
            handle.classList.add("is-dragging");

            view.dispatch(view.state.tr.setSelection(selection));

            event.dataTransfer.clearData();
            event.dataTransfer.setData("text/html", serializeDragData(view, selection));
            event.dataTransfer.setData("text/plain", liveNode.textContent);
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setDragImage(
              dragImage,
              Math.min(24, targetRect.width / 2),
              Math.min(24, targetRect.height / 2),
            );
          });

          handle.addEventListener("dragend", () => {
            setDraggingState(false);
            handle.classList.remove("is-dragging");
            removeDragImage();
            hideHandle(true);
          });

          const handleDocumentPointerDown = (event: MouseEvent) => {
            if (isPointerOverOwnSurfaces(handle, plusButton, menu, event.target)) return;

            closeMenu(false);
            closeInsertMenu();
            hideHandle(true);
          };

          const handleDocumentKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
              const focusInMenu =
                document.activeElement instanceof Node && menu.contains(document.activeElement);
              if (activeMenuKind === "actions" && focusInMenu && activeMenuOpenedViaKeyboard) {
                event.preventDefault();
                closeMenu(true);
                return;
              }
              closeMenu(false);
              closeInsertMenu();
              hideHandle(true);
            }
          };

          handleRoot.appendChild(plusButton);
          handleRoot.appendChild(handle);
          const cancelPortalMount = mountMenuWhenPortalReady(menu, view);
          handle.addEventListener("mouseenter", keepHandleVisible);
          plusButton.addEventListener("mouseenter", keepHandleVisible);
          handleRoot.addEventListener("mouseleave", handleMouseLeave);
          document.addEventListener("mousemove", handleMouseMove);
          document.addEventListener("mousedown", handleDocumentPointerDown);
          document.addEventListener("keydown", handleDocumentKeyDown);

          return {
            update(updatedView) {
              if (!menu.parentElement?.classList.contains(OVERLAY_PORTAL_CLASS)) {
                const root = updatedView.dom.closest(`.${EDITOR_ROOT_CLASS}`);
                if (root instanceof HTMLElement) {
                  resolveOverlayPortal(root).appendChild(menu);
                }
              }

              if (!updatedView.editable) {
                deactivateInteractive();
                return;
              }

              if (!storage.insertMenuOpen && activeInsertUiToken !== null) {
                closeInsertSessionFromInstance(false);
              }
              syncPlusAria();

              if (activeMenuKind === "actions" && activeMenuToken) {
                const live = resolveVerifiedLiveTarget(updatedView.state, activeMenuToken);
                if (!live) {
                  closeMenu(false);
                  hideHandle(true);
                  return;
                }
                const dom = getDomElement(updatedView, live.pos);
                if (!dom) {
                  closeMenu(false);
                  hideHandle(true);
                  return;
                }
                currentTarget = { node: live.node, pos: live.pos, dom };
                updateHandlePosition(currentTarget);
                return;
              }

              if (storage.insertMenuOpen && activeInsertUiToken) {
                const live = resolveVerifiedLiveTarget(updatedView.state, activeInsertUiToken);
                if (!live) {
                  closeInsertMenu();
                  hideHandle(true);
                  return;
                }
                const dom = getDomElement(updatedView, live.pos);
                if (!dom) {
                  closeInsertMenu();
                  hideHandle(true);
                  return;
                }
                currentTarget = { node: live.node, pos: live.pos, dom };
                updateHandlePosition(currentTarget);
                return;
              }

              if (!currentTarget) return;

              const node = updatedView.state.doc.nodeAt(currentTarget.pos);
              const dom = getDomElement(updatedView, currentTarget.pos);
              if (!node || !dom || node.type.name !== currentTarget.node.type.name) {
                hideHandle(true);
                return;
              }

              currentTarget = { node, pos: currentTarget.pos, dom };
              updateHandlePosition(currentTarget);
            },

            destroy() {
              // 严守不变量 #38：Plugin View 销毁可能是动态增删其他插件引起的 View 重建，
              // 仅清理本 View 自身挂载的 DOM 与 actions 菜单租约，严禁在此清空跨 View 存活的 activeSeeds / activeInsertUiToken！
              if (syncLiveViewInsertState === syncPlusAria) {
                syncLiveViewInsertState = null;
              }
              if (getLiveView === liveViewGetter) {
                getLiveView = null;
              }
              if (getLivePlusButton === livePlusButtonGetter) {
                getLivePlusButton = null;
              }
              cancelPortalMount();
              clearActionsScrollFollow();
              cancelMenuPositionRaf();
              releaseActionsLease?.();
              releaseActionsLease = null;
              menu.onkeydown = null;
              menu.onmouseleave = null;
              handle.removeEventListener("mouseenter", keepHandleVisible);
              plusButton.removeEventListener("mouseenter", keepHandleVisible);
              plusButton.removeEventListener("blur", handleControlBlur);
              handle.removeEventListener("blur", handleControlBlur);
              handleRoot.removeEventListener("mouseleave", handleMouseLeave);
              document.removeEventListener("mousemove", handleMouseMove);
              document.removeEventListener("mousedown", handleDocumentPointerDown);
              document.removeEventListener("keydown", handleDocumentKeyDown);
              plusButton.remove();
              handle.remove();
              menu.remove();
              removeDragImage();
            },
          };
        },
      }),
    ];
  },
});
