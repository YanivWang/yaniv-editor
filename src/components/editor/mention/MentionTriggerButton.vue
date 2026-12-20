<template>
  <ToolbarGroup>
    <ToolbarButton
      :icon="MentionAtIcon"
      :title="t('editor.insertMention')"
      :disabled="!editor || !editor.isEditable"
      @click="triggerMention"
    />
  </ToolbarGroup>
</template>

<script setup lang="ts">
/**
 * MentionTriggerButton — Inline / 工具栏 `@` 提及快捷唤起按钮。
 * 点击后在当前光标位置插入 `@`（若紧邻前序非空白字符则自动前置空格 `" @"`）并保持正文焦点，
 * 驱动 `MentionExtension` 状态机自然打开候选浮层。
 */
import { ToolbarButton, ToolbarGroup } from "@/components/base";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { createSvgIcon } from "@/shared/icons/createSvgIcon";

import type { Editor } from "@tiptap/vue-3";

const MentionAtIcon = /*#__PURE__*/ createSvgIcon("MentionAtIcon", [
  ["circle", { cx: 12, cy: 12, r: 4 }],
  ["path", { d: "M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" }],
]);

interface Props {
  editor?: Editor | null;
}

const props = defineProps<Props>();
const t = useEditorT();
const editor = useYanivEditor(() => props.editor);

function triggerMention(): void {
  const e = editor.value;
  if (!e || e.isDestroyed || !e.isEditable) return;

  const { $from } = e.state.selection;
  const charBefore =
    $from.parentOffset > 0
      ? $from.parent.textBetween($from.parentOffset - 1, $from.parentOffset, undefined, "\ufffc")
      : "";
  const prefix = charBefore && !/\s/.test(charBefore) ? " @" : "@";
  e.chain().focus().insertContent(prefix).run();
}
</script>
