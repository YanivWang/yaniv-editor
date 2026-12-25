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
 * @description 可复用的对齐下拉菜单组件（左对齐、居中、右对齐、两端对齐）
 */
import { computed } from "vue";

import { ToolbarGroup, ToolbarDropdownButton } from "@/components/base";
import type { AlignValue, MenuItemConfig } from "@/configs/toolbarTypes";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { AlignCenterOutlined } from "@/shared/icons/AlignCenterOutlined";
import { AlignLeftOutlined } from "@/shared/icons/AlignLeftOutlined";
import { AlignRightOutlined } from "@/shared/icons/AlignRightOutlined";
import { MenuOutlined } from "@/shared/icons/MenuOutlined";
import { createCommandRunner } from "@/utils/editorCommands";
import { createStateCheckers } from "@/utils/editorState";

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

// ===== 工具函数 =====
const runCommand = createCommandRunner(editor);
const { isActiveAlign } = createStateCheckers(editor);

const currentAlign = computed<AlignValue>(() => {
  if (isActiveAlign("center")) return "center";
  if (isActiveAlign("right")) return "right";
  if (isActiveAlign("justify")) return "justify";
  return "left";
});

// ===== 对齐工具菜单项 =====
/**
 * 四个对齐项。`active` 不能省：按钮图标会跟着当前对齐变
 * （见 {@link currentAlignIcon}），未显式设对齐的默认段落归属 `left`，与图标保持一致。
 */
const alignMenuItems = computed<MenuItemConfig[]>(() =>
  ALIGN_OPTIONS.map(({ value, labelKey, icon }) => ({
    key: `align-${value}`,
    label: t(labelKey),
    icon,
    active: currentAlign.value === value,
    action: () => setAlign(value),
  })),
);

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
 * 设置文本对齐方式
 */
function setAlign(value: AlignValue) {
  runCommand((chain) => chain.setTextAlign(value))();
}
</script>
