/**
 * AI Features for Yaniv Editor (@yanivjs/yaniv-editor/ai)
 *
 * v0.5.0 三层架构（无单例、无持久化临时 Mark）：
 * 1. 实例级会话控制器：`AiSessionController` / `getAiSessionController`
 * 2. ProseMirror 插件状态与装饰：`AiSessionExtension` / `aiSessionPluginKey` / `getAiSessionState`
 * 3. 声明式浮层宿主：`YanivAiHost` + 零外链防外带预览渲染 `renderSafeAiPreviewHtml`
 */

export { CustomAiExtension } from "./custom-ai";
export type { CustomAiOptions } from "./custom-ai";

export { ContinueWritingExtension } from "./continue-writing";
export type { ContinueWritingOptions } from "./continue-writing";

export { PolishExtension } from "./polish";
export type { PolishOptions } from "./polish";

export { SummarizeExtension } from "./summarize";
export type { SummarizeOptions } from "./summarize";

export { TranslationExtension } from "./translation";
export type { TranslationOptions } from "./translation";

export {
  AiSessionController,
  AiSessionExtension,
  aiSessionPluginKey,
  createAiSessionPlugin,
  createIdleAiSessionState,
  getAiSessionController,
  getAiSessionState,
  renderSafeAiPreviewHtml,
} from "./session";
export type {
  AiSessionExtensionOptions,
  AiSessionMetaAction,
  AiSessionMode,
  AiSessionPhase,
  AiSessionPluginState,
  AiSessionSnapshot,
  AiSessionSnapshot as AiSuggestionState,
  AiStreamInvoker,
} from "./session";

export { runAiSuggestionStream, runAiContinueWritingStream } from "./shared/runAiSuggestionStream";
export {
  buildDocumentContext,
  buildDocumentContextPrompt,
  DEFAULT_DOCUMENT_CONTEXT_LIMIT,
} from "./shared/documentContext";
export type { DocumentContext } from "./shared/documentContext";

export { default as CustomAiPopover } from "./shared/CustomAiPopover.vue";
export { default as AiSuggestionPopover } from "./shared/AiSuggestionPopover.vue";

export { default as AiMenuButton } from "./AiMenuButton.vue";

export { AiSettingsModal, YanivAiHost } from "./components";
export type { YanivAiHostProps } from "./components";

export { aiClient, createAiClient, normalizeAiError } from "./client";
export type { CreateAiClientOptions } from "./client";

export type { AiAdapter, AiMessage, AiStreamCallbacks } from "./types";

export { useAiConfig, getAiRequestConfig, isHostAiManaged } from "./config/useAiConfig";
export { setHostAiConfig, getHostAiConfig } from "./config/hostConfig";
export { AI_PROVIDERS, DEFAULT_CONFIG, getProviderInfo } from "./config/types";
export type { AiProvider, AiProviderInfo, AiUserConfig, AiConfigState } from "./config/types";
export type { YanivEditorAiConfig } from "@/core/editorTypes";
