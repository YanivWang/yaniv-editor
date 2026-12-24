<template>
  <CustomAiPopover
    v-if="snapshot.mode === 'custom'"
    :key="snapshot.sessionId || 'idle'"
    :visible="snapshot.visible"
    :original-text="snapshot.originalText"
    :suggested-text="snapshot.suggestedText"
    :initial-prompt="snapshot.customPrompt"
    :is-streaming="snapshot.isStreaming"
    :is-executing="snapshot.phase === 'streaming'"
    :is-result-stage="snapshot.phase !== 'prompting' && snapshot.phase !== 'idle'"
    :is-conflict="snapshot.phase === 'conflict'"
    :position="popoverPosition"
    :portal-target="resolvedPortal"
    :t="translate"
    @execute="handleCustomExecute"
    @edit-prompt="handleEditPrompt"
    @accept="handleAccept"
    @reject="handleReject"
    @cancel="handleCancel"
    @cancel-generation="handleCancel"
  />

  <AiSuggestionPopover
    v-else
    :visible="snapshot.visible"
    :mode="snapshot.mode"
    :original-text="snapshot.originalText"
    :suggested-text="snapshot.suggestedText"
    :is-streaming="snapshot.isStreaming"
    :is-conflict="snapshot.phase === 'conflict'"
    :position="popoverPosition"
    :portal-target="resolvedPortal"
    :t="translate"
    @accept="handleAccept"
    @reject="handleReject"
    @cancel="handleCancel"
  />
</template>

<script setup lang="ts">
/**
 * YanivAiHost — 声明式 AI 会话浮层宿主（闭环 B2 & H5）。
 *
 * - 在 `FullEditorShell` 的编辑态 Chrome 子树内自动按需挂载；
 * - 脱离 Shell 自建底层 Tiptap `Editor` 的高级接入方亦可显式挂载 `<YanivAiHost :editor="editor" />`；
 * - 彻底退役模块级单例 `aiSuggestionManager` 与独立 `createApp`，原生继承实例 `locale` 与 `overlayPortal`。
 */
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { useOverlayPortalOptional, useYanivEditor } from "@/core/editorContext";
import { useEditorLocaleOptional } from "@/core/infra/useEditorLocale";
import { resolveOverlayPortal } from "@/core/overlayPortal";
import { getAiSessionController } from "@/features/ai/session/AiSessionController";
import {
  createIdleAiSessionState,
  getAiSessionState,
  type AiSessionSnapshot,
} from "@/features/ai/session/aiSessionPlugin";
import AiSuggestionPopover from "@/features/ai/shared/AiSuggestionPopover.vue";
import CustomAiPopover from "@/features/ai/shared/CustomAiPopover.vue";
import { noticeDocumentContextTruncation } from "@/features/ai/shared/runAiSuggestionStream";
import { t as globalT } from "@/locales";

import type { Editor } from "@tiptap/core";

export interface YanivAiHostProps {
  editor?: Editor | null;
  portalTarget?: HTMLElement | null;
  t?: (key: string) => string;
}

const props = withDefaults(defineProps<YanivAiHostProps>(), {
  editor: undefined,
  portalTarget: undefined,
  t: undefined,
});

const editorRef = useYanivEditor(() => props.editor);
const injectedPortal = useOverlayPortalOptional();
const localeCtx = useEditorLocaleOptional();

/**
 * 仅由显式 `props.t` 或组件树 `EditorLocaleKey` 提供的宿主级翻译器。
 * 严禁反向调用 `controller.translate()`，杜绝外部无上下文独立挂载时的递归调用。
 */
const explicitHostTranslator = (key: string): string => {
  if (props.t) return props.t(key);
  if (localeCtx) return localeCtx.t(key);
  return globalT(key);
};

const translate = (key: string) => {
  if (props.t) return props.t(key);
  if (localeCtx) return localeCtx.t(key);
  const ed = editorRef.value;
  if (ed && !ed.isDestroyed) {
    const fromCtrl = getAiSessionController(ed).translate(key);
    if (fromCtrl !== key) return fromCtrl;
  }
  return globalT(key);
};

const snapshot = ref<AiSessionSnapshot>(createIdleAiSessionState());
const popoverPosition = ref<{ top: number; left: number }>({ top: 0, left: 0 });

const resolvedPortal = computed<HTMLElement | null | undefined>(() => {
  if (props.portalTarget !== undefined) return props.portalTarget;
  if (injectedPortal?.value) return injectedPortal.value;
  const ed = editorRef.value;
  if (!ed || ed.isDestroyed || !ed.view) return undefined;
  const root = ed.view.dom.closest(".yaniv-editor");
  if (root instanceof HTMLElement) {
    return resolveOverlayPortal(root);
  }
  return undefined;
});

