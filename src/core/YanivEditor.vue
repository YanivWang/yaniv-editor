<template>
  <FullEditorShell
    ref="shellRef"
    :full-props="props"
    :should-emit-update="hasUpdateListener"
    :should-emit-html="hasHtmlUpdateListener"
    @update="$emit('update', $event)"
    @update:content="$emit('update:content', $event)"
    @update-html="$emit('update-html', $event)"
    @content-error="$emit('content-error', $event)"
    @session-error="$emit('session-error', $event)"
    @max-length-exceed="$emit('max-length-exceed', $event)"
  >
    <template #edit-chrome="{ chrome, sessionKey: key }">
      <EditorEditChrome
        :key="key"
        :chrome="chrome"
        :upload-image="props.uploadImage"
        :max-image-size-bytes="props.maxImageSizeBytes"
        :upload-video="props.uploadVideo"
        :gallery-images="props.galleryImages"
        :custom-templates="props.customTemplates"
      />
    </template>
    <template #workspace="{ chrome, sessionKey: key, zoomLevel, bindWorkspace }">
      <EditorWorkspace :key="key" :ref="bindWorkspace" :chrome="chrome" :zoom-level="zoomLevel" />
    </template>
    <template #status-chrome="{ chrome, totalPages, zoomLevel, onUpdateZoomLevel }">
      <AsyncEditorStatusChrome
        :chrome="chrome"
        :total-pages="totalPages"
        :zoom-level="zoomLevel"
        :max-length="props.maxLength"
        @update:zoom-level="onUpdateZoomLevel"
      />
    </template>
  </FullEditorShell>
</template>

<script setup lang="ts">
import { defineAsyncComponent, getCurrentInstance, ref } from "vue";

import EditorEditChrome from "@/core/shell/EditorEditChrome.vue";
import EditorWorkspace from "@/core/shell/EditorWorkspace.vue";
import type { EditorShellExpose } from "@/core/shell/exposeTypes";
import FullEditorShell from "@/core/shell/FullEditorShell.vue";
import { useYanivAiConfig } from "@/core/useYanivAiConfig";

import type {
  ContentSyncDiagnostic,
  EditorSessionErrorDiagnostic,
  MaxLengthExceedPayload,
  YanivEditorExpose,
  YanivEditorProps,
} from "./editorTypes";
import type { JSONContent } from "@tiptap/core";

const AsyncEditorStatusChrome = defineAsyncComponent(
  () => import("@/core/shell/EditorStatusChrome.vue"),
);

const props = withDefaults(defineProps<YanivEditorProps>(), {
  mode: "edit",
  preset: "basic",
  appearance: "default",
  colorMode: "light",
  initialContent: "<p>开始编辑你的文档...</p>",
  content: undefined,
  contentFormat: "json",
  markdownPaste: undefined,
});

useYanivAiConfig(() => props);

defineEmits<{
  update: [content: JSONContent];
  "update:content": [content: JSONContent | string];
  "update-html": [html: string];
  "content-error": [diagnostic: ContentSyncDiagnostic];
  "session-error": [diagnostic: EditorSessionErrorDiagnostic];
  "max-length-exceed": [payload: MaxLengthExceedPayload];
}>();

const instance = getCurrentInstance();
function hasUpdateListener(): boolean {
  const p = instance?.vnode.props;
  return Boolean(p && (p.onUpdate || p.onUpdateOnce));
}
function hasHtmlUpdateListener(): boolean {
  const p = instance?.vnode.props;
  return Boolean(
    p && (p["onUpdate-html"] || p.onUpdateHtml || p["onUpdate-htmlOnce"] || p.onUpdateHtmlOnce),
  );
}

const shellRef = ref<EditorShellExpose | null>(null);

defineExpose({
  getEditor: () => shellRef.value?.getEditor() ?? null,
  getJSON: () => shellRef.value?.getJSON() ?? null,
  getHTML: () => shellRef.value?.getHTML() ?? "",
  getText: () => shellRef.value?.getText() ?? "",
  getCharacterCount: () => shellRef.value?.getCharacterCount() ?? 0,
} satisfies YanivEditorExpose);
</script>
