<template>
  <div :class="classes">
    <YeButton size="sm" @click="onZoomOut">-</YeButton>
    <span class="zoom-level">{{ zoomLevel }}%</span>
    <YeButton size="sm" @click="onZoomIn">+</YeButton>
    <YeButton size="sm" @click="onReset">{{ t("stats.resetZoom") }}</YeButton>
    <span class="page-info">{{ t("stats.total") }} {{ totalPages }} {{ t("stats.pages") }}</span>
    <span v-if="showCharCount && editor" class="char-count">
      {{ characterCount }} {{ t("stats.characters") }} / {{ wordCount }} {{ t("stats.words") }}
    </span>
    <span
      v-if="showShortcutHints"
      class="shortcut-hints"
      :title="t('editor.statusBarShortcutHintsTitle')"
    >
      {{ t("editor.statusBarShortcutHints") }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";

import YeButton from "@/components/primitives/YeButton.vue";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";

import type { Editor } from "@tiptap/core";

const t = useEditorT();

const props = withDefaults(
  defineProps<{
    zoomLevel: number;
    totalPages: number;
    editor?: Editor | null;
    showCharCount?: boolean;
    min?: number;
    max?: number;
    step?: number;
    placement?: "bottom" | "belowToolbar";
    showShortcutHints?: boolean;
  }>(),
  {
    min: 50,
    max: 200,
    step: 10,
    placement: "bottom",
    showCharCount: true,
    showShortcutHints: false,
  },
);

const editor = useYanivEditor(() => props.editor);

const emit = defineEmits<{
  (e: "update:zoomLevel", value: number): void;
  (e: "change", value: number): void;
  (e: "reset", value: number): void;
}>();

const onZoomIn = () => {
  if (props.zoomLevel < props.max) {
    const v = Math.min(props.zoomLevel + props.step, props.max);
    emit("update:zoomLevel", v);
    emit("change", v);
  }
};

const onZoomOut = () => {
  if (props.zoomLevel > props.min) {
    const v = Math.max(props.zoomLevel - props.step, props.min);
    emit("update:zoomLevel", v);
    emit("change", v);
  }
};

const onReset = () => {
  const v = 100;
  emit("update:zoomLevel", v);
  emit("change", v);
  emit("reset", v);
};

const classes = computed(() =>
  ["zoom-controls", props.placement === "bottom" ? "zoom-controls--bottom" : null]
    .filter(Boolean)
    .join(" "),
);

const characterCount = ref(0);
const wordCount = ref(0);

const updateCounts = () => {
  if (!editor.value) {
    characterCount.value = 0;
    wordCount.value = 0;
    return;
  }

  try {
    const storage = editor.value.storage.characterCount;
    if (storage) {
      characterCount.value = storage.characters?.() ?? 0;
      wordCount.value = storage.words?.() ?? 0;
    } else {
      characterCount.value = 0;
      wordCount.value = 0;
    }
  } catch (error) {
    console.warn("Failed to get character count:", error);
    characterCount.value = 0;
    wordCount.value = 0;
  }
};

function attachEditorListeners(ed: Editor) {
  updateCounts();
  ed.on("update", updateCounts);
}

function detachEditorListeners(ed: Editor) {
  ed.off("update", updateCounts);
}

watch(
  editor,
  (ed, _oldEditor, onCleanup) => {
    if (!ed) {
      updateCounts();
      return;
    }

    attachEditorListeners(ed);
    onCleanup(() => detachEditorListeners(ed));
  },
  { immediate: true },
);
</script>
