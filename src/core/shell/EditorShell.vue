<template>
  <div ref="rootRef" :class="rootSurfaceClass" :data-phase="profile.mode">
    <!-- portal 须先于 chrome 挂载，供 BubbleMenu appendTo 在子组件 setup 时可用 -->
    <div ref="overlayPortalRef" :class="OVERLAY_PORTAL_CLASS" />

    <div v-show="sessionStatus !== 'loading'" class="yaniv-editor__chrome">
      <!-- `editor` 必须参与判定：让 chrome 带着 editor===null 再渲染一帧，
           搬进 portal 的浮层会在已被摘走的容器上抛 insertBefore（不变量 45） -->
      <template v-if="isFull && fullChrome?.showEditChrome && editor">
        <slot name="edit-chrome" :chrome="fullChrome!" :session-key="sessionKey" />
      </template>

      <slot
        v-if="!isFull && inlineChrome?.showInlineToolbar"
        name="toolbar"
        :editor="editor"
        :config="inlineToolbarConfig"
      />

      <slot
        v-if="isFull && fullChrome"
        name="workspace"
        :chrome="fullChrome"
        :session-key="sessionKey"
        :zoom-level="zoomLevel"
        :bind-workspace="bindWorkspaceRef"
      />

      <div v-else-if="!isFull" class="yaniv-inline-editor__body">
        <EditorContent v-if="editor" :editor="editor" class="yaniv-inline-editor__content" />
        <slot
          v-if="inlineChrome?.showEditChrome && editor"
          name="inline-chrome"
          :chrome="inlineChrome"
          :session-key="sessionKey"
        />
      </div>

      <slot
        v-if="isFull && fullChrome?.showFooter"
        name="status-chrome"
        :chrome="fullChrome!"
        :total-pages="totalPages"
        :zoom-level="zoomLevel"
        :on-update-zoom-level="setZoomLevel"
      />
    </div>

    <div v-if="sessionStatus === 'loading'" class="yaniv-editor__skeleton">
      {{ localeContext.t("editor.sessionLoading") }}
    </div>
    <div
      v-if="sessionStatus === 'error'"
      class="yaniv-editor__error"
      :data-error-kind="sessionErrorDiagnostic?.kind ?? 'runtime-error'"
    >
      {{ sessionError }}
      <button type="button" @click="retrySession">
        {{ localeContext.t("editor.sessionRetry") }}
      </button>
    </div>

    <!-- 声明式 Office/WPS 含图粘贴提示框（按需异步加载，绑定当前会话生命周期，连续粘贴自动合并提示） -->
    <AsyncYeDialog
      v-if="officePasteNoticeCount > 0"
      :open="officePasteNoticeCount > 0"
      :title="localeContext.t('editor.officePasteImageTitle')"
      :close-label="localeContext.t('editor.close')"
      :show-cancel="false"
      :ok-text="localeContext.t('editor.confirm')"
      :width="440"
      @update:open="onOfficePasteDialogOpenChange"
      @ok="dismissOfficePasteDialog"
    >
      <p style="margin: 0">{{ localeContext.t("editor.officePasteImageBody") }}</p>
      <p
        v-if="officePasteNoticeCount > 1"
        style="margin: 8px 0 0; font-size: 12px; color: var(--ye-text-secondary)"
      >
        {{
          localeContext.t("editor.officePasteImageBatchHint", {
            count: officePasteNoticeCount,
          })
        }}
      </p>
    </AsyncYeDialog>
  </div>
</template>

<script setup lang="ts">
import { EditorContent } from "@tiptap/vue-3";
import {
  computed,
  defineAsyncComponent,
  onBeforeUnmount,
  ref,
  watch,
  type ComponentPublicInstance,
} from "vue";

