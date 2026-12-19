<template>
  <ToolbarGroup>
    <ToolbarButton
      v-for="item in listItems"
      :key="item.name"
      :icon="item.icon"
      :title="item.title"
      :active="isActive(item.name)"
      @click="item.action"
    />
  </ToolbarGroup>
</template>

<script setup lang="ts">
/**
 * ListTools - 列表工具组
 * @description 可复用的列表工具组件（无序列表、有序列表、任务列表）
 */
import { computed } from "vue";

import { ToolbarButton, ToolbarGroup } from "@/components/base";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { CheckSquareOutlined } from "@/shared/icons/CheckSquareOutlined";
import { OrderedListOutlined } from "@/shared/icons/OrderedListOutlined";
import { UnorderedListOutlined } from "@/shared/icons/UnorderedListOutlined";
import "@/types/tiptapExtensions";
import { createCommandRunner } from "@/utils/editorCommands";
import { createStateCheckers } from "@/utils/editorState";

import type { Editor } from "@tiptap/vue-3";

const t = useEditorT();

// ===== Props =====
interface Props {
  editor?: Editor | null;
  /**
   * 是否显示任务列表按钮。
   *
   * 默认 `true`：`TaskList` / `TaskItem` 随 `list` 能力一起注册，编辑器内部三处用法
   * （顶栏 / 浮动菜单 / inline 工具栏）本来就全都显示它。此前默认是 `false`，
   * 而三处调用点又全都显式传 `true`——那个默认值从未生效过，
   * 只会让直接用 `ListTools` 的宿主拿到与编辑器不一致的表现。
   */
  showTaskList?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  showTaskList: true,
});

const editor = useYanivEditor(() => props.editor);

// ===== 工具函数 =====
const runCommand = createCommandRunner(editor);
const { isActive } = createStateCheckers(editor);

// ===== 列表工具配置 =====
const listItems = computed(() => {
  const items = [
    {
      name: "bulletList",
      icon: UnorderedListOutlined,
      title: t("editor.bulletList"),
      action: () => runCommand((chain) => chain.toggleBulletList())(),
    },
    {
      name: "orderedList",
      icon: OrderedListOutlined,
      title: t("editor.orderedList"),
      action: () => runCommand((chain) => chain.toggleOrderedList())(),
    },
  ];

  // 可选的任务列表按钮
  if (props.showTaskList) {
    items.push({
      name: "taskList",
      icon: CheckSquareOutlined,
      title: t("editor.taskList"),
      action: () => runCommand((chain) => chain.toggleTaskList())(),
    });
  }

  return items;
});
</script>
