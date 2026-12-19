/**
 * 将 EditorColorMode（含 auto）解析为实际 light/dark：
 * - 显式指定 `"light"` / `"dark"` 时，直接以显式值为权威；
 * - `"auto"` 时，优先观测宿主主题作用域（祖先 `.dark` / `.light` / `[data-color-mode]` / `[data-theme]`），
 *   无显式宿主作用域标记时回退到系统 `prefers-color-scheme: dark`。
 * 单一 `resolvedMode` 同步服务于编辑器根、overlay portal 与 JS 消费者。
 */
import { computed, onBeforeUnmount, ref, watch, type ComputedRef, type Ref } from "vue";

import type { EditorColorMode } from "@/configs/editorConfig";

import { resolveColorMode, watchHostScopeColorMode, watchSystemColorMode } from "./applyAppearance";

import type { ResolvedColorMode } from "./appearanceContext";

export function useResolvedColorMode(
  mode: Ref<EditorColorMode>,
  rootRef?: Ref<HTMLElement | null | undefined>,
): ComputedRef<ResolvedColorMode> {
  const envTick = ref(0);
  let stopSystemWatch: (() => void) | undefined;
  let stopHostWatch: (() => void) | undefined;

  const bindSystemWatch = (next: EditorColorMode) => {
    stopSystemWatch?.();
    stopSystemWatch = undefined;
    if (next !== "auto") return;
    stopSystemWatch = watchSystemColorMode(() => {
      envTick.value += 1;
    });
  };

  const bindHostWatch = (next: EditorColorMode, el: HTMLElement | null | undefined) => {
    stopHostWatch?.();
    stopHostWatch = undefined;
    if (next !== "auto") return;
    stopHostWatch = watchHostScopeColorMode(
      () => el,
      () => {
        envTick.value += 1;
      },
    );
  };

  watch(mode, bindSystemWatch, { immediate: true });
  watch([mode, () => rootRef?.value], ([nextMode, el]) => bindHostWatch(nextMode, el), {
    immediate: true,
  });

  onBeforeUnmount(() => {
    stopSystemWatch?.();
    stopHostWatch?.();
  });

  return computed(() => {
    void envTick.value;
    return resolveColorMode(mode.value, rootRef?.value);
  });
}
