<template>
  <ToolbarGroup>
    <ToolbarButton
      :icon="VideoCameraOutlined"
      :title="t('editor.uploadVideo')"
      @click="videoUploadOpen = true"
    />
  </ToolbarGroup>

  <!-- 本地上传视频（拖拽上传，支持批量） -->
  <YeDialog
    v-model:open="videoUploadOpen"
    :title="t('editor.localUploadVideo')"
    :close-label="t('editor.close')"
    :show-footer="false"
    wrap-class-name="yaniv-editor-modal"
  >
    <YeUploadDropzone
      accept="video/*"
      multiple
      :aria-label="t('editor.localUploadVideo')"
      @select-file="handleVideoUpload"
    >
      <p class="ye-upload-dropzone__icon">
        <InboxOutlined />
      </p>
      <p class="ye-upload-dropzone__text">{{ t("editor.clickOrDragUpload") }}</p>
      <p class="ye-upload-dropzone__hint">{{ t("editor.onlySupportVideo") }}</p>
    </YeUploadDropzone>
  </YeDialog>
</template>

<script setup lang="ts">
/**
 * VideoUpload - 视频上传组件
 * @description 支持本地上传视频
 */
import { ref } from "vue";

import { ToolbarButton, ToolbarGroup } from "@/components/base";
import YeDialog from "@/components/primitives/YeDialog.vue";
import YeUploadDropzone from "@/components/primitives/YeUploadDropzone.vue";
import { useBatchUploadGate } from "@/composables/useBatchUploadGate";
import { useOverlayFeedback } from "@/composables/useOverlayFeedback";
import { useOverlayMountTarget } from "@/composables/useOverlayMount";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { InboxOutlined } from "@/shared/icons/InboxOutlined";
import { VideoCameraOutlined } from "@/shared/icons/VideoCameraOutlined";
import { createCommandRunner } from "@/utils/editorCommands";
import { resolveMediaUrl } from "@/utils/mediaUpload";

import type { Editor } from "@tiptap/vue-3";

const t = useEditorT();
const getOverlayContainer = useOverlayMountTarget();
const feedback = useOverlayFeedback();

interface Props {
  editor?: Editor | null;
  /** 视频上传函数（可选） */
  uploadVideo?: (file: File) => Promise<string>;
}

const props = withDefaults(defineProps<Props>(), {
  uploadVideo: undefined,
});

const editor = useYanivEditor(() => props.editor);
const runCommand = createCommandRunner(editor);

const videoUploadOpen = ref(false);
/** 批量拖入时只有整批结束才关弹窗（见 useBatchUploadGate） */
const uploadGate = useBatchUploadGate(videoUploadOpen);

/**
 * 处理本地视频上传（自定义上传逻辑）
 * - 优先用 uploadVideo(file) 返回的 URL，避免把大文件写进文档内容
 * - 未传该回调时，`resolveMediaUrl` 回退为 `URL.createObjectURL(file)` 的 `blob:` 对象 URL
 *   并给出提示；该地址刷新即失效，仅供本地预览
 */
async function handleVideoUpload(file: File) {
  uploadGate.begin();
  try {
    const url = await resolveMediaUrl({
      file,
      kind: "video",
      upload: props.uploadVideo,
      translate: t,
      overlayPortal: getOverlayContainer.value(),
    });
    runCommand((chain) => chain.insertContent({ type: "video", attrs: { src: url } }))();
    uploadGate.markSuccess();
  } catch (e) {
    console.error("[VideoUpload] Local upload failed:", e);
    feedback.toast(t("messages.videoUploadFailed"), "error");
  } finally {
    uploadGate.end();
  }
}
</script>
