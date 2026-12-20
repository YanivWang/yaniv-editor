<template>
  <ToolbarGroup>
    <YePopover
      ref="popoverRef"
      v-model:open="open"
      placement="bottomLeft"
      :tooltip="t('editor.insertEmoji')"
      :trigger-el="triggerBtnRef"
      content-class="ye-emoji-popover"
      @open-auto-focus="onOpenAutoFocus"
    >
      <button
        ref="triggerBtnRef"
        type="button"
        class="ye-toolbar-button ye-toolbar-button--medium"
        :class="{ 'is-active': open }"
        :aria-label="t('editor.insertEmoji')"
        :aria-expanded="open"
        :disabled="!editor || !editor.isEditable"
        @mousedown.prevent
      >
        <span class="ye-toolbar-button__content">
          <EmojiSmileIcon />
        </span>
      </button>

      <template #content>
        <div class="ye-emoji-panel" :aria-label="t('editor.insertEmoji')">
          <div class="ye-emoji-tabs" role="tablist" :aria-label="t('editor.emoji')">
            <button
              v-for="(cat, idx) in EMOJI_CATEGORIES"
              :key="cat.id"
              :ref="(el) => setTabRef(el, idx)"
              type="button"
              role="tab"
              class="ye-emoji-tab"
              :class="{ 'is-active': cat.id === activeCategoryId }"
              :aria-selected="cat.id === activeCategoryId"
              :aria-label="t(cat.titleKey)"
              :title="t(cat.titleKey)"
              :tabindex="cat.id === activeCategoryId ? 0 : -1"
              @mousedown.prevent
              @keydown="onTabKeyDown"
              @click="selectCategory(cat.id)"
            >
              <span aria-hidden="true">{{ cat.icon }}</span>
            </button>
          </div>

          <div class="ye-emoji-category-title">{{ t(activeCategory.titleKey) }}</div>

          <div class="ye-emoji-grid" role="grid" :aria-label="t(activeCategory.titleKey)">
            <div
              v-for="(row, rowIdx) in activeRows"
              :key="rowIdx"
              class="ye-emoji-grid__row"
              role="row"
            >
              <button
                v-for="(entry, colIdx) in row"
                :key="entry.emoji"
                :ref="(el) => setCellRef(el, rowIdx * EMOJI_GRID_COLS + colIdx)"
                type="button"
                role="gridcell"
                class="ye-emoji-cell"
                :aria-label="resolveEmojiLabel(entry)"
                :title="resolveEmojiLabel(entry)"
                :tabindex="rowIdx * EMOJI_GRID_COLS + colIdx === focusedIndex ? 0 : -1"
                @mousedown.prevent
                @focus="focusedIndex = rowIdx * EMOJI_GRID_COLS + colIdx"
                @keydown="onGridKeyDown"
                @click="insertEmoji(entry.emoji)"
              >
                <span aria-hidden="true">{{ entry.emoji }}</span>
              </button>
            </div>
          </div>
        </div>
      </template>
    </YePopover>
  </ToolbarGroup>
</template>

<script setup lang="ts">
/**
 * EmojiPickerButton — 无障碍零依赖 Emoji 选择器（闭环 L2）。
 *
 * 核心能力：
 * 1. 二维键盘网格漫游（ArrowUp / ArrowDown / ArrowLeft / ArrowRight / Home / End），遵循 WAI-ARIA `role="grid"`；
 * 2. 分类 Tab 支持左右方向键漫游与中英双语本地化 `aria-label`；
 * 3. 多码点 ZWJ 组合表情经单次 ProseMirror `tr.insertText` 原子插入，单次 `Mod-z` 即可整颗无损撤销。
 */
import { closeHistory } from "@tiptap/pm/history";
import { computed, nextTick, ref, type ComponentPublicInstance } from "vue";

import { ToolbarGroup } from "@/components/base";
import type { YeOverlayExpose } from "@/components/primitives/exposeTypes";
import YePopover from "@/components/primitives/YePopover.vue";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorLocaleOptional, useEditorT } from "@/core/infra/useEditorLocale";
import { createSvgIcon } from "@/shared/icons/createSvgIcon";

import {
  EMOJI_CATEGORIES,
  EMOJI_GRID_COLS,
  type EmojiCategory,
  type EmojiCategoryId,
  type EmojiEntry,
} from "./emojiData";

import type { Editor } from "@tiptap/vue-3";

const EmojiSmileIcon = /*#__PURE__*/ createSvgIcon("EmojiSmileIcon", [
  ["circle", { cx: 12, cy: 12, r: 10 }],
  ["path", { d: "M8 14s1.5 2 4 2 4-2 4-2" }],
  ["line", { x1: 9, y1: 9, x2: 9.01, y2: 9 }],
  ["line", { x1: 15, y1: 9, x2: 15.01, y2: 9 }],
]);

interface Props {
  editor?: Editor | null;
}

const props = defineProps<Props>();
const t = useEditorT();
const localeCtx = useEditorLocaleOptional();
const editor = useYanivEditor(() => props.editor);

const popoverRef = ref<YeOverlayExpose | null>(null);
const triggerBtnRef = ref<HTMLButtonElement | null>(null);
const open = ref(false);
const activeCategoryId = ref<EmojiCategoryId>("smileys");
const focusedIndex = ref(0);

const tabRefs: Array<HTMLButtonElement | null> = [];
const cellRefs: Array<HTMLButtonElement | null> = [];

function setTabRef(el: Element | ComponentPublicInstance | null, idx: number): void {
  tabRefs[idx] = el instanceof HTMLButtonElement ? el : null;
}

