import { computed, onBeforeUnmount, watch, type ComputedRef, type Ref, type ShallowRef } from "vue";

import { getAppearanceClassName, useEditorAppearance } from "@/appearance";
import type { BuildExtensionsCtx } from "@/capabilities/types";
import type { EditorAppearance, EditorColorMode, ShadcnColorFormat } from "@/configs/editorConfig";
import {
  provideEditorRoot,
  provideOverlayPortal,
  provideSessionBlobRegistry,
  provideYanivEditor,
} from "@/core/editorContext";
import type { YanivEditorExpose } from "@/core/editorTypes";
import { provideEditorLocale, type EditorLocaleContext } from "@/core/infra/useEditorLocale";
import type {
  EditorRuntimeProfile,
  EditorShellHost,
  ResolvedChromePolicy,
} from "@/core/runtime/types";
import {
  buildMergedViewEditorProps,
  type SafeHostEditorProps,
} from "@/core/session/mergeSafeEditorProps";
import type {
  ContentFormat,
  ContentSyncDiagnostic,
  EditorSessionErrorDiagnostic,
  PhaseChangeOff,
  SessionStatus,
} from "@/core/session/types";
import { useControlledContent } from "@/core/session/useControlledContent";
import { useEditorSession } from "@/core/session/useEditorSession";
import type { MaxLengthExceedPayload } from "@/extensions/maxLengthGuard";
import type { LocaleCode } from "@/locales/types";
import { countDocumentGraphemes } from "@/utils/graphemeCount";
import { YE_Z_BASE_VAR, YE_Z_INDEX_DEFAULT_BASE } from "@/utils/zIndex";

import type { JSONContent } from "@tiptap/core";
import type { Editor } from "@tiptap/vue-3";

export interface KernelRuntimeBinding<TChrome extends ResolvedChromePolicy> {
  profile: ComputedRef<EditorRuntimeProfile>;
  chrome: ComputedRef<TChrome>;
  sessionKey: ComputedRef<string>;
}

export interface KernelExtensionHelpers {
  registerSessionBlobUrl: (blobUrl: string) => void;
}

export interface UseEditorKernelOptions<TChrome extends ResolvedChromePolicy> {
  host: EditorShellHost;
  rootRef: Ref<HTMLElement | null>;
  overlayPortalRef: Ref<HTMLElement | null>;
  zIndexBase: ComputedRef<number | undefined>;
  locale: ComputedRef<string | undefined>;
  appearance: ComputedRef<EditorAppearance>;
  colorMode: ComputedRef<EditorColorMode>;
  shadcnColorFormat: ComputedRef<ShadcnColorFormat | undefined>;
  customAppearanceVars: ComputedRef<Record<string, string> | undefined>;
  placeholder: ComputedRef<string | undefined>;
  maxLength: ComputedRef<number | undefined>;
  markdownPaste?: ComputedRef<
    boolean | import("@/core/editorTypes").MarkdownPasteConfig | undefined
  >;
  hostEditorProps: ComputedRef<SafeHostEditorProps | Record<string, unknown> | undefined>;
  initialContent: ComputedRef<JSONContent | string | undefined>;
  content: ComputedRef<JSONContent | string | undefined>;
  contentFormat: ComputedRef<ContentFormat | undefined>;
  lockedContentFormat: ContentFormat;
  shouldEmitUpdate?: () => boolean;
  shouldEmitHtml?: () => boolean;
  createRuntime: (locale: Ref<LocaleCode>) => KernelRuntimeBinding<TChrome>;
  buildHostExtensionsCtx: (
    helpers: KernelExtensionHelpers,
  ) => Omit<BuildExtensionsCtx, "locale" | "gates" | "isEditable">;
  onReady?: (editor: Editor) => void;
  onPreviewPhase?: () => void;
  onBeforeKernelUnmount?: () => void;
  onUpdate: (payload: JSONContent | string) => void;
  onUpdateContent?: (payload: JSONContent | string) => void;
  onUpdateHtml?: (html: string) => void;
  onContentError: (diagnostic: ContentSyncDiagnostic) => void;
  onSessionError: (diagnostic: EditorSessionErrorDiagnostic) => void;
  onMaxLengthExceed: (payload: MaxLengthExceedPayload) => void;
}

export interface UseEditorKernelReturn<TChrome extends ResolvedChromePolicy> {
  editor: ShallowRef<Editor | null>;
  profile: ComputedRef<EditorRuntimeProfile>;
  chrome: ComputedRef<TChrome>;
  sessionKey: ComputedRef<string>;
  sessionStatus: Ref<SessionStatus>;
  sessionError: Ref<string | null>;
  sessionErrorDiagnostic: Ref<EditorSessionErrorDiagnostic | null>;
  localeContext: EditorLocaleContext;
  rootSurfaceClass: ComputedRef<string[]>;
  getGeneration: () => number;
  retrySession: () => void;
  onPhaseChange: ReturnType<typeof useEditorSession>["onPhaseChange"];
  expose: YanivEditorExpose;
}

/**
 * 双宿主（`FullEditorShell` / `InlineEditorShell`）共享的无 UI 内核 composable。
 *
 * 在宿主根组件 `setup()` 同步阶段一次性完成：
 * `provideEditorRoot` → `provideOverlayPortal` → `provideSessionBlobRegistry` → `--ye-z-base` 写入
 * → `provideEditorLocale` → `useEditorAppearance` → `provideEditorRuntime` → `useEditorSession`
 * → `provideYanivEditor` → 动态 `placeholder`/`editorProps` 刷新 → `useControlledContent`。
 */
