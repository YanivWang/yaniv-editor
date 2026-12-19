<template>
  <SelectRoot
    :open="open"
    :model-value="encodedValue"
    :disabled="disabled"
    @update:open="onOpenChange"
    @update:model-value="onModelValueUpdate"
  >
    <span v-if="needsLocalHost" :ref="bindLocalHost" class="ye-local-portal-host" />
    <SelectTrigger
      :id="id"
      :class="[
        'ye-select-trigger',
        size === 'small' || size === 'sm' ? 'ye-select-trigger--sm' : undefined,
        triggerClass,
      ]"
      :style="$attrs.style as any"
      :aria-label="ariaLabel"
      @pointerdown="onTriggerPointerDown"
      @click="onTriggerFallbackClick"
    >
      <span class="ye-select-trigger__value">
        <SelectValue :placeholder="placeholder">
          {{ selectedOptionLabel }}
        </SelectValue>
      </span>
      <DownOutlined class="ye-select-trigger__arrow" />
    </SelectTrigger>

    <SelectPortal v-if="portalTarget && open" :to="portalTarget" force-mount>
      <SelectContent
        force-mount
        :body-lock="false"
        :class="['ye-select-content', contentClass]"
        position="popper"
        :side-offset="4"
        @close-auto-focus="onCloseAutoFocus"
      >
        <SelectViewport>
          <SelectItem
            v-for="opt in normalizedOptions"
            :key="opt.encodedValue"
            class="ye-select-item"
            :value="opt.encodedValue"
            :disabled="opt.disabled"
            :title="opt.label"
          >
            <div class="ye-select-item__body">
              <SelectItemText>{{ opt.label }}</SelectItemText>
              <span v-if="opt.description" class="ye-select-item__desc">
                {{ opt.description }}
              </span>
            </div>
            <SelectItemIndicator class="ye-select-item__check">
              <CheckOutlined />
            </SelectItemIndicator>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>

<script setup lang="ts">
import {
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectPortal,
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectViewport,
} from "reka-ui";
import { computed, ref } from "vue";

import { CheckOutlined } from "@/shared/icons/CheckOutlined";
import { DownOutlined } from "@/shared/icons/DownOutlined";

import { useResolvedPortalTarget } from "./useResolvedPortalTarget";

import type { AcceptableValue } from "reka-ui";

defineOptions({
  inheritAttrs: false,
});

const EMPTY_VALUE_SENTINEL = "__ye_select_empty__";

export interface YeSelectOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface YeSelectProps {
  modelValue?: string;
  value?: string;
  options: ReadonlyArray<YeSelectOption>;
  id?: string;
  size?: "small" | "sm" | "medium" | "md";
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  triggerClass?: string;
  contentClass?: string;
  /** 选中后不让触发器抢回焦点（如代码块语言切换后保持聚焦或自定义焦点） */
  suppressCloseAutoFocus?: boolean;
  portalTarget?: HTMLElement | null;
}

const props = withDefaults(defineProps<YeSelectProps>(), {
  modelValue: undefined,
  value: undefined,
  id: undefined,
  size: "md",
  placeholder: "",
  disabled: false,
  ariaLabel: undefined,
  triggerClass: "",
  contentClass: "",
  suppressCloseAutoFocus: false,
  portalTarget: undefined,
});

const emit = defineEmits<{
  "update:modelValue": [value: string];
  "update:value": [value: string];
  change: [value: string];
  openChange: [open: boolean];
}>();

const open = ref(false);
let openedByPointer = false;
let selectedInCurrentOpen = false;
const { portalTarget, needsLocalHost, bindLocalHost } = useResolvedPortalTarget(
  () => props.portalTarget,
);

function onTriggerPointerDown() {
  openedByPointer = true;
}

function onTriggerFallbackClick() {
  if (!openedByPointer && !props.disabled) {
    onOpenChange(!open.value);
  }
  openedByPointer = false;
}

function encodeVal(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  return raw === "" ? EMPTY_VALUE_SENTINEL : raw;
}

function decodeVal(encoded: string): string {
  return encoded === EMPTY_VALUE_SENTINEL ? "" : encoded;
}

const currentRawValue = computed(() => props.value ?? props.modelValue);
const encodedValue = computed(() => encodeVal(currentRawValue.value));

const normalizedOptions = computed(() =>
  props.options.map((opt) => ({
    ...opt,
    encodedValue: opt.value === "" ? EMPTY_VALUE_SENTINEL : opt.value,
  })),
);

const selectedOptionLabel = computed(() => {
  const cur = currentRawValue.value;
  if (cur === undefined) return "";
  return props.options.find((opt) => opt.value === cur)?.label ?? cur;
});

function onOpenChange(next: boolean) {
  if (next) {
    selectedInCurrentOpen = false;
  }
  open.value = next;
  emit("openChange", next);
}

function onModelValueUpdate(val: AcceptableValue) {
  if (typeof val !== "string" && typeof val !== "number") return;
  selectedInCurrentOpen = true;
  const decoded = decodeVal(String(val));
  emit("update:modelValue", decoded);
  emit("update:value", decoded);
  emit("change", decoded);
}

function onCloseAutoFocus(event: Event) {
  if (props.suppressCloseAutoFocus && selectedInCurrentOpen) {
    event.preventDefault();
  }
  selectedInCurrentOpen = false;
}
</script>
