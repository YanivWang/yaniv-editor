<template>
  <DialogRoot :open="open" :modal="modal" @update:open="handleOpenChange">
    <span v-if="needsLocalHost" :ref="bindLocalHost" class="ye-local-portal-host" />
    <DialogPortal v-if="portalTarget && open" :to="portalTarget" defer force-mount>
      <DialogOverlay v-if="modal" force-mount class="ye-dialog-overlay" />
      <div
        :class="[
          'ye-dialog-positioner',
          modal ? 'ye-dialog-positioner--modal' : undefined,
          wrapClassName,
        ]"
      >
        <DialogContent
          force-mount
          :class="[
            'ye-dialog-content',
            !modal ? 'ye-dialog-content--non-modal' : undefined,
            contentClass,
          ]"
          :style="resolvedContentStyle"
          :aria-modal="modal ? 'true' : undefined"
          @open-auto-focus="onOpenAutoFocus"
          @escape-key-down="onEscapeKeyDown"
          @pointer-down-outside="onPointerDownOutside"
          @interact-outside="onInteractOutside"
          @close-auto-focus="onCloseAutoFocus"
        >
          <div v-if="title || $slots.title || closable" class="ye-dialog-header">
            <DialogTitle class="ye-dialog-title">
              <slot name="title">{{ title }}</slot>
            </DialogTitle>
            <DialogClose
              v-if="closable"
              class="ye-dialog-close"
              type="button"
              :aria-label="closeLabel"
              @click="onCloseButtonClick"
            >
              <CloseOutlined />
            </DialogClose>
          </div>
          <DialogTitle v-else class="ye-sr-only">{{ closeLabel }}</DialogTitle>

          <DialogDescription :class="description ? 'ye-dialog-description' : 'ye-sr-only'">
            {{ description || title || closeLabel }}
          </DialogDescription>

          <div class="ye-dialog-body">
            <slot />
          </div>

          <div v-if="showFooter" class="ye-dialog-footer">
            <slot name="footer">
              <YeButton v-if="showCancel" variant="default" @click="onCancelClick">
                {{ resolvedCancelText }}
              </YeButton>
              <YeButton
                variant="primary"
                :danger="okDanger"
                :disabled="okDisabled"
                :loading="confirmLoading"
                @click="onOkClick"
              >
                {{ resolvedOkText }}
              </YeButton>
            </slot>
          </div>
        </DialogContent>
      </div>
    </DialogPortal>
  </DialogRoot>
</template>

<script setup lang="ts">
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from "reka-ui";
import { computed, watch, type CSSProperties } from "vue";

import { useEditorLocaleOptional } from "@/core/infra/useEditorLocale";
import { CloseOutlined } from "@/shared/icons/CloseOutlined";

import { useEditorFocusRestore } from "./useEditorFocusRestore";
import { useResolvedPortalTarget } from "./useResolvedPortalTarget";
import YeButton from "./YeButton.vue";

defineOptions({
  inheritAttrs: false,
});

export interface YeDialogProps {
  open: boolean;
  title?: string;
  description?: string;
  /** 必填无障碍关闭按钮标签（须由调用方传入本地化文案，严禁硬编码英文） */
  closeLabel: string;
  width?: number | string;
  modal?: boolean;
  closable?: boolean;
  maskClosable?: boolean;
  /** 传 `false` 隐藏底部操作区 */
  showFooter?: boolean;
  showCancel?: boolean;
  okText?: string;
  cancelText?: string;
  okDisabled?: boolean;
  okDanger?: boolean;
  confirmLoading?: boolean;
  wrapClassName?: string;
  contentClass?: string;
  contentStyle?: CSSProperties;
  portalTarget?: HTMLElement | null;
}

const props = withDefaults(defineProps<YeDialogProps>(), {
  title: "",
  description: "",
  width: 520,
  modal: true,
  closable: true,
  maskClosable: true,
  showFooter: true,
  showCancel: true,
  okText: "",
  cancelText: "",
  okDisabled: false,
  okDanger: false,
  confirmLoading: false,
  wrapClassName: "yaniv-editor-modal",
  contentClass: "",
  contentStyle: undefined,
  portalTarget: undefined,
});

