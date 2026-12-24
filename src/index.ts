/**
 * Yaniv Editor (@yanivjs/yaniv-editor)
 * Vue 3 + Tiptap 3 rich-text editor components and appearance utilities.
 */

export { default as YanivEditor } from "./core/YanivEditor.vue";
export type * from "./core/editorTypes";
export { provideYanivEditor, useYanivEditor } from "./core/editorContext";
export * from "./configs/editorConfig";

export type {
  EditorRuntimeProfile,
  ResolvedChromePolicy,
  FullChromePolicy,
  InlineChromePolicy,
  EditorShellHost,
  EditorPhase,
  ExtensionGates,
} from "./core/runtime/types";

export { mergeFeatures } from "./core/runtime/mergeFeatures";
export { resolveEditorProfile } from "./core/runtime/resolveEditorProfile";
export { resolveChromePolicy } from "./core/runtime/resolveChromePolicy";
export { computeSessionKey } from "./core/runtime/computeSessionKey";
export { resolveInlineGates } from "./core/runtime/resolveInlineGates";
export {
  buildExtensions,
  BYPASS_GUARD_META,
  resolveEnabledCapabilities,
  type ExtraExtensionDescriptor,
  type ExtraExtensionEntry,
} from "./capabilities/buildExtensions";
export { CAPABILITIES } from "./capabilities/registry";
export { applyGatesToToolbarConfig } from "./capabilities/applyGatesToToolbarConfig";
export { resolveShowInlineToolbar } from "./capabilities/resolveShowInlineToolbar";
export type {
  BaseBuildExtensionsCtx,
  BuildExtensionsCtx,
  CapabilityDefinition,
  CapabilityKind,
  FullOnlyBuildExtensionsCtx,
} from "./capabilities/types";
export {
  ContentAdapter,
  adaptJsonToSchema,
  areDocsSemanticallyEqual,
  parseContentToDoc,
  parseStrictControlledContent,
  prepareEditorContent,
} from "./core/session/contentAdapter";
export {
  EXTERNAL_CONTENT_META,
  type ExternalContentMetaPayload,
} from "./core/session/externalContentMeta";
export { EditorSessionError } from "./core/session/sessionErrors";
export { applyPhaseTransition } from "./core/session/applyPhaseTransition";
export type {
  ContentFormat,
  ContentSyncDiagnostic,
  EditorSessionErrorDiagnostic,
  EditorSessionErrorKind,
  SessionStatus,
  PhaseChangeEvent,
} from "./core/session/types";
export { countDocumentGraphemes, countGraphemes } from "./utils/graphemeCount";
export type {
  InsertMarkdownCommandOptions,
  MarkdownProfile,
  MarkdownTransformWarning,
  MarkdownWarningCode,
  MentionResolver,
} from "./markdown/types";

export * from "./appearance";
export * from "./locales";
export * from "./composables";
