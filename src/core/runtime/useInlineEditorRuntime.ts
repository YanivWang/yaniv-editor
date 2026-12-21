import { computed, type ComputedRef, type Ref } from "vue";

import {
  normalizeExtraExtensionsSignature,
  type ExtraExtensionEntry,
} from "@/capabilities/extraExtensionsGuard";
import { CAPABILITIES } from "@/capabilities/registry";
import { resolveShowInlineToolbar } from "@/capabilities/resolveShowInlineToolbar";
import { DEFAULT_INLINE_TOOLBAR } from "@/configs/inlineToolbar";
import type { InlineToolbarConfig } from "@/configs/inlineTypes";
import { normalizeMaxLengthLimit } from "@/extensions/maxLengthGuard";
import type { LocaleCode } from "@/locales/types";

import { computeSessionKey } from "./computeSessionKey";
import { provideEditorRuntime } from "./editorRuntimeContext";
import { resolveChromePolicy } from "./resolveChromePolicy";
import { resolveInlineGates } from "./resolveInlineGates";

import type { EditorRuntimeProfile, InlineChromePolicy, PresetLayout, UiFlags } from "./types";

export interface UseEditorRuntimeInlineOptions {
  host: "inline";
  mode: Ref<"edit" | "preview"> | ComputedRef<"edit" | "preview">;
  toolbar: Ref<InlineToolbarConfig | undefined> | ComputedRef<InlineToolbarConfig | undefined>;
  locale: Ref<LocaleCode> | ComputedRef<LocaleCode>;
  maxLength?: Ref<number | undefined> | ComputedRef<number | undefined>;
  showCharacterCount?: Ref<boolean | undefined> | ComputedRef<boolean | undefined>;
  extraExtensions?:
    | Ref<ReadonlyArray<ExtraExtensionEntry> | undefined>
    | ComputedRef<ReadonlyArray<ExtraExtensionEntry> | undefined>;
}

const INLINE_PRESET_LAYOUT: PresetLayout = {
  header: false,
  footer: false,
  floatingMenu: false,
  linkBubble: false,
  tableTools: false,
  shortcutHints: false,
  outlineAnchor: "top-left",
  zoomPlacement: "bottom",
  tableToolsShowMode: 2,
};

/**
 * Inline 宿主专属轻量运行时推导 composable。
 *
 * 零静态导入 `fullEditorPresetConfig`、`header-nav/toolbarConfig`、
 * `applyGatesToToolbarConfig` 与 `resolveEditorProfile`，确保 `/inline` 首屏启动闭包零 Full 模块引用。
 */
export function useInlineEditorRuntime(options: UseEditorRuntimeInlineOptions) {
  const profile = computed<EditorRuntimeProfile>(() => {
    const gates = resolveInlineGates(options.toolbar.value ?? DEFAULT_INLINE_TOOLBAR, CAPABILITIES);
    return {
      mode: options.mode.value,
      preset: "basic",
      features: {} as never,
      gates,
    };
  });

  const presetLayout = computed<PresetLayout>(() => INLINE_PRESET_LAYOUT);

  const uiFlags = computed<UiFlags>(() => {
    const gates = profile.value.gates;
    return {
      linkBubble: gates.link === true,
      tableTools: false,
      image: gates.image === true,
      video: false,
      floatingMenu: false,
    };
  });

  const toolbarConfig = computed<InlineToolbarConfig>(
    () => options.toolbar.value ?? DEFAULT_INLINE_TOOLBAR,
  );

  const showInlineToolbar = computed(() =>
    resolveShowInlineToolbar(options.toolbar.value ?? DEFAULT_INLINE_TOOLBAR, CAPABILITIES),
  );

  const showInlineCharacterCount = computed(() => {
    if (options.showCharacterCount?.value !== undefined) {
      return options.showCharacterCount.value === true;
    }
    return normalizeMaxLengthLimit(options.maxLength?.value) !== undefined;
  });

  const chrome = computed<InlineChromePolicy>(
    () =>
      resolveChromePolicy({
        profile: profile.value,
        layout: presetLayout.value,
        gates: profile.value.gates,
        uiFlags: uiFlags.value,
        host: "inline",
        showInlineToolbar: showInlineToolbar.value,
        showInlineCharacterCount: showInlineCharacterCount.value,
      }) as InlineChromePolicy,
  );

  const runtimeSignature = computed(() => {
    const normalizedExtras = normalizeExtraExtensionsSignature(options.extraExtensions?.value);
    return normalizedExtras.length > 0 ? { extraExtensions: normalizedExtras } : "";
  });

  const sessionKey = computed(() =>
    computeSessionKey(
      profile.value,
      "inline",
      options.locale.value,
      CAPABILITIES,
      runtimeSignature.value,
    ),
  );

  const runtime = { profile, chrome, toolbarConfig, presetLayout, uiFlags, sessionKey };
  provideEditorRuntime(runtime);

  return runtime;
}
