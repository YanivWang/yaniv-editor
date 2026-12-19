<template>
  <span class="ye-dropdown-host" style="display: contents">
    <span v-if="needsLocalHost" :ref="bindLocalHost" class="ye-local-portal-host" />
    <DropdownMenuRoot :open="dropdownOpen" :modal="false" @update:open="handleOpenChange">
      <YeTooltip
        :title="title"
        placement="top"
        :open="dropdownOpen ? false : undefined"
        :disabled="!title"
      >
        <DropdownMenuTrigger as-child>
          <button
            ref="triggerRef"
            type="button"
            :class="['ye-dropdown-btn', { 'is-active': active }]"
            :aria-label="title || label"
            aria-haspopup="menu"
            :aria-expanded="dropdownOpen ? 'true' : 'false'"
            @mousedown.prevent
          >
            <span class="ye-dropdown-btn__content">
              <component :is="icon" v-if="icon" class="ye-dropdown-btn__icon" />
              <span v-if="label" class="ye-dropdown-btn__label">{{ label }}</span>
              <DownOutlined class="ye-dropdown-btn__arrow" />
            </span>
          </button>
        </DropdownMenuTrigger>
      </YeTooltip>

      <DropdownMenuPortal v-if="portalTarget && dropdownOpen" :to="portalTarget" force-mount>
        <DropdownMenuContent
          force-mount
          :class="['ye-dropdown-content', 'ye-dropdown-overlay', overlayClassName]"
          :side="resolvedSide"
          :align="resolvedAlign"
          :side-offset="4"
          @close-auto-focus="onCloseAutoFocus"
          @escape-key-down="onEscapeKeyDown"
          @interact-outside="onInteractOutside"
        >
          <template v-for="item in items" :key="item.key">
            <DropdownMenuSeparator v-if="item.type === 'divider'" class="ye-dropdown-separator" />

            <DropdownMenuItem
              v-else-if="isSplitHoverItem(item)"
              :key="item.key + ':split-hover'"
              class="ye-dropdown-item ye-dropdown-item--split"
              :data-split-item-key="item.key"
              @focus="onSplitRowEnter(item)"
              @blur="onSplitRowLeave(item)"
              @select.prevent="onSplitItemSelect(item)"
              @keydown.right.prevent.stop="openSplitByKeyboard(item)"
            >
              <slot
                name="split-item"
                :item="item"
                :on-primary-click="() => onSplitPrimary(item)"
                :on-child-select="onSplitChildSelect"
              >
                <!--
                分裂菜单项容器：自身无语义，鼠标进出仅用于控制子菜单延时开合；
                键盘路径由内部两个 button 的 focusin / focusout 承担。
              -->
                <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
                <div
                  class="ye-dropdown-split"
                  @mouseenter="onSplitRowEnter(item)"
                  @mouseleave="onSplitRowLeave(item)"
                  @focusin="onSplitRowEnter(item)"
                  @focusout="onSplitRowLeave(item)"
                >
                  <button
                    type="button"
                    class="ye-dropdown-split__main"
                    @click.stop="onSplitPrimary(item)"
                  >
                    <component
                      :is="item.icon"
                      v-if="item.icon"
                      class="ye-dropdown-menu-item__icon"
                    />
                    <span class="ye-dropdown-menu-item__label">{{ item.label }}</span>
                  </button>

                  <YePopover
                    :open="isSplitOverlayOpen(item)"
                    placement="right"
                    :trap-open-focus="false"
                    :portal-target="portalTarget"
                    content-class="ye-dropdown-content ye-dropdown-split-popover"
                    @update:open="(open: boolean) => onSplitOverlayOpenChange(item, open)"
                  >
                    <button
                      type="button"
                      class="ye-dropdown-split__arrow"
                      :title="item.splitArrowTitle || splitHoverArrowTitle"
                      :aria-label="item.splitArrowTitle || splitHoverArrowTitle"
                      aria-haspopup="menu"
                      :aria-expanded="isSplitOverlayOpen(item) ? 'true' : 'false'"
                      @mouseenter="onSplitArrowEnter(item)"
                      @focus="onSplitArrowEnter(item)"
                      @click.stop="toggleSplitArrow(item)"
                    >
                      <RightOutlined />
                    </button>

                    <template #content>
                      <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
                      <div
                        class="ye-dropdown-split-overlay"
                        :data-split-overlay-for="item.key"
                        role="menu"
                        tabindex="-1"
                        @mouseenter="cancelSplitClose"
                        @mouseleave="scheduleSplitClose(item)"
                        @focusin="cancelSplitClose"
                        @focusout="scheduleSplitClose(item)"
                        @keydown="onSplitOverlayKeydown($event, item)"
                      >
                        <button
                          v-for="child in item.children"
                          :key="child.key"
                          type="button"
                          role="menuitem"
                          :disabled="child.disabled"
                          :class="[
                            'ye-dropdown-item',
                            'ye-dropdown-split-child',
                            {
                              'is-selected': item.selectedChildKey === child.key,
                              'is-danger': child.danger,
                            },
                          ]"
                          @click.stop="onSplitChildSelect({ key: child.key })"
                        >
                          <span class="ye-dropdown-menu-item">
                            <span class="ye-dropdown-menu-item__label">{{ child.label }}</span>
                            <CheckOutlined
                              v-if="item.selectedChildKey === child.key"
                              class="ye-dropdown-menu-item__check"
                            />
                          </span>
                        </button>
                      </div>
                    </template>
                  </YePopover>
                </div>
              </slot>
            </DropdownMenuItem>

            <DropdownMenuSub
              v-else-if="item.children && item.children.length"
              :key="item.key + ':submenu'"
            >
              <DropdownMenuSubTrigger class="ye-dropdown-item" :disabled="item.disabled">
                <span class="ye-dropdown-menu-item">
                  <component :is="item.icon" v-if="item.icon" class="ye-dropdown-menu-item__icon" />
                  <span class="ye-dropdown-menu-item__label">{{ item.label }}</span>
                </span>
                <RightOutlined class="ye-dropdown-submenu-arrow" />
              </DropdownMenuSubTrigger>
              <DropdownMenuPortal v-if="portalTarget" :to="portalTarget">
                <DropdownMenuSubContent class="ye-dropdown-content" :side-offset="4">
                  <DropdownMenuItem
                    v-for="child in item.children"
                    :key="child.key"
                    :disabled="child.disabled"
                    :class="[
                      'ye-dropdown-item',
                      { 'is-selected': child.active, 'is-danger': child.danger },
                    ]"
                    @select.prevent="selectMenuItem(child.key)"
                  >
                    <span class="ye-dropdown-menu-item">
                      <component
                        :is="child.icon"
                        v-if="child.icon"
                        class="ye-dropdown-menu-item__icon"
                      />
                      <span class="ye-dropdown-menu-item__label">{{ child.label }}</span>
                      <CheckOutlined v-if="child.active" class="ye-dropdown-menu-item__check" />
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>

            <DropdownMenuItem
              v-else
              :key="item.key"
              :disabled="item.disabled"
              :class="[
                'ye-dropdown-item',
                { 'is-selected': item.active, 'is-danger': item.danger },
              ]"
              @select.prevent="selectMenuItem(item.key)"
            >
              <span class="ye-dropdown-menu-item">
                <component :is="item.icon" v-if="item.icon" class="ye-dropdown-menu-item__icon" />
                <span class="ye-dropdown-menu-item__label">{{ item.label }}</span>
                <CheckOutlined v-if="item.active" class="ye-dropdown-menu-item__check" />
              </span>
            </DropdownMenuItem>
          </template>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
  </span>
