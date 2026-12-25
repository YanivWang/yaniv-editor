<template>
  <teleport v-if="overlayPortal" :to="overlayPortal">
    <div
      v-if="isVisible"
      ref="menuRef"
      class="block-picker-menu"
      :class="appearanceClass"
      :data-color-mode="resolvedColorMode"
      :style="menuStyle"
      @mousedown.prevent
    >
      <div
        v-if="filteredGroups.length > 0"
        :id="popupId"
        class="block-picker-list"
        role="listbox"
        :aria-label="t('slashCommand.menuLabel')"
      >
        <template v-for="group in filteredGroups" :key="group.id">
          <div class="block-picker-group-title" role="presentation">{{ group.title }}</div>
          <button
            v-for="(item, itemIdx) in group.items"
            :id="optionId(isFlatIndex(group, itemIdx))"
            :key="item.id"
            type="button"
            role="option"
            class="block-picker-item"
            :class="{ active: isFlatIndex(group, itemIdx) === selectedIndex }"
            :aria-selected="isFlatIndex(group, itemIdx) === selectedIndex"
            @click="selectItem(item)"
            @focus="selectedIndex = isFlatIndex(group, itemIdx)"
            @mouseenter="selectedIndex = isFlatIndex(group, itemIdx)"
          >
            <span class="block-picker-item-icon">
              <component :is="item.icon" />
            </span>
            <span class="block-picker-item-content">
              <span class="block-picker-item-title">{{ item.title }}</span>
              <span class="block-picker-item-desc">{{ item.description }}</span>
            </span>
          </button>
        </template>
      </div>

      <div v-else class="block-picker-empty">
        {{ t("slashCommand.noResults") }}
      </div>
    </div>

    <!-- 纯遮罩层：仅承载点击关闭，无语义内容；键盘用户用 Esc 关闭（见 onKeydown） -->
    <div
      v-if="isVisible"
      class="block-picker-backdrop"
      role="presentation"
      aria-hidden="true"
      @mousedown="hide"
    />
  </teleport>
</template>

<script setup lang="ts">
/**
 * BlockPickerMenu - Notion 风格统一块选择菜单
 * @description 供斜杠命令（transform）与拖拽柄 + 号（insert）共用
 */
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  onUnmounted,
  ref,
  useId,
  watch,
} from "vue";

import { getAppearanceClassName, useInjectEditorAppearance } from "@/appearance";
import { slashCommandKey, type SlashCommandState } from "@/components/tools/slash-command";
import { useVirtualFocusPopup } from "@/composables/useVirtualFocusPopup";
import {
  useEditorRootOptional,
  useOverlayPortal,
  useSessionBlobRegistryOptional,
  useYanivEditor,
} from "@/core/editorContext";
import type { MediaUploadHandler } from "@/core/editorTypes";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { showOverlayNotice } from "@/core/overlayFeedback";
import { blockMenuHostKey } from "@/core/shell/useBlockMenuHost";
import {
  getBlockMenuAnchorPosition,
  isRectOutsideEditorClip,
  resolveFloatingMenuPosition,
  viewportToFixedStylePosition,
} from "@/utils/floatingMenuPosition";
import { subscribeEditorScroll } from "@/utils/overlayScrollFollow";

import {
  applyBlockInsert,
  applyBlockTransform,
  insertBlockEmbedAt,
  insertBlockMediaAt,
  isMediaBlockId,
  pickAndInsertBlockImage,
  pickMediaUrl,
  promptEmbedUrl,
} from "./blockMenuActions";
import { getBlockMenuGroups } from "./blockMenuRegistry";

import type { BlockMenuFeatureGates } from "./blockMenuRegistry";
import type {
  BlockInsertContext,
  BlockMenuItemDef,
  BlockMenuGroupDef,
  BlockPickerMode,
} from "./types";
import type { Editor } from "@tiptap/core";

const t = useEditorT();

