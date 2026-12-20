<template>
  <div class="ye-segmented" role="radiogroup" :aria-label="ariaLabel">
    <button
      v-for="(opt, idx) in normalizedOptions"
      :key="String(opt.value)"
      :ref="(el) => setItemRef(idx, el as HTMLButtonElement | null)"
      type="button"
      role="radio"
      :class="['ye-segmented__item', { 'is-active': opt.value === currentValue }]"
      :aria-checked="opt.value === currentValue ? 'true' : 'false'"
      :tabindex="isFocusableIndex(idx) ? 0 : -1"
      :disabled="disabled || opt.disabled"
      @click="selectOption(opt)"
      @keydown="onKeyDown($event, idx)"
    >
      {{ opt.label }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";

export interface YeSegmentedOption<T extends string | number = string> {
  label: string;
  value: T;
  disabled?: boolean;
}

export interface YeSegmentedProps<T extends string | number = string> {
  modelValue?: T;
  value?: T;
  options: ReadonlyArray<YeSegmentedOption<T> | T>;
  disabled?: boolean;
  ariaLabel?: string;
}

const props = withDefaults(defineProps<YeSegmentedProps<string | number>>(), {
  modelValue: undefined,
  value: undefined,
  disabled: false,
  ariaLabel: undefined,
});

const emit = defineEmits<{
  "update:modelValue": [value: string | number];
  "update:value": [value: string | number];
  change: [value: string | number];
}>();

const itemRefs = ref<Array<HTMLButtonElement | null>>([]);

function setItemRef(index: number, el: HTMLButtonElement | null) {
  itemRefs.value[index] = el;
}

const normalizedOptions = computed<YeSegmentedOption<string | number>[]>(() =>
  props.options.map((opt) =>
    typeof opt === "object" && opt !== null ? opt : { label: String(opt), value: opt },
  ),
);

const currentValue = computed(() => props.value ?? props.modelValue);

function isFocusableIndex(idx: number): boolean {
  const activeIdx = normalizedOptions.value.findIndex(
    (opt) => opt.value === currentValue.value && !opt.disabled,
  );
  if (activeIdx >= 0) return idx === activeIdx;
  const firstEnabled = normalizedOptions.value.findIndex((opt) => !opt.disabled);
  return idx === firstEnabled;
}

function selectOption(opt: YeSegmentedOption<string | number>) {
  if (props.disabled || opt.disabled || opt.value === currentValue.value) return;
  emit("update:modelValue", opt.value);
  emit("update:value", opt.value);
  emit("change", opt.value);
}

function onKeyDown(event: KeyboardEvent, currentIdx: number) {
  if (props.disabled) return;
  const len = normalizedOptions.value.length;
  if (len === 0) return;

  let step = 0;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") step = 1;
  else if (event.key === "ArrowLeft" || event.key === "ArrowUp") step = -1;
  if (step === 0) return;

  event.preventDefault();
  for (let offset = 1; offset <= len; offset += 1) {
    const nextIdx = (currentIdx + step * offset + len) % len;
    const candidate = normalizedOptions.value[nextIdx];
    if (!candidate.disabled) {
      selectOption(candidate);
      itemRefs.value[nextIdx]?.focus();
      break;
    }
  }
}
</script>

<style>
.ye-segmented {
  display: inline-flex;
  gap: 2px;
  align-items: center;
  padding: 2px;
  background: var(--ye-bg-secondary);
  border: 1px solid var(--ye-border);
  border-radius: var(--ye-radius-sm);
}

.ye-segmented__item {
  height: 26px;
  padding: 0 10px;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  color: var(--ye-text-secondary);
  white-space: nowrap;
  appearance: none;
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: calc(var(--ye-radius-sm) - 1px);
  transition:
    background-color var(--ye-transition-fast),
    color var(--ye-transition-fast),
    box-shadow var(--ye-transition-fast);
}

.ye-segmented__item:hover:not(:disabled) {
  color: var(--ye-text);
}

.ye-segmented__item.is-active {
  color: var(--ye-text);
  background: var(--ye-bg);
  box-shadow: 0 1px 2px rgb(0 0 0 / 8%);
}

.ye-segmented__item:focus-visible {
  outline: 2px solid var(--ye-primary);
  outline-offset: -1px;
}

.ye-segmented__item:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}
</style>