const emit = defineEmits<{
  "update:open": [open: boolean];
  openAutoFocus: [event: Event];
  ok: [];
  cancel: [];
}>();

const localeCtx = useEditorLocaleOptional();
const { portalTarget, needsLocalHost, bindLocalHost } = useResolvedPortalTarget(
  () => props.portalTarget,
);
const focusRestore = useEditorFocusRestore();

watch(
  () => props.open,
  (next) => {
    focusRestore.onOverlayOpenChange(next);
  },
  { immediate: true },
);

const resolvedContentStyle = computed<CSSProperties>(() => {
  const maxWidth = typeof props.width === "number" ? `${props.width}px` : props.width;
  return { maxWidth, ...props.contentStyle };
});

const resolvedOkText = computed(() => props.okText || localeCtx?.t("editor.confirm") || "OK");
const resolvedCancelText = computed(
  () => props.cancelText || localeCtx?.t("editor.cancel") || "Cancel",
);

function handleOpenChange(next: boolean) {
  if (next === props.open) return;
  emit("update:open", next);
  if (!next && focusRestore.closeIntent.value !== "command") {
    emit("cancel");
  }
}

/** DialogClose 自身会触发 DialogRoot @update:open(false)，此处仅标记取消意图以避免双重 emit */
function onCloseButtonClick() {
  focusRestore.markCancelClose();
}

function onCancelClick() {
  focusRestore.markCancelClose();
  if (props.open) {
    emit("cancel");
    emit("update:open", false);
  }
}

function onOkClick() {
  if (props.okDisabled || props.confirmLoading) return;
  emit("ok");
}

function onEscapeKeyDown() {
  focusRestore.markCancelClose();
}

function onPointerDownOutside(event: Event) {
  if (!props.modal || !props.maskClosable) {
    event.preventDefault();
    return;
  }
  focusRestore.markOutsideClose();
}

function onInteractOutside(event: Event) {
  if (!props.modal || !props.maskClosable) {
    event.preventDefault();
    return;
  }
  focusRestore.markOutsideClose();
}

function onCloseAutoFocus(event: Event) {
  focusRestore.handleCloseAutoFocus(event);
}

/**
 * 接管 reka-ui FocusScope 挂载首焦：
 * - 优先透传 `openAutoFocus` 给调用方；若调用方已 `event.preventDefault()`（如输入类弹窗显式聚焦输入框），直接尊重；
 * - 否则阻止 FocusScope 默认将首焦打到 DOM 首个可 Tab 子元素（即 header 中的 `.ye-dialog-close` 关闭按钮，
 *   那会导致从正文或下拉菜单打开弹窗时右上角关闭按钮直接亮起 `:focus-visible` 焦点环，且误按 Enter/Space 会立刻关闭弹窗），
 *   改为将初始焦点落到 `DialogContent` 容器自身（`role="dialog"`、`tabindex="-1"`，无视觉焦点环，
 *   同时完整保留读屏播报、`Esc` 关闭、焦点陷阱与 `Tab` 键盘导航）。
 */
function onOpenAutoFocus(event: Event) {
  emit("openAutoFocus", event);
  if (event.defaultPrevented) return;

  event.preventDefault();
  const contentEl = event.target instanceof HTMLElement ? event.target : event.currentTarget;
  if (contentEl instanceof HTMLElement) {
    contentEl.focus({ preventScroll: true });
  }
}

defineExpose({
  runCommandAndClose: (commandFn: () => void, opts?: { restoreSelection?: boolean }) =>
    focusRestore.runCommandAndClose(() => emit("update:open", false), commandFn, opts),
  markCancelClose: focusRestore.markCancelClose,
  restoreEditorSelection: focusRestore.restoreEditorSelection,
});
</script>
