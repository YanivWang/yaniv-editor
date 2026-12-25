import { posToDOMRect, type Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";

const OVERFLOW_CLIP_RE = /(?:auto|scroll|hidden|clip)/;

export interface OverlayVirtualElement {
  getBoundingClientRect: () => DOMRect;
  getClientRects?: () => DOMRect[];
  contextElement?: Element;
}

export interface BubbleScrollTargetController {
  target: HTMLElement | Window;
  dispose: () => void;
}

function isNonContentEditorRegion(node: Node, root: HTMLElement): boolean {
  let cursor: Node | null = node;
  while (cursor && cursor !== root) {
    if (cursor instanceof Element) {
      if (
        cursor.classList.contains("yaniv-editor__overlay-portal") ||
        cursor.classList.contains("document-body__outline-rail")
      ) {
        return true;
      }
    }
    cursor = cursor.parentNode;
  }
  return false;
}

export function isScrollEventRelevantToRoot(
  eventTarget: EventTarget | null,
  root: HTMLElement | null,
): boolean {
  if (!eventTarget) return false;
  if (typeof window !== "undefined" && eventTarget === window) return true;
  if (
    typeof document !== "undefined" &&
    (eventTarget === document ||
      eventTarget === document.documentElement ||
      eventTarget === document.body)
  ) {
    return true;
  }
  if (!root || !(eventTarget instanceof Node)) return false;
  if (eventTarget.contains(root)) return true;
  if (!root.contains(eventTarget)) return false;
  if (isNonContentEditorRegion(eventTarget, root)) return false;

  const proseMirror = root.querySelector(".ProseMirror");
  if (proseMirror) {
    return eventTarget.contains(proseMirror) || proseMirror.contains(eventTarget);
  }
  return true;
}

export function subscribeEditorScroll(
  getRoot: () => HTMLElement | null,
  onUpdate: () => void,
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  let rafId: number | null = null;
  let disposed = false;

  const schedule = () => {
    if (disposed || rafId !== null) return;
    if (typeof requestAnimationFrame !== "function") {
      onUpdate();
      return;
    }
    let completed = false;
    const id = requestAnimationFrame(() => {
      completed = true;
      rafId = null;
      if (!disposed) {
        onUpdate();
      }
    });
    if (!completed) {
      rafId = id;
    }
  };

  const onScroll = (event: Event) => {
    if (!isScrollEventRelevantToRoot(event.target, getRoot())) return;
    schedule();
  };

  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", schedule, { passive: true });
  const vv = window.visualViewport;
  vv?.addEventListener("scroll", schedule, { passive: true });
  vv?.addEventListener("resize", schedule, { passive: true });

  return () => {
    disposed = true;
    if (rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", schedule);
    vv?.removeEventListener("scroll", schedule);
    vv?.removeEventListener("resize", schedule);
  };
}

function invokeEventListener(listener: EventListenerOrEventListenerObject, event: Event): void {
  if (typeof listener === "function") {
    listener(event);
  } else {
    listener.handleEvent(event);
  }
}

export function createBubbleScrollTarget(
  getRoot: () => HTMLElement | null,
): BubbleScrollTargetController {
  const cleanups = new Map<EventListenerOrEventListenerObject, () => void>();
  let disposed = false;

  const target = {
    addEventListener(type: string, listener: EventListenerOrEventListenerObject | null) {
      if (disposed || type !== "scroll" || !listener || cleanups.has(listener)) return;
      const syntheticEvent = typeof Event === "function" ? new Event("scroll") : ({} as Event);
      const stop = subscribeEditorScroll(getRoot, () => {
        invokeEventListener(listener, syntheticEvent);
      });
      cleanups.set(listener, stop);
    },
    removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null) {
      if (type !== "scroll" || !listener) return;
      const stop = cleanups.get(listener);
      if (stop) {
        stop();
        cleanups.delete(listener);
      }
    },
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const stop of cleanups.values()) {
      stop();
    }
    cleanups.clear();
  };

  return { target: target as unknown as Window, dispose };
}

function isVerticalOverflowClippingElement(el: HTMLElement): boolean {
  if (typeof window === "undefined") return false;
  const style = window.getComputedStyle(el);
  if (style.overflowY) {
    return OVERFLOW_CLIP_RE.test(style.overflowY);
  }
  return OVERFLOW_CLIP_RE.test(style.overflow);
}

