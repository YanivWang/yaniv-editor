import { computed, onWatcherCleanup, provide, watch, type ComputedRef, type Ref } from "vue";

import type { EditorAppearance, EditorColorMode, ShadcnColorFormat } from "@/configs/editorConfig";

import {
  editorAppearanceInjectionKey,
  type EditorAppearanceContext,
  type ResolvedColorMode,
} from "./appearanceContext";
import { applyAppearanceToElement, watchHostScopeColorMode } from "./applyAppearance";
import { loadAppearance } from "./loadAppearance";
import { useResolvedColorMode } from "./useResolvedColorMode";

export interface UseEditorAppearanceOptions {
  rootRef: Ref<HTMLElement | null | undefined>;
  appearance: Ref<EditorAppearance>;
  colorMode: Ref<EditorColorMode>;
  shadcnColorFormat?: Ref<ShadcnColorFormat | undefined>;
  customAppearanceVars?: Ref<Record<string, string> | undefined>;
}

export interface UseEditorAppearanceReturn {
  resolvedMode: ComputedRef<ResolvedColorMode>;
  appearanceContext: EditorAppearanceContext;
  registerCustomAppearance: (name: string, vars: Record<string, string>) => void;
}

export function useEditorAppearance(
  options: UseEditorAppearanceOptions,
): UseEditorAppearanceReturn {
  const { rootRef, appearance, colorMode, shadcnColorFormat, customAppearanceVars } = options;

  const customAppearances = new Map<string, Record<string, string>>();
  let activeCustomName = "custom";

  const resolvedMode = useResolvedColorMode(colorMode, rootRef);
  const normalizedShadcnFormat = computed<ShadcnColorFormat>(
    () => shadcnColorFormat?.value ?? "css-color",
  );

  const registerCustomAppearance = (name: string, vars: Record<string, string>): void => {
    activeCustomName = name;
    customAppearances.set(name, vars);
    void syncDom();
  };

  const appearanceContext: EditorAppearanceContext = {
    appearance,
    colorMode,
    shadcnColorFormat: normalizedShadcnFormat,
    resolvedMode,
    registerCustom: registerCustomAppearance,
  };

  provide(editorAppearanceInjectionKey, appearanceContext);

  const syncDom = async () => {
    await loadAppearance(appearance.value);
    const el = rootRef.value;
    if (!el) return;
    const vars =
      customAppearanceVars?.value ??
      customAppearances.get("custom") ??
      customAppearances.get(activeCustomName);
    applyAppearanceToElement(el, appearance.value, colorMode.value, vars, {
      shadcnColorFormat: normalizedShadcnFormat.value,
      resolvedColorMode: resolvedMode.value,
    });
  };

  watch(
    [
      rootRef,
      appearance,
      colorMode,
      resolvedMode,
      () => shadcnColorFormat?.value,
      () => customAppearanceVars?.value,
    ],
    syncDom,
    { immediate: true },
  );

  // 当 appearance="shadcn" 且显式指定 colorMode="light" | "dark" 时，
  // 宿主运行期动态切换祖先 .dark / data-theme 仍需重算 data-shadcn-explicit-override。
  watch(
    [rootRef, appearance, colorMode],
    ([el, app, mode]) => {
      if (!el || app !== "shadcn" || mode === "auto") return;
      const stop = watchHostScopeColorMode(
        () => rootRef.value,
        () => {
          void syncDom();
        },
      );
      onWatcherCleanup(stop);
    },
    { immediate: true },
  );

  return {
    resolvedMode,
    appearanceContext,
    registerCustomAppearance,
  };
}
