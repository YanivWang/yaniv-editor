<template>
  <button
    :type="htmlType"
    :class="[
      'ye-btn',
      size === 'small' || size === 'sm' ? 'ye-btn--sm' : undefined,
      `ye-btn--${variant}`,
      danger ? 'ye-btn--danger' : undefined,
      iconOnly ? 'ye-btn--icon' : undefined,
      block ? 'ye-btn--block' : undefined,
    ]"
    :disabled="disabled || loading"
    :aria-busy="loading ? 'true' : undefined"
    @mousedown="handleMouseDown"
    @click="handleClick"
  >
    <LoadingOutlined v-if="loading" />
    <slot name="icon" />
    <slot />
  </button>
</template>

<script setup lang="ts">
import { LoadingOutlined } from "@/shared/icons/LoadingOutlined";

export interface YeButtonProps {
  variant?: "default" | "primary" | "text" | "ghost";
  size?: "small" | "sm" | "medium" | "md";
  danger?: boolean;
  disabled?: boolean;
  loading?: boolean;
  iconOnly?: boolean;
  block?: boolean;
  htmlType?: "button" | "submit" | "reset";
  /** 工具栏命令按钮开启，防止按下时夺走编辑器正文焦点 */
  preventFocusOnPress?: boolean;
}

const props = withDefaults(defineProps<YeButtonProps>(), {
  variant: "default",
  size: "md",
  danger: false,
  disabled: false,
  loading: false,
  iconOnly: false,
  block: false,
  htmlType: "button",
  preventFocusOnPress: false,
});

const emit = defineEmits<{
  click: [event: MouseEvent];
}>();

function handleMouseDown(event: MouseEvent) {
  if (props.preventFocusOnPress) {
    event.preventDefault();
  }
}

function handleClick(event: MouseEvent) {
  if (props.disabled || props.loading) return;
  emit("click", event);
}
</script>