const appearanceCtx = useInjectEditorAppearance();
const appearanceClass = computed(() =>
  getAppearanceClassName(appearanceCtx?.appearance.value ?? "default"),
);
const resolvedColorMode = computed(() => appearanceCtx?.resolvedMode.value ?? "light");

const props = defineProps<{
  editor?: Editor | null;
  features?: BlockMenuFeatureGates;
  uploadImage?: MediaUploadHandler;
  maxImageSizeBytes?: number;
  uploadVideo?: MediaUploadHandler;
}>();

const editor = useYanivEditor(() => props.editor);
const editorRoot = useEditorRootOptional();
const overlayPortal = useOverlayPortal();
const registerSessionBlobUrl = useSessionBlobRegistryOptional();

const isVisible = ref(false);
const mode = ref<BlockPickerMode | null>(null);
const rawAnchorPos = ref({ x: 0, y: 0 });
const position = ref({ x: 0, y: 0 });
const query = ref("");
const selectedIndex = ref(0);
const menuRef = ref<HTMLElement | null>(null);
const insertContext = ref<BlockInsertContext | null>(null);

const commandGroups = computed(() =>
  getBlockMenuGroups(props.features, t, editor.value?.state.schema),
);

const filteredGroups = computed<BlockMenuGroupDef[]>(() => {
  const q = query.value.toLowerCase();
  if (!q) return commandGroups.value;

  return commandGroups.value
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.keywords.some((keyword) => keyword.toLowerCase().includes(q)),
      ),
    }))
    .filter((group) => group.items.length > 0);
});

const flatItems = computed(() => filteredGroups.value.flatMap((group) => group.items));

/**
 * 虚拟焦点：焦点始终留在正文（弹层 `@mousedown.prevent` 不夺焦，上下键由本组件的
 * 捕获阶段全局 `keydown` 消费），因此用 `aria-activedescendant` 告知辅助技术当前高亮项。
 */
const popupId = `yaniv-block-picker-${useId()}`;
const optionId = (index: number) => `${popupId}-option-${index}`;
const activeOptionId = computed(() =>
  isVisible.value && flatItems.value.length ? optionId(selectedIndex.value) : null,
);

useVirtualFocusPopup({ editor, visible: isVisible, popupId, activeOptionId });

const menuStyle = computed(() => ({
  position: "fixed" as const,
  left: `${position.value.x}px`,
  top: `${position.value.y}px`,
}));

function isFlatIndex(group: BlockMenuGroupDef, itemIdx: number): number {
  let idx = 0;
  for (const currentGroup of filteredGroups.value) {
    if (currentGroup === group) return idx + itemIdx;
    idx += currentGroup.items.length;
  }
  return idx + itemIdx;
}

function setInsertMenuOpen(open: boolean): void {
  const e = editor.value;
  if (!e?.storage.dragHandle) return;
  e.storage.dragHandle.insertMenuOpen = open;
}

