import { computed, type ComputedRef } from "vue";

import { useEditorRoot, useOverlayPortal } from "@/core/editorContext";
import { resolveOverlayPortal } from "@/core/overlayPortal";

/**
 * BubbleMenu / 无头原语等浮层挂载目标：始终指向 EditorShell overlay portal。
 * 禁止回退到 document.body。
 */
export function useOverlayMountTarget(): ComputedRef<() => HTMLElement> {
  const overlayPortal = useOverlayPortal();
  const editorRoot = useEditorRoot();

  return computed(() => () => {
    if (overlayPortal.value) return overlayPortal.value;
    const root = editorRoot.value;
    if (root) return resolveOverlayPortal(root);
    throw new Error("Overlay portal is not mounted");
  });
}