</template>

<script setup lang="ts">
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "reka-ui";
import { computed, nextTick, onBeforeUnmount, ref } from "vue";

import { useEditorFocusRestore } from "@/components/primitives/useEditorFocusRestore";
import { useResolvedPortalTarget } from "@/components/primitives/useResolvedPortalTarget";
import YePopover from "@/components/primitives/YePopover.vue";
import YeTooltip from "@/components/primitives/YeTooltip.vue";
import type { DropdownSelectInfo, MenuItemConfig } from "@/configs/toolbarTypes";
import { CheckOutlined } from "@/shared/icons/CheckOutlined";
import { DownOutlined } from "@/shared/icons/DownOutlined";
import { RightOutlined } from "@/shared/icons/RightOutlined";
import { findMenuItemByKey } from "@/utils/menuItem";

import type { Component } from "vue";

export type { DropdownSelectInfo };

const dropdownOpen = ref(false);
const splitOverlayKey = ref<string | null>(null);
const triggerRef = ref<HTMLButtonElement | null>(null);
let splitCloseTimeout: number | null = null;

interface Props {
  icon?: Component;
  label?: string;
  title?: string;
  active?: boolean;
  items: MenuItemConfig[];
  placement?: "top" | "bottom" | "bottomLeft" | "bottomRight" | "topLeft" | "topRight";
  /** 下拉浮层 class，用于定制菜单外观 */
  overlayClassName?: string;
  /** split-hover 项右侧箭头的默认 tooltip */
  splitHoverArrowTitle?: string;
  portalTarget?: HTMLElement | null;
}

