<template>
  <SwitchRoot
    :id="id"
    class="ye-switch-root"
    :model-value="resolvedChecked"
    :disabled="disabled"
    :aria-label="ariaLabel"
    @update:model-value="onUpdate"
  >
    <SwitchThumb class="ye-switch-thumb" />
  </SwitchRoot>
</template>

<script setup lang="ts">
import { SwitchRoot, SwitchThumb } from "reka-ui";
import { computed } from "vue";

export interface YeSwitchProps {
  modelValue?: boolean;
  checked?: boolean;
  id?: string;
  disabled?: boolean;
  ariaLabel?: string;
}

const props = withDefaults(defineProps<YeSwitchProps>(), {
  modelValue: undefined,
  checked: undefined,
  id: undefined,
  disabled: false,
  ariaLabel: undefined,
});

const emit = defineEmits<{
  "update:modelValue": [checked: boolean];
  "update:checked": [checked: boolean];
  change: [checked: boolean];
}>();

const resolvedChecked = computed(() => Boolean(props.checked ?? props.modelValue));

function onUpdate(next: boolean) {
  emit("update:modelValue", next);
  emit("update:checked", next);
  emit("change", next);
}
</script>

<style>
.ye-switch-root {
  position: relative;
  box-sizing: border-box;
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  width: 36px;
  height: 20px;
  padding: 2px;
  appearance: none;
  cursor: pointer;
  background: var(--ye-border-hover);
  border: none;
  border-radius: 999px;
  transition: background-color var(--ye-transition-normal);
}

.ye-switch-root[data-state="checked"] {
  background: var(--ye-primary);
}

.ye-switch-root:focus-visible {
  outline: 2px solid var(--ye-primary);
  outline-offset: 2px;
}

.ye-switch-root:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.ye-switch-thumb {
  display: block;
  width: 16px;
  height: 16px;
  pointer-events: none;
  background: #ffffff;
  border-radius: 50%;
  box-shadow: 0 1px 2px rgb(0 0 0 / 20%);
  transition: transform var(--ye-transition-normal);
}

.ye-switch-thumb[data-state="checked"] {
  background: var(--ye-primary-foreground);
  transform: translateX(16px);
}
</style>
