<template>
  <bubble-menu
    v-if="editor"
    :editor="editor"
    :options="bubbleBindings.options"
    :append-to="bubbleBindings.appendTo"
    :resize-delay="bubbleBindings.resizeDelay"
    :get-referenced-virtual-element="bubbleBindings.getReferencedVirtualElement"
    :should-show="shouldShow"
    class="image-bubble-menu"
    :class="appearanceClass"
    :data-color-mode="resolvedColorMode"
  >
    <div class="image-menu-content ye-media-menu-content">
      <!-- 对齐方式 -->
      <div class="image-menu-group ye-media-menu-group">
        <button
          v-for="alignOption in alignOptions"
          :key="alignOption.value"
          class="image-menu-btn ye-media-menu-btn"
          :class="{ active: currentAlign === alignOption.value }"
          :title="t(alignOption.titleKey)"
          @mousedown.prevent
          @click="setAlign(alignOption.value)"
        >
          <component :is="alignOption.icon" />
        </button>
      </div>

      <!-- 预览 -->
      <div class="image-menu-group ye-media-menu-group">
        <button
          class="image-menu-btn ye-media-menu-btn"
          :title="t('editor.mediaPreview')"
          @mousedown.prevent
          @click="previewImage"
        >
          <EyeOutlined />
        </button>
      </div>

      <!-- 删除 -->
      <div class="image-menu-group ye-media-menu-group">
        <button
          class="image-menu-btn image-menu-btn--danger ye-media-menu-btn ye-media-menu-btn--danger"
          :title="t('editor.imageDelete')"
          @mousedown.prevent
          @click="deleteImage"
        >
          <DeleteOutlined />
        </button>
      </div>
    </div>

    <!-- 图片预览模态框 -->
    <YeDialog
      v-model:open="previewVisible"
      :title="t('editor.mediaPreview')"
      :close-label="t('editor.close')"
      :show-footer="false"
      :width="800"
      wrap-class-name="yaniv-editor-modal"
      @cancel="previewVisible = false"
    >
      <img
        v-if="currentImageSrc"
        :src="currentImageSrc"
        :alt="t('editor.mediaPreview')"
        style="width: 100%; height: auto"
      />
    </YeDialog>
  </bubble-menu>
</template>

<script setup lang="ts">
/**
 * ImageToolbar - 图片工具栏组件
 * @description 提供图片对齐、预览、删除等功能的气泡菜单
 */
import { BubbleMenu } from "@tiptap/vue-3/menus";
import { computed, ref } from "vue";

import { getAppearanceClassName, useInjectEditorAppearance } from "@/appearance";
import YeDialog from "@/components/primitives/YeDialog.vue";
import { shouldShowImageBubbleMenu } from "@/composables/bubbleMenuShouldShow";
import { useOverlayBubbleMenu } from "@/composables/useOverlayBubbleMenu";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { AlignCenterOutlined } from "@/shared/icons/AlignCenterOutlined";
import { AlignLeftOutlined } from "@/shared/icons/AlignLeftOutlined";
import { AlignRightOutlined } from "@/shared/icons/AlignRightOutlined";
import { DeleteOutlined } from "@/shared/icons/DeleteOutlined";
import { EyeOutlined } from "@/shared/icons/EyeOutlined";
import { deleteBlockMediaAndMoveSelection } from "@/utils/blockMediaSelection";
import { createCommandRunner, type EditorChain } from "@/utils/editorCommands";

import { applyImageAlign, findSelectedImage } from "./imageToolbarActions";

// ===== Props =====
const props = withDefaults(
  defineProps<{
    disabled?: boolean;
  }>(),
  {
    disabled: false,
  },
);

const t = useEditorT();
const editor = useYanivEditor();
const runCommand = createCommandRunner(editor);

const appearanceCtx = useInjectEditorAppearance();
const appearanceClass = computed(() =>
  getAppearanceClassName(appearanceCtx?.appearance.value ?? "default"),
);
const resolvedColorMode = computed(() => appearanceCtx?.resolvedMode.value ?? "light");

// ===== 状态 =====
const previewVisible = ref(false);
const currentImageSrc = ref("");
const currentAlign = ref<"left" | "center" | "right" | null>(null);

// ===== 对齐选项配置 =====
const alignOptions = [
  { value: "left" as const, icon: AlignLeftOutlined, titleKey: "editor.alignLeft" },
  { value: "center" as const, icon: AlignCenterOutlined, titleKey: "editor.alignCenter" },
  { value: "right" as const, icon: AlignRightOutlined, titleKey: "editor.alignRight" },
];

// ===== 工具函数 =====

/**
 * 获取图片的对齐方式
 */
function getImageAlign() {
  const { node, pos } = findSelectedImage(editor.value);
  if (!node || pos === null) return null;

  // 优先检查图片节点本身的对齐属性
  const nodeAlign = node.attrs.align;
  if (nodeAlign === "left" || nodeAlign === "center" || nodeAlign === "right") {
    return nodeAlign;
  }

  // 检查父节点的对齐方式
  const e = editor.value;
  if (!e) return null;
  const $pos = e.state.doc.resolve(pos);
  const parent = $pos.parent;
  const parentAlign = parent?.attrs.textAlign || parent?.attrs.align;
  if (parentAlign === "left" || parentAlign === "center" || parentAlign === "right") {
    return parentAlign;
  }

  return null;
}

// ===== 事件处理 =====

/**
 * 检查是否应该显示工具栏
 */
const shouldShow = (bubbleProps: { editor: any; state: any; from: number; to: number }) => {
  if (!shouldShowImageBubbleMenu(bubbleProps, props.disabled)) return false;

  const { node } = findSelectedImage(editor.value);
  if (node?.type.name === "image") {
    currentImageSrc.value = node.attrs.src || "";
    currentAlign.value = getImageAlign();
  }

  return true;
};

const bubbleBindings = useOverlayBubbleMenu({
  placement: "top",
  offset: 16,
});

/**
 * 设置图片对齐方式
 */
function setAlign(align: "left" | "center" | "right") {
  const e = editor.value;
  if (!e) return;

  const { node, pos } = findSelectedImage(editor.value);
  if (!node || pos === null) return;

  applyImageAlign(e, pos, align);
  currentAlign.value = align;
}

/**
 * 预览图片
 */
function previewImage() {
  const { node } = findSelectedImage(editor.value);
  if (node?.type.name === "image") {
    currentImageSrc.value = node.attrs.src || "";
    previewVisible.value = true;
  }
}

/**
 * 删除图片
 */
function deleteImage() {
  const { node, pos } = findSelectedImage(editor.value);
  if (node?.isBlock && pos !== null) {
    runCommand((chain: EditorChain) =>
      chain.command(({ tr }) => deleteBlockMediaAndMoveSelection(tr, pos, "backward")),
    )();
    return;
  }
  runCommand((chain: EditorChain) => chain.deleteSelection())();
}
</script>
