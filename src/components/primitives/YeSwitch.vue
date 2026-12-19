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