import { getAppearanceClassName, useEditorAppearance } from "@/appearance";
import { provideFindReplacePanel } from "@/components/editor/find-replace/useFindReplacePanel";
import { provideOutlinePanel } from "@/components/editor/outline/useOutlinePanel";
import { DEFAULT_INLINE_TOOLBAR } from "@/configs/inlineToolbar";
import type { InlineToolbarConfig, YanivInlineEditorProps } from "@/configs/inlineTypes";
import {
  provideEditorRoot,
  provideOverlayPortal,
  provideSessionBlobRegistry,
  provideYanivEditor,
} from "@/core/editorContext";
import type { YanivEditorProps, YanivEditorExpose } from "@/core/editorTypes";
import { provideEditorLocale } from "@/core/infra/useEditorLocale";
import { OVERLAY_PORTAL_CLASS } from "@/core/overlayPortal";
import type { EditorShellHost, FullChromePolicy, InlineChromePolicy } from "@/core/runtime/types";
import { useEditorRuntime } from "@/core/runtime/useEditorRuntime";
import { buildMergedViewEditorProps } from "@/core/session/mergeSafeEditorProps";
import type { ContentSyncDiagnostic, EditorSessionErrorDiagnostic } from "@/core/session/types";
import { useControlledContent } from "@/core/session/useControlledContent";
import { useEditorSession } from "@/core/session/useEditorSession";
import { useEditorPagination } from "@/core/useEditorPagination";
import type { MaxLengthExceedPayload } from "@/extensions/maxLengthGuard";
import { countDocumentGraphemes } from "@/utils/graphemeCount";
import { YE_Z_BASE_VAR, YE_Z_INDEX_DEFAULT_BASE } from "@/utils/zIndex";

import { provideBlockMenuHost } from "./useBlockMenuHost";

const AsyncYeDialog = defineAsyncComponent(() => import("@/components/primitives/YeDialog.vue"));

import type { EditorWorkspaceExpose } from "./exposeTypes";
import type { JSONContent } from "@tiptap/core";

const props = defineProps<{
  host: EditorShellHost;
  fullProps?: YanivEditorProps;
  inlineProps?: YanivInlineEditorProps;
  shouldEmitHtml?: () => boolean;
}>();

const emit = defineEmits<{
  update: [content: JSONContent];
  "update:content": [content: JSONContent | string];
  "update-html": [html: string];
  "content-error": [diagnostic: ContentSyncDiagnostic];
  "session-error": [diagnostic: EditorSessionErrorDiagnostic];
  "max-length-exceed": [payload: MaxLengthExceedPayload];
}>();

defineSlots<{
  toolbar?: (props: {
    editor: NonNullable<ReturnType<typeof useEditorSession>["editor"]["value"]> | null;
    config: InlineToolbarConfig;
  }) => unknown;
  "inline-chrome"?: (props: { chrome: InlineChromePolicy; sessionKey: string }) => unknown;
  "edit-chrome"?: (props: { chrome: FullChromePolicy; sessionKey: string }) => unknown;
  workspace?: (props: {
    chrome: FullChromePolicy;
    sessionKey: string;
    zoomLevel: number;
    bindWorkspace: (el: Element | ComponentPublicInstance | null) => void;
  }) => unknown;
  "status-chrome"?: (props: {
    chrome: FullChromePolicy;
    totalPages: number;
    zoomLevel: number;
    onUpdateZoomLevel: (next: number) => void;
  }) => unknown;
}>();

const isFull = computed(() => props.host === "full");
const fullProps = computed(() => props.fullProps);
const inlineProps = computed(() => props.inlineProps);

const rootRef = ref<HTMLElement | null>(null);
const overlayPortalRef = ref<HTMLElement | null>(null);
const workspaceRef = ref<EditorWorkspaceExpose | null>(null);

function bindWorkspaceRef(el: Element | ComponentPublicInstance | null) {
  workspaceRef.value = (el as unknown as EditorWorkspaceExpose | null) ?? null;
}

provideEditorRoot(rootRef);
provideOverlayPortal(overlayPortalRef);

const sessionBlobUrls = new Set<string>();
function registerSessionBlobUrl(blobUrl: string): void {
  if (blobUrl) {
    sessionBlobUrls.add(blobUrl);
  }
}
provideSessionBlobRegistry(registerSessionBlobUrl);

const zIndexBase = computed(
  () =>
    (isFull.value ? fullProps.value?.zIndexBase : inlineProps.value?.zIndexBase) ??
    YE_Z_INDEX_DEFAULT_BASE,
);

watch(
  [rootRef, zIndexBase],
  () => {
    const el = rootRef.value;
    if (!el) return;
    el.style.setProperty(YE_Z_BASE_VAR, String(zIndexBase.value));
  },
  { immediate: true },
);

const localeSource = computed(() =>
  isFull.value ? fullProps.value?.locale : inlineProps.value?.locale,
);

const localeContext = provideEditorLocale(localeSource);

const resolvedAppearance = computed(() =>
  isFull.value
    ? (fullProps.value?.appearance ?? "default")
    : (inlineProps.value?.appearance ?? "default"),
);

