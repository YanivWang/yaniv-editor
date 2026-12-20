import { computed, type ComputedRef, type Ref } from "vue";

import { applyGatesToToolbarConfig } from "@/capabilities/applyGatesToToolbarConfig";
import {
  normalizeExtraExtensionsSignature,
  type ExtraExtensionEntry,
} from "@/capabilities/extraExtensionsGuard";
import { CAPABILITIES } from "@/capabilities/registry";
import { resolveShowInlineToolbar } from "@/capabilities/resolveShowInlineToolbar";
import { fullEditorPresetConfig } from "@/configs/editorPreset";
import { DEFAULT_INLINE_TOOLBAR } from "@/configs/inlineToolbar";
import type { InlineToolbarConfig } from "@/configs/inlineTypes";
import type { YanivEditorProps } from "@/core/editorTypes";
import { normalizeMaxLengthLimit } from "@/extensions/maxLengthGuard";
import type { LocaleCode } from "@/locales/types";

import { computeSessionKey } from "./computeSessionKey";
import { provideEditorRuntime } from "./editorRuntimeContext";
import { resolveChromePolicy } from "./resolveChromePolicy";
import { resolveEditorProfile } from "./resolveEditorProfile";
import { resolveInlineGates } from "./resolveInlineGates";

import type { UiFlags } from "./types";

export interface UseEditorRuntimeFullOptions {
  host: "full";
  props: Ref<YanivEditorProps> | ComputedRef<YanivEditorProps>;
  locale: Ref<LocaleCode> | ComputedRef<LocaleCode>;
}

export interface UseEditorRuntimeInlineOptions {
  host: "inline";
  mode: Ref<"edit" | "preview">;
  toolbar: Ref<InlineToolbarConfig | undefined>;
  locale: Ref<LocaleCode>;
  maxLength?: Ref<number | undefined> | ComputedRef<number | undefined>;
  showCharacterCount?: Ref<boolean | undefined> | ComputedRef<boolean | undefined>;
  extraExtensions?:
    | Ref<ReadonlyArray<ExtraExtensionEntry> | undefined>
    | ComputedRef<ReadonlyArray<ExtraExtensionEntry> | undefined>;
}

export function useEditorRuntime(
  options: UseEditorRuntimeFullOptions | UseEditorRuntimeInlineOptions,
) {
  const host = options.host;

  const profile = computed(() => {
    if (host === "full") {
      const p = options.props.value;
      return resolveEditorProfile({
        mode: p.mode,
        preset: p.preset,
        features: p.features,
      });
    }
    const gates = resolveInlineGates(options.toolbar.value ?? DEFAULT_INLINE_TOOLBAR, CAPABILITIES);
    return {
      mode: options.mode.value,
      preset: "basic" as const,
      features: {} as never,
      gates,
    };
  });

  const presetLayout = computed(() =>
    host === "full"
      ? fullEditorPresetConfig[options.props.value.preset ?? "basic"].layout
      : {
          header: false,
          footer: false,
          floatingMenu: false,
          linkBubble: false,
          tableTools: false,
          shortcutHints: false,
          outlineAnchor: "top-left" as const,
          zoomPlacement: "bottom" as const,
          tableToolsShowMode: 2 as const,
        },
  );

  const uiFlags = computed((): UiFlags => {
    const layout = presetLayout.value;
    const gates = profile.value.gates;
    if (host === "inline") {
      return {
        linkBubble: gates.link === true,
        tableTools: false,
        image: gates.image === true,
        video: false,
        floatingMenu: false,
      };
    }
    return {
      linkBubble: layout.linkBubble,
      tableTools: layout.tableTools && gates.table === true,
      image: gates.image === true,
      video: gates.video === true,
      floatingMenu: layout.floatingMenu,
    };
  });

  const toolbarConfig = computed(() => {
    if (host === "inline") {
      return options.toolbar.value ?? DEFAULT_INLINE_TOOLBAR;
    }
    const base = fullEditorPresetConfig[options.props.value.preset ?? "basic"].toolbar;
    return applyGatesToToolbarConfig(base, profile.value.gates);
  });

  const showInlineToolbar = computed(() =>
    host === "inline"
      ? resolveShowInlineToolbar(options.toolbar.value ?? DEFAULT_INLINE_TOOLBAR, CAPABILITIES)
      : false,
  );

  const showInlineCharacterCount = computed(() => {
    if (host !== "inline") return false;
    if (options.showCharacterCount?.value !== undefined) {
      return options.showCharacterCount.value === true;
    }
    return normalizeMaxLengthLimit(options.maxLength?.value) !== undefined;
  });

  const chrome = computed(() =>
    resolveChromePolicy({
      profile: profile.value,
      layout: presetLayout.value,
      gates: profile.value.gates,
      uiFlags: uiFlags.value,
      host,
      showInlineToolbar: showInlineToolbar.value,
      showInlineCharacterCount: showInlineCharacterCount.value,
    }),
  );

  // placeholder、maxLength、editorProps 均通过动态 getter 生效，不再写入 runtimeSignature 触发误重建
  const runtimeSignature = computed(() => {
    const extras =
      host === "full" ? options.props.value.extraExtensions : options.extraExtensions?.value;
    const normalizedExtras = normalizeExtraExtensionsSignature(extras);
    return normalizedExtras.length > 0 ? { extraExtensions: normalizedExtras } : "";
  });

  const sessionKey = computed(() =>
    computeSessionKey(
      profile.value,
      host,
      options.locale.value,
      CAPABILITIES,
      runtimeSignature.value,
    ),
  );

  const runtime = { profile, chrome, toolbarConfig, presetLayout, uiFlags, sessionKey };
  provideEditorRuntime(runtime);

  return runtime;
}
