<template>
  <span class="ye-popover-host" style="display: contents">
    <span v-if="needsLocalHost" :ref="bindLocalHost" class="ye-local-portal-host" />
    <PopoverRoot :open="modelOpen" :modal="false" @update:open="handleOpenChange">
      <PopoverAnchor v-if="virtualReference" :reference="virtualReference" />
      <YeTooltip
        v-else-if="tooltip"
        :title="tooltip"
        :placement="tooltipPlacement"
        :open="modelOpen ? false : undefined"
        :portal-target="portalTarget"
      >
        <PopoverTrigger as-child>
          <slot />
        </PopoverTrigger>
      </YeTooltip>
      <PopoverTrigger v-else as-child>
        <slot />
      </PopoverTrigger>

      <PopoverPortal v-if="portalTarget && modelOpen" :to="portalTarget" force-mount>
        <PopoverContent
          force-mount
          :class="['ye-popover-content', contentClass]"
          :style="contentStyle"
          :side="resolvedSide"
          :align="resolvedAlign"
          :side-offset="sideOffset"
          :collision-padding="8"
          @open-auto-focus="handleOpenAutoFocus"
          @close-auto-focus="onCloseAutoFocus"
          @escape-key-down="onEscapeKeyDown"
          @interact-outside="onInteractOutside"
        >
          <slot name="content" />
        </PopoverContent>
      </PopoverPortal>
    </PopoverRoot>
  </span>
</template>

<script setup lang="ts">
import { PopoverAnchor, PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from "reka-ui";
import { computed, ref, watch, type CSSProperties } from "vue";

import { useEditorFocusRestore } from "./useEditorFocusRestore";
import { useResolvedPortalTarget } from "./useResolvedPortalTarget";
import YeTooltip, { type YeTooltipPlacement } from "./YeTooltip.vue";

defineOptions({
  inheritAttrs: false,
});

export type YePopoverPlacement =
  "top" | "bottom" | "left" | "right" | "topLeft" | "topRight" | "bottomLeft" | "bottomRight";

export interface YePopoverProps {
  open?: boolean;
  defaultOpen?: boolean;
  placement?: YePopoverPlacement;
  sideOffset?: number;
  contentClass?: string;
  contentStyle?: CSSProperties | string;
  /** 虚拟坐标锚点（如 AI 选区浮层），设置后无需渲染 PopoverTrigger */
  virtualPosition?: { top: number; left: number } | null;
  /** 打开时是否将焦点移入浮层（纯按钮调色盘可设为 false 保持正文焦点；含输入框时设为 true） */
  trapOpenFocus?: boolean;
  /** 点击外部是否自动关闭（流式 AI 生成浮层可设为 false 防误触关闭） */
  dismissOnOutside?: boolean;
  /** 可选悬停提示文本（开启后自动按 reka-ui asChild 规范共享同一触发器，且浮层打开时自动抑制提示） */
  tooltip?: string;
  tooltipPlacement?: YeTooltipPlacement;
  portalTarget?: HTMLElement | null;
  /** 显式指定触发器 DOM（如工具栏按钮带 `@mousedown.prevent` 时确保 Esc 关闭仍精准归还焦点至触发按钮） */
  triggerEl?: HTMLElement | null;
}

const props = withDefaults(defineProps<YePopoverProps>(), {
  open: undefined,
  defaultOpen: false,
  placement: "bottomLeft",
  sideOffset: 6,
  contentClass: "",
  contentStyle: undefined,
  virtualPosition: null,
  trapOpenFocus: true,
  dismissOnOutside: true,
  tooltip: "",
  tooltipPlacement: "top",
  portalTarget: undefined,
  triggerEl: undefined,
});

const emit = defineEmits<{
  "update:open": [open: boolean];
  openChange: [open: boolean];
  openAutoFocus: [event: Event];
  escapeKeyDown: [event: KeyboardEvent];
  interactOutside: [event: Event];
}>();

const internalOpen = ref(props.defaultOpen);
const modelOpen = computed(() => (props.open !== undefined ? props.open : internalOpen.value));

const { portalTarget, needsLocalHost, bindLocalHost } = useResolvedPortalTarget(
  () => props.portalTarget,
);
const focusRestore = useEditorFocusRestore();

watch(
  modelOpen,
  (next, _prev, onCleanup) => {
    focusRestore.onOverlayOpenChange(next, props.triggerEl);
    if (next && !props.trapOpenFocus && typeof document !== "undefined") {
      const onEsc = (e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        focusRestore.markCancelClose();
        emit("escapeKeyDown", e);
        handleOpenChange(false);
      };
      document.addEventListener("keydown", onEsc, true);
      onCleanup(() => document.removeEventListener("keydown", onEsc, true));
    }
  },
  { immediate: true },
);

const virtualReference = computed(() => {
  const pos = props.virtualPosition;
  if (!pos) return null;
  return {
    getBoundingClientRect: (): DOMRect => ({
      width: 0,
      height: 0,
      top: pos.top,
      bottom: pos.top,
      left: pos.left,
      right: pos.left,
      x: pos.left,
      y: pos.top,
      toJSON: () => ({}),
    }),
  };
});

const resolvedSide = computed<"top" | "bottom" | "left" | "right">(() => {
  if (props.placement.startsWith("top")) return "top";
  if (props.placement === "left") return "left";
  if (props.placement === "right") return "right";
  return "bottom";
});

const resolvedAlign = computed<"start" | "center" | "end">(() => {
  if (props.placement.endsWith("Left")) return "start";
  if (props.placement.endsWith("Right")) return "end";
  return "center";
});

function handleOpenChange(next: boolean) {
  internalOpen.value = next;
  emit("update:open", next);
  emit("openChange", next);
}

function handleOpenAutoFocus(event: Event) {
  emit("openAutoFocus", event);
  if (!event.defaultPrevented && !props.trapOpenFocus) {
    event.preventDefault();
  }
}

function onEscapeKeyDown(event: KeyboardEvent) {
  focusRestore.markCancelClose();
  emit("escapeKeyDown", event);
}

function onInteractOutside(event: Event) {
  emit("interactOutside", event);
  if (!props.dismissOnOutside) {
    event.preventDefault();
    return;
  }
  focusRestore.markOutsideClose();
}

function onCloseAutoFocus(event: Event) {
  focusRestore.handleCloseAutoFocus(event, props.triggerEl);
}

defineExpose({
  runCommandAndClose: (commandFn: () => void, opts?: { restoreSelection?: boolean }) =>
    focusRestore.runCommandAndClose(() => handleOpenChange(false), commandFn, opts),
  markCancelClose: focusRestore.markCancelClose,
  restoreEditorSelection: focusRestore.restoreEditorSelection,
});
</script>
