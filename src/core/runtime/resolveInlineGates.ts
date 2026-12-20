import { isCapabilitySupportedOnHost } from "@/capabilities/resolveEnabledCapabilities";
import type { CapabilityDefinition } from "@/capabilities/types";
import type { InlineToolbarConfig } from "@/configs/inlineTypes";

import type { ExtensionGates } from "./types";

export function resolveInlineGates(
  toolbar: InlineToolbarConfig,
  capabilities: ReadonlyArray<CapabilityDefinition>,
): ExtensionGates {
  const gates = {} as ExtensionGates & Record<string, boolean>;

  for (const cap of capabilities) {
    if (!isCapabilitySupportedOnHost(cap, "inline")) continue;
    if (!cap.inlineToolbarSlugs?.length) continue;

    for (const slug of cap.inlineToolbarSlugs) {
      gates[slug] = toolbar[slug as keyof InlineToolbarConfig] === true;
    }

    const enabled = cap.inlineToolbarSlugs.some(
      (slug) => toolbar[slug as keyof InlineToolbarConfig] === true,
    );
    // 跨宿主能力（如 `image`、`mention`）按其 capability id 在 Inline gates 中记录，
    // 避免把 Full 专属的聚合 gate（如 `slashCommand`）意外污染为 true
    if (!cap.id.startsWith("inline-")) {
      gates[cap.id] = enabled;
    } else if (cap.featureKey) {
      gates[cap.featureKey] = enabled;
    }
  }

  return gates;
}
