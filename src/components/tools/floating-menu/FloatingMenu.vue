<template>
  <bubble-menu
    v-if="floatingEditor"
    :editor="floatingEditor!"
    :options="bubbleBindings.options"
    :append-to="bubbleBindings.appendTo"
    :resize-delay="bubbleBindings.resizeDelay"
    :get-referenced-virtual-element="bubbleBindings.getReferencedVirtualElement"
    :should-show="shouldShow"
    class="floating-menu"
    :class="appearanceClass"
    :data-color-mode="resolvedColorMode"
  >
    <div class="menu-content">
      <div class="menu-group">
        <HeadingControl variant="dropdown" :editor="floatingEditor!" />
      </div>

      <div class="menu-group">
        <TextFormatButtons />
      </div>

      <div class="menu-group">
        <ColorPicker
          :icon="TextColorIcon"
          type="text"
          :palette="colorPalette"
          :model-value="currentTextColor"
          :title="t('editor.textColor')"
          @select="setTextColor"
        />
        <ColorPicker
          :icon="BackgroundColorIcon"
          type="background"
          :palette="colorPalette"
          :model-value="currentBgColor"
          :title="t('editor.backgroundColor')"
          @select="setHighlight"
        />
      </div>

      <div class="menu-group">
        <LinkButton />
      </div>

      <div class="menu-group">
        <ListTools />
        <AlignDropdown :editor="floatingEditor!" />
      </div>

      <div v-if="showAi" class="menu-group">
        <AiMenuButton
          :editor="floatingEditor!"
          :icon="ThunderboltOutlined"
          :label="t('editor.ai')"
          :title="t('editor.ai')"
          placement="top"
        />
      </div>
    </div>
  </bubble-menu>
</template>

<script setup lang="ts">
/**
 * FloatingMenu - 选中文本时的浮动工具栏
 */
import { BubbleMenu } from "@tiptap/vue-3/menus";
import { computed } from "vue";

import { getAppearanceClassName, useInjectEditorAppearance } from "@/appearance";
import { AlignDropdown } from "@/components/editor/align";
import { BackgroundColorIcon, TextColorIcon } from "@/components/editor/color/ColorIcons";
import { HeadingControl } from "@/components/editor/heading";
import { LinkButton } from "@/components/editor/link";
import { ListTools } from "@/components/editor/list";
import { TextFormatButtons } from "@/components/editor/text-format";
import { shouldShowFloatingTextToolbar } from "@/composables/bubbleMenuShouldShow";
import { useEditorColorState } from "@/composables/useEditorColorState";
import { useOverlayBubbleMenu } from "@/composables/useOverlayBubbleMenu";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { AiMenuButton } from "@/features/ai";
import { defineGatedAsyncComponent } from "@/shared/gatedAsyncComponent";
import { ThunderboltOutlined } from "@/shared/icons/ThunderboltOutlined";

/**
 * 与 ToolbarNav 同款：ColorPicker 是主 chunk 里最大的单个文件（1008 行，两套色板）。
 * 这里也必须异步——**两个静态引用只要留一个，Rollup 就会把它留在主 chunk**，
 * 另一处的异步化等于白做（实测：只改 ToolbarNav 时主 chunk 只掉了 33B）。
 * 动态 import 指向 `ColorPicker.vue` 本身而不是 barrel，理由同 ToolbarNav。
 */
const ColorPicker = defineGatedAsyncComponent(
  "ColorPicker",
  () => import("@/components/editor/color/ColorPicker.vue"),
);

const t = useEditorT();

const appearanceCtx = useInjectEditorAppearance();
const appearanceClass = computed(() =>
  getAppearanceClassName(appearanceCtx?.appearance.value ?? "default"),
);
const resolvedColorMode = computed(() => appearanceCtx?.resolvedMode.value ?? "light");
const colorPalette = computed(() =>
  appearanceCtx?.appearance.value === "notion" ? "notion" : "office",
);

const props = withDefaults(
  defineProps<{
    disabled?: boolean;
    showAi?: boolean;
  }>(),
  {
    disabled: false,
    showAi: true,
  },
);

const editor = useYanivEditor();
const floatingEditor = computed(
  () => editor.value as unknown as import("@tiptap/vue-3").Editor | null,
);

const { currentTextColor, currentBgColor, setTextColor, setHighlight } =
  useEditorColorState(editor);

const shouldShow = (bubbleProps: { editor: any; state: any; from: number; to: number }) =>
  shouldShowFloatingTextToolbar(bubbleProps, props.disabled);

const bubbleBindings = useOverlayBubbleMenu({
  placement: "top",
});
</script>
