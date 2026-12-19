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