function computeAnchorViewportPosition(
  ed: Editor,
  s: AiSessionSnapshot,
): { top: number; left: number } {
  if (ed.isDestroyed || !ed.view) return { top: 0, left: 0 };
  const docSize = ed.state.doc.content.size;
  const clamp = (pos: number) => Math.max(0, Math.min(pos, docSize));

  try {
    if (s.mode === "continue") {
      const pt = ed.view.coordsAtPos(clamp(s.insertPos));
      return { top: pt.bottom + 8, left: pt.left };
    }
    // 空选区全文总结（range 覆盖全文档 [0, docSize]）：锚定在当前可视光标坐标，避免跳出视口直达文档末尾
    if (s.range.from === 0 && s.range.to >= docSize && docSize > 0) {
      const cursorPt = ed.view.coordsAtPos(clamp(ed.state.selection.to));
      return { top: cursorPt.bottom + 8, left: cursorPt.left };
    }
    const start = ed.view.coordsAtPos(clamp(s.range.from));
    const end = ed.view.coordsAtPos(clamp(s.range.to));
    return {
      top: end.bottom + 8,
      left: start.left,
    };
  } catch {
    return { top: 0, left: 0 };
  }
}

let anchorRafId: number | null = null;
let viewportListenersAttached = false;

function cancelAnchorRaf() {
  if (anchorRafId !== null) {
    cancelAnimationFrame(anchorRafId);
    anchorRafId = null;
  }
}

function scheduleAnchorRefresh() {
  if (anchorRafId !== null) return;
  anchorRafId = requestAnimationFrame(() => {
    anchorRafId = null;
    const ed = boundEditor;
    if (!ed || ed.isDestroyed || !snapshot.value.visible) return;
    popoverPosition.value = computeAnchorViewportPosition(ed, snapshot.value);
  });
}

function attachViewportListeners() {
  if (viewportListenersAttached || typeof window === "undefined") return;
  viewportListenersAttached = true;
  document.addEventListener("scroll", scheduleAnchorRefresh, { capture: true, passive: true });
  window.addEventListener("resize", scheduleAnchorRefresh, { passive: true });
}

function detachViewportListeners() {
  cancelAnchorRaf();
  if (!viewportListenersAttached || typeof window === "undefined") return;
  viewportListenersAttached = false;
  document.removeEventListener("scroll", scheduleAnchorRefresh, { capture: true });
  window.removeEventListener("resize", scheduleAnchorRefresh);
}

function syncFromEditor(ed: Editor | null | undefined) {
  if (!ed || ed.isDestroyed) {
    snapshot.value = createIdleAiSessionState();
    detachViewportListeners();
    return;
  }
  const next = getAiSessionState(ed.state);
  snapshot.value = {
    phase: next.phase,
    mode: next.mode,
    visible: next.visible,
    isStreaming: next.isStreaming,
    sessionId: next.sessionId,
    requestId: next.requestId,
    range: { ...next.range },
    originalSelection: { ...next.originalSelection },
    insertPos: next.insertPos,
    originalText: next.originalText,
    suggestedText: next.suggestedText,
    customPrompt: next.customPrompt,
    errorMessage: next.errorMessage,
  };
  if (next.visible) {
    popoverPosition.value = computeAnchorViewportPosition(ed, snapshot.value);
    attachViewportListeners();
  } else {
    detachViewportListeners();
  }
}

let boundEditor: Editor | null = null;
let unbindHostLocale: (() => void) | null = null;
const onTransaction = () => {
  syncFromEditor(boundEditor);
};
const onEditorDestroy = () => {
  detachEditorListener();
  snapshot.value = createIdleAiSessionState();
};

function detachEditorListener() {
  detachViewportListeners();
  if (unbindHostLocale) {
    unbindHostLocale();
    unbindHostLocale = null;
  }
  if (boundEditor) {
    boundEditor.off("transaction", onTransaction);
    boundEditor.off("destroy", onEditorDestroy);
    boundEditor = null;
  }
}

function syncHostTranslatorBinding(ed: Editor | null) {
  if (unbindHostLocale) {
    unbindHostLocale();
    unbindHostLocale = null;
  }
  if (!ed || ed.isDestroyed) return;
  if (props.t || localeCtx) {
    unbindHostLocale = getAiSessionController(ed).bindHostLocale(explicitHostTranslator);
  }
}

watch(
  editorRef,
  (nextEd) => {
    detachEditorListener();
    if (nextEd && !nextEd.isDestroyed) {
      boundEditor = nextEd;
      syncHostTranslatorBinding(nextEd);
      nextEd.on("transaction", onTransaction);
      nextEd.on("destroy", onEditorDestroy);
      syncFromEditor(nextEd);
    } else {
      snapshot.value = createIdleAiSessionState();
    }
  },
  { immediate: true },
);

watch(
  () => props.t,
  () => {
    syncHostTranslatorBinding(boundEditor);
  },
);

onBeforeUnmount(detachEditorListener);

function handleAccept() {
  const ed = editorRef.value;
  if (!ed || ed.isDestroyed) return;
  getAiSessionController(ed).accept();
}

function handleReject() {
  const ed = editorRef.value;
  if (!ed || ed.isDestroyed) return;
  getAiSessionController(ed).reject();
}

function handleCancel() {
  const ed = editorRef.value;
  if (!ed || ed.isDestroyed) return;
  getAiSessionController(ed).cancel();
}

function handleCustomExecute(prompt: string) {
  const ed = editorRef.value;
  if (!ed || ed.isDestroyed) return;
  const controller = getAiSessionController(ed);
  controller.executeCustomPrompt(prompt, (context) => {
    noticeDocumentContextTruncation(ed, context, translate);
  });
}

function handleEditPrompt() {
  const ed = editorRef.value;
  if (!ed || ed.isDestroyed) return;
  getAiSessionController(ed).backToCustomPrompt();
}
</script>