export function useEditorKernel<TChrome extends ResolvedChromePolicy>(
  options: UseEditorKernelOptions<TChrome>,
): UseEditorKernelReturn<TChrome> {
  const { rootRef, overlayPortalRef, host } = options;

  provideEditorRoot(rootRef);
  provideOverlayPortal(overlayPortalRef);

  const sessionBlobUrls = new Set<string>();
  function registerSessionBlobUrl(blobUrl: string): void {
    if (blobUrl) {
      sessionBlobUrls.add(blobUrl);
    }
  }
  provideSessionBlobRegistry(registerSessionBlobUrl);

  const resolvedZIndexBase = computed(() => options.zIndexBase.value ?? YE_Z_INDEX_DEFAULT_BASE);

  watch(
    [rootRef, resolvedZIndexBase],
    () => {
      const el = rootRef.value;
      if (!el) return;
      el.style.setProperty(YE_Z_BASE_VAR, String(resolvedZIndexBase.value));
    },
    { immediate: true },
  );

  const localeContext = provideEditorLocale(options.locale);

  useEditorAppearance({
    rootRef,
    appearance: options.appearance,
    colorMode: options.colorMode,
    shadcnColorFormat: options.shadcnColorFormat,
    customAppearanceVars: options.customAppearanceVars,
  });

  const runtime = options.createRuntime(localeContext.locale);
  const { profile, chrome, sessionKey } = runtime;

  const appearanceClass = computed(() => getAppearanceClassName(options.appearance.value));
  const rootSurfaceClass = computed(() => [
    "yaniv-editor",
    host === "full" ? "document-layout" : "yaniv-inline-editor",
    appearanceClass.value,
  ]);

  const {
    editor,
    status: sessionStatus,
    sessionError,
    sessionErrorDiagnostic,
    getGeneration,
    onPhaseChange,
    retrySession,
  } = useEditorSession({
    host,
    profile,
    sessionKey,
    locale: localeContext.messages,
    localeError: localeContext.error,
    retryLocale: localeContext.retry,
    getEditorProps: () => options.hostEditorProps.value,
    getControlledSource: () => ({
      active: options.content.value !== undefined,
      value: options.content.value,
      format: options.lockedContentFormat,
    }),
    buildCtx: () => ({
      placeholder: () => options.placeholder.value,
      maxLength: () => options.maxLength.value,
      markdownPaste: () => options.markdownPaste?.value,
      onMaxLengthExceed: options.onMaxLengthExceed,
      overlayPortal: () => overlayPortalRef.value,
      ...options.buildHostExtensionsCtx({ registerSessionBlobUrl }),
    }),
    onReady: options.onReady,
    onSessionError: options.onSessionError,
    onContentError: options.onContentError,
  });

  provideYanivEditor(editor);

  // 动态 placeholder 更新时，派发零文档变更的轻量刷新事务更新装饰器（0 Session 重建）
  watch(options.placeholder, () => {
    const e = editor.value;
    if (e && !e.isDestroyed) {
      e.view.dispatch(e.state.tr.setMeta("yaniv:placeholderRefresh", true));
    }
  });

  // 动态 editorProps 更新时调用 view.setProps 驱动 ensureListeners 补绑 DOM 监听器（0 Session 重建）
  watch(
    options.hostEditorProps,
    () => {
      const e = editor.value;
      if (e && !e.isDestroyed) {
        e.view.setProps(buildMergedViewEditorProps(host, () => options.hostEditorProps.value));
      }
    },
    { deep: true },
  );

  const sessionReady = computed(() => sessionStatus.value === "ready");

  useControlledContent({
    host,
    editor,
    initialContent: options.initialContent,
    content: options.content,
    contentFormat: options.contentFormat,
    sessionReady,
    getSessionGeneration: getGeneration,
    shouldEmitUpdate: options.shouldEmitUpdate,
    shouldEmitHtml: options.shouldEmitHtml,
    onUpdate: options.onUpdate,
    onUpdateContent: options.onUpdateContent,
    onUpdateHtml: options.onUpdateHtml,
    onContentError: options.onContentError,
  });

  const offPhaseChange: PhaseChangeOff = onPhaseChange(({ to, reason }) => {
    if (reason === "ready") return;
    if (to === "preview") {
      options.onPreviewPhase?.();
    }
  });

  onBeforeUnmount(() => {
    offPhaseChange();
    options.onBeforeKernelUnmount?.();
    for (const blobUrl of sessionBlobUrls) {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore environment revoke errors
      }
    }
    sessionBlobUrls.clear();
  });

  const expose: YanivEditorExpose = {
    getEditor: () => editor.value,
    getJSON: () => editor.value?.getJSON() ?? null,
    getHTML: () => editor.value?.getHTML() ?? "",
    getText: () => editor.value?.getText() ?? "",
    getCharacterCount: () =>
      editor.value && !editor.value.isDestroyed
        ? countDocumentGraphemes(editor.value.state.doc)
        : 0,
  };

  return {
    editor,
    profile,
    chrome,
    sessionKey,
    sessionStatus,
    sessionError,
    sessionErrorDiagnostic,
    localeContext,
    rootSurfaceClass,
    getGeneration,
    retrySession,
    onPhaseChange,
    expose,
  };
}
