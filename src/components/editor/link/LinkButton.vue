<template>
  <ToolbarGroup>
    <ToolbarButton
      :icon="LinkOutlined"
      :title="t('editor.link')"
      :active="isActive('link')"
      @click="handleClick"
    />
  </ToolbarGroup>

  <!-- 链接输入模态框 -->
  <YeDialog
    ref="dialogRef"
    v-model:open="linkModalOpen"
    :title="t('editor.insertLink')"
    :close-label="t('editor.close')"
    :width="400"
    wrap-class-name="yaniv-editor-modal"
    @open-auto-focus="onLinkModalOpenAutoFocus"
    @ok="applyLink"
  >
    <YeInput
      ref="inputRef"
      v-model="linkUrl"
      :placeholder="t('editor.linkPlaceholder')"
      :aria-label="t('editor.insertLink')"
      @press-enter="applyLink"
    />
  </YeDialog>
</template>

<script setup lang="ts">
import { ref } from "vue";

import { ToolbarButton, ToolbarGroup } from "@/components/base";
import type { YeInputExpose, YeOverlayExpose } from "@/components/primitives/exposeTypes";
import YeDialog from "@/components/primitives/YeDialog.vue";
import YeInput from "@/components/primitives/YeInput.vue";
import { useOverlayFeedback } from "@/composables/useOverlayFeedback";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { LinkOutlined } from "@/shared/icons/LinkOutlined";
import { createCommandRunner } from "@/utils/editorCommands";
import { createStateCheckers } from "@/utils/editorState";
import { normalizeSafeUrl } from "@/utils/safeUrl";

import { applyLinkToEditor } from "./linkActions";

import type { Editor } from "@tiptap/vue-3";

const t = useEditorT();
const feedback = useOverlayFeedback();

interface Props {
  editor?: Editor | null;
}

const props = defineProps<Props>();
const editor = useYanivEditor(() => props.editor);

const linkModalOpen = ref(false);
const linkUrl = ref("");
const dialogRef = ref<YeOverlayExpose | null>(null);
const inputRef = ref<YeInputExpose | null>(null);

const runCommand = createCommandRunner(editor);
const { isActive } = createStateCheckers(editor);

function onLinkModalOpenAutoFocus(event: Event) {
  if (!inputRef.value) return;
  event.preventDefault();
  inputRef.value.focus();
}

function handleClick() {
  const e = editor.value;
  if (!e) return;

  if (e.isActive("link")) {
    linkUrl.value = e.getAttributes("link")?.href ?? "";
  } else {
    linkUrl.value = "";
  }

  linkModalOpen.value = true;
}

function applyLink() {
  const rawUrl = linkUrl.value.trim();
  const e = editor.value;
  if (!e) return;

  if (!rawUrl) {
    if (dialogRef.value) {
      dialogRef.value.runCommandAndClose(() => {
        runCommand((chain) => chain.extendMarkRange("link").unsetLink())();
        linkUrl.value = "";
      });
    } else {
      runCommand((chain) => chain.extendMarkRange("link").unsetLink())();
      linkModalOpen.value = false;
      linkUrl.value = "";
    }
    return;
  }

  const safeUrl = normalizeSafeUrl(rawUrl);
  if (!safeUrl) {
    feedback.toast(t("editor.enterValidLink"), "warning");
    return;
  }

  if (dialogRef.value) {
    dialogRef.value.runCommandAndClose(() => {
      applyLinkToEditor(e, safeUrl);
      linkUrl.value = "";
    });
  } else {
    applyLinkToEditor(e, safeUrl);
    linkModalOpen.value = false;
    linkUrl.value = "";
  }
}
</script>