function selectItem(item: BlockMenuItemDef) {
  const e = editor.value;
  if (!e || !mode.value) return;

  const blockId = item.id;
  if (blockId === "pasteMarkdown") {
    const currentMode = mode.value;
    const context = insertContext.value;

    const showPasteWarning = (
      descriptionKey: "messages.clipboardReadFailed" | "messages.clipboardEmpty",
    ) => {
      const portal = overlayPortal.value;
      if (!portal) return;
      showOverlayNotice(portal, {
        message: t("editor.pasteAsMarkdown"),
        description: t(descriptionKey),
        kind: "warning",
        duration: 3,
      });
    };

    if (currentMode === "slash") {
      const pluginState = slashCommandKey.getState(e.state) as SlashCommandState | undefined;
      const slashRange = pluginState?.range ? { ...pluginState.range } : undefined;
      // 严禁在读取剪贴板成功前就同步删除 /md：将 slashRange 交给异步事务映射跟踪并在同一笔 closeHistory 事务内原子删插
      hide();
      if (typeof e.commands.pasteAsMarkdown === "function") {
        e.commands.pasteAsMarkdown(undefined, {
          deleteRange: slashRange,
          getLocaleText: t,
        });
      } else {
        void import("@/markdown/index").then(({ pasteClipboardAsMarkdown }) =>
          pasteClipboardAsMarkdown(e, undefined, {
            deleteRange: slashRange,
            getLocaleText: t,
          }),
        );
      }
      return;
    }

    const releaseBookmark = context?.retainInsertBookmark?.();
    const clipboardReadPromise =
      typeof navigator !== "undefined" && navigator.clipboard?.readText
        ? navigator.clipboard.readText().then(
            (text) => ({ ok: true as const, text }),
            () => ({ ok: false as const, text: "" }),
          )
        : null;
    hide();
    void (async () => {
      try {
        if (!context) return;
        if (!clipboardReadPromise) {
          showPasteWarning("messages.clipboardReadFailed");
          return;
        }
        const [{ insertMarkdown }, readRes] = await Promise.all([
          import("@/markdown/index"),
          clipboardReadPromise,
        ]);
        if (!readRes.ok) {
          showPasteWarning("messages.clipboardReadFailed");
          return;
        }
        const text = readRes.text;
        if (!text || !text.trim()) {
          showPasteWarning("messages.clipboardEmpty");
          return;
        }
        if (e.isDestroyed || !e.isEditable) return;
        const livePos = context.resolveInsertPos ? context.resolveInsertPos() : context.insertPos;
        if (livePos === null) return;
        if (typeof e.commands.insertMarkdown === "function") {
          e.commands.insertMarkdown(text, { insertAt: livePos, getLocaleText: t });
        } else {
          insertMarkdown(e, text, { insertAt: livePos, getLocaleText: t });
        }
      } finally {
        releaseBookmark?.();
      }
    })();
    return;
  }

  if (blockId === "embed") {
    const currentMode = mode.value;
    const context = insertContext.value;

    if (currentMode === "slash") {
      const pluginState = slashCommandKey.getState(e.state) as SlashCommandState | undefined;
      const slashRange = pluginState?.range ? { ...pluginState.range } : null;
      const insertPos = slashRange?.from ?? e.state.selection.from;
      if (slashRange) {
        e.chain().focus().deleteRange(slashRange).run();
      }
      hide();
      void promptEmbedUrl(t).then((url) => {
        if (!url) return;
        insertBlockEmbedAt(e, insertPos, url);
      });
      return;
    }

    const releaseBookmark = context?.retainInsertBookmark?.();
    hide();
    void promptEmbedUrl(t)
      .then((url) => {
        if (!url || !context) return;
        const livePos = context.resolveInsertPos ? context.resolveInsertPos() : context.insertPos;
        if (livePos === null) return;
        insertBlockEmbedAt(e, livePos, url);
      })
      .finally(() => {
        releaseBookmark?.();
      });
    return;
  }

  if (isMediaBlockId(blockId)) {
    const accept = blockId === "image" ? "image/*" : "video/*";
    const upload = blockId === "image" ? props.uploadImage : props.uploadVideo;
    const currentMode = mode.value;
    const context = insertContext.value;

    if (currentMode === "slash") {
      const pluginState = slashCommandKey.getState(e.state) as SlashCommandState | undefined;
      const slashRange = pluginState?.range ? { ...pluginState.range } : null;
      const insertPos = slashRange?.from ?? e.state.selection.from;

      // 先删除 "/" 触发文本再打开文件选择器，避免失焦后斜杠命令重新激活并残留「无匹配结果」
      if (slashRange) {
        e.chain().focus().deleteRange(slashRange).run();
      }

      hide();

      if (blockId === "image") {
        void pickAndInsertBlockImage({
          editor: e,
          insertPos,
          upload: props.uploadImage,
          maxBytes: props.maxImageSizeBytes,
          translate: t,
          overlayPortal: overlayPortal.value,
          registerSessionBlobUrl,
        });
        return;
      }

      void pickMediaUrl(accept, blockId, upload, t, overlayPortal.value!).then((src) => {
        if (!src) return;
        insertBlockMediaAt(e, insertPos, blockId, src);
      });

      return;
    }

    const releaseBookmark = context?.retainInsertBookmark?.();
    hide();

    if (blockId === "image") {
      if (context) {
        void pickAndInsertBlockImage({
          editor: e,
          insertPos: context.insertPos,
          resolveInsertPos: context.resolveInsertPos,
          upload: props.uploadImage,
          maxBytes: props.maxImageSizeBytes,
          translate: t,
          overlayPortal: overlayPortal.value,
          registerSessionBlobUrl,
        }).finally(() => {
          releaseBookmark?.();
        });
      } else {
        releaseBookmark?.();
      }
      return;
    }

    void pickMediaUrl(accept, blockId, upload, t, overlayPortal.value!)
      .then((src) => {
        if (!src || !context) return;
        const livePos = context.resolveInsertPos ? context.resolveInsertPos() : context.insertPos;
        if (livePos !== null) {
          insertBlockMediaAt(e, livePos, blockId, src);
        }
      })
      .finally(() => {
        releaseBookmark?.();
      });

    return;
  }

  if (mode.value === "slash") {
    const pluginState = slashCommandKey.getState(e.state) as SlashCommandState | undefined;
    if (pluginState?.range) {
      e.chain().focus().deleteRange(pluginState.range).run();
    }
    applyBlockTransform(e, item.id);
  } else if (insertContext.value) {
    applyBlockInsert(e, insertContext.value, item.id);
  }

  hide();
}

