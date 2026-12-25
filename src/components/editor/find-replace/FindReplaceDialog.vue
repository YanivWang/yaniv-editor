<template>
  <YeDialog
    v-model:open="visible"
    :title="t('editor.findReplaceTitle')"
    :close-label="t('editor.close')"
    :show-footer="false"
    :modal="false"
    :width="420"
    :wrap-class-name="modalWrapClass"
    :content-style="dialogContentStyle"
    @open-auto-focus="onOpenAutoFocus"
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
          @press-enter="handleTermEnter"
        >
          <template #suffix>
            <span v-if="matchCounterText" class="find-replace-form__count" aria-live="polite">
              {{ matchCounterText }}
            </span>
          </template>
        </YeInput>
        <YeInput
          v-model="replaceWith"
          :placeholder="t('editor.replacePlaceholder')"
          :aria-label="t('editor.replacePlaceholder')"
          allow-clear
          @press-enter="handleReplace"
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
import { computed, nextTick, ref, watch, type CSSProperties } from "vue";

import { useInjectEditorAppearance } from "@/appearance";
import YeButton from "@/components/primitives/YeButton.vue";
import YeCheckbox from "@/components/primitives/YeCheckbox.vue";
import YeDialog from "@/components/primitives/YeDialog.vue";
import YeInput from "@/components/primitives/YeInput.vue";
import { useFindReplaceHotkey } from "@/composables/useFindReplaceHotkey";
import { useEditorRootOptional, useOverlayPortal, useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import {
  FLOATING_MENU_VIEWPORT_MARGIN,
  getEffectiveViewportBounds,
  viewportToFixedStylePosition,
} from "@/utils/floatingMenuPosition";
import { resolveEditorClipContainer, subscribeEditorScroll } from "@/utils/overlayScrollFollow";

import { useFindReplacePanel } from "./useFindReplacePanel";

const t = useEditorT();
const appearanceCtx = useInjectEditorAppearance();
const modalWrapClass = computed(() => {
  const classes = ["yaniv-editor-modal"];
  if (appearanceCtx?.appearance.value === "notion") classes.push("yaniv-find-replace-modal");
  return classes.join(" ");
});

const editor = useYanivEditor();
const editorRoot = useEditorRootOptional();
const overlayPortal = useOverlayPortal();
const { visible, open, close } = useFindReplacePanel();
const termInputRef = ref<{ focus: () => void } | null>(null);
const dialogContentStyle = ref<CSSProperties | undefined>(undefined);

const DIALOG_WIDTH = 420;
const DIALOG_TOP_INSET = 12;
const DIALOG_RIGHT_INSET = 16;

function updateDialogPosition() {
  const root = editorRoot?.value ?? null;
  const anchorEl = resolveEditorClipContainer(root) ?? root;
  if (!anchorEl) {
    dialogContentStyle.value = undefined;
    return;
  }
  const rect = anchorEl.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    dialogContentStyle.value = undefined;
    return;
  }
  const vp = getEffectiveViewportBounds();
  const margin = FLOATING_MENU_VIEWPORT_MARGIN;
  const effectiveWidth = Math.min(DIALOG_WIDTH, Math.max(240, vp.width - margin * 2));
  const preferredLeft = rect.right - effectiveWidth - DIALOG_RIGHT_INSET;
  const minLeft = Math.max(vp.left + margin, rect.left + margin);
  const maxLeft = Math.max(minLeft, vp.left + vp.width - effectiveWidth - margin);
  const viewportLeft = Math.min(maxLeft, Math.max(minLeft, preferredLeft));
  const viewportTop = Math.max(vp.top + margin, rect.top + DIALOG_TOP_INSET);
  const fixed = viewportToFixedStylePosition(overlayPortal.value, viewportLeft, viewportTop);
  dialogContentStyle.value = {
    top: `${Math.round(fixed.y)}px`,
    left: `${Math.round(fixed.x)}px`,
    right: "auto",
  };
}

const term = ref("");
const replaceWith = ref("");
const caseSens = ref(false);
const regexRejected = ref(false);
const searchTruncated = ref(false);
const matchCount = ref(0);
const resultIndex = ref(0);

const matchCounterText = computed(() => {
  if (!term.value.trim()) return "";
  return matchCount.value > 0
    ? `${Math.min(resultIndex.value + 1, matchCount.value)} / ${matchCount.value}`
    : "0 / 0";
});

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
      resultIndex?: number;
      regexRejected?: boolean;
      searchTruncated?: boolean;
    };
  };
  const s = raw.searchReplace;
  regexRejected.value = Boolean(s?.regexRejected);
  searchTruncated.value = Boolean(s?.searchTruncated);
  matchCount.value = s?.results?.length ?? 0;
  resultIndex.value = s?.resultIndex ?? 0;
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

watch(visible, (opened, _prev, onCleanup) => {
  if (opened) {
    syncStorageToVue();
    updateDialogPosition();
    const e = editor.value;
    if (e) e.on("transaction", syncStatusFromStorage);
    const stop = subscribeEditorScroll(() => editorRoot?.value ?? null, updateDialogPosition);
    onCleanup(() => {
      stop();
      e?.off("transaction", syncStatusFromStorage);
    });
    void nextTick(() => {
      updateDialogPosition();
    });
  } else {
    dialogContentStyle.value = undefined;
    editor.value?.commands.focus();
  }
});

function onOpenAutoFocus(event: Event) {
  if (!termInputRef.value) return;
  event.preventDefault();
  termInputRef.value.focus();
}

useFindReplaceHotkey({
  enabled: () => true,
  onOpen: () => {
    syncStorageToVue();
    const wasVisible = visible.value;
    open();
    if (wasVisible) {
      termInputRef.value?.focus();
    }
  },
});

function onClose() {
  const e = editor.value;
  if (e) {
    e.commands.setSearchReplaceTerm("");
    e.commands.setSearchReplaceReplaceTerm("");
  }
  term.value = "";
  replaceWith.value = "";
  close();
  editor.value?.commands.focus();
}

function revealHit() {
  editor.value?.commands.searchReplaceSelectCurrent();
}

function handleTermEnter(event: KeyboardEvent) {
  if (event.shiftKey) {
    handleFindPrev();
  } else {
    handleFindNext();
  }
}

function handleFindNext() {
  editor.value?.commands.searchReplaceFindNext();
  syncStatusFromStorage();
}

function handleFindPrev() {
  editor.value?.commands.searchReplaceFindPrevious();
  syncStatusFromStorage();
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

.find-replace-form__count {
  flex-shrink: 0;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--ye-text-secondary);
  white-space: nowrap;
}

.find-replace-form__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
</style>
