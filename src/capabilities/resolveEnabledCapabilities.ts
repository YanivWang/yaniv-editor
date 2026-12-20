/**
 * 单一能力启用推导真源（闭环 B6 & H8）。
 *
 * 同时驱动 `buildExtensions` 与 `computeSessionKey`，确保「参与会话签名计算的扩展能力列表」
 * 与「实际构建注入 ProseMirror 的扩展能力列表」100% 同构对齐，且自动排除 `kind: "ui-only"` 的纯工具栏开关。
 */
import type { EditorShellHost, ExtensionGates } from "@/core/runtime/types";

import type { CapabilityDefinition } from "./types";

export function isCapabilitySupportedOnHost(
  capability: CapabilityDefinition,
  host: EditorShellHost,
): boolean {
  return capability.hosts.includes(host);
}

export function isCapabilityEnabledForHost(
  capability: CapabilityDefinition,
  host: EditorShellHost,
  gates: ExtensionGates,
): boolean {
  if (!isCapabilitySupportedOnHost(capability, host)) {
    return false;
  }
  if ((capability.kind ?? "extension") === "ui-only") {
    return false;
  }

  if (host === "inline") {
    if (capability.inlineAlways) return true;
    if (!capability.inlineToolbarSlugs?.length) return false;
    return capability.inlineToolbarSlugs.some((slug) => gates[slug] === true);
  }

  if (!capability.featureKey) return true;
  return gates[capability.featureKey] === true;
}

export function resolveEnabledCapabilities(
  host: EditorShellHost,
  gates: ExtensionGates,
  capabilities: ReadonlyArray<CapabilityDefinition>,
): CapabilityDefinition[] {
  return capabilities
    .filter((cap) => isCapabilityEnabledForHost(cap, host, gates))
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}
