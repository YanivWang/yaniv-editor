import { computed, onScopeDispose, type ComputedRef } from "vue";

import { useEditorRoot, useYanivEditor } from "@/core/editorContext";
import {
  collectEditorClippingBoundaries,
  createBubbleScrollTarget,
  createEditorSelectionVirtualElement,
} from "@/utils/overlayScrollFollow";

import { useOverlayMountTarget } from "./useOverlayMount";

export type OverlayBubblePlacement =
  | "top"
  | "bottom"
  | "left"
  | "right"
  | "top-start"
  | "top-end"
  | "bottom-start"
  | "bottom-end"
  | "left-start"
  | "left-end"
  | "right-start"
  | "right-end";

export interface OverlayBubbleMenuOptions {
  placement?: OverlayBubblePlacement;
  offset?: number | { mainAxis?: number; crossAxis?: number };
}

export interface OverlayBubbleMenuBindings {
  options: {
    strategy: "fixed";
    placement: OverlayBubblePlacement;
    offset: number | { mainAxis?: number; crossAxis?: number };
    scrollTarget: HTMLElement | Window;
    flip: () => {
      boundary: Element[] | "clippingAncestors";
      padding: number;
      crossAxis?: boolean;
    };
    shift: () => {
      boundary: Element[] | "clippingAncestors";
      padding: number;
      crossAxis?: boolean;
    };
    hide: () => {
      boundary: Element[] | "clippingAncestors";
    };
  };
  appendTo: HTMLElement;
  resizeDelay: number;
  getReferencedVirtualElement: () => {
    getBoundingClientRect: () => DOMRect;
    getClientRects?: () => DOMRect[];
    contextElement?: Element;
  } | null;
}

export function useOverlayBubbleMenu(
  menuOptions: OverlayBubbleMenuOptions = {},
): ComputedRef<OverlayBubbleMenuBindings> {
  const getMountTarget = useOverlayMountTarget();
  const editorRoot = useEditorRoot();
  const editor = useYanivEditor();

  const offset = menuOptions.offset ?? 8;
  const offsetMainAxis = typeof offset === "number" ? offset : (offset.mainAxis ?? 8);
  const boundaryPadding = Math.max(8, offsetMainAxis + 8);

  const { target: scrollTarget, dispose: disposeScrollTarget } = createBubbleScrollTarget(
    () => editorRoot.value,
  );
  onScopeDispose(disposeScrollTarget);

  const getReferencedVirtualElement = createEditorSelectionVirtualElement(() => editor.value);

  const resolveFlipOptions = () => ({
    boundary: collectEditorClippingBoundaries(editorRoot.value),
    padding: boundaryPadding,
  });

  const resolveShiftOptions = () => ({
    boundary: collectEditorClippingBoundaries(editorRoot.value),
    padding: boundaryPadding,
    crossAxis: true,
  });

  const resolveHideOptions = () => ({
    boundary: collectEditorClippingBoundaries(editorRoot.value),
  });

  return computed(() => ({
    options: {
      strategy: "fixed" as const,
      placement: menuOptions.placement ?? "top",
      offset,
      scrollTarget,
      flip: resolveFlipOptions,
      shift: resolveShiftOptions,
      hide: resolveHideOptions,
    },
    appendTo: getMountTarget.value(),
    resizeDelay: 0,
    getReferencedVirtualElement,
  }));
}
