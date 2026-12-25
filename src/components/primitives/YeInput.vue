<template>
  <div
    :class="[
      'ye-input-wrap',
      size === 'small' || size === 'sm' ? 'ye-input-wrap--sm' : undefined,
      disabled ? 'is-disabled' : undefined,
    ]"
  >
    <slot name="prefix" />
    <input
      :id="id"
      ref="inputRef"
      class="ye-input"
      :type="type"
      :value="value ?? modelValue ?? ''"
      :placeholder="placeholder"
      :disabled="disabled"
      :readonly="readonly"
      :maxlength="maxlength"
      :aria-label="ariaLabel"
      @input="onInput"
      @change="emit('change', $event)"
      @keydown="onKeyDown"
      @focus="emit('focus', $event)"
      @blur="emit('blur', $event)"
    />
    <button
      v-if="allowClear && !disabled && !readonly && Boolean(value ?? modelValue)"
      type="button"
      class="ye-input-clear"
      :aria-label="resolvedClearLabel"
      @mousedown.prevent
      @click="onClear"
    >
      <CloseCircleOutlined />
    </button>
    <slot name="suffix" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";

import { useEditorLocaleOptional } from "@/core/infra/useEditorLocale";
import { CloseCircleOutlined } from "@/shared/icons/CloseCircleOutlined";

export interface YeInputProps {
  modelValue?: string;
  /** 兼容 `:value` + `@update:value` 调用方式 */
  value?: string;
  id?: string;
  type?: "text" | "password" | "url" | "search" | "email" | "number";
  size?: "small" | "sm" | "medium" | "md";
  placeholder?: string;
  disabled?: boolean;
  readonly?: boolean;
  allowClear?: boolean;
  clearLabel?: string;
  maxlength?: number;
  ariaLabel?: string;
}

const props = withDefaults(defineProps<YeInputProps>(), {
  modelValue: undefined,
  value: undefined,
  id: undefined,
  type: "text",
  size: "md",
  placeholder: "",
  disabled: false,
  readonly: false,
  allowClear: false,
  clearLabel: "",
  maxlength: undefined,
  ariaLabel: undefined,
});

const emit = defineEmits<{
  "update:modelValue": [value: string];
  "update:value": [value: string];
  input: [event: Event];
  change: [event: Event];
  pressEnter: [event: KeyboardEvent];
  keydown: [event: KeyboardEvent];
  focus: [event: FocusEvent];
  blur: [event: FocusEvent];
}>();

const localeCtx = useEditorLocaleOptional();
const inputRef = ref<HTMLInputElement | null>(null);

const resolvedClearLabel = computed(
  () => props.clearLabel || localeCtx?.t("editor.clearInput") || "Clear input",
);

function onInput(event: Event) {
  const next = (event.target as HTMLInputElement).value;
  emit("update:modelValue", next);
  emit("update:value", next);
  emit("input", event);
}

function onClear() {
  emit("update:modelValue", "");
  emit("update:value", "");
  inputRef.value?.focus();
}

function onKeyDown(event: KeyboardEvent) {
  emit("keydown", event);
  if (event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    event.stopPropagation();
    emit("pressEnter", event);
  }
}

defineExpose({
  focus: () => inputRef.value?.focus(),
  blur: () => inputRef.value?.blur(),
  select: () => inputRef.value?.select(),
  inputElement: inputRef,
});
</script>
