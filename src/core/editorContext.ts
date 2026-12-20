import {
  inject,
  provide,
  computed,
  type ComputedRef,
  type InjectionKey,
  type MaybeRefOrGetter,
  type Ref,
  toValue,
} from "vue";

import {
  EDITOR_ROOT_CLASS,
  OVERLAY_PORTAL_CLASS,
  resolveEditorRootFromNode,
  resolveOverlayPortal,
  resolveOverlayPortalFromNode,
} from "@/core/overlayPortal";

import type { Editor } from "@tiptap/core";
import type { Editor as VueEditor } from "@tiptap/vue-3";

export {
  EDITOR_ROOT_CLASS,
  OVERLAY_PORTAL_CLASS,
  resolveEditorRootFromNode,
  resolveOverlayPortal,
  resolveOverlayPortalFromNode,
};

const YANIV_EDITOR_KEY: InjectionKey<Ref<Editor | null>> = Symbol("yanivEditor");
const EDITOR_ROOT_KEY: InjectionKey<Ref<HTMLElement | null>> = Symbol("yanivEditorRoot");
const OVERLAY_PORTAL_KEY: InjectionKey<Ref<HTMLElement | null>> = Symbol(
  "yanivEditorOverlayPortal",
);
const SESSION_BLOB_REGISTRY_KEY: InjectionKey<(blobUrl: string) => void> = Symbol(
  "yanivSessionBlobRegistry",
);

/** 在 EditorShell 根挂载会话级预览 `blob:` URL 登记器，组件卸载时统一 revoke */
export function provideSessionBlobRegistry(register: (blobUrl: string) => void): void {
  provide(SESSION_BLOB_REGISTRY_KEY, register);
}

export function useSessionBlobRegistryOptional(): ((blobUrl: string) => void) | null {
  return inject(SESSION_BLOB_REGISTRY_KEY, null);
}

/** 在 EditorShell 根挂载 editor 实例后调用 */
export function provideYanivEditor(editor: Ref<VueEditor | null>): void {
  provide(YANIV_EDITOR_KEY, editor as Ref<Editor | null>);
}

/** 在 EditorShell 根节点挂载后调用 */
export function provideEditorRoot(root: Ref<HTMLElement | null>): void {
  provide(EDITOR_ROOT_KEY, root);
}

/** 在 EditorShell overlay portal 挂载后调用 */
export function provideOverlayPortal(portal: Ref<HTMLElement | null>): void {
  provide(OVERLAY_PORTAL_KEY, portal);
}

export function useEditorRoot(): Ref<HTMLElement | null> {
  const root = useEditorRootOptional();
  if (!root) {
    throw new Error("useEditorRoot() must be used within EditorShell");
  }
  return root;
}

/** 宽松版：不在 EditorShell 内时返回 null，供可回退到自定义容器的场景使用 */
export function useEditorRootOptional(): Ref<HTMLElement | null> | null {
  return inject(EDITOR_ROOT_KEY, null);
}

export function useOverlayPortal(): Ref<HTMLElement | null> {
  const portal = useOverlayPortalOptional();
  if (!portal) {
    throw new Error("useOverlayPortal() must be used within EditorShell");
  }
  return portal;
}

/** 宽松版：脱离 EditorShell 时返回 null（供双模原语与独立挂载浮层按契约回退） */
export function useOverlayPortalOptional(): Ref<HTMLElement | null> | null {
  return inject(OVERLAY_PORTAL_KEY, null);
}

export function useYanivEditor(
  fallback?: MaybeRefOrGetter<Editor | null | undefined>,
): ComputedRef<Editor | null> {
  const injected = inject(YANIV_EDITOR_KEY, null);

  return computed(() => {
    if (fallback !== undefined) {
      const fromProp = toValue(fallback);
      if (fromProp != null) return fromProp;
    }
    return injected?.value ?? null;
  });
}