function applyAnchorPosition(nextRaw: { x: number; y: number }) {
  rawAnchorPos.value = nextRaw;
  const el = menuRef.value;
  if (el && el.isConnected) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      position.value = resolveFloatingMenuPosition({
        x: nextRaw.x,
        y: nextRaw.y,
        menuWidth: rect.width,
        menuHeight: rect.height,
        floatingEl: el,
        clipRoot: editorRoot?.value ?? null,
      });
      return;
    }
  }
  position.value = viewportToFixedStylePosition(overlayPortal.value, nextRaw.x, nextRaw.y);
}

function activate(state: SlashCommandState) {
  if (!state.decorationPosition) return;

  mode.value = "slash";
  insertContext.value = null;
  query.value = state.query;
  isVisible.value = true;
  selectedIndex.value = 0;
  applyAnchorPosition({ x: state.decorationPosition.x, y: state.decorationPosition.y + 4 });

  nextTick(() => {
    adjustPosition();
  });
}

function openInsert(context: BlockInsertContext) {
  mode.value = "insert";
  insertContext.value = context;
  query.value = "";
  isVisible.value = true;
  selectedIndex.value = 0;
  setInsertMenuOpen(true);
  applyAnchorPosition(getBlockMenuAnchorPosition(context.anchorRect, context.blockRect.top));

  nextTick(() => {
    adjustPosition();
  });
}

function hide() {
  if (!isVisible.value) return;

  const previousMode = mode.value;
  const previousContext = insertContext.value;
  const e = editor.value;

  isVisible.value = false;
  mode.value = null;
  insertContext.value = null;
  query.value = "";
  selectedIndex.value = 0;

  if (previousMode === "insert") {
    setInsertMenuOpen(false);
    previousContext?.notifyInsertMenuClosed?.();
  }

  if (e && !e.isDestroyed && previousMode === "slash") {
    const { tr } = e.state;
    tr.setMeta(slashCommandKey, { deactivate: true });
    e.view.dispatch(tr);
  }
}

/**
 * 改写 `query` 的四个入口（本函数、`activate`、`openInsert`、`hide`）**都要**把高亮
 * 拉回第一项，一个也不能省。
 *
 * 这里原先还挂着一个 `watch(query, () => (selectedIndex.value = 0))` 兜底，但它只在
 * `query` 真的变了时才触发：`openInsert` / `hide` 把空串写成空串，watcher 不响应，
 * 于是「关掉菜单再打开，高亮还停在上次那一项」这一半它根本护不住。一张只盖住一半
 * 的网比没有网更容易让人误以为重置已经集中在一处了，故删掉，规则写在这里。
 */
