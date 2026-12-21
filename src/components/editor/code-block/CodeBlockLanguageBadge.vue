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
import { getElementVisualScale, viewportToContainerLocal } from "@/utils/zoomCoordinates";

import { findCodeBlockDepth, updateCodeBlockLanguage } from "./codeBlockUtils";

import type { Editor } from "@tiptap/core";

interface Props {
  editor?: Editor | null;
  container?: HTMLElement | null;
  zoomLevel?: number;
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

let observedPre: HTMLElement | null = null;
let layoutResizeObserver: ResizeObserver | null = null;

function ensureLayoutObserver(ed: Editor | null, activePre: HTMLElement | null) {
  if (typeof ResizeObserver === "undefined") return;
  if (!ed || ed.isDestroyed || !(ed.view?.dom instanceof HTMLElement)) {
    layoutResizeObserver?.disconnect();
    observedPre = null;
    return;
  }
  if (!layoutResizeObserver) {
    layoutResizeObserver = new ResizeObserver(() => {
      scheduleUpdate();
    });
  }
  // 始终观测 .ProseMirror（上方异步图片/视频加载撑高或容器折行变化时自动重算 pre 坐标）
  layoutResizeObserver.observe(ed.view.dom);
  if (activePre !== observedPre) {
    if (observedPre) {
      layoutResizeObserver.unobserve(observedPre);
    }
    observedPre = activePre;
    if (activePre) {
      layoutResizeObserver.observe(activePre);
    }
  }
}

function updatePosition() {
  const e = editor.value;
  const container = props.container;
  if (!e || e.isDestroyed || !e.view || !container) {
    visible.value = false;
    return;
  }

  const pre = findActivePre(e);
  ensureLayoutObserver(e, pre);
  if (!pre) {
    visible.value = false;
    return;
  }

  const preRect = pre.getBoundingClientRect();
  const containerScale = getElementVisualScale(container);
  const preScale = getElementVisualScale(pre);
  const localOrigin = viewportToContainerLocal(
    container,
    preRect.left,
    preRect.top,
    containerScale,
  );

  // 偏移随代码块视觉比例协调缩放（在容器局部坐标系中换算），避免 50% 缩放下角标越过矮代码块底边
  const insetTop = (10 * preScale.scaleY) / containerScale.scaleY;
  const insetLeft = (12 * preScale.scaleX) / containerScale.scaleX;

  badgeStyle.value = {
    top: `${localOrigin.y + insetTop}px`,
    left: `${localOrigin.x + insetLeft}px`,
  };
  visible.value = true;
}

const MAX_TRANSITION_LOOP_MS = 1200;
let pendingFrame: number | null = null;
let transitionTrackingFrame: number | null = null;
let isZoomTransitioning = false;
let transitionLoopStartAt = 0;

function cancelAllFrames() {
  if (pendingFrame !== null) {
    cancelAnimationFrame(pendingFrame);
    pendingFrame = null;
  }
  if (transitionTrackingFrame !== null) {
    cancelAnimationFrame(transitionTrackingFrame);
    transitionTrackingFrame = null;
  }
  isZoomTransitioning = false;
  transitionLoopStartAt = 0;
}

function scheduleUpdate() {
  if (pendingFrame !== null) cancelAnimationFrame(pendingFrame);
  pendingFrame = requestAnimationFrame(() => {
    pendingFrame = null;
    updatePosition();
  });
}

function stepTransitionLoop() {
  const now = typeof performance !== "undefined" ? performance.now() : Date.now();
  if (
    !isZoomTransitioning ||
    !visible.value ||
    now - transitionLoopStartAt > MAX_TRANSITION_LOOP_MS
  ) {
    isZoomTransitioning = false;
    transitionTrackingFrame = null;
    if (visible.value) {
      updatePosition();
    }
    return;
  }
  updatePosition();
  transitionTrackingFrame = requestAnimationFrame(stepTransitionLoop);
}

function onZoomTransitionStart(event: TransitionEvent) {
  if (event.target !== pagesEl) return;
  if (event.propertyName && event.propertyName !== "transform") return;
  if (!visible.value) return;
  isZoomTransitioning = true;
  transitionLoopStartAt = typeof performance !== "undefined" ? performance.now() : Date.now();
  if (transitionTrackingFrame === null) {
    transitionTrackingFrame = requestAnimationFrame(stepTransitionLoop);
  }
}

function onZoomTransitionFinish(event: TransitionEvent) {
  if (event.target !== pagesEl) return;
  if (event.propertyName && event.propertyName !== "transform") return;
  isZoomTransitioning = false;
  transitionLoopStartAt = 0;
  if (transitionTrackingFrame !== null) {
    cancelAnimationFrame(transitionTrackingFrame);
    transitionTrackingFrame = null;
  }
  scheduleUpdate();
}

function onLanguageChange(value: string) {
  if (!value) return;
  const e = editor.value;
  if (!e) return;
  updateCodeBlockLanguage(e, value);
  scheduleUpdate();
}

let boundEditorDom: HTMLElement | null = null;

function detachBoundEditorDomLoad() {
  if (boundEditorDom) {
    boundEditorDom.removeEventListener("load", scheduleUpdate, true);
    boundEditorDom = null;
  }
}

function bindEditorEvents(e: Editor | null) {
  detachBoundEditorDomLoad();
  if (!e) return;
  e.on("transaction", scheduleUpdate);
  if (!e.isDestroyed && e.view?.dom instanceof HTMLElement) {
    // 捕获子树内异步媒体（<img> / <video> / <iframe>）的 load 事件，并用 boundEditorDom 保存直接引用以便 Teardown 无视销毁次序解绑
    boundEditorDom = e.view.dom;
    boundEditorDom.addEventListener("load", scheduleUpdate, true);
  }
}

function unbindEditorEvents(e: Editor | null) {
  detachBoundEditorDomLoad();
  if (!e) return;
  e.off("transaction", scheduleUpdate);
}

let scrollEl: HTMLElement | null = null;
let pagesEl: HTMLElement | null = null;

function detachContainerListeners() {
  if (scrollEl) {
    scrollEl.removeEventListener("scroll", onScroll, true);
    scrollEl = null;
  }
  if (pagesEl) {
    pagesEl.removeEventListener("transitionrun", onZoomTransitionStart);
    pagesEl.removeEventListener("transitionstart", onZoomTransitionStart);
    pagesEl.removeEventListener("transitionend", onZoomTransitionFinish);
    pagesEl.removeEventListener("transitioncancel", onZoomTransitionFinish);
    pagesEl = null;
  }
}

function onScroll() {
  scheduleUpdate();
}

watch(
  () => editor.value,
  (next, prev) => {
    unbindEditorEvents(prev ?? null);
    layoutResizeObserver?.disconnect();
    observedPre = null;
    if (next) {
      bindEditorEvents(next);
      ensureLayoutObserver(next, null);
      scheduleUpdate();
    } else {
      visible.value = false;
    }
  },
  { immediate: true },
);

watch(
  () => props.container,
  (container) => {
    detachContainerListeners();
    if (container) {
      scrollEl = container;
      container.addEventListener("scroll", onScroll, true);
      const pages = container.matches(".document-pages")
        ? container
        : container.querySelector<HTMLElement>(".document-pages");
      if (pages) {
        pagesEl = pages;
        pages.addEventListener("transitionrun", onZoomTransitionStart);
        pages.addEventListener("transitionstart", onZoomTransitionStart);
        pages.addEventListener("transitionend", onZoomTransitionFinish);
        pages.addEventListener("transitioncancel", onZoomTransitionFinish);
      }
      scheduleUpdate();
    }
  },
  { immediate: true },
);

watch(
  () => props.zoomLevel,
  () => {
    scheduleUpdate();
  },
);

onMounted(() => {
  window.addEventListener("resize", onScroll);
  scheduleUpdate();
});

onBeforeUnmount(() => {
  cancelAllFrames();
  layoutResizeObserver?.disconnect();
  layoutResizeObserver = null;
  observedPre = null;
  unbindEditorEvents(editor.value ?? null);
  detachContainerListeners();
  window.removeEventListener("resize", onScroll);
});
</script>
