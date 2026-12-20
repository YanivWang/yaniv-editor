<template>
  <button
    type="button"
    :class="['ye-upload-dropzone', { 'is-dragover': isDragOver }]"
    :disabled="disabled"
    :aria-label="ariaLabel"
    @click="openFilePicker"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent="onDragOver"
    @dragleave.prevent="onDragLeave"
    @drop.prevent="onDrop"
  >
    <input
      ref="fileInputRef"
      type="file"
      class="ye-upload-dropzone__input"
      :accept="accept"
      :multiple="multiple"
      :disabled="disabled"
      tabindex="-1"
      aria-hidden="true"
      @change="onFileInputChange"
    />
    <slot />
  </button>
</template>

<script setup lang="ts">
import { ref } from "vue";

export interface YeUploadDropzoneProps {
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}

const props = withDefaults(defineProps<YeUploadDropzoneProps>(), {
  accept: undefined,
  multiple: false,
  disabled: false,
  ariaLabel: undefined,
});

const emit = defineEmits<{
  selectFile: [file: File];
  selectFiles: [files: File[]];
}>();

const fileInputRef = ref<HTMLInputElement | null>(null);
const isDragOver = ref(false);

function openFilePicker() {
  if (props.disabled) return;
  fileInputRef.value?.click();
}

function emitFiles(fileList: FileList | null | undefined) {
  if (!fileList || props.disabled) return;
  const files = Array.from(fileList);
  if (!files.length) return;
  const selected = props.multiple ? files : [files[0]];
  emit("selectFiles", selected);
  for (const file of selected) {
    emit("selectFile", file);
  }
}

function onFileInputChange(event: Event) {
  const input = event.target as HTMLInputElement;
  emitFiles(input.files);
  input.value = "";
}

function onDragEnter() {
  if (!props.disabled) isDragOver.value = true;
}

function onDragOver() {
  if (!props.disabled) isDragOver.value = true;
}

function onDragLeave(event: DragEvent) {
  if (
    event.currentTarget instanceof HTMLElement &&
    event.relatedTarget instanceof Node &&
    event.currentTarget.contains(event.relatedTarget)
  ) {
    return;
  }
  isDragOver.value = false;
}

function onDrop(event: DragEvent) {
  isDragOver.value = false;
  emitFiles(event.dataTransfer?.files);
}
</script>
