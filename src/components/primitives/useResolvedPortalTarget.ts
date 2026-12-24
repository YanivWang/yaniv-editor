import {
  computed,
  nextTick,
  onMounted,
  ref,
  toValue,
  watch,
  type ComponentPublicInstance,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref,
} from "vue";

import {
  EDITOR_ROOT_CLASS,
  resolveOverlayPortal,
  useOverlayPortalOptional,
} from "@/core/editorContext";

function isConnectedElement(el: unknown): el is HTMLElement {
  return el instanceof HTMLElement && el.isConnected === true;
}

export interface ResolvedPortalTargetState {
  /**
   * 仅当目标容器是真实挂载在文档中的 `HTMLElement`（`el.isConnected === true`）时才非 `null`。
   * 浮层原语必须用 `v-if="portalTarget"` 包裹 `reka-ui` 的 `*Portal` 并绑定 `:to="portalTarget"`，
   * 100% 阻断 `reka-ui` `Teleport` 在 `to == null` 时回退到 `"body"`。
   */
  portalTarget: ComputedRef<HTMLElement | null>;
  /** 当组件脱离 `EditorShell` 且未传 `explicitTarget` 时，需要渲染本地零尺寸挂载锚点 */
  needsLocalHost: ComputedRef<boolean>;
  /** 本地零尺寸挂载锚点 Ref */
  localHostRef: Ref<HTMLElement | null>;
  /** 供模板 `:ref="bindLocalHost"` 绑定的回调，兼容 `vue-tsc` `noUnusedLocals` */
  bindLocalHost: (el: Element | ComponentPublicInstance | null) => void;
}

/**
 * 双模式安全 Portal 挂载解析器（闭环 H1 & H13）：
 * 1. 若显式传入 `explicitTarget`（如 `<YanivAiHost :portal-target="portal" />` 显式传入实例 `overlayPortal`）：
 *    严格校验 `el.isConnected === true`，未连接时返回 `null`，绝不回退 `document.body`。
 * 2. 若在 `EditorShell` 内（注入了 `overlayPortal` Ref）：
 *    首帧 `null` 或未连接时返回 `null`，连接后返回该实例的 `.yaniv-editor__overlay-portal`。
 * 3. 若脱离 `EditorShell` 且未传 `explicitTarget`（如 `examples/` 外部控制栏或独立使用的工具栏积木）：
 *    开启 `needsLocalHost`，若本地锚点位于某个 `.yaniv-editor` DOM 子树内则自动桥接至其 overlay portal，
 *    否则挂载至组件本地的 `localHostRef`（继承当前 DOM 作用域的 CSS 变量与明暗属性，绝不污染 `document.body`）。
 */
export function useResolvedPortalTarget(
  explicitTarget?: MaybeRefOrGetter<HTMLElement | null | undefined>,
): ResolvedPortalTargetState {
  const injectedPortal = useOverlayPortalOptional();
  const localHostRef = ref<HTMLElement | null>(null);
  const connectionTick = ref(0);

  const bindLocalHost = (el: Element | ComponentPublicInstance | null) => {
    localHostRef.value = el instanceof HTMLElement ? el : null;
  };

  const hasExplicitTarget = computed(() => {
    if (explicitTarget === undefined) return false;
    return toValue(explicitTarget) !== undefined;
  });

  const needsLocalHost = computed(() => !hasExplicitTarget.value && injectedPortal === null);

  const bumpTick = () => {
    connectionTick.value += 1;
  };

  onMounted(() => {
    bumpTick();
    void nextTick(bumpTick);
  });

  watch(
    [
      () => (explicitTarget !== undefined ? toValue(explicitTarget) : undefined),
      () => injectedPortal?.value,
      localHostRef,
    ],
    () => {
      void nextTick(bumpTick);
    },
  );

  const portalTarget = computed<HTMLElement | null>(() => {
    void connectionTick.value;

    if (hasExplicitTarget.value) {
      const target = toValue(explicitTarget);
      if (isConnectedElement(target)) {
        return target;
      }
      return null;
    }

    if (injectedPortal !== null) {
      const portalEl = injectedPortal.value;
      if (isConnectedElement(portalEl)) {
        return portalEl;
      }
      return null;
    }

    const localEl = localHostRef.value;
    if (!isConnectedElement(localEl)) {
      return null;
    }

    const ancestorEditorRoot = localEl.closest(`.${EDITOR_ROOT_CLASS}`);
    if (ancestorEditorRoot instanceof HTMLElement) {
      try {
        const resolved = resolveOverlayPortal(ancestorEditorRoot);
        if (isConnectedElement(resolved)) return resolved;
      } catch {
        // 若宿主自定义了 .yaniv-editor 类但无内置 portal 子节点，安全回退到 localEl
      }
    }

    return localEl;
  });

  return {
    portalTarget,
    needsLocalHost,
    localHostRef,
    bindLocalHost,
  };
}