function setCellRef(el: Element | ComponentPublicInstance | null, idx: number): void {
  cellRefs[idx] = el instanceof HTMLButtonElement ? el : null;
}

const activeCategory = computed<EmojiCategory>(
  () => EMOJI_CATEGORIES.find((c) => c.id === activeCategoryId.value) ?? EMOJI_CATEGORIES[0],
);

const activeRows = computed<EmojiEntry[][]>(() => {
  const items = activeCategory.value.items;
  const rows: EmojiEntry[][] = [];
  for (let i = 0; i < items.length; i += EMOJI_GRID_COLS) {
    rows.push(items.slice(i, i + EMOJI_GRID_COLS));
  }
  return rows;
});

function resolveEmojiLabel(entry: EmojiEntry): string {
  const code = localeCtx?.locale.value ?? "zh-CN";
  const isEn = code.startsWith("en");
  return isEn ? `${entry.en} (${entry.emoji})` : `${entry.zh} (${entry.emoji})`;
}

function selectCategory(id: EmojiCategoryId): void {
  activeCategoryId.value = id;
  focusedIndex.value = 0;
  cellRefs.length = 0;
}

function focusCellAt(index: number): void {
  const total = activeCategory.value.items.length;
  if (total === 0) return;
  const clamped = Math.max(0, Math.min(index, total - 1));
  focusedIndex.value = clamped;
  void nextTick(() => {
    cellRefs[clamped]?.focus();
  });
}

function onTabKeyDown(event: KeyboardEvent): void {
  const currentIdx = EMOJI_CATEGORIES.findIndex((c) => c.id === activeCategoryId.value);
  if (currentIdx < 0) return;

  if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const nextIdx = (currentIdx + delta + EMOJI_CATEGORIES.length) % EMOJI_CATEGORIES.length;
    selectCategory(EMOJI_CATEGORIES[nextIdx].id);
    void nextTick(() => {
      tabRefs[nextIdx]?.focus();
    });
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    focusCellAt(0);
  }
}

function onGridKeyDown(event: KeyboardEvent): void {
  const total = activeCategory.value.items.length;
  if (total === 0) return;

  switch (event.key) {
    case "ArrowRight":
      event.preventDefault();
      focusCellAt(Math.min(focusedIndex.value + 1, total - 1));
      break;
    case "ArrowLeft":
      event.preventDefault();
      focusCellAt(Math.max(focusedIndex.value - 1, 0));
      break;
    case "ArrowDown":
      event.preventDefault();
      focusCellAt(Math.min(focusedIndex.value + EMOJI_GRID_COLS, total - 1));
      break;
    case "ArrowUp":
      event.preventDefault();
      if (focusedIndex.value < EMOJI_GRID_COLS) {
        const catIdx = EMOJI_CATEGORIES.findIndex((c) => c.id === activeCategoryId.value);
        if (catIdx >= 0) tabRefs[catIdx]?.focus();
      } else {
        focusCellAt(Math.max(focusedIndex.value - EMOJI_GRID_COLS, 0));
      }
      break;
    case "Home":
      event.preventDefault();
      focusCellAt(0);
      break;
    case "End":
      event.preventDefault();
      focusCellAt(total - 1);
      break;
    default:
      break;
  }
}

function insertEmoji(emoji: string): void {
  const runInsert = () => {
    const e = editor.value;
    if (!e || e.isDestroyed || !e.isEditable) return;
    // 前置派发空 closeHistory 封口上一段 500ms 打字窗口，再单次原子插入多码点 ZWJ 表情并后置封口，
    // 确保无论用户手速多快，单次 Mod-z 都严格只撤销刚插入的这一颗表情
    e.view.dispatch(closeHistory(e.state.tr));
    e.chain()
      .focus()
      .command(({ tr, dispatch }) => {
        if (dispatch) {
          const { from, to } = tr.selection;
          tr.insertText(emoji, from, to);
          closeHistory(tr);
        }
        return true;
      })
      .run();
  };

  if (popoverRef.value) {
    popoverRef.value.runCommandAndClose(runInsert);
  } else {
    runInsert();
    open.value = false;
  }
}

function onOpenAutoFocus(event: Event): void {
  // 接管 FocusScope 首焦，确定性聚焦首个表情单元格（消除与首个分类 Tab 之间的抢焦竞态）
  event.preventDefault();
  focusedIndex.value = 0;
  if (cellRefs[0]) {
    cellRefs[0].focus({ preventScroll: true });
  } else {
    void nextTick(() => {
      cellRefs[0]?.focus({ preventScroll: true });
    });
  }
}
</script>

<style scoped>
.ye-emoji-panel {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 268px;
  padding: 4px;
}

.ye-emoji-tabs {
  display: flex;
  gap: 4px;
  padding-bottom: 6px;
  border-bottom: var(--ye-border-width) solid var(--ye-border);
}

.ye-emoji-tab {
  display: inline-flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0;
  font-size: 15px;
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: var(--ye-radius-sm);
}

.ye-emoji-tab:hover {
  background: var(--ye-bg-hover);
}

.ye-emoji-tab.is-active {
  background: var(--ye-primary-light);
}

.ye-emoji-tab:focus-visible,
.ye-emoji-cell:focus-visible {
  outline: 2px solid var(--ye-primary);
  outline-offset: -2px;
}

.ye-emoji-category-title {
  padding: 0 2px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ye-text-secondary);
}

.ye-emoji-grid {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ye-emoji-grid__row {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 2px;
}

.ye-emoji-cell {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: var(--ye-radius-sm);
}

.ye-emoji-cell:hover {
  background: var(--ye-bg-hover);
}
</style>
