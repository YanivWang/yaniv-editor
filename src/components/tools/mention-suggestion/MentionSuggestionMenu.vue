<template>
  <teleport v-if="overlayPortal && overlayPortal.isConnected" :to="overlayPortal">
    <div
      v-if="isVisible"
      :id="popupId"
      ref="menuEl"
      class="mention-suggestion-menu"
      data-yaniv-mention-menu="true"
      role="listbox"
      :aria-label="t('slashCommand.mentionMenuLabel')"
      :class="appearanceClass"
      :data-color-mode="resolvedColorMode"
      :style="menuStyle"
      @mousedown.prevent
    >
      <button
        v-for="(item, index) in suggestions"
        :id="optionId(index)"
        :key="item.id"
        type="button"
        role="option"
        class="mention-suggestion-menu__item"
        :class="{ 'is-active': index === clampedSelectedIndex }"
        :aria-selected="index === clampedSelectedIndex"
        @click="selectItem(item)"
        @focus="setActiveIndex(index)"
        @mouseenter="setActiveIndex(index)"
      >
        <span class="mention-suggestion-menu__type">{{ item.type === "user" ? "@" : "#" }}</span>
        <span class="mention-suggestion-menu__label">{{ item.label }}</span>
      </button>
      <div v-if="suggestions.length === 0" class="mention-suggestion-menu__empty">
        {{ t("slashCommand.mentionNoResults") }}
      </div>
    </div>
  </teleport>
</template>

<script setup lang="ts">
/**
 * MentionSuggestionMenu — 实例级 `@` 提及候选浮层（闭环 H9）。
 *
 * 键盘事件（ArrowUp / ArrowDown / Enter / Escape）已 100% 收敛至所属编辑器实例的
 * `MentionExtension` ProseMirror `handleKeyDown` 插件中（物理隔离多编辑器实例并过滤 IME 合成态），
 * 本组件绝不向 `window` 绑定全局 `keydown` 监听器。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";

import { getAppearanceClassName, useInjectEditorAppearance } from "@/appearance";
import { useVirtualFocusPopup } from "@/composables/useVirtualFocusPopup";
import { useEditorRootOptional, useOverlayPortal, useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import {
  getMentionSuggestions,
  mentionPluginKey,
  resolveMentionItems,
  type MentionItem,
  type MentionPluginMeta,
} from "@/extensions/mention";
import { isRectOutsideEditorClip, resolveFloatingMenuPosition } from "@/utils/floatingMenuPosition";
import { subscribeEditorScroll } from "@/utils/overlayScrollFollow";

const t = useEditorT();
const editor = useYanivEditor();
const editorRoot = useEditorRootOptional();
const overlayPortal = useOverlayPortal();

const appearanceCtx = useInjectEditorAppearance();
const appearanceClass = computed(() =>
  getAppearanceClassName(appearanceCtx?.appearance.value ?? "default"),
);
const resolvedColorMode = computed(() => appearanceCtx?.resolvedMode.value ?? "light");

const menuEl = ref<HTMLElement | null>(null);
const isVisible = ref(false);
const query = ref("");
const rawSelectedIndex = ref(0);
const position = ref({ x: 0, y: 0 });

const suggestions = computed(() =>
  getMentionSuggestions(query.value, resolveMentionItems(editor.value)),
);

const clampedSelectedIndex = computed(() => {
  const len = suggestions.value.length;
  if (len === 0) return 0;
  return Math.min(Math.max(0, rawSelectedIndex.value), len - 1);
});

/** 虚拟焦点：焦点留在正文，用 aria-activedescendant 指向当前候选项（不变量 #18） */
const popupId = `yaniv-mention-menu-${useId()}`;
const optionId = (index: number) => `${popupId}-option-${index}`;
const activeOptionId = computed(() =>
  isVisible.value && suggestions.value.length ? optionId(clampedSelectedIndex.value) : null,
);

useVirtualFocusPopup({ editor, visible: isVisible, popupId, activeOptionId });

const menuStyle = computed(() => ({
  left: `${position.value.x}px`,
  top: `${position.value.y}px`,
}));

function deactivateInPlugin(): void {
  const e = editor.value;
  if (!e || e.isDestroyed) {
    isVisible.value = false;
    return;
  }
  const state = mentionPluginKey.getState(e.state);
  if (state?.active) {
    e.view.dispatch(
      e.state.tr.setMeta(mentionPluginKey, { deactivate: true } satisfies MentionPluginMeta),
    );
  } else {
    isVisible.value = false;
  }
}

