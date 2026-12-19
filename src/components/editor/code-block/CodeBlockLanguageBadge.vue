<template>
  <div
    v-show="visible"
    class="code-block-language-badge"
    :style="badgeStyle"
    contenteditable="false"
    @mousedown.stop
    @click.stop
  >
    <YeSelect
      :model-value="currentLanguage"
      size="sm"
      trigger-class="code-block-language-badge__select"
      :options="languageOptions"
      :aria-label="t('codeBlock.selectLanguage')"
      suppress-close-auto-focus
      @change="onLanguageChange"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

import YeSelect from "@/components/primitives/YeSelect.vue";
import { CODE_LANGUAGES, DEFAULT_CODE_BLOCK_LANGUAGE } from "@/configs/editorConstants";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";

import { findCodeBlockDepth, updateCodeBlockLanguage } from "./codeBlockUtils";

import type { Editor } from "@tiptap/core";

interface Props {
  editor?: Editor | null;
  container?: HTMLElement | null;
}

const props = defineProps<Props>();
const editor = useYanivEditor(() => props.editor);
const t = useEditorT();

const visible = ref(false);
const badgeStyle = ref<Record<string, string>>({ top: "0", left: "0" });

const languageOptions = CODE_LANGUAGES.map((lang) => ({
  value: lang,
  label: lang,
}));

const currentLanguage = computed(() => {
  const lang = editor.value?.getAttributes("codeBlock")?.language;
  return typeof lang === "string" && lang ? lang : DEFAULT_CODE_BLOCK_LANGUAGE;
});

function findActivePre(ed: Editor): HTMLElement | null {
  const depth = findCodeBlockDepth(ed);
  if (depth < 0) return null;

  const { $from } = ed.state.selection;
  const pos = $from.before(depth);
  const nodeDom = ed.view.nodeDOM(pos);
  if (nodeDom instanceof HTMLElement) {
    if (nodeDom.matches("pre")) return nodeDom;
    const pre = nodeDom.querySelector("pre");
    if (pre instanceof HTMLElement) return pre;
  }

  const domAtPos = ed.view.domAtPos($from.pos);
  let el: HTMLElement | null =
    domAtPos.node instanceof HTMLElement ? domAtPos.node : domAtPos.node.parentElement;

  while (el && !el.matches("pre")) {
    el = el.parentElement;
  }
  return el;
}

function updatePosition() {
  const e = editor.value;
  const container = props.container;
  if (!e?.view || !container) {
    visible.value = false;
    return;
  }

  const pre = findActivePre(e);
  if (!pre) {
    visible.value = false;
    return;
  }

  const preRect = pre.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();

  badgeStyle.value = {
    top: `${preRect.top - containerRect.top + container.scrollTop + 10}px`,
    left: `${preRect.left - containerRect.left + container.scrollLeft + 12}px`,
  };
  visible.value = true;
}

let pendingFrame: number | null = null;

function scheduleUpdate() {
  if (pendingFrame !== null) cancelAnimationFrame(pendingFrame);
  pendingFrame = requestAnimationFrame(() => {
    pendingFrame = null;
    updatePosition();
  });
}

function onLanguageChange(value: string) {
  if (!value) return;
  const e = editor.value;
  if (!e) return;
  updateCodeBlockLanguage(e, value);
  scheduleUpdate();
}

function bindEditorEvents(e: Editor | null) {
  if (!e) return;
  e.on("transaction", scheduleUpdate);
}

function unbindEditorEvents(e: Editor | null) {
  if (!e) return;
  e.off("transaction", scheduleUpdate);
}

let scrollEl: HTMLElement | null = null;

function onScroll() {
  scheduleUpdate();
}

watch(
  () => editor.value,
  (next, prev) => {
    unbindEditorEvents(prev ?? null);
    if (next) {
      bindEditorEvents(next);
      scheduleUpdate();
    }
  },
  { immediate: true },
);

watch(
  () => props.container,
  (container) => {
    if (scrollEl) {
      scrollEl.removeEventListener("scroll", onScroll, true);
      scrollEl = null;
    }
    if (container) {
      scrollEl = container;
      container.addEventListener("scroll", onScroll, true);
      scheduleUpdate();
    }
  },
  { immediate: true },
);

onMounted(() => {
  window.addEventListener("resize", onScroll);
  scheduleUpdate();
});

onBeforeUnmount(() => {
  if (pendingFrame !== null) cancelAnimationFrame(pendingFrame);
  unbindEditorEvents(editor.value ?? null);
  if (scrollEl) {
    scrollEl.removeEventListener("scroll", onScroll, true);
  }
  window.removeEventListener("resize", onScroll);
});
</script>
