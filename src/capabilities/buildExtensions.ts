import type { EditorShellHost } from "@/core/runtime/types";
import { HostEditorPropsBridge } from "@/core/session/mergeSafeEditorProps";

import {
  collectBuiltInPluginKeysProbe,
  resolveAndGuardExtraExtensions,
} from "./extraExtensionsGuard";
import { CAPABILITIES } from "./registry";
import { resolveEnabledCapabilities } from "./resolveEnabledCapabilities";
import {
  BYPASS_GUARD_META,
  createReadonlyTransactionGuardExtension,
  withTransactionGuard,
} from "./transactionGuard";

import type {
  BaseBuildExtensionsCtx,
  BuildExtensionsCtx,
  CapabilityDefinition,
  FullOnlyBuildExtensionsCtx,
} from "./types";
import type { Extension } from "@tiptap/core";

export { BYPASS_GUARD_META, createReadonlyTransactionGuardExtension, withTransactionGuard };
export {
  assertNoIncompatibleAtomicNodes,
  isExtraExtensionDescriptor,
  normalizeExtraExtensionsSignature,
  resolveAndGuardExtraExtensions,
  type ExtraExtensionDescriptor,
  type ExtraExtensionEntry,
} from "./extraExtensionsGuard";
export {
  isCapabilityEnabledForHost,
  isCapabilitySupportedOnHost,
  resolveEnabledCapabilities,
} from "./resolveEnabledCapabilities";

export async function buildExtensions(
  host: "inline",
  ctx: BaseBuildExtensionsCtx,
): Promise<Extension[]>;
export async function buildExtensions(host: "full", ctx: BuildExtensionsCtx): Promise<Extension[]>;
export async function buildExtensions(
  host: EditorShellHost,
  ctx: BuildExtensionsCtx,
): Promise<Extension[]>;
export async function buildExtensions(
  host: EditorShellHost,
  ctx: BuildExtensionsCtx,
): Promise<Extension[]> {
  const enabled = resolveEnabledCapabilities(host, ctx.gates, CAPABILITIES);

  const builtIn: Extension[] = [];

  for (const cap of enabled) {
    const exts = await cap.extensions(ctx);
    const resolved = exts as Extension[];
    if (cap.tier === "interaction") {
      builtIn.push(...resolved.map((ext) => withTransactionGuard(ext, ctx.isEditable)));
    } else {
      builtIn.push(...resolved);
    }
  }

  let result: Extension[] = builtIn;

  if (ctx.extraExtensions?.length) {
    const seenPluginKeys = new Set<string>();
    const probedBuiltIn = collectBuiltInPluginKeysProbe(builtIn, seenPluginKeys) as Extension[];
    const guardedExtras = resolveAndGuardExtraExtensions(
      ctx.extraExtensions,
      builtIn,
      ctx.isEditable,
      seenPluginKeys,
    ) as Extension[];
    result = [...probedBuiltIn, ...guardedExtras];
  }

  // 双宿主全预设无条件常驻实例级只读事务守卫（闭合 basic / inline 在 preview 态下的只读保护）
  result.push(createReadonlyTransactionGuardExtension(ctx.isEditable));

  // 宿主安全 editorProps 事件钩子始终排在内置安全/上传守卫与自定义扩展队尾动态执行（闭环 H12）
  if (ctx.hostEditorProps) {
    result.push(
      HostEditorPropsBridge.configure({
        getHostProps: ctx.hostEditorProps,
        isEditable: ctx.isEditable,
      }),
    );
  }

  return result;
}

export { CAPABILITIES };
export type {
  BaseBuildExtensionsCtx,
  BuildExtensionsCtx,
  CapabilityDefinition,
  FullOnlyBuildExtensionsCtx,
};
