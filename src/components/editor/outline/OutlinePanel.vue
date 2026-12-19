<template>
  <aside class="outline-panel" :class="placementClass" :aria-label="t('editor.outlineTitle')">
    <header class="outline-panel__header">
      <span class="outline-panel__title">{{ t("editor.outlineTitle") }}</span>
      <button
        type="button"
        class="outline-panel__close"
        :title="t('editor.outlineClose')"
        :aria-label="t('editor.outlineClose')"
        @click="close"
      >
        <CloseOutlined />
      </button>
    </header>

    <div v-if="items.length === 0" class="outline-panel__empty">
      {{ t("editor.outlineEmpty") }}
    </div>

    <nav v-else ref="listRef" class="outline-panel__list">
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        class="outline-panel__item"
        :class="[headingLevelClass(item.originalLevel), { 'is-active': item.isActive }]"
        :style="{ paddingLeft: `${16 + (item.level - 1) * 16}px` }"
        :data-outline-id="item.id"
        :aria-current="item.isActive ? 'location' : undefined"
        @click="scrollToHeading(item)"
      >
        <span class="outline-panel__text">{{ item.textContent }}</span>
      </button>
    </nav>
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { CloseOutlined } from "@/shared/icons/CloseOutlined";

import { getOutlineScrollOffset, scrollToOutlineHeading } from "./scrollToOutlineHeading";
import { useOutlinePanel } from "./useOutlinePanel";

import type { Editor } from "@tiptap/core";

const t = useEditorT();

type OutlineAnchor = "top-left" | "top-right";

interface OutlineItem {
  id: string;
  textContent: string;
  level: number;
  originalLevel: number;
  itemIndex: number;
  isActive: boolean;
  pos: number;
  dom?: HTMLElement;
}

interface Props {
  editor?: Editor | null;
  placement?: OutlineAnchor;
  scrollParent?: () => HTMLElement | null;
  zoomLevel?: number;
}

const props = withDefaults(defineProps<Props>(), {
  placement: "top-left",
  scrollParent: () => null,
  zoomLevel: 100,
});

const { close } = useOutlinePanel();
const items = ref<OutlineItem[]>([]);
const listRef = ref<HTMLElement | null>(null);

const editor = useYanivEditor(() => props.editor);

const placementClass = computed(() => `outline-panel--${props.placement}`);

const activeItemId = computed(() => items.value.find((item) => item.isActive)?.id ?? null);

function clampHeadingLevel(level: number): number {
  return Math.min(6, Math.max(1, Math.round(level) || 1));
}

function headingLevelClass(originalLevel: number): string {
  return `outline-panel__item--h${clampHeadingLevel(originalLevel)}`;
}

/** 带 `cancel()` 的防抖：pending 的定时器必须能在卸载时撤掉（不变量 15） */
type Debounced<T extends (...args: never[]) => void> = T & { cancel: () => void };

function debounce<T extends (...args: never[]) => void>(fn: T, wait: number): Debounced<T> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const wrapped = (...args: Parameters<T>) => {
    if (timeout) clearTimeout(timeout);
    timeout = setTimeout(() => {
      timeout = null;
      fn(...args);
    }, wait);
  };
  wrapped.cancel = () => {
    if (timeout) clearTimeout(timeout);
    timeout = null;
  };
  return wrapped as Debounced<T>;
}

function resolveHeadingIdAtSelection(e: Editor): string | null {
  const { $from } = e.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === "heading") {
      const tocId = node.attrs["data-toc-id"];
      if (typeof tocId === "string" && tocId.length > 0) return tocId;
      const id = node.attrs.id;
      if (typeof id === "string" && id.length > 0) return id;
    }
  }
  return null;
}

function resolveActiveIdByScroll(scrollParent: HTMLElement, source: OutlineItem[]): string | null {
  const containerRect = scrollParent.getBoundingClientRect();
  let activeId: string | null = null;

  for (const item of source) {
    const el = item.dom;
    if (!el || !(el instanceof HTMLElement)) continue;

    const relativeTop = el.getBoundingClientRect().top - containerRect.top;
    if (relativeTop <= getOutlineScrollOffset(scrollParent)) {
      activeId = item.id;
    }
  }

  return activeId;
}

