<template>
  <EditorShell ref="shellRef" host="full" :full-props="props" @update="$emit('update', $event)">
    <template #edit-chrome="{ chrome, sessionKey: key }">
      <EditorEditChrome
        :key="key"
        :chrome="chrome"
        :upload-image="props.uploadImage"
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
        @update:zoom-level="onUpdateZoomLevel"
      />
    </template>
  </EditorShell>
</template>

<script setup lang="ts">
import { defineAsyncComponent, ref } from "vue";

import EditorEditChrome from "@/core/shell/EditorEditChrome.vue";
import EditorShell from "@/core/shell/EditorShell.vue";
import EditorWorkspace from "@/core/shell/EditorWorkspace.vue";
import type { EditorShellExpose } from "@/core/shell/exposeTypes";

import type { YanivEditorProps, YanivEditorExpose } from "./editorTypes";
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
});

defineEmits<{
  update: [content: JSONContent];
}>();

const shellRef = ref<EditorShellExpose | null>(null);

defineExpose({
  getEditor: () => shellRef.value?.getEditor() ?? null,
  getJSON: () => shellRef.value?.getJSON() ?? null,
  getHTML: () => shellRef.value?.getHTML() ?? "",
  getText: () => shellRef.value?.getText() ?? "",
} satisfies YanivEditorExpose);
</script>
