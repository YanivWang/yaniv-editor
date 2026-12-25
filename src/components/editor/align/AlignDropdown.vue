<template>
  <ToolbarGroup>
    <ToolbarDropdownButton
      :icon="currentAlignIcon"
      :title="t('editor.align')"
      :items="alignMenuItems"
      placement="bottomLeft"
    />
  </ToolbarGroup>
</template>

<script setup lang="ts">
/**
 * AlignDropdown - 对齐下拉菜单组件
 * @description 可复用的对齐下拉菜单组件（水平：左/中/右/两端对齐；处于表格内时自动扩展垂直：顶/中/底对齐）
 */
import { computed, ref } from "vue";

import { ToolbarGroup, ToolbarDropdownButton } from "@/components/base";
import type { AlignValue, MenuItemConfig, VerticalAlignValue } from "@/configs/toolbarTypes";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { AlignCenterOutlined } from "@/shared/icons/AlignCenterOutlined";
import { AlignLeftOutlined } from "@/shared/icons/AlignLeftOutlined";
import { AlignRightOutlined } from "@/shared/icons/AlignRightOutlined";
import { MenuOutlined } from "@/shared/icons/MenuOutlined";
import { createCommandRunner } from "@/utils/editorCommands";
import { useTableCellSelection } from "@/utils/tableCellSelection";

import { AlignBottomOutlined, AlignMiddleOutlined, AlignTopOutlined } from "./AlignIcons";

import type { Editor } from "@tiptap/vue-3";

const t = useEditorT();

// ===== Props =====
interface Props {
  editor?: Editor | null;
}

const props = defineProps<Props>();
const editor = useYanivEditor(() => props.editor);

const ALIGN_OPTIONS = [
  { value: "left", labelKey: "editor.alignLeft", icon: AlignLeftOutlined },
  { value: "center", labelKey: "editor.alignCenter", icon: AlignCenterOutlined },
  { value: "right", labelKey: "editor.alignRight", icon: AlignRightOutlined },
  { value: "justify", labelKey: "editor.alignJustify", icon: MenuOutlined },
] as const satisfies ReadonlyArray<{ value: AlignValue; labelKey: string; icon: unknown }>;

const VERTICAL_ALIGN_OPTIONS = [
  { value: "top", labelKey: "editor.alignTop", icon: AlignTopOutlined },
  { value: "middle", labelKey: "editor.alignMiddle", icon: AlignMiddleOutlined },
  { value: "bottom", labelKey: "editor.alignBottom", icon: AlignBottomOutlined },
] as const satisfies ReadonlyArray<{
  value: VerticalAlignValue;
  labelKey: string;
  icon: unknown;
}>;

// ===== 工具函数 =====
const runCommand = createCommandRunner(editor);

const currentAlign = ref<AlignValue>("left");

function readActiveTextAlign(
  e: { isActive: (attrs: { textAlign: AlignValue }) => boolean } | null,
): AlignValue {
  if (!e) return "left";
  if (e.isActive({ textAlign: "center" })) return "center";
  if (e.isActive({ textAlign: "right" })) return "right";
  if (e.isActive({ textAlign: "justify" })) return "justify";
  return "left";
}

const { isInTable, verticalAlign: currentVerticalAlign } = useTableCellSelection(editor, (e) => {
  currentAlign.value = readActiveTextAlign(e);
});

// ===== 对齐工具菜单项 =====
/**
 * 水平 4 项始终可见；光标或选区位于表格内时，在分割线下方动态扩展垂直对齐 3 项（顶/中/底）。
 */
const alignMenuItems = computed<MenuItemConfig[]>(() => {
  const items: MenuItemConfig[] = ALIGN_OPTIONS.map(({ value, labelKey, icon }) => ({
    key: `align-${value}`,
    label: t(labelKey),
    icon,
    active: currentAlign.value === value,
    action: () => setAlign(value),
  }));

  if (isInTable.value) {
    items.push({ key: "align-vertical-divider", type: "divider" });
    for (const { value, labelKey, icon } of VERTICAL_ALIGN_OPTIONS) {
      items.push({
        key: `vertical-align-${value}`,
        label: t(labelKey),
        icon,
        active: currentVerticalAlign.value === value,
        action: () => setVerticalAlign(value),
      });
    }
  }

  return items;
});

/**
 * 获取当前激活的对齐图标
 */
const currentAlignIcon = computed(() => {
  if (currentAlign.value === "center") return AlignCenterOutlined;
  if (currentAlign.value === "right") return AlignRightOutlined;
  if (currentAlign.value === "justify") return MenuOutlined;
  return AlignLeftOutlined;
});

/**
 * 设置文本水平对齐方式
 */
function setAlign(value: AlignValue) {
  runCommand((chain) => chain.setTextAlign(value))();
}

/**
 * 设置表格单元格垂直对齐方式（单格及多格 CellSelection 均原生生效）
 */
function setVerticalAlign(value: VerticalAlignValue) {
  runCommand((chain) => {
    const tableChain = chain as unknown as {
      setCellAttribute?: (name: string, val: unknown) => typeof chain;
    };
    return typeof tableChain.setCellAttribute === "function"
      ? tableChain.setCellAttribute("verticalAlign", value)
      : chain;
  })();
}
</script>
