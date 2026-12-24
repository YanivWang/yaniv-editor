<template>
  <InlineEditorShell
    ref="shellRef"
    :inline-props="props"
    :should-emit-update="hasContentUpdateListener"
    @update:content="$emit('update:content', $event)"
    @content-error="$emit('content-error', $event)"
    @session-error="$emit('session-error', $event)"
    @max-length-exceed="$emit('max-length-exceed', $event)"
  >
    <template #toolbar="{ editor: ed, config }">
      <slot name="toolbar" :editor="ed" :config="config">
        <InlineToolbar
          v-if="ed && config"
          :editor="ed"
          :config="config"
          :upload-image="props.uploadImage"
          :max-image-size-bytes="props.maxImageSizeBytes"
        />
      </slot>
    </template>
    <template #inline-chrome="{ chrome, sessionKey: key }">
      <InlineEditChrome :key="key" :chrome="chrome" :max-length="props.maxLength" />
    </template>
  </InlineEditorShell>
</template>

<script setup lang="ts">
import { getCurrentInstance, ref } from "vue";

import { InlineToolbar } from "@/components/tools/inline-toolbar";
import type {
  ContentSyncDiagnostic,
  EditorSessionErrorDiagnostic,
  InlineToolbarConfig,
  MaxLengthExceedPayload,
  YanivInlineEditorExpose,
  YanivInlineEditorProps,
} from "@/configs/inlineTypes";
import type { EditorShellExpose } from "@/core/shell/exposeTypes";
import InlineEditChrome from "@/core/shell/InlineEditChrome.vue";
import InlineEditorShell from "@/core/shell/InlineEditorShell.vue";

import type { Editor } from "@tiptap/vue-3";

// 刻意不给 `content` 设默认字符串（保持 `undefined` 为非受控回退，`""` 为受控清空，闭环 B5）
const props = withDefaults(defineProps<YanivInlineEditorProps>(), {
  content: undefined,
  showCharacterCount: undefined,
  markdownPaste: undefined,
  mode: "edit",
  locale: "zh-CN",
  colorMode: "light",
});

defineEmits<{
  "update:content": [content: string];
  "content-error": [diagnostic: ContentSyncDiagnostic];
  "session-error": [diagnostic: EditorSessionErrorDiagnostic];
  "max-length-exceed": [payload: MaxLengthExceedPayload];
}>();

defineSlots<{
  toolbar?: (props: { editor: Editor | null; config: InlineToolbarConfig }) => unknown;
}>();

const instance = getCurrentInstance();
function hasContentUpdateListener(): boolean {
  const p = instance?.vnode.props;
  return Boolean(p && (p["onUpdate:content"] || p["onUpdate:contentOnce"]));
}

const shellRef = ref<EditorShellExpose | null>(null);

defineExpose({
  getEditor: () => shellRef.value?.getEditor() ?? null,
  getJSON: () => shellRef.value?.getJSON() ?? null,
  getHTML: () => shellRef.value?.getHTML() ?? "",
  getText: () => shellRef.value?.getText() ?? "",
  getCharacterCount: () => shellRef.value?.getCharacterCount() ?? 0,
} satisfies YanivInlineEditorExpose);
</script>