function applyActiveState(source: OutlineItem[], activeId: string | null): OutlineItem[] {
  if (!activeId) return source;
  return source.map((item) => ({
    ...item,
    isActive: item.id === activeId,
  }));
}

function syncItems() {
  const e = editor.value;
  if (!e || e.isDestroyed) {
    items.value = [];
    return;
  }

  const storage = e.storage as { tableOfContents?: { content?: OutlineItem[] } };
  let nextItems: OutlineItem[] = (storage.tableOfContents?.content ?? []).map((item) => ({
    ...item,
    originalLevel: clampHeadingLevel(item.originalLevel ?? item.level),
  }));

  const scrollParent = props.scrollParent();
  if (scrollParent) {
    const scrollActiveId = resolveActiveIdByScroll(scrollParent, nextItems);
    if (scrollActiveId) {
      nextItems = applyActiveState(nextItems, scrollActiveId);
    }
  }

  const selectionActiveId = resolveHeadingIdAtSelection(e);
  if (selectionActiveId) {
    nextItems = applyActiveState(nextItems, selectionActiveId);
  }

  items.value = nextItems;
}

const debouncedSyncItems = debounce(syncItems, 50);

function scrollToHeading(item: OutlineItem) {
  const e = editor.value;
  if (!e || e.isDestroyed) return;

  e.chain()
    .focus()
    .setTextSelection(item.pos + 1)
    .run();

  const scrollParent = props.scrollParent();
  if (!scrollToOutlineHeading(scrollParent, item.dom)) {
    e.commands.scrollIntoView();
  }
}

let boundScrollParent: HTMLElement | null = null;

function bindScrollParent(element: HTMLElement | null) {
  if (boundScrollParent) {
    boundScrollParent.removeEventListener("scroll", debouncedSyncItems);
    boundScrollParent = null;
  }

  if (!element) return;

  element.addEventListener("scroll", debouncedSyncItems, { passive: true });
  boundScrollParent = element;
}

function attachEditorListeners(e: Editor | null) {
  if (!e || e.isDestroyed) return;

  // 只订 `transaction`：它是 `update` / `selectionUpdate` 的超集（不变量 37）。
  // 此前三个都订，同一次按键让 `syncItems` 跑 3 次，每次都对所有标题
  // `getBoundingClientRect()` —— 三倍的强制回流。
  e.on("transaction", syncItems);
  syncItems();
}

function detachEditorListeners(e: Editor | null) {
  if (!e || e.isDestroyed) return;

  e.off("transaction", syncItems);
}

watch(
  editor,
  (next, prev) => {
    detachEditorListeners(prev ?? null);
    attachEditorListeners(next ?? null);
  },
  { immediate: true },
);

watch(
  () => props.scrollParent(),
  (element) => {
    bindScrollParent(element);
    syncItems();
  },
  { immediate: true },
);

watch(
  () => props.zoomLevel,
  () => {
    syncItems();
  },
);

/**
 * 必须 `flush: "post"`：这个 watcher 要读的按钮是本次更新**刚渲染出来**的。
 *
 * 默认的 pre 时机跑在组件重渲之前，此时 DOM 还是上一版：新敲出的标题按钮尚未存在
 * （列表从空变非空时连 `listRef` 都还是 null），`querySelector` 取到 null 就静默跳过。
 * 而下一轮 `syncItems` 的 `activeItemId` 没变，`id === prevId` 又会提前返回，
 * 于是这次滚动**永远补不回来**——直到用户把光标移到另一个标题上。
 */
watch(
  activeItemId,
  (id, prevId) => {
    if (!id || id === prevId || !listRef.value) return;

    const activeButton = listRef.value.querySelector<HTMLElement>(`[data-outline-id="${id}"]`);
    activeButton?.scrollIntoView({ block: "nearest" });
  },
  { flush: "post" },
);

onBeforeUnmount(() => {
  detachEditorListeners(editor.value);
  bindScrollParent(null);
  // 滚动防抖可能还压着一个 pending 定时器，它到点会读已卸载组件的 refs 与已销毁的编辑器
  debouncedSyncItems.cancel();
});
</script>
