<template>
  <textarea
    :id="id"
    ref="textareaRef"
    class="ye-textarea"
    :rows="rows"
    :value="value ?? modelValue ?? ''"
    :placeholder="placeholder"
    :disabled="disabled"
    :readonly="readonly"
    :maxlength="maxlength"
    :aria-label="ariaLabel"
    @input="onInput"
    @keydown="emit('keydown', $event)"
    @focus="emit('focus', $event)"
    @blur="emit('blur', $event)"
  />
</template>

<script setup lang="ts">
import { ref } from "vue";

export interface YeTextareaProps {
  modelValue?: string;
  value?: string;
  id?: string;
  rows?: number;
  placeholder?: string;
  disabled?: boolean;
  readonly?: boolean;
  maxlength?: number;
  ariaLabel?: string;
}

withDefaults(defineProps<YeTextareaProps>(), {
  modelValue: undefined,
  value: undefined,
  id: undefined,
  rows: 3,
  placeholder: "",
  disabled: false,
  readonly: false,
  maxlength: undefined,
  ariaLabel: undefined,
});

const emit = defineEmits<{
  "update:modelValue": [value: string];
  "update:value": [value: string];
  keydown: [event: KeyboardEvent];
  focus: [event: FocusEvent];
  blur: [event: FocusEvent];
}>();

const textareaRef = ref<HTMLTextAreaElement | null>(null);

function onInput(event: Event) {
  const next = (event.target as HTMLTextAreaElement).value;
  emit("update:modelValue", next);
  emit("update:value", next);
}

defineExpose({
  focus: () => textareaRef.value?.focus(),
  blur: () => textareaRef.value?.blur(),
  textareaElement: textareaRef,
});
</script>
