<template>
  <YePopover
    :open="visible"
    placement="bottomLeft"
    content-class="custom-ai-popover"
    :virtual-position="resolvedPosition"
    :trap-open-focus="!isExecuting && !isStreaming && !isResultStage && !isConflict"
    :dismiss-on-outside="!isStreaming && !isExecuting"
    :portal-target="resolvedPortalTarget"
    @update:open="handleVisibleChange"
  >
    <template #content>
      <div
        class="custom-ai-content ye-ai-panel"
        :data-ai-conflict="isConflict ? 'true' : undefined"
      >
        <!-- 输入阶段 -->
        <div v-if="!isExecuting && !isStreaming && !isResultStage" class="custom-ai-input-stage">
          <div class="custom-ai-header">
            <span class="custom-ai-title">{{ t("editor.customAiCommand") }}</span>
          </div>

          <div v-if="isConflict" class="ye-ai-conflict-banner" role="alert">
            {{ t("editor.aiConflictWarning") }}
          </div>

          <div v-if="originalText" class="custom-ai-selected-text">
            <div class="text-label">{{ t("editor.selectedContent") }}</div>
            <div class="text-content">{{ originalText }}</div>
          </div>

          <div class="custom-ai-prompt-input">
            <YeTextarea
              ref="promptInputRef"
              v-model="promptInput"
              :rows="3"
              :disabled="isConflict"
              :placeholder="t('editor.aiPromptPlaceholder')"
              :aria-label="t('editor.customAiCommand')"
              @keydown.ctrl.enter="handleExecute"
              @keydown.meta.enter="handleExecute"
            />
          </div>

          <div class="custom-ai-footer">
            <YeButton size="sm" @click="isConflict ? handleReject() : handleCancel()">
              {{ isConflict ? t("editor.reject") : t("editor.cancel") }}
            </YeButton>
            <YeButton
              variant="primary"
              size="sm"
              :disabled="isConflict || !promptInput.trim()"
              @click="handleExecute"
            >
              {{ t("editor.execute") }}
            </YeButton>
          </div>
        </div>

        <!-- 生成与结果阶段 -->
        <div v-else class="custom-ai-result-stage">
          <div class="custom-ai-header">
            <span class="custom-ai-title">{{ t("editor.aiSuggestion") }}</span>
            <LoadingOutlined v-if="isStreaming" class="ai-loading-icon" />
          </div>

          <div v-if="isConflict" class="ye-ai-conflict-banner" role="alert">
            {{ t("editor.aiConflictWarning") }}
          </div>

          <div v-if="originalText" class="original-text">
            <div class="text-label">{{ t("editor.originalText") }}</div>
            <div class="text-content">{{ originalText }}</div>
          </div>

          <ArrowDownOutlined v-if="originalText" class="arrow-icon" />

          <div class="suggested-text">
            <div class="text-label">
              {{ originalText ? t("editor.suggestedText") : t("editor.generatedContent") }}
            </div>
            <!-- eslint-disable-next-line vue/no-v-html -- 经 parseMarkdownToDoc(ai-strict) + escapeHtml 双重零外链白名单渲染，物理剔除一切 img/video/iframe/svg/style -->
            <div v-if="previewHtml" class="text-content ye-ai-rich-preview" v-html="previewHtml" />
            <div v-else class="text-content">{{ t("editor.generating") }}</div>
          </div>

          <div class="custom-ai-footer">
            <YeButton v-if="!isConflict" size="sm" @click="handleCancelGeneration">
              {{ t("editor.cancel") }}
            </YeButton>
            <span v-else />
            <div class="footer-right">
              <YeButton v-if="!isStreaming && !isConflict" size="sm" @click="handleEditPrompt">
                {{ t("editor.aiRegenerate") }}
              </YeButton>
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
      </div>
    </template>
  </YePopover>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";

import type { YeInputExpose } from "@/components/primitives/exposeTypes";
import YeButton from "@/components/primitives/YeButton.vue";
import YePopover from "@/components/primitives/YePopover.vue";
import YeTextarea from "@/components/primitives/YeTextarea.vue";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { renderSafeAiPreviewHtml } from "@/features/ai/session/renderSafeAiPreviewHtml";
import { ArrowDownOutlined } from "@/shared/icons/ArrowDownOutlined";
import { LoadingOutlined } from "@/shared/icons/LoadingOutlined";

export interface CustomAiPopoverProps {
  visible?: boolean;
  originalText?: string;
  suggestedText?: string;
  initialPrompt?: string;
  isStreaming?: boolean;
  isExecuting?: boolean;
  isResultStage?: boolean;
  isConflict?: boolean;
  position?: { top: number; left: number };
  /** 显式挂载目标容器（声明式挂载于 EditorShell 内时可省略自动 inject） */
  portalTarget?: HTMLElement | null;
  /** 兼容函数式挂载目标获取器 */
  getPopupContainer?: () => HTMLElement;
  t?: (key: string) => string;
}

const props = withDefaults(defineProps<CustomAiPopoverProps>(), {
  visible: false,
  originalText: "",
  suggestedText: "",
  initialPrompt: "",
  isStreaming: false,
  isExecuting: false,
  isResultStage: false,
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
  execute: [prompt: string];
  editPrompt: [];
  accept: [];
  reject: [];
  cancel: [];
  cancelGeneration: [];
}>();

let suppressCloseCancel = false;
let previewRafId: number | null = null;

const promptInputRef = ref<YeInputExpose | null>(null);
const promptInput = ref(props.initialPrompt || "");
const previewHtml = ref("");

// 受控关闭浮层时复位 suppressCloseCancel，避免下一次按 Esc / 点外部无法触发 stash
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
  () => props.initialPrompt,
  (val) => {
    if (typeof val === "string" && val && !promptInput.value) {
      promptInput.value = val;
    }
  },
);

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

const handleExecute = () => {
  if (!props.isConflict && promptInput.value.trim()) {
    emit("execute", promptInput.value.trim());
  }
};

const handleEditPrompt = () => {
  emit("editPrompt");
};

const scheduleSuppressReset = () => {
  queueMicrotask(() => {
    suppressCloseCancel = false;
  });
};

const handleAccept = () => {
  if (props.isConflict || props.isStreaming) return;
  suppressCloseCancel = true;
  emit("accept");
  promptInput.value = "";
  scheduleSuppressReset();
};

const handleReject = () => {
  suppressCloseCancel = true;
  emit("reject");
  promptInput.value = "";
  scheduleSuppressReset();
};

const handleCancel = () => {
  suppressCloseCancel = true;
  emit("cancel");
  promptInput.value = "";
  scheduleSuppressReset();
};

const handleCancelGeneration = () => {
  suppressCloseCancel = true;
  emit("cancelGeneration");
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

watch(
  () => [props.visible, props.isResultStage, props.isExecuting] as const,
  ([newVal, inResult, executing]) => {
    if (newVal && !inResult && !executing && !props.isConflict) {
      nextTick(() => {
        promptInputRef.value?.focus();
      });
    }
  },
  { immediate: true },
);
</script>
