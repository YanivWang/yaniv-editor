<template>
  <YeDialog
    v-model:open="visible"
    :title="t('editor.findReplaceTitle')"
    :close-label="t('editor.close')"
    :show-footer="false"
    :modal="false"
    :width="420"
    :wrap-class-name="modalWrapClass"
    @cancel="onClose"
  >
    <div class="find-replace-form">
      <div class="find-replace-form__fields">
        <YeInput
          ref="termInputRef"
          v-model="term"
          :placeholder="t('editor.findPlaceholder')"
          :aria-label="t('editor.findPlaceholder')"
          allow-clear
          @press-enter="handleFindNext"
        />
        <YeInput
          v-model="replaceWith"
          :placeholder="t('editor.replacePlaceholder')"
          :aria-label="t('editor.replacePlaceholder')"
          allow-clear
        />
        <YeCheckbox v-model="caseSens">{{ t("editor.findReplaceMatchCase") }}</YeCheckbox>
        <p
          v-if="statusNotice"
          role="status"
          style="margin: 0; font-size: 12px; color: var(--ye-text-secondary)"
        >
          {{ statusNotice }}
        </p>
      </div>
      <div class="find-replace-form__actions">
        <YeButton variant="primary" size="sm" @click="handleFindPrev">{{
          t("editor.findPrev")
        }}</YeButton>
        <YeButton variant="primary" size="sm" @click="handleFindNext">{{
          t("editor.findNext")
        }}</YeButton>
        <YeButton size="sm" @click="handleReplace">{{ t("editor.replaceOnce") }}</YeButton>
        <YeButton danger size="sm" @click="handleReplaceAll">{{ t("editor.replaceAll") }}</YeButton>
      </div>
    </div>
  </YeDialog>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import { useInjectEditorAppearance } from "@/appearance";
import YeButton from "@/components/primitives/YeButton.vue";
import YeCheckbox from "@/components/primitives/YeCheckbox.vue";
import YeDialog from "@/components/primitives/YeDialog.vue";
import YeInput from "@/components/primitives/YeInput.vue";
import { useFindReplaceHotkey } from "@/composables/useFindReplaceHotkey";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";

import { useFindReplacePanel } from "./useFindReplacePanel";

const t = useEditorT();
const appearanceCtx = useInjectEditorAppearance();
const modalWrapClass = computed(() => {
  const classes = ["yaniv-editor-modal"];
  if (appearanceCtx?.appearance.value === "notion") classes.push("yaniv-find-replace-modal");
  return classes.join(" ");
});

const editor = useYanivEditor();
const { visible, open, close } = useFindReplacePanel();
const termInputRef = ref<{ focus: () => void } | null>(null);

const term = ref("");
const replaceWith = ref("");
const caseSens = ref(false);
const regexRejected = ref(false);
const searchTruncated = ref(false);
const matchCount = ref(0);

const statusNotice = computed(() => {
  if (regexRejected.value) return t("editor.findReplaceRegexRejected");
  if (searchTruncated.value) return t("editor.findReplaceTruncated", { count: matchCount.value });
  return "";
});

function syncStatusFromStorage() {
  const e = editor.value;
  if (!e) return;
  const raw = e.storage as unknown as {
    searchReplace?: {
      results?: Array<{ from: number; to: number }>;
      regexRejected?: boolean;
      searchTruncated?: boolean;
    };
  };
  const s = raw.searchReplace;
  regexRejected.value = Boolean(s?.regexRejected);
  searchTruncated.value = Boolean(s?.searchTruncated);
  matchCount.value = s?.results?.length ?? 0;
}

function syncStorageToVue() {
  const e = editor.value;
  if (!e) return;
  const raw = e.storage as unknown as {
    searchReplace?: { searchTerm: string; replaceTerm: string; caseSensitive: boolean };
  };
  if (!raw.searchReplace) return;
  const s = raw.searchReplace;
  term.value = s.searchTerm;
  replaceWith.value = s.replaceTerm;
  caseSens.value = s.caseSensitive;
  syncStatusFromStorage();
}

watch(term, (v) => {
  const e = editor.value;
  if (!e?.commands?.setSearchReplaceTerm) return;
  e.commands.setSearchReplaceTerm(v);
  e.commands.resetSearchReplaceIndex();
  syncStatusFromStorage();
});

watch(replaceWith, (v) => {
  const e = editor.value;
  if (!e?.commands?.setSearchReplaceReplaceTerm) return;
  e.commands.setSearchReplaceReplaceTerm(v);
});

watch(caseSens, (v) => {
  const e = editor.value;
  if (!e?.commands?.setSearchReplaceCaseSensitive) return;
  e.commands.setSearchReplaceCaseSensitive(v);
  e.commands.resetSearchReplaceIndex();
  syncStatusFromStorage();
});

watch(visible, (opened) => {
  if (opened) {
    syncStorageToVue();
    void nextTick(() => termInputRef.value?.focus());
  } else {
    editor.value?.commands.focus();
  }
});

useFindReplaceHotkey({
  enabled: () => true,
  onOpen: () => {
    syncStorageToVue();
    open();
  },
});

function onClose() {
  const e = editor.value;
  if (e) e.commands.setSearchReplaceTerm("");
  close();
  editor.value?.commands.focus();
}

function revealHit() {
  editor.value?.commands.searchReplaceSelectCurrent();
}

function handleFindNext() {
  editor.value?.commands.searchReplaceFindNext();
}

function handleFindPrev() {
  editor.value?.commands.searchReplaceFindPrevious();
}

function handleReplace() {
  const e = editor.value;
  if (!e) return;
  e.commands.searchReplaceReplaceCurrent();
  revealHit();
  syncStatusFromStorage();
}

function handleReplaceAll() {
  editor.value?.commands.searchReplaceReplaceAll();
  revealHit();
  syncStatusFromStorage();
}
</script>

<style scoped lang="scss">
.find-replace-form__fields {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.find-replace-form__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
</style>
