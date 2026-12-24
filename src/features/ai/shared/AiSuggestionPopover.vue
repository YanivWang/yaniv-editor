<template>
  <YePopover
    :open="visible"
    placement="bottomLeft"
    content-class="ai-suggestion-popover"
    :virtual-position="resolvedPosition"
    :trap-open-focus="false"
    :dismiss-on-outside="!isStreaming"
    :portal-target="resolvedPortalTarget"
    @update:open="handleVisibleChange"
  >
    <template #content>
      <div
        class="ai-suggestion-content ye-ai-panel"
        :data-ai-conflict="isConflict ? 'true' : undefined"
      >
        <div class="ai-suggestion-header">
          <span class="ai-suggestion-title">{{ t("editor.aiSuggestion") }}</span>
          <LoadingOutlined v-if="isStreaming" class="ai-loading-icon" />
        </div>

        <div v-if="isConflict" class="ye-ai-conflict-banner" role="alert">
          {{ t("editor.aiConflictWarning") }}
        </div>

        <div class="ai-suggestion-body">
          <template v-if="originalText">
            <div class="original-text">
              <div class="text-label">{{ t("editor.originalText") }}</div>
              <div class="text-content">{{ originalText }}</div>
            </div>

            <ArrowDownOutlined class="arrow-icon" />
          </template>

          <div class="suggested-text">
            <div class="text-label">
              {{
                mode === "continue"
                  ? t("editor.aiContinueWriting")
                  : originalText
                    ? t("editor.suggestedText")
                    : t("editor.aiContinueWriting")
              }}
            </div>
            <!-- eslint-disable-next-line vue/no-v-html -- 经 parseMarkdownToDoc(ai-strict) + escapeHtml 双重零外链白名单渲染，物理剔除一切 img/video/iframe/svg/style -->
            <div v-if="previewHtml" class="text-content ye-ai-rich-preview" v-html="previewHtml" />
            <div v-else class="text-content">{{ t("editor.generating") }}</div>
          </div>
        </div>

        <div class="ai-suggestion-footer">
          <YeButton v-if="!isConflict" size="sm" @click="handleCancel">
            {{ t("editor.cancel") }}
          </YeButton>
          <span v-else />
          <div class="footer-right">
            <YeButton size="sm" :disabled="isStreaming && !isConflict" @click="handleReject">
              {{ t("editor.reject") }}
            </YeButton>
            <YeButton
              variant="primary"
              size="sm"
              :disabled="isStreaming || isConflict || !suggestedText.trim()"
              @click="handleAccept"
            >
              {{ t("editor.accept") }}
            </YeButton>
          </div>
        </div>
      </div>
    </template>
  </YePopover>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import YeButton from "@/components/primitives/YeButton.vue";
import YePopover from "@/components/primitives/YePopover.vue";
import { useEditorT } from "@/core/infra/useEditorLocale";
import type { AiSessionMode } from "@/features/ai/session/aiSessionPlugin";
import { renderSafeAiPreviewHtml } from "@/features/ai/session/renderSafeAiPreviewHtml";
import { ArrowDownOutlined } from "@/shared/icons/ArrowDownOutlined";
import { LoadingOutlined } from "@/shared/icons/LoadingOutlined";

export interface AiSuggestionPopoverProps {
  visible?: boolean;
  mode?: AiSessionMode;
  originalText?: string;
  suggestedText?: string;
  isStreaming?: boolean;
  isConflict?: boolean;
  position?: { top: number; left: number };
  /** 显式挂载目标容器（声明式挂载于 EditorShell 内时可省略自动 inject） */
  portalTarget?: HTMLElement | null;
  /** 兼容函数式挂载目标获取器 */
  getPopupContainer?: () => HTMLElement;
  /**
   * 文案解析器。挂在编辑器组件树内时不必传，组件自己 inject 实例 locale；
   * 外部自定义宿主独立挂载时可显式传入。
   */
  t?: (key: string) => string;
}

const props = withDefaults(defineProps<AiSuggestionPopoverProps>(), {
  visible: false,
  mode: "replace",
  originalText: "",
  suggestedText: "",
  isStreaming: false,
  isConflict: false,
  position: undefined,
  portalTarget: undefined,
  getPopupContainer: undefined,
  t: undefined,
});

const fallbackT = props.t ? null : useEditorT();
const t = (key: string) => (props.t ? props.t(key) : fallbackT!(key));

const emit = defineEmits<{
  "update:visible": [value: boolean];
  accept: [];
  reject: [];
  cancel: [];
}>();

let suppressCloseCancel = false;
let previewRafId: number | null = null;
const previewHtml = ref("");

// 受控关闭浮层（如 accept / reject 令 props.visible 直接变 false 而不经由 @update:open）时强制复位，
// 防止 suppressCloseCancel 锁死在 true 导致下一次按 Esc / 点外部无法触发 stash
watch(
  () => props.visible,
  (visible) => {
    if (!visible) {
      suppressCloseCancel = false;
    }
  },
);

function cancelPreviewRaf() {
  if (previewRafId !== null) {
    cancelAnimationFrame(previewRafId);
    previewRafId = null;
  }
}

watch(
  () => [props.suggestedText, props.isStreaming] as const,
  ([nextText, streaming]) => {
    if (!nextText || !nextText.trim()) {
      cancelPreviewRaf();
      previewHtml.value = "";
      return;
    }
    if (!streaming) {
      cancelPreviewRaf();
      previewHtml.value = renderSafeAiPreviewHtml(nextText);
      return;
    }
    // 流式高频 token 期间单帧合并渲染跨块安全预览；首帧尚无内容时立即同步渲染保证低延迟
    if (!previewHtml.value) {
      previewHtml.value = renderSafeAiPreviewHtml(nextText);
      return;
    }
    if (previewRafId === null) {
      previewRafId = requestAnimationFrame(() => {
        previewRafId = null;
        previewHtml.value = renderSafeAiPreviewHtml(props.suggestedText);
      });
    }
  },
  { immediate: true },
);

onBeforeUnmount(cancelPreviewRaf);

const resolvedPosition = computed(() => props.position ?? { top: 0, left: 0 });
const resolvedPortalTarget = computed<HTMLElement | null | undefined>(() => {
  if (props.portalTarget !== undefined) return props.portalTarget;
  if (props.getPopupContainer) return props.getPopupContainer();
  return undefined;
});

const scheduleSuppressReset = () => {
  queueMicrotask(() => {
    suppressCloseCancel = false;
  });
};

const handleAccept = () => {
  if (props.isConflict || props.isStreaming) return;
  suppressCloseCancel = true;
  emit("accept");
  scheduleSuppressReset();
};

const handleReject = () => {
  suppressCloseCancel = true;
  emit("reject");
  scheduleSuppressReset();
};

const handleCancel = () => {
  suppressCloseCancel = true;
  emit("cancel");
  scheduleSuppressReset();
};

const handleVisibleChange = (val: boolean) => {
  emit("update:visible", val);
  if (!val) {
    if (!suppressCloseCancel) {
      emit("cancel");
    }
    suppressCloseCancel = false;
  }
};
</script>
