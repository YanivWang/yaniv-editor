<template>
  <bubble-menu
    v-if="editor"
    :editor="editor"
    :options="bubbleBindings.options"
    :append-to="bubbleBindings.appendTo"
    :resize-delay="bubbleBindings.resizeDelay"
    :get-referenced-virtual-element="bubbleBindings.getReferencedVirtualElement"
    :should-show="shouldShow"
    class="video-bubble-menu"
  >
    <div class="video-menu-content">
      <div class="video-menu-group">
        <button
          class="video-menu-btn"
          :title="t('editor.mediaPreview')"
          @mousedown.prevent
          @click="previewVideo"
        >
          <EyeOutlined />
        </button>
      </div>

      <div class="video-menu-group">
        <button
          class="video-menu-btn video-menu-btn--danger"
          :title="t('editor.videoDelete')"
          @mousedown.prevent
          @click="deleteVideo"
        >
          <DeleteOutlined />
        </button>
      </div>
    </div>

    <YeDialog
      v-model:open="previewVisible"
      :title="t('editor.mediaPreview')"
      :close-label="t('editor.close')"
      :show-footer="false"
      :width="800"
      wrap-class-name="yaniv-editor-modal"
      @cancel="closePreview"
    >
      <!--
        视频源来自接入方上传，编辑器无从获知字幕轨道；此处不做假的空 <track>
        （空轨道对屏幕阅读器反而是噪音）。字幕属于内容侧责任，接入方应在
        uploadVideo 返回的资源上自行挂载 WebVTT，详见 docs/features/media.md。
      -->
      <!-- eslint-disable-next-line vuejs-accessibility/media-has-caption -->
      <video
        v-if="currentVideoSrc"
        ref="previewVideoRef"
        :src="currentVideoSrc"
        controls
        style="width: 100%; height: auto"
      />
    </YeDialog>
  </bubble-menu>
</template>

<script setup lang="ts">
/**
 * VideoToolbar - 视频工具栏组件
 * @description 提供视频预览、删除等功能的气泡菜单
 */
import { NodeSelection } from "@tiptap/pm/state";
import { BubbleMenu } from "@tiptap/vue-3/menus";
import { onBeforeUnmount, ref, watch } from "vue";

import YeDialog from "@/components/primitives/YeDialog.vue";
import { shouldShowVideoBubbleMenu } from "@/composables/bubbleMenuShouldShow";
import { useOverlayBubbleMenu } from "@/composables/useOverlayBubbleMenu";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { DeleteOutlined } from "@/shared/icons/DeleteOutlined";
import { EyeOutlined } from "@/shared/icons/EyeOutlined";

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
const previewVisible = ref(false);
const previewVideoRef = ref<HTMLVideoElement | null>(null);
const currentVideoSrc = ref("");

function getCurrentVideoInfo() {
  const e = editor.value;
  if (!e) return { node: null, pos: null };

  const { state } = e;
  const { selection } = state;

  if (
    selection instanceof NodeSelection &&
    selection.node &&
    selection.node.type.name === "video"
  ) {
    return { node: selection.node, pos: selection.from };
  }

  const $anchor = selection.$anchor;
  const nodeAfter = $anchor.nodeAfter;
  const nodeBefore = $anchor.nodeBefore;
  let node = null;
  let pos: number | null = null;

  if (nodeAfter?.type.name === "video") {
    node = nodeAfter;
    pos = selection.$anchor.pos;
  } else if (nodeBefore?.type.name === "video") {
    node = nodeBefore;
    pos = selection.$anchor.pos - nodeBefore.nodeSize;
  }

  return { node, pos };
}

const shouldShow = (bubbleProps: { editor: any; state: any; from: number; to: number }) => {
  if (!shouldShowVideoBubbleMenu(bubbleProps, props.disabled)) return false;

  const { node } = getCurrentVideoInfo();
  if (node?.type.name !== "video") return false;

  currentVideoSrc.value = node.attrs.src || "";
  return true;
};

const bubbleBindings = useOverlayBubbleMenu({
  placement: "top",
  offset: 16,
});

function previewVideo() {
  const { node } = getCurrentVideoInfo();
  if (node?.type.name === "video") {
    currentVideoSrc.value = node.attrs.src || "";
    previewVisible.value = true;
  }
}

function pausePreviewVideo() {
  const video = previewVideoRef.value;
  if (!video) return;

  video.pause();
  video.currentTime = 0;
}

function closePreview() {
  pausePreviewVideo();
  previewVisible.value = false;
  currentVideoSrc.value = "";
}

function deleteVideo() {
  const e = editor.value;
  if (!e) return;

  const { node, pos } = getCurrentVideoInfo();
  if (!node || pos === null) return;

  closePreview();
  e.chain().focus().setNodeSelection(pos).deleteSelection().run();
}

watch(previewVisible, (open) => {
  if (!open) {
    pausePreviewVideo();
    currentVideoSrc.value = "";
  }
});

onBeforeUnmount(() => {
  closePreview();
});
</script>

<style scoped>
.video-menu-content {
  display: flex;
  gap: 4px;
  align-items: center;
  padding: 8px;
  background: #fff;
  border: var(--ye-border-width) solid var(--ye-border);
  border-radius: 6px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);

  [data-color-mode="dark"] & {
    background: #1f1f1f;
  }
}

.video-menu-group {
  display: flex;
  gap: 4px;
  align-items: center;
  padding: 0 4px;
  border-right: var(--ye-border-width) solid var(--ye-border);
}

.video-menu-group:last-child {
  border-right: none;
}

.video-menu-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  color: #333;
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: 4px;
  transition: all 0.2s;

  [data-color-mode="dark"] & {
    color: #f0f0f0;
  }
}

.video-menu-btn:hover:not(:disabled) {
  background: #f5f5f5;

  [data-color-mode="dark"] & {
    background: #303030;
  }
}

.video-menu-btn--danger {
  color: #ff4d4f;

  [data-color-mode="dark"] & {
    color: #ff7875;
  }
}

.video-menu-btn--danger:hover {
  background: #fff1f0;

  [data-color-mode="dark"] & {
    background: #3a1a1a;
  }
}
</style>