function updateQuery(newQuery: string) {
  query.value = newQuery;
  selectedIndex.value = 0;
}

function adjustPosition() {
  const el = menuRef.value;
  if (!el) return;

  const rect = el.getBoundingClientRect();
  position.value = resolveFloatingMenuPosition({
    x: rawAnchorPos.value.x,
    y: rawAnchorPos.value.y,
    menuWidth: rect.width,
    menuHeight: rect.height,
    floatingEl: el,
    clipRoot: editorRoot?.value ?? null,
  });
}

function syncPositionOnScroll() {
  if (!isVisible.value) return;
  const e = editor.value;
  if (!e || e.isDestroyed) {
    hide();
    return;
  }

  const root = editorRoot?.value ?? null;

  if (mode.value === "slash") {
    let coords: { left: number; right: number; top: number; bottom: number };
    try {
      if (!e.view?.dom?.isConnected) {
        hide();
        return;
      }
      const pluginState = slashCommandKey.getState(e.state) as SlashCommandState | undefined;
      const rawPos = pluginState?.range?.from ?? e.state.selection.from;
      const clampedPos = Math.max(0, Math.min(rawPos, e.state.doc.content.size));
      coords = e.view.coordsAtPos(clampedPos);
    } catch {
      hide();
      return;
    }
    if (isRectOutsideEditorClip(coords, root)) {
      hide();
      return;
    }
    applyAnchorPosition({ x: coords.left, y: coords.bottom + 4 });
    return;
  }

  if (mode.value === "insert") {
    const resolveLiveRects = insertContext.value?.resolveLiveRects;
    if (!resolveLiveRects) return;
    const liveRects = resolveLiveRects();
    if (!liveRects) {
      hide();
      return;
    }
    if (isRectOutsideEditorClip(liveRects.blockRect, root)) {
      hide();
      return;
    }
    applyAnchorPosition(getBlockMenuAnchorPosition(liveRects.anchorRect, liveRects.blockRect.top));
  }
}

watch(
  isVisible,
  (visible, _prev, onCleanup) => {
    if (!visible) return;
    const stop = subscribeEditorScroll(() => editorRoot?.value ?? null, syncPositionOnScroll);
    onCleanup(stop);
  },
  { flush: "post" },
);

function handleKeyDown(event: KeyboardEvent) {
  if (!isVisible.value) return;
  if (event.isComposing || event.keyCode === 229) return;

  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    hide();
    return;
  }

  const totalItems = flatItems.value.length;
  if (totalItems === 0) return;

  switch (event.key) {
    case "ArrowDown":
      event.preventDefault();
      event.stopPropagation();
      selectedIndex.value = (selectedIndex.value + 1) % totalItems;
      scrollToSelected();
      break;
    case "ArrowUp":
      event.preventDefault();
      event.stopPropagation();
      selectedIndex.value = (selectedIndex.value - 1 + totalItems) % totalItems;
      scrollToSelected();
      break;
    case "Enter":
      event.preventDefault();
      event.stopPropagation();
      if (flatItems.value[selectedIndex.value]) {
        selectItem(flatItems.value[selectedIndex.value]);
      }
      break;
  }
}

function scrollToSelected() {
  nextTick(() => {
    const el = menuRef.value;
    if (!el) return;
    const activeItem = el.querySelector(".block-picker-item.active");
    activeItem?.scrollIntoView({ block: "nearest" });
  });
}

const host = inject(blockMenuHostKey, null);

onMounted(() => {
  document.addEventListener("keydown", handleKeyDown, true);
  host?.registerInstance({
    activate,
    openInsert,
    hide,
    updateQuery,
  });
});

onBeforeUnmount(() => {
  host?.registerInstance(null);
});

onUnmounted(() => {
  document.removeEventListener("keydown", handleKeyDown, true);
});

defineExpose({
  activate,
  openInsert,
  hide,
  updateQuery,
  isVisible,
});
</script>
