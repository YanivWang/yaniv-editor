<template>
  <div :class="classes">
    <YeButton size="sm" @click="onZoomOut">-</YeButton>
    <span class="zoom-level">{{ zoomLevel }}%</span>
    <YeButton size="sm" @click="onZoomIn">+</YeButton>
    <YeButton size="sm" @click="onReset">{{ t("stats.resetZoom") }}</YeButton>
    <span class="page-info">{{ t("stats.total") }} {{ totalPages }} {{ t("stats.pages") }}</span>
    <span
      v-if="showCharCount && editor"
      class="char-count"
      :class="{
        'is-limit-reached':
          normalizedMaxLength !== undefined && characterCount >= normalizedMaxLength,
      }"
    >
      <template v-if="normalizedMaxLength !== undefined">
        {{ characterCount }} / {{ normalizedMaxLength }} {{ t("stats.characters") }}
      </template>
      <template v-else> {{ characterCount }} {{ t("stats.characters") }} </template>
      / {{ wordCount }} {{ t("stats.words") }}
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
import { normalizeMaxLengthLimit } from "@/extensions/maxLengthGuard";
import { countDocumentGraphemes, countDocumentWords } from "@/utils/graphemeCount";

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
    maxLength?: number;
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

const normalizedMaxLength = computed(() => normalizeMaxLengthLimit(props.maxLength));
const characterCount = ref(0);
const wordCount = ref(0);

const updateCounts = () => {
  if (!editor.value || editor.value.isDestroyed) {
    characterCount.value = 0;
    wordCount.value = 0;
    return;
  }

  try {
    // Full 与 Inline 共用同一 Intl.Segmenter 字素簇计数真源（闭环 H11）；字数同时支持 CJK 汉字与英文按词统计
    characterCount.value = countDocumentGraphemes(editor.value.state.doc);
    wordCount.value = countDocumentWords(editor.value.state.doc);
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
