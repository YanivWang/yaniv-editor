import { computed, type ComputedRef, type Ref } from "vue";

import { applyGatesToToolbarConfig } from "@/capabilities/applyGatesToToolbarConfig";
import { normalizeExtraExtensionsSignature } from "@/capabilities/extraExtensionsGuard";
import { CAPABILITIES } from "@/capabilities/registry";
import type { ToolbarToolsConfig } from "@/components/tools/header-nav/toolbarConfig";
import { fullEditorPresetConfig } from "@/configs/editorPreset";
import type { InlineToolbarConfig } from "@/configs/inlineTypes";
import type { YanivEditorProps } from "@/core/editorTypes";
import type { LocaleCode } from "@/locales/types";

import { computeSessionKey } from "./computeSessionKey";
import { provideEditorRuntime } from "./editorRuntimeContext";
import { resolveChromePolicy } from "./resolveChromePolicy";
import { resolveEditorProfile } from "./resolveEditorProfile";
import {
  useInlineEditorRuntime,
  type UseEditorRuntimeInlineOptions,
} from "./useInlineEditorRuntime";

import type {
  EditorRuntimeProfile,
  FullChromePolicy,
  PresetLayout,
  ResolvedChromePolicy,
  UiFlags,
} from "./types";

export type { UseEditorRuntimeInlineOptions };

export interface UseEditorRuntimeFullOptions {
  host: "full";
  props: Ref<YanivEditorProps> | ComputedRef<YanivEditorProps>;
  locale: Ref<LocaleCode> | ComputedRef<LocaleCode>;
}

export interface UseEditorRuntimeResult<
  TChrome extends ResolvedChromePolicy = ResolvedChromePolicy,
  TToolbar = ToolbarToolsConfig | InlineToolbarConfig,
> {
  profile: ComputedRef<EditorRuntimeProfile>;
  chrome: ComputedRef<TChrome>;
  toolbarConfig: ComputedRef<TToolbar>;
  presetLayout: ComputedRef<PresetLayout>;
  uiFlags: ComputedRef<UiFlags>;
  sessionKey: ComputedRef<string>;
}

export function useFullEditorRuntime(
  options: UseEditorRuntimeFullOptions,
): UseEditorRuntimeResult<FullChromePolicy, ToolbarToolsConfig> {
  const profile = computed(() => {
    const p = options.props.value;
    return resolveEditorProfile({
      mode: p.mode,
      preset: p.preset,
      features: p.features,
    });
  });

  const presetLayout = computed(
    () => fullEditorPresetConfig[options.props.value.preset ?? "basic"].layout,
  );

  const uiFlags = computed((): UiFlags => {
    const layout = presetLayout.value;
    const gates = profile.value.gates;
    return {
      linkBubble: layout.linkBubble,
      tableTools: layout.tableTools && gates.table === true,
      image: gates.image === true,
      video: gates.video === true,
      floatingMenu: layout.floatingMenu,
    };
  });

  const toolbarConfig = computed(() => {
    const base = fullEditorPresetConfig[options.props.value.preset ?? "basic"].toolbar;
    return applyGatesToToolbarConfig(base, profile.value.gates);
  });

  const chrome = computed(
    () =>
      resolveChromePolicy({
        profile: profile.value,
        layout: presetLayout.value,
        gates: profile.value.gates,
        uiFlags: uiFlags.value,
        host: "full",
      }) as FullChromePolicy,
  );

  // placeholder、maxLength、editorProps 均通过动态 getter 生效，不再写入 runtimeSignature 触发误重建
  const runtimeSignature = computed(() => {
    const normalizedExtras = normalizeExtraExtensionsSignature(options.props.value.extraExtensions);
    return normalizedExtras.length > 0 ? { extraExtensions: normalizedExtras } : "";
  });

  const sessionKey = computed(() =>
    computeSessionKey(
      profile.value,
      "full",
      options.locale.value,
      CAPABILITIES,
      runtimeSignature.value,
    ),
  );

  const runtime = { profile, chrome, toolbarConfig, presetLayout, uiFlags, sessionKey };
  provideEditorRuntime(runtime);

  return runtime;
}

export function useEditorRuntime(
  options: UseEditorRuntimeFullOptions | UseEditorRuntimeInlineOptions,
): UseEditorRuntimeResult {
  if (options.host === "inline") {
    return useInlineEditorRuntime(options);
  }
  return useFullEditorRuntime(options);
}