const props = withDefaults(defineProps<Props>(), {
  active: false,
  placement: "bottom",
  overlayClassName: "",
  portalTarget: undefined,
});

const emit = defineEmits<{
  select: [key: string];
  splitPrimary: [itemKey: string];
  openChange: [open: boolean];
}>();

const { portalTarget, needsLocalHost, bindLocalHost } = useResolvedPortalTarget(
  () => props.portalTarget,
);
const focusRestore = useEditorFocusRestore();

const resolvedSide = computed<"top" | "bottom">(() =>
  props.placement.startsWith("top") ? "top" : "bottom",
);

const resolvedAlign = computed<"start" | "center" | "end">(() => {
  if (props.placement.endsWith("Left")) return "start";
  if (props.placement.endsWith("Right")) return "end";
  return "center";
});

function isSplitHoverItem(item: MenuItemConfig): boolean {
  return item.submenuMode === "split-hover" && !!item.children?.length;
}

function hasSplitSelection(item: MenuItemConfig): boolean {
  return !!item.selectedChildKey;
}

function isSplitOverlayOpen(item: MenuItemConfig): boolean {
  return splitOverlayKey.value === item.key;
}

function cancelSplitClose() {
  if (splitCloseTimeout) {
    clearTimeout(splitCloseTimeout);
    splitCloseTimeout = null;
  }
}

function scheduleSplitClose(item: MenuItemConfig) {
  cancelSplitClose();
  splitCloseTimeout = window.setTimeout(() => {
    if (splitOverlayKey.value === item.key) {
      splitOverlayKey.value = null;
    }
  }, 150);
}

function onSplitRowEnter(item: MenuItemConfig) {
  if (hasSplitSelection(item)) return;
  cancelSplitClose();
  splitOverlayKey.value = item.key;
}

function onSplitRowLeave(item: MenuItemConfig) {
  scheduleSplitClose(item);
}

function onSplitArrowEnter(item: MenuItemConfig) {
  if (!hasSplitSelection(item)) return;
  cancelSplitClose();
  splitOverlayKey.value = item.key;
}

function toggleSplitArrow(item: MenuItemConfig) {
  cancelSplitClose();
  splitOverlayKey.value = isSplitOverlayOpen(item) ? null : item.key;
}

function onSplitOverlayOpenChange(item: MenuItemConfig, open: boolean) {
  if (hasSplitSelection(item)) {
    splitOverlayKey.value = open ? item.key : null;
  }
}

function closeMenuState() {
  if (!dropdownOpen.value) return;
  dropdownOpen.value = false;
  splitOverlayKey.value = null;
  cancelSplitClose();
  emit("openChange", false);
}

