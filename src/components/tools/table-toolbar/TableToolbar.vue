<template>
  <bubble-menu
    v-if="editor"
    :editor="editor"
    :options="bubbleBindings.options"
    :append-to="bubbleBindings.appendTo"
    :resize-delay="bubbleBindings.resizeDelay"
    :get-referenced-virtual-element="bubbleBindings.getReferencedVirtualElement"
    :should-show="shouldShow"
    class="table-bubble-menu"
    :class="appearanceClass"
    :data-color-mode="resolvedColorMode"
  >
    <div class="table-menu-content">
      <template v-for="item in menuTools" :key="item.key">
        <YeTooltip :title="item.title" placement="bottom">
          <span class="table-menu-btn-trigger">
            <button
              type="button"
              class="table-menu-btn"
              :class="{ 'table-menu-btn--danger': item.danger }"
              :title="item.title"
              :aria-label="item.title"
              :disabled="item.command ? !canExecute(item.command) : false"
              @mousedown.prevent
              @click="item.action"
            >
              <component :is="item.icon" />
            </button>
          </span>
        </YeTooltip>
      </template>
    </div>
  </bubble-menu>
</template>

<script setup lang="ts">
import { BubbleMenu } from "@tiptap/vue-3/menus";
import { computed } from "vue";

import { getAppearanceClassName, useInjectEditorAppearance } from "@/appearance";
import YeTooltip from "@/components/primitives/YeTooltip.vue";
import { shouldShowTableBubbleMenu } from "@/composables/bubbleMenuShouldShow";
import { useOverlayBubbleMenu } from "@/composables/useOverlayBubbleMenu";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { createSvgIcon } from "@/shared/icons/createSvgIcon";
import { DeleteColumnOutlined } from "@/shared/icons/DeleteColumnOutlined";
import { DeleteOutlined } from "@/shared/icons/DeleteOutlined";
import { DeleteRowOutlined } from "@/shared/icons/DeleteRowOutlined";
import { InsertRowAboveOutlined } from "@/shared/icons/InsertRowAboveOutlined";
import { InsertRowBelowOutlined } from "@/shared/icons/InsertRowBelowOutlined";
import { InsertRowLeftOutlined } from "@/shared/icons/InsertRowLeftOutlined";
import { InsertRowRightOutlined } from "@/shared/icons/InsertRowRightOutlined";
import { MergeCellsOutlined } from "@/shared/icons/MergeCellsOutlined";
import { SplitCellsOutlined } from "@/shared/icons/SplitCellsOutlined";
import { createCommandRunner } from "@/utils/editorCommands";
import { createStateCheckers } from "@/utils/editorState";

import type { Component } from "vue";