function setActiveIndex(index: number): void {
  rawSelectedIndex.value = index;
  const e = editor.value;
  if (!e || e.isDestroyed) return;
  const state = mentionPluginKey.getState(e.state);
  if (state?.active && state.selectedIndex !== index) {
    e.view.dispatch(
      e.state.tr.setMeta(mentionPluginKey, { setIndex: index } satisfies MentionPluginMeta),
    );
  }
}

function updateMenuCoords(hideIfOutside = false): void {
  const e = editor.value;
  if (!e || e.isDestroyed || !isVisible.value) return;

  let coords: { left: number; right: number; top: number; bottom: number };
  try {
    if (!e.view?.dom?.isConnected) return;
    const { from } = e.state.selection;
    const clampedPos = Math.max(0, Math.min(from, e.state.doc.content.size));
    coords = e.view.coordsAtPos(clampedPos);
  } catch {
    if (hideIfOutside) deactivateInPlugin();
    return;
  }

  const root = editorRoot?.value ?? null;
  if (hideIfOutside && isRectOutsideEditorClip(coords, root)) {
    deactivateInPlugin();
    return;
  }
  const rawX = coords.left;
  const rawY = coords.bottom + 8;

  const el = menuEl.value;
  if (el) {
    const rect = el.getBoundingClientRect();
    position.value = resolveFloatingMenuPosition({
      x: rawX,
      y: rawY,
      menuWidth: rect.width || 220,
      menuHeight: rect.height || 180,
      floatingEl: el,
      clipRoot: root,
    });
  } else {
    position.value = resolveFloatingMenuPosition({
      x: rawX,
      y: rawY,
      menuWidth: 220,
      menuHeight: 180,
      floatingEl: overlayPortal.value,
      clipRoot: root,
    });
    void nextTick(() => {
      if (!menuEl.value || !isVisible.value) return;
      updateMenuCoords(hideIfOutside);
    });
  }
}

function syncFromEditor(): void {
  const e = editor.value;
  if (!e || e.isDestroyed || !e.state.schema.nodes.mention) {
    isVisible.value = false;
    return;
  }

  const state = mentionPluginKey.getState(e.state);
  if (!e.isEditable) {
    if (state?.active) {
      deactivateInPlugin();
    }
    isVisible.value = false;
    return;
  }

  if (!state?.active) {
    isVisible.value = false;
    return;
  }

  query.value = state.query;
  rawSelectedIndex.value = state.selectedIndex;
  isVisible.value = true;
  updateMenuCoords();
}

function selectItem(item: MentionItem): void {
  const e = editor.value;
  if (!e || e.isDestroyed || !e.isEditable) return;
  e.chain().focus().insertMention(item).run();
  isVisible.value = false;
}

function onDocumentPointerDown(event: PointerEvent): void {
  if (!isVisible.value) return;
  const target = event.target as Node | null;
  if (!target) return;
  if (menuEl.value?.contains(target)) return;
  const e = editor.value;
  if (e && !e.isDestroyed && e.view.dom.contains(target)) return;
  // 点击在当前编辑器与候选浮层外部（如工具栏按钮或页面空白处）时统一在状态机内 deactivate
  deactivateInPlugin();
}

watch(
  isVisible,
  (visible, _prev, onCleanup) => {
    if (!visible) return;
    const stop = subscribeEditorScroll(
      () => editorRoot?.value ?? null,
      () => updateMenuCoords(true),
    );
    onCleanup(stop);
  },
  { flush: "post" },
);

watch(
  editor,
  (e, _prev, onCleanup) => {
    if (!e) {
      isVisible.value = false;
      return;
    }
    let lastKnownEditable = e.isEditable;
    const handleTransaction = () => {
      lastKnownEditable = e.isEditable;
      syncFromEditor();
    };
    // `setEditable(false)` 不产生事务、只 emit `update`：仅在 `isEditable` 实际翻转时同步，杜绝每次按键双倍 `coordsAtPos` 回流（不变量 #37）
    const handleEditableUpdate = () => {
      if (e.isEditable === lastKnownEditable) return;
      lastKnownEditable = e.isEditable;
      syncFromEditor();
    };
    e.on("transaction", handleTransaction);
    e.on("update", handleEditableUpdate);
    onCleanup(() => {
      e.off("transaction", handleTransaction);
      e.off("update", handleEditableUpdate);
    });
    syncFromEditor();
  },
  { immediate: true },
);

onMounted(() => {
  document.addEventListener("pointerdown", onDocumentPointerDown, true);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocumentPointerDown, true);
});
</script>
