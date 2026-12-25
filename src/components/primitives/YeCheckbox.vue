<template>
  <label :class="['ye-checkbox-label', disabled ? 'is-disabled' : undefined]">
    <CheckboxRoot
      class="ye-checkbox-root"
      :model-value="resolvedChecked"
      :disabled="disabled"
      :aria-label="ariaLabel"
      @update:model-value="onUpdate"
    >
      <CheckboxIndicator class="ye-checkbox-indicator">
        <CheckOutlined />
      </CheckboxIndicator>
    </CheckboxRoot>
    <span v-if="$slots.default" class="ye-checkbox-text">
      <slot />
    </span>
  </label>
</template>

<script setup lang="ts">
import { CheckboxIndicator, CheckboxRoot } from "reka-ui";
import { computed } from "vue";

import { CheckOutlined } from "@/shared/icons/CheckOutlined";

export interface YeCheckboxProps {
  modelValue?: boolean;
  checked?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}

const props = withDefaults(defineProps<YeCheckboxProps>(), {
  modelValue: undefined,
  checked: undefined,
  disabled: false,
  ariaLabel: undefined,
});

const emit = defineEmits<{
  "update:modelValue": [checked: boolean];
  "update:checked": [checked: boolean];
  change: [checked: boolean];
}>();

const resolvedChecked = computed(() => Boolean(props.checked ?? props.modelValue));

function onUpdate(val: boolean | "indeterminate") {
  const next = val === true;
  emit("update:modelValue", next);
  emit("update:checked", next);
  emit("change", next);
}
</script>

<style>
.ye-checkbox-label {
  display: inline-flex;
  gap: 8px;
  align-items: center;
  font-family: var(--ye-font-family);
  font-size: 13px;
  line-height: 1.4;
  color: var(--ye-text);
  cursor: pointer;
  user-select: none;
}

.ye-checkbox-label.is-disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.ye-checkbox-root {
  box-sizing: border-box;
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  color: var(--ye-primary-foreground);
  appearance: none;
  cursor: inherit;
  background: var(--ye-bg);
  border: 1px solid var(--ye-border-hover);
  border-radius: 4px;
  transition:
    background-color var(--ye-transition-fast),
    border-color var(--ye-transition-fast);
}

.ye-checkbox-root[data-state="checked"] {
  background: var(--ye-primary);
  border-color: var(--ye-primary);
}

.ye-checkbox-root:focus-visible {
  outline: 2px solid var(--ye-primary);
  outline-offset: 1px;
}

.ye-checkbox-indicator {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  line-height: 1;
}
</style>