const HeaderRowIcon = /*#__PURE__*/ createSvgIcon("HeaderRowIcon", [
  ["rect", { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
  ["rect", { x: 3, y: 4, width: 18, height: 5, fill: "currentColor", "fill-opacity": "0.28" }],
  ["line", { x1: 3, y1: 9, x2: 21, y2: 9 }],
  ["line", { x1: 9, y1: 9, x2: 9, y2: 20 }],
  ["line", { x1: 15, y1: 9, x2: 15, y2: 20 }],
]);

const HeaderColumnIcon = /*#__PURE__*/ createSvgIcon("HeaderColumnIcon", [
  ["rect", { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
  ["rect", { x: 3, y: 4, width: 6, height: 16, fill: "currentColor", "fill-opacity": "0.28" }],
  ["line", { x1: 9, y1: 4, x2: 9, y2: 20 }],
  ["line", { x1: 9, y1: 10, x2: 21, y2: 10 }],
  ["line", { x1: 9, y1: 15, x2: 21, y2: 15 }],
]);

const t = useEditorT();

const props = withDefaults(
  defineProps<{
    disabled?: boolean;
    showMode?: 1 | 2;
  }>(),
  {
    disabled: false,
    showMode: 2,
  },
);

const editor = useYanivEditor();

const appearanceCtx = useInjectEditorAppearance();
const appearanceClass = computed(() =>
  getAppearanceClassName(appearanceCtx?.appearance.value ?? "default"),
);
const resolvedColorMode = computed(() => appearanceCtx?.resolvedMode.value ?? "light");

const runCommand = createCommandRunner(editor);
const { canExecute } = createStateCheckers(editor);

type TableToolItem = {
  key: string;
  icon: Component;
  title: string;
  command?: string;
  danger?: boolean;
  action: () => void;
};

const tool = (
  key: string,
  icon: Component,
  title: string,
  command: string,
  action: () => void,
): TableToolItem => ({
  key,
  icon,
  title,
  command,
  action,
});

function deleteTable() {
  runCommand((chain) => chain.deleteTable())();
}

/**
 * 4 列网格：行(3)+合并 | 列(3)+拆分 | 表头行+表头列+删除
 *
 * 必须是 computed：`t()` 读的是异步加载的语言包（见 `provideEditorLocale` 的 shallowRef
 * 注释）。setup 执行时 `messages` 还是 null，此时求值会把原始 key 冻进普通数组，
 * 语言包加载完也不再更新——按钮 tooltip 会永久显示 `table.addRowBefore` 这样的 key。
 */
const menuTools = computed<TableToolItem[]>(() => [
  tool(
    "addRowBefore",
    InsertRowAboveOutlined,
    t("table.addRowBefore"),
    "addRowBefore",
    runCommand((chain) => chain.addRowBefore()),
  ),
  tool(
    "addRowAfter",
    InsertRowBelowOutlined,
    t("table.addRowAfter"),
    "addRowAfter",
    runCommand((chain) => chain.addRowAfter()),
  ),
  tool(
    "deleteRow",
    DeleteRowOutlined,
    t("table.deleteRow"),
    "deleteRow",
    runCommand((chain) => chain.deleteRow()),
  ),
  tool(
    "mergeCells",
    MergeCellsOutlined,
    t("table.mergeCells"),
    "mergeCells",
    runCommand((chain) => chain.mergeCells()),
  ),
  tool(
    "addColumnBefore",
    InsertRowLeftOutlined,
    t("table.addColumnBefore"),
    "addColumnBefore",
    runCommand((chain) => chain.addColumnBefore()),
  ),
  tool(
    "addColumnAfter",
    InsertRowRightOutlined,
    t("table.addColumnAfter"),
    "addColumnAfter",
    runCommand((chain) => chain.addColumnAfter()),
  ),
  tool(
    "deleteColumn",
    DeleteColumnOutlined,
    t("table.deleteColumn"),
    "deleteColumn",
    runCommand((chain) => chain.deleteColumn()),
  ),
  tool(
    "splitCell",
    SplitCellsOutlined,
    t("table.splitCell"),
    "splitCell",
    runCommand((chain) => chain.splitCell()),
  ),
  tool(
    "toggleHeaderRow",
    HeaderRowIcon,
    t("table.toggleHeaderRow"),
    "toggleHeaderRow",
    runCommand((chain) => chain.toggleHeaderRow()),
  ),
  tool(
    "toggleHeaderColumn",
    HeaderColumnIcon,
    t("table.toggleHeaderColumn"),
    "toggleHeaderColumn",
    runCommand((chain) => chain.toggleHeaderColumn()),
  ),
  {
    key: "deleteTable",
    icon: DeleteOutlined,
    title: t("editor.deleteTable"),
    danger: true,
    action: deleteTable,
  },
]);

const shouldShow = (bubbleProps: { editor: any; state: any; from: number; to: number }) =>
  shouldShowTableBubbleMenu(bubbleProps, props.disabled, props.showMode);

const bubbleBindings = useOverlayBubbleMenu({
  placement: "top",
  offset: 8,
});
</script>