function onSplitPrimary(item: MenuItemConfig) {
  if (!hasSplitSelection(item)) {
    cancelSplitClose();
    splitOverlayKey.value = item.key;
    emit("splitPrimary", item.key);
    return;
  }

  focusRestore.runCommandAndClose(closeMenuState, () => {
    item.action?.();
    emit("splitPrimary", item.key);
  });
}

function focusSplitOverlayChild(itemKey: string, targetIndex = 0) {
  const host = portalTarget.value;
  if (!host) return;
  const overlay = host.querySelector<HTMLElement>(
    `.ye-dropdown-split-overlay[data-split-overlay-for="${CSS.escape(itemKey)}"]`,
  );
  if (!overlay) return;
  const buttons = [
    ...overlay.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
  ];
  if (!buttons.length) return;
  const idx = ((targetIndex % buttons.length) + buttons.length) % buttons.length;
  buttons[idx]?.focus();
}

function openSplitByKeyboard(item: MenuItemConfig) {
  cancelSplitClose();
  splitOverlayKey.value = item.key;
  void nextTick(() => {
    window.setTimeout(() => focusSplitOverlayChild(item.key, 0), 0);
  });
}

function onSplitItemSelect(item: MenuItemConfig) {
  const hadSelection = hasSplitSelection(item);
  onSplitPrimary(item);
  if (!hadSelection) {
    void nextTick(() => {
      window.setTimeout(() => focusSplitOverlayChild(item.key, 0), 0);
    });
  }
}

function onSplitOverlayKeydown(event: KeyboardEvent, item: MenuItemConfig) {
  const overlay = event.currentTarget as HTMLElement | null;
  if (!overlay) return;
  const buttons = [
    ...overlay.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
  ];
  const currentIdx = buttons.indexOf(document.activeElement as HTMLButtonElement);

  if (event.key === "ArrowDown") {
    event.preventDefault();
    event.stopPropagation();
    focusSplitOverlayChild(item.key, currentIdx + 1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    event.stopPropagation();
    focusSplitOverlayChild(item.key, currentIdx <= 0 ? buttons.length - 1 : currentIdx - 1);
  } else if (event.key === "Home") {
    event.preventDefault();
    event.stopPropagation();
    focusSplitOverlayChild(item.key, 0);
  } else if (event.key === "End") {
    event.preventDefault();
    event.stopPropagation();
    focusSplitOverlayChild(item.key, buttons.length - 1);
  } else if (event.key === "ArrowLeft" || event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    cancelSplitClose();
    splitOverlayKey.value = null;
    const parentItem = portalTarget.value?.querySelector<HTMLElement>(
      `[data-split-item-key="${CSS.escape(item.key)}"]`,
    );
    parentItem?.focus();
  }
}

/** 选中一项：按五态焦点机恢复选区、执行命令并收起整棵菜单 */
function selectMenuItem(key: string) {
  const item = findMenuItemByKey(props.items, key);
  if (!item || item.disabled) return;

  focusRestore.runCommandAndClose(closeMenuState, () => {
    item.action?.();
    emit("select", key);
  });
}

function onSplitChildSelect(info: DropdownSelectInfo | string) {
  const key = typeof info === "string" ? info : String(info.key);
  selectMenuItem(key);
}

onBeforeUnmount(cancelSplitClose);

function handleOpenChange(open: boolean) {
  if (dropdownOpen.value === open) return;
  dropdownOpen.value = open;
  focusRestore.onOverlayOpenChange(open, triggerRef.value);
  emit("openChange", open);
  if (!open) {
    splitOverlayKey.value = null;
    cancelSplitClose();
  }
}

function onEscapeKeyDown() {
  focusRestore.markCancelClose();
}

function onInteractOutside() {
  focusRestore.markOutsideClose();
}

function onCloseAutoFocus(event: Event) {
  focusRestore.handleCloseAutoFocus(event, triggerRef.value);
}
</script>