const resolvedShadcnColorFormat = computed(() =>
  isFull.value ? fullProps.value?.shadcnColorFormat : inlineProps.value?.shadcnColorFormat,
);

const resolvedCustomAppearanceVars = computed(() =>
  isFull.value ? fullProps.value?.customAppearanceVars : inlineProps.value?.customAppearanceVars,
);

useEditorAppearance({
  rootRef,
  appearance: resolvedAppearance,
  colorMode: computed(() =>
    isFull.value
      ? (fullProps.value?.colorMode ?? "light")
      : (inlineProps.value?.colorMode ?? "light"),
  ),
  shadcnColorFormat: resolvedShadcnColorFormat,
  customAppearanceVars: resolvedCustomAppearanceVars,
});

provideOutlinePanel(fullProps.value?.defaultOutlineExpanded ?? false);
provideFindReplacePanel();
const blockMenuHost = provideBlockMenuHost();

const runtime = isFull.value
  ? useEditorRuntime({
      host: "full",
      props: computed(() => fullProps.value ?? {}),
      locale: localeContext.locale,
    })
  : useEditorRuntime({
      host: "inline",
      mode: computed(() => inlineProps.value?.mode ?? "edit"),
      toolbar: computed(() => inlineProps.value?.toolbar),
      locale: localeContext.locale,
      maxLength: computed(() => inlineProps.value?.maxLength),
      showCharacterCount: computed(() => inlineProps.value?.showCharacterCount),
      extraExtensions: computed(() => inlineProps.value?.extraExtensions),
    });

const { profile, chrome, sessionKey } = runtime;

const fullChrome = computed((): FullChromePolicy | null =>
  chrome.value.host === "full" ? chrome.value : null,
);

const inlineChrome = computed((): InlineChromePolicy | null =>
  chrome.value.host === "inline" ? chrome.value : null,
);

const inlineToolbarConfig = computed<InlineToolbarConfig>(
  () => inlineProps.value?.toolbar ?? DEFAULT_INLINE_TOOLBAR,
);

const appearanceClass = computed(() => getAppearanceClassName(resolvedAppearance.value));

const rootSurfaceClass = computed(() => [
  "yaniv-editor",
  isFull.value ? "document-layout" : "yaniv-inline-editor",
  appearanceClass.value,
]);

const workspaceContainerRef = computed<HTMLElement | null>(
  () => workspaceRef.value?.containerRef ?? null,
);

const { totalPages, zoomLevel, calculatePages } = useEditorPagination(workspaceContainerRef);

function setZoomLevel(next: number) {
  zoomLevel.value = next;
}

let outlineScrollEl: HTMLElement | null = null;
const officePasteNoticeCount = ref(0);
let officePasteSessionSnapshot = "";

function dismissOfficePasteDialog() {
  officePasteNoticeCount.value = 0;
}

function onOfficePasteDialogOpenChange(nextOpen: boolean) {
  if (!nextOpen) {
    officePasteNoticeCount.value = 0;
  }
}

watch(sessionKey, (nextKey) => {
  if (nextKey !== officePasteSessionSnapshot) {
    officePasteSessionSnapshot = nextKey;
    officePasteNoticeCount.value = 0;
  }
});

const resolvedPlaceholder = computed(() =>
  isFull.value ? fullProps.value?.placeholder : inlineProps.value?.placeholder,
);

const resolvedMaxLength = computed(() =>
  isFull.value ? fullProps.value?.maxLength : inlineProps.value?.maxLength,
);

const resolvedHostEditorProps = computed(() =>
  isFull.value ? fullProps.value?.editorProps : inlineProps.value?.editorProps,
);

const controlledContentRef = computed(() =>
  isFull.value ? fullProps.value?.content : inlineProps.value?.content,
);

const lockedContentFormat =
  props.host === "inline" ? "html" : (fullProps.value?.contentFormat ?? "json");