export function resolveEditorClipContainer(root: HTMLElement | null): HTMLElement | null {
  if (!root || !root.isConnected) return null;
  const docContainer = root.querySelector(".document-container");
  if (docContainer instanceof HTMLElement && docContainer.isConnected) {
    return docContainer;
  }
  const inlineBody = root.querySelector(".yaniv-inline-editor__body");
  if (
    inlineBody instanceof HTMLElement &&
    inlineBody.isConnected &&
    isVerticalOverflowClippingElement(inlineBody)
  ) {
    return inlineBody;
  }
  const inlineContent = root.querySelector(".yaniv-inline-editor__content");
  if (
    inlineContent instanceof HTMLElement &&
    inlineContent.isConnected &&
    isVerticalOverflowClippingElement(inlineContent)
  ) {
    return inlineContent;
  }
  return null;
}

export function collectEditorClippingBoundaries(
  root: HTMLElement | null,
): Element[] | "clippingAncestors" {
  if (!root || !root.isConnected) return "clippingAncestors";

  const boundaries: Element[] = [];
  const seen = new Set<Element>();
  const add = (el: Element | null) => {
    if (!el || seen.has(el)) return;
    seen.add(el);
    boundaries.push(el);
  };

  add(resolveEditorClipContainer(root));

  let cursor: HTMLElement | null = root.parentElement;
  while (cursor) {
    if (cursor === document.body || cursor === document.documentElement) break;
    if (isVerticalOverflowClippingElement(cursor)) {
      add(cursor);
    }
    cursor = cursor.parentElement;
  }

  return boundaries.length > 0 ? boundaries : "clippingAncestors";
}

function combineRects(a: DOMRect, b: DOMRect): DOMRect {
  const left = Math.min(a.left, b.left);
  const top = Math.min(a.top, b.top);
  const right = Math.max(a.right, b.right);
  const bottom = Math.max(a.bottom, b.bottom);
  return {
    left,
    top,
    right,
    bottom,
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    toJSON() {
      return {
        left,
        top,
        right,
        bottom,
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      };
    },
  };
}

export function createEditorSelectionVirtualElement(
  getEditor: () => Editor | null,
): () => OverlayVirtualElement | null {
  return () => {
    const editor = getEditor();
    if (!editor || editor.isDestroyed) return null;

    let view: Editor["view"];
    try {
      view = editor.view;
    } catch {
      return null;
    }
    if (!view?.dom?.isConnected) return null;

    const { selection } = editor.state;

    if (selection instanceof NodeSelection) {
      const rawNode = view.nodeDOM(selection.from);
      if (rawNode instanceof Element) {
        const directWrapper = rawNode.matches("[data-node-view-wrapper]")
          ? rawNode
          : rawNode.querySelector(":scope > [data-node-view-wrapper]");
        const target: Element = directWrapper ?? rawNode;
        return {
          getBoundingClientRect: () => target.getBoundingClientRect(),
          getClientRects: () => [target.getBoundingClientRect()],
          contextElement: target,
        };
      }
    }

    const cellSel = selection as unknown as {
      $anchorCell?: { pos: number };
      $headCell?: { pos: number };
    };
    if (cellSel.$anchorCell && cellSel.$headCell) {
      const fromDOM = view.nodeDOM(cellSel.$anchorCell.pos);
      const toDOM = view.nodeDOM(cellSel.$headCell.pos);
      if (fromDOM instanceof Element && toDOM instanceof Element) {
        const rect =
          fromDOM === toDOM
            ? fromDOM.getBoundingClientRect()
            : combineRects(fromDOM.getBoundingClientRect(), toDOM.getBoundingClientRect());
        return {
          getBoundingClientRect: () => rect,
          getClientRects: () => [rect],
          contextElement: fromDOM,
        };
      }
    }

    try {
      const domRect = posToDOMRect(view, selection.from, selection.to);
      const contextElement = view.dom.firstElementChild ?? view.dom;
      return {
        getBoundingClientRect: () => domRect,
        getClientRects: () => [domRect],
        contextElement,
      };
    } catch {
      return null;
    }
  };
}
