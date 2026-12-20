/**
 * 结构化确定性 SessionKey 计算（闭环 B6）。
 *
 * 1. 与 `buildExtensions` 共享同一真源 `resolveEnabledCapabilities(host, profile.gates, capabilities)`，
 *    自动忽略 `kind: "ui-only"` 的纯工具栏显隐开关（如 `emoji`），开关 `emoji` 不误触发编辑器重建；
 * 2. 采用递归对象键排序后的结构化 `JSON.stringify` 替代历史 `|` / `,` 字符串拼接，
 *    彻底根除扩展名或 revision 中包含 `|`、`,`、`"` 等特殊分隔符时的签名碰撞问题。
 */
import { resolveEnabledCapabilities } from "@/capabilities/resolveEnabledCapabilities";
import type { CapabilityDefinition } from "@/capabilities/types";

import type { EditorRuntimeProfile, EditorShellHost, LocaleCode } from "./types";

export function canonicalizeForSignature(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeForSignature);
  }
  const sortedKeys = Object.keys(value).sort();
  const normalized: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) {
      normalized[key] = canonicalizeForSignature(entry);
    }
  }
  return normalized;
}

export function stableJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalizeForSignature(value));
}

/** 仅纳入真实影响 Schema 或扩展启停的 gate（过滤 `ui-only` 开关） */
function collectSchemaEffectiveGates(
  host: EditorShellHost,
  profile: EditorRuntimeProfile,
  capabilities: ReadonlyArray<CapabilityDefinition>,
): string[] {
  const relevantGateKeys = new Set<string>();
  for (const cap of capabilities) {
    if (!cap.hosts.includes(host)) continue;
    if ((cap.kind ?? "extension") === "ui-only") continue;
    if (host === "inline") {
      cap.inlineToolbarSlugs?.forEach((slug) => relevantGateKeys.add(slug));
    } else if (cap.featureKey) {
      relevantGateKeys.add(cap.featureKey);
    }
  }

  return Object.entries(profile.gates)
    .filter(([key, enabled]) => enabled === true && relevantGateKeys.has(key))
    .map(([key]) => key)
    .sort();
}

export function computeSessionKey(
  profile: EditorRuntimeProfile,
  host: EditorShellHost,
  locale: LocaleCode,
  capabilities: ReadonlyArray<CapabilityDefinition>,
  runtimeSignature: unknown = "",
): string {
  const enabledCaps = resolveEnabledCapabilities(host, profile.gates, capabilities);

  const capIds = enabledCaps.map((c) => c.id);
  const enabledGates = collectSchemaEffectiveGates(host, profile, capabilities);
  const schemaSignatures = enabledCaps
    .map((c) => c.schemaSignature?.(profile, host) ?? "")
    .filter(Boolean);

  return stableJsonStringify({
    v: 1,
    host,
    locale,
    capIds,
    enabledGates,
    schemaSignatures,
    runtime: runtimeSignature ?? "",
  });
}
