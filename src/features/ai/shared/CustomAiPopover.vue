<template>
  <YePopover
    :open="visible"
    placement="bottomLeft"
    content-class="custom-ai-popover"
    :virtual-position="resolvedPosition"
    :trap-open-focus="!isExecuting && !isStreaming"
    :dismiss-on-outside="!isStreaming && !isExecuting"
    :portal-target="resolvedPortalTarget"
    @update:open="handleVisibleChange"
  >
    <template #content>
      <div class="custom-ai-content">
        <!-- 输入阶段 -->
        <div v-if="!isExecuting && !isStreaming" class="custom-ai-input-stage">
          <div class="custom-ai-header">
            <span class="custom-ai-title">{{ t("editor.customAiCommand") }}</span>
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
              :placeholder="t('editor.aiPromptPlaceholder')"
              :aria-label="t('editor.customAiCommand')"
              @keydown.ctrl.enter="handleExecute"
              @keydown.meta.enter="handleExecute"
            />
          </div>

          <div class="custom-ai-footer">
            <YeButton size="sm" @click="handleCancel">{{ t("editor.cancel") }}</YeButton>
            <YeButton
              variant="primary"
              size="sm"
              :disabled="!promptInput.trim()"
              @click="handleExecute"
            >
              {{ t("editor.execute") }}
            </YeButton>
          </div>
        </div>

        <!-- 生成阶段 -->
        <div v-else class="custom-ai-result-stage">
          <div class="custom-ai-header">
            <span class="custom-ai-title">{{ t("editor.aiSuggestion") }}</span>
            <LoadingOutlined v-if="isStreaming" class="ai-loading-icon" />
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
            <div class="text-content">{{ suggestedText || t("editor.generating") }}</div>
          </div>

          <div class="custom-ai-footer">
            <YeButton size="sm" :disabled="isStreaming" @click="handleCancelGeneration">
              {{ t("editor.cancel") }}
            </YeButton>
            <div class="footer-right">
              <YeButton size="sm" :disabled="isStreaming" @click="handleReject">
                {{ t("editor.reject") }}
              </YeButton>
              <YeButton variant="primary" size="sm" :disabled="isStreaming" @click="handleAccept">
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
import { computed, nextTick, ref, watch } from "vue";

import type { YeInputExpose } from "@/components/primitives/exposeTypes";
import YeButton from "@/components/primitives/YeButton.vue";
import YePopover from "@/components/primitives/YePopover.vue";
import YeTextarea from "@/components/primitives/YeTextarea.vue";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { ArrowDownOutlined } from "@/shared/icons/ArrowDownOutlined";
import { LoadingOutlined } from "@/shared/icons/LoadingOutlined";

export interface CustomAiPopoverProps {
  visible?: boolean;
  originalText?: string;
  suggestedText?: string;
  isStreaming?: boolean;
  isExecuting?: boolean;
  position?: { top: number; left: number };
  /** 显式挂载目标容器（独立 createApp 挂载时传入；声明式挂载于 EditorShell 内时可省略自动 inject） */
  portalTarget?: HTMLElement | null;
  /** 兼容函数式挂载目标获取器 */
  getPopupContainer?: () => HTMLElement;
  t?: (key: string) => string;
}

const props = withDefaults(defineProps<CustomAiPopoverProps>(), {
  visible: false,
  originalText: "",
  suggestedText: "",
  isStreaming: false,
  isExecuting: false,
  position: undefined,
  portalTarget: undefined,
  getPopupContainer: undefined,
  t: undefined,
});

const t = props.t ?? useEditorT();

const emit = defineEmits<{
  "update:visible": [value: boolean];
  execute: [prompt: string];
  accept: [];
  reject: [];
  cancel: [];
  cancelGeneration: [];
}>();

let suppressCloseCancel = false;

const promptInputRef = ref<YeInputExpose | null>(null);
const promptInput = ref("");

const resolvedPosition = computed(() => props.position ?? { top: 0, left: 0 });
const resolvedPortalTarget = computed<HTMLElement | null | undefined>(() => {
  if (props.portalTarget !== undefined) return props.portalTarget;
  if (props.getPopupContainer) return props.getPopupContainer();
  return undefined;
});

const handleExecute = () => {
  if (promptInput.value.trim()) {
    emit("execute", promptInput.value.trim());
  }
};

const handleAccept = () => {
  suppressCloseCancel = true;
  emit("accept");
  promptInput.value = "";
};

const handleReject = () => {
  suppressCloseCancel = true;
  emit("reject");
  promptInput.value = "";
};

const handleCancel = () => {
  suppressCloseCancel = true;
  emit("cancel");
  promptInput.value = "";
};

const handleCancelGeneration = () => {
  suppressCloseCancel = true;
  emit("cancelGeneration");
  promptInput.value = "";
};

const handleVisibleChange = (val: boolean) => {
  emit("update:visible", val);
  if (!val) {
    if (!suppressCloseCancel) {
      emit("cancel");
      promptInput.value = "";
    }
    suppressCloseCancel = false;
  }
};

watch(
  () => props.visible,
  (newVal) => {
    if (newVal && !props.isExecuting) {
      nextTick(() => {
        promptInputRef.value?.focus();
      });
    }
  },
  { immediate: true },
);
</script>

<style scoped>
.custom-ai-content {
  min-width: 320px;
  max-width: 500px;
}

.custom-ai-input-stage,
.custom-ai-result-stage {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.custom-ai-header {
  display: flex;
  gap: 8px;
  align-items: center;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--ye-border);
}

.custom-ai-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ye-primary);
}

.custom-ai-prompt-input {
  width: 100%;
}

.custom-ai-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 8px;
  border-top: 1px solid var(--ye-border);
}

.custom-ai-footer:not(:has(.footer-right)) {
  gap: 8px;
  justify-content: flex-end;
}
</style>