const {
  editor,
  status: sessionStatus,
  sessionError,
  sessionErrorDiagnostic,
  getGeneration,
  onPhaseChange,
  retrySession,
} = useEditorSession({
  host: props.host,
  profile,
  sessionKey,
  locale: localeContext.messages,
  localeError: localeContext.error,
  retryLocale: localeContext.retry,
  blockMenuHost,
  getEditorProps: () => resolvedHostEditorProps.value,
  getControlledSource: () => ({
    active: controlledContentRef.value !== undefined,
    value: controlledContentRef.value,
    format: lockedContentFormat,
  }),
  buildCtx: () => ({
    upload: {
      image: () => (isFull.value ? fullProps.value?.uploadImage : inlineProps.value?.uploadImage),
      video: () => fullProps.value?.uploadVideo,
      maxImageBytes: () =>
        isFull.value ? fullProps.value?.maxImageSizeBytes : inlineProps.value?.maxImageSizeBytes,
      registerSessionBlobUrl,
    },
    galleryImages: () => fullProps.value?.galleryImages ?? [],
    mentionItems: () =>
      isFull.value ? fullProps.value?.mentionItems : inlineProps.value?.mentionItems,
    officePaste: {
      onPasteFromOfficeWithImages: () => () => {
        const activeSessionKey = sessionKey.value;
        if (profile.value.mode === "preview") return;
        officePasteSessionSnapshot = activeSessionKey;
        officePasteNoticeCount.value += 1;
      },
    },
    outline: {
      scrollParent: () => outlineScrollEl,
      bindScrollParent: (el) => {
        outlineScrollEl = el;
      },
    },
    aiConfig: () => fullProps.value?.aiConfig,
    placeholder: () => resolvedPlaceholder.value,
    maxLength: () => resolvedMaxLength.value,
    onMaxLengthExceed: (payload) => emit("max-length-exceed", payload),
    overlayPortal: () => overlayPortalRef.value,
    extraExtensions: isFull.value
      ? fullProps.value?.extraExtensions
      : inlineProps.value?.extraExtensions,
  }),
  onReady: (e) => {
    if (!isFull.value) return;
    calculatePages();
    e.on("update", () => calculatePages());
  },
  onSessionError: (diagnostic) => {
    emit("session-error", diagnostic);
  },
  onContentError: (diagnostic) => {
    emit("content-error", diagnostic);
  },
});

provideYanivEditor(editor);

// 动态 placeholder 更新时，派发零文档变更的轻量刷新事务更新装饰器（0 Session 重建）
watch(resolvedPlaceholder, () => {
  const e = editor.value;
  if (e && !e.isDestroyed) {
    e.view.dispatch(e.state.tr.setMeta("yaniv:placeholderRefresh", true));
  }
});

// 动态 editorProps 更新（含深层增删 handleDOMEvents / attributes）时调用 view.setProps 驱动 ensureListeners 补绑 DOM 监听器（0 Session 重建）
watch(
  resolvedHostEditorProps,
  () => {
    const e = editor.value;
    if (e && !e.isDestroyed) {
      e.view.setProps(buildMergedViewEditorProps(props.host, () => resolvedHostEditorProps.value));
    }
  },
  { deep: true },
);

const sessionReady = computed(() => sessionStatus.value === "ready");

useControlledContent({
  host: props.host,
  editor,
  initialContent: computed(() => (isFull.value ? fullProps.value?.initialContent : "<p></p>")),
  content: controlledContentRef,
  contentFormat: computed(() => (isFull.value ? fullProps.value?.contentFormat : "html")),
  sessionReady,
  getSessionGeneration: getGeneration,
  shouldEmitHtml: props.shouldEmitHtml,
  onUpdate: (payload) => {
    if (isFull.value) {
      emit("update", payload as JSONContent);
    } else {
      emit("update:content", payload as string);
    }
  },
  onUpdateContent: (payload) => {
    if (isFull.value) {
      emit("update:content", payload);
    }
  },
  onUpdateHtml: (html) => {
    if (isFull.value) {
      emit("update-html", html);
    }
  },
  onContentError: (diagnostic) => {
    emit("content-error", diagnostic);
  },
});

const offPhaseChange = onPhaseChange(({ to, reason }) => {
  if (reason === "ready") return;
  if (to === "preview") {
    blockMenuHost.hide();
    officePasteNoticeCount.value = 0;
  }
});

onBeforeUnmount(() => {
  offPhaseChange();
  officePasteNoticeCount.value = 0;
  for (const blobUrl of sessionBlobUrls) {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch {
      // ignore environment revoke errors
    }
  }
  sessionBlobUrls.clear();
});

defineExpose({
  getEditor: () => editor.value,
  getJSON: () => editor.value?.getJSON() ?? null,
  getHTML: () => editor.value?.getHTML() ?? "",
  getText: () => editor.value?.getText() ?? "",
  getCharacterCount: () =>
    editor.value && !editor.value.isDestroyed ? countDocumentGraphemes(editor.value.state.doc) : 0,
} satisfies YanivEditorExpose);
</script>
