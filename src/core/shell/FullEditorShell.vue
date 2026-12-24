<template>
  <div ref="rootRef" :class="rootSurfaceClass" :data-phase="profile.mode">
    <!-- 1. Overlay Portal：须先于 chrome 挂载，供 BubbleMenu / 无头原语在子组件 setup 时读取 -->
    <div ref="overlayPortalRef" :class="OVERLAY_PORTAL_CLASS" />

    <!-- 2. Chrome 容器：严守 v-show="sessionStatus !== 'loading'"，严禁改为 v-if -->
    <div v-show="sessionStatus !== 'loading'" class="yaniv-editor__chrome">
      <!-- `editor` 必须参与判定：避免 editor===null 时搬进 portal 的浮层在已摘除容器上抛 insertBefore（不变量 #45） -->
      <template v-if="chrome.showEditChrome && editor">
        <slot name="edit-chrome" :chrome="chrome" :session-key="sessionKey" />
        <AsyncYanivAiHost v-if="profile.gates.ai" :editor="editor" />
      </template>

      <slot
        name="workspace"
        :chrome="chrome"
        :session-key="sessionKey"
        :zoom-level="zoomLevel"
        :bind-workspace="bindWorkspaceRef"
      />

      <slot
        v-if="chrome.showFooter"
        name="status-chrome"
        :chrome="chrome"
        :total-pages="totalPages"
        :zoom-level="zoomLevel"
        :on-update-zoom-level="setZoomLevel"
      />
    </div>

    <!-- 3. Loading Skeleton -->
    <div v-if="sessionStatus === 'loading'" class="yaniv-editor__skeleton">
      {{ localeContext.t("editor.sessionLoading") }}
    </div>

    <!-- 4. Error & Retry 面板 -->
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

    <!-- 声明式 Office/WPS 含图粘贴提示框（仅 Full 宿主按需异步加载，绑定当前会话生命周期） -->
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
import { computed, defineAsyncComponent, ref, watch, type ComponentPublicInstance } from "vue";

import { provideFindReplacePanel } from "@/components/editor/find-replace/useFindReplacePanel";
import { provideOutlinePanel } from "@/components/editor/outline/useOutlinePanel";
import type { YanivEditorExpose, YanivEditorProps } from "@/core/editorTypes";
import { OVERLAY_PORTAL_CLASS } from "@/core/overlayPortal";
import type { FullChromePolicy } from "@/core/runtime/types";
import { useFullEditorRuntime } from "@/core/runtime/useEditorRuntime";
import type { ContentSyncDiagnostic, EditorSessionErrorDiagnostic } from "@/core/session/types";
import { useEditorPagination } from "@/core/useEditorPagination";
import type { MaxLengthExceedPayload } from "@/extensions/maxLengthGuard";
import { defineGatedAsyncComponent } from "@/shared/gatedAsyncComponent";

import { provideBlockMenuHost } from "./useBlockMenuHost";
import { useEditorKernel } from "./useEditorKernel";

import type { EditorWorkspaceExpose } from "./exposeTypes";
import type { JSONContent } from "@tiptap/core";

const AsyncYeDialog = defineAsyncComponent(() => import("@/components/primitives/YeDialog.vue"));
const AsyncYanivAiHost = defineGatedAsyncComponent(
  "YanivAiHost",
  () => import("@/features/ai/components/YanivAiHost.vue"),
);

const props = defineProps<{
  fullProps: YanivEditorProps;
  shouldEmitUpdate?: () => boolean;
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

const rootRef = ref<HTMLElement | null>(null);
const overlayPortalRef = ref<HTMLElement | null>(null);
const workspaceRef = ref<EditorWorkspaceExpose | null>(null);

function bindWorkspaceRef(el: Element | ComponentPublicInstance | null) {
  workspaceRef.value = (el as unknown as EditorWorkspaceExpose | null) ?? null;
}

// 根级同步 Provide 铁律（不变量 #4）：永不沉入随 preview 卸载的子树
provideOutlinePanel(props.fullProps.defaultOutlineExpanded ?? false);
provideFindReplacePanel();
const blockMenuHost = provideBlockMenuHost();

const workspaceContainerRef = computed<HTMLElement | null>(
  () => workspaceRef.value?.containerRef ?? null,
);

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

const lockedContentFormat = props.fullProps.contentFormat ?? "json";

const resolvedAppearance = computed(() => props.fullProps.appearance ?? "default");
const resolvedCustomAppearanceVars = computed(() => props.fullProps.customAppearanceVars);

const {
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
  expose,
} = useEditorKernel<FullChromePolicy>({
  host: "full",
  rootRef,
  overlayPortalRef,
  zIndexBase: computed(() => props.fullProps.zIndexBase),
  locale: computed(() => props.fullProps.locale),
  appearance: resolvedAppearance,
  colorMode: computed(() => props.fullProps.colorMode ?? "light"),
  shadcnColorFormat: computed(() => props.fullProps.shadcnColorFormat),
  customAppearanceVars: resolvedCustomAppearanceVars,
  placeholder: computed(() => props.fullProps.placeholder),
  maxLength: computed(() => props.fullProps.maxLength),
  markdownPaste: computed(() => props.fullProps.markdownPaste),
  hostEditorProps: computed(() => props.fullProps.editorProps),
  initialContent: computed(() => props.fullProps.initialContent),
  content: computed(() => props.fullProps.content),
  contentFormat: computed(() => props.fullProps.contentFormat),
  lockedContentFormat,
  shouldEmitUpdate: props.shouldEmitUpdate,
  shouldEmitHtml: props.shouldEmitHtml,
  createRuntime: (locale) =>
    useFullEditorRuntime({
      host: "full",
      props: computed(() => props.fullProps),
      locale,
    }),
  buildHostExtensionsCtx: ({ registerSessionBlobUrl }) => ({
    blockMenuHost,
    upload: {
      image: () => props.fullProps.uploadImage,
      video: () => props.fullProps.uploadVideo,
      maxImageBytes: () => props.fullProps.maxImageSizeBytes,
      registerSessionBlobUrl,
    },
    galleryImages: () => props.fullProps.galleryImages ?? [],
    mentionItems: () => props.fullProps.mentionItems,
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
    aiConfig: () => props.fullProps.aiConfig,
    extraExtensions: props.fullProps.extraExtensions,
  }),
  onPreviewPhase: () => {
    blockMenuHost.hide();
    officePasteNoticeCount.value = 0;
  },
  onBeforeKernelUnmount: () => {
    officePasteNoticeCount.value = 0;
  },
  onUpdate: (payload) => emit("update", payload as JSONContent),
  onUpdateContent: (payload) => emit("update:content", payload),
  onUpdateHtml: (html) => emit("update-html", html),
  onContentError: (diagnostic) => emit("content-error", diagnostic),
  onSessionError: (diagnostic) => emit("session-error", diagnostic),
  onMaxLengthExceed: (payload) => emit("max-length-exceed", payload),
});

const { totalPages, zoomLevel } = useEditorPagination(workspaceContainerRef, {
  editor,
  getGeneration,
  appearance: resolvedAppearance,
  customAppearanceVars: resolvedCustomAppearanceVars,
});

function setZoomLevel(next: number) {
  zoomLevel.value = next;
}

watch(sessionKey, (nextKey) => {
  if (nextKey !== officePasteSessionSnapshot) {
    officePasteSessionSnapshot = nextKey;
    officePasteNoticeCount.value = 0;
  }
});

defineExpose(expose satisfies YanivEditorExpose);
</script>
