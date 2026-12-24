<template>
  <div ref="rootRef" :class="rootSurfaceClass" :data-phase="profile.mode">
    <!-- 1. Overlay Portal：须先于 chrome 挂载，供 BubbleMenu / 无头原语在子组件 setup 时读取 -->
    <div ref="overlayPortalRef" :class="OVERLAY_PORTAL_CLASS" />

    <!-- 2. Chrome 容器：严守 v-show="sessionStatus !== 'loading'"，严禁改为 v-if -->
    <div v-show="sessionStatus !== 'loading'" class="yaniv-editor__chrome">
      <slot
        v-if="chrome.showInlineToolbar"
        name="toolbar"
        :editor="editor"
        :config="inlineToolbarConfig"
      />

      <div class="yaniv-inline-editor__body">
        <EditorContent v-if="editor" :editor="editor" class="yaniv-inline-editor__content" />
        <slot
          v-if="chrome.showEditChrome && editor"
          name="inline-chrome"
          :chrome="chrome"
          :session-key="sessionKey"
        />
      </div>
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
  </div>
</template>

<script setup lang="ts">
import { EditorContent, type Editor } from "@tiptap/vue-3";
import { computed, ref } from "vue";

import { DEFAULT_INLINE_TOOLBAR } from "@/configs/inlineToolbar";
import type {
  InlineToolbarConfig,
  YanivInlineEditorExpose,
  YanivInlineEditorProps,
} from "@/configs/inlineTypes";
import { OVERLAY_PORTAL_CLASS } from "@/core/overlayPortal";
import type { InlineChromePolicy } from "@/core/runtime/types";
import { useInlineEditorRuntime } from "@/core/runtime/useInlineEditorRuntime";
import type { ContentSyncDiagnostic, EditorSessionErrorDiagnostic } from "@/core/session/types";
import type { MaxLengthExceedPayload } from "@/extensions/maxLengthGuard";

import { useEditorKernel } from "./useEditorKernel";

const props = defineProps<{
  inlineProps: YanivInlineEditorProps;
  shouldEmitUpdate?: () => boolean;
}>();

const emit = defineEmits<{
  "update:content": [content: string];
  "content-error": [diagnostic: ContentSyncDiagnostic];
  "session-error": [diagnostic: EditorSessionErrorDiagnostic];
  "max-length-exceed": [payload: MaxLengthExceedPayload];
}>();

defineSlots<{
  toolbar?: (props: { editor: Editor | null; config: InlineToolbarConfig }) => unknown;
  "inline-chrome"?: (props: { chrome: InlineChromePolicy; sessionKey: string }) => unknown;
}>();

const rootRef = ref<HTMLElement | null>(null);
const overlayPortalRef = ref<HTMLElement | null>(null);

const inlineToolbarConfig = computed<InlineToolbarConfig>(
  () => props.inlineProps.toolbar ?? DEFAULT_INLINE_TOOLBAR,
);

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
  retrySession,
  expose,
} = useEditorKernel<InlineChromePolicy>({
  host: "inline",
  rootRef,
  overlayPortalRef,
  zIndexBase: computed(() => props.inlineProps.zIndexBase),
  locale: computed(() => props.inlineProps.locale),
  appearance: computed(() => props.inlineProps.appearance ?? "default"),
  colorMode: computed(() => props.inlineProps.colorMode ?? "light"),
  shadcnColorFormat: computed(() => props.inlineProps.shadcnColorFormat),
  customAppearanceVars: computed(() => props.inlineProps.customAppearanceVars),
  placeholder: computed(() => props.inlineProps.placeholder),
  maxLength: computed(() => props.inlineProps.maxLength),
  markdownPaste: computed(() => props.inlineProps.markdownPaste),
  hostEditorProps: computed(() => props.inlineProps.editorProps),
  initialContent: computed(() => "<p></p>"),
  content: computed(() => props.inlineProps.content),
  contentFormat: computed(() => "html"),
  lockedContentFormat: "html",
  shouldEmitUpdate: props.shouldEmitUpdate,
  createRuntime: (locale) =>
    useInlineEditorRuntime({
      host: "inline",
      mode: computed(() => props.inlineProps.mode ?? "edit"),
      toolbar: computed(() => props.inlineProps.toolbar),
      locale,
      maxLength: computed(() => props.inlineProps.maxLength),
      showCharacterCount: computed(() => props.inlineProps.showCharacterCount),
      extraExtensions: computed(() => props.inlineProps.extraExtensions),
    }),
  buildHostExtensionsCtx: ({ registerSessionBlobUrl }) => ({
    upload: {
      image: () => props.inlineProps.uploadImage,
      maxImageBytes: () => props.inlineProps.maxImageSizeBytes,
      registerSessionBlobUrl,
    },
    mentionItems: () => props.inlineProps.mentionItems,
    extraExtensions: props.inlineProps.extraExtensions,
  }),
  onUpdate: (payload) => {
    if (typeof payload === "string") {
      emit("update:content", payload);
    }
  },
  onContentError: (diagnostic) => emit("content-error", diagnostic),
  onSessionError: (diagnostic) => emit("session-error", diagnostic),
  onMaxLengthExceed: (payload) => emit("max-length-exceed", payload),
});

defineExpose(expose satisfies YanivInlineEditorExpose);
</script>
