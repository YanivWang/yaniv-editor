<template>
  <template v-if="!hasContent || disabled">
    <slot />
  </template>
  <TooltipProvider v-else :delay-duration="delayDuration" :disable-hoverable-content="true">
    <span v-if="needsLocalHost" :ref="bindLocalHost" class="ye-local-portal-host" />
    <TooltipRoot :open="effectiveOpen" @update:open="onOpenUpdate">
      <TooltipTrigger as-child>
        <slot />
      </TooltipTrigger>
      <TooltipPortal v-if="portalTarget" :to="portalTarget">
        <TooltipContent
          class="ye-tooltip-content"
          :side="resolvedSide"
          :align="resolvedAlign"
          :side-offset="sideOffset"
        >
          <span class="ye-tooltip-text">
            <slot name="content">{{ title }}</slot>
          </span>
        </TooltipContent>
      </TooltipPortal>
    </TooltipRoot>
  </TooltipProvider>
</template>

<script setup lang="ts">
import {
  TooltipContent,
  TooltipPortal,
  TooltipProvider,
  TooltipRoot,
  TooltipTrigger,
} from "reka-ui";
import { computed, ref, useSlots } from "vue";

import { useResolvedPortalTarget } from "./useResolvedPortalTarget";

defineOptions({
  inheritAttrs: false,
});

export type YeTooltipPlacement =
  "top" | "bottom" | "left" | "right" | "topLeft" | "topRight" | "bottomLeft" | "bottomRight";

export interface YeTooltipProps {
  title?: string;
  placement?: YeTooltipPlacement;
  open?: boolean;
  disabled?: boolean;
  delayDuration?: number;
  sideOffset?: number;
  portalTarget?: HTMLElement | null;
}

const props = withDefaults(defineProps<YeTooltipProps>(), {
  title: "",
  placement: "top",
  open: undefined,
  disabled: false,
  delayDuration: 150,
  sideOffset: 6,
  portalTarget: undefined,
});

const emit = defineEmits<{
  "update:open": [open: boolean];
}>();

const slots = useSlots();
const internalOpen = ref(false);
const effectiveOpen = computed(() => (props.open !== undefined ? props.open : internalOpen.value));

function onOpenUpdate(next: boolean) {
  internalOpen.value = next;
  emit("update:open", next);
}

const { portalTarget, needsLocalHost, bindLocalHost } = useResolvedPortalTarget(
  () => props.portalTarget,
);

const hasContent = computed(() => Boolean(props.title?.trim() || slots.content));

const resolvedSide = computed<"top" | "bottom" | "left" | "right">(() => {
  if (props.placement.startsWith("bottom")) return "bottom";
  if (props.placement === "left") return "left";
  if (props.placement === "right") return "right";
  return "top";
});

const resolvedAlign = computed<"start" | "center" | "end">(() => {
  if (props.placement.endsWith("Left")) return "start";
  if (props.placement.endsWith("Right")) return "end";
  return "center";
});
</script>
