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
      <div class="ai-suggestion-content">
        <div class="ai-suggestion-header">
          <span class="ai-suggestion-title">{{ t("editor.aiSuggestion") }}</span>
          <LoadingOutlined v-if="isStreaming" class="ai-loading-icon" />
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
              {{ originalText ? t("editor.suggestedText") : t("editor.aiContinueWriting") }}
            </div>
            <div class="text-content">{{ suggestedText || t("editor.generating") }}</div>
          </div>
        </div>

        <div class="ai-suggestion-footer">
          <YeButton size="sm" :disabled="isStreaming" @click="handleCancel">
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
    </template>
  </YePopover>
</template>

<script setup lang="ts">
import { computed } from "vue";

import YeButton from "@/components/primitives/YeButton.vue";
import YePopover from "@/components/primitives/YePopover.vue";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { ArrowDownOutlined } from "@/shared/icons/ArrowDownOutlined";
import { LoadingOutlined } from "@/shared/icons/LoadingOutlined";

export interface AiSuggestionPopoverProps {
  visible?: boolean;
  originalText?: string;
  suggestedText?: string;
  isStreaming?: boolean;
  position?: { top: number; left: number };
  /** 显式挂载目标容器（独立 createApp 挂载时传入；声明式挂载于 EditorShell 内时可省略自动 inject） */
  portalTarget?: HTMLElement | null;
  /** 兼容函数式挂载目标获取器 */
  getPopupContainer?: () => HTMLElement;
  /**
   * 文案解析器。挂在编辑器组件树内时不必传，组件自己 inject 实例 locale；
   * 由 `aiSuggestionManager` 独立 createApp 挂载时显式传入。
   */
  t?: (key: string) => string;
}

const props = withDefaults(defineProps<AiSuggestionPopoverProps>(), {
  visible: false,
  originalText: "",
  suggestedText: "",
  isStreaming: false,
  position: undefined,
  portalTarget: undefined,
  getPopupContainer: undefined,
  t: undefined,
});

const t = props.t ?? useEditorT();

const emit = defineEmits<{
  "update:visible": [value: boolean];
  accept: [];
  reject: [];
  cancel: [];
}>();

let suppressCloseCancel = false;

const resolvedPosition = computed(() => props.position ?? { top: 0, left: 0 });
const resolvedPortalTarget = computed<HTMLElement | null | undefined>(() => {
  if (props.portalTarget !== undefined) return props.portalTarget;
  if (props.getPopupContainer) return props.getPopupContainer();
  return undefined;
});

const handleAccept = () => {
  suppressCloseCancel = true;
  emit("accept");
};

const handleReject = () => {
  suppressCloseCancel = true;
  emit("reject");
};

const handleCancel = () => {
  suppressCloseCancel = true;
  emit("cancel");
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

<style scoped>
.ai-suggestion-content {
  min-width: 300px;
  max-width: 500px;
}

.ai-suggestion-header {
  display: flex;
  gap: 8px;
  align-items: center;
  padding-bottom: 8px;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--ye-border);
}

.ai-suggestion-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ye-primary);
}

.ai-suggestion-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 12px;
}

.ai-suggestion-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 8px;
  border-top: 1px solid var(--ye-border);
}
</style>
