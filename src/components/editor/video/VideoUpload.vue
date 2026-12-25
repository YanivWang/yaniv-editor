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
    ref="videoUploadDialogRef"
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
      @select-files="handleVideoBatchUpload"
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
import type { YeOverlayExpose } from "@/components/primitives/exposeTypes";
import YeDialog from "@/components/primitives/YeDialog.vue";
import YeUploadDropzone from "@/components/primitives/YeUploadDropzone.vue";
import { useBatchUploadGate } from "@/composables/useBatchUploadGate";
import { useOverlayFeedback } from "@/composables/useOverlayFeedback";
import { useOverlayMountTarget } from "@/composables/useOverlayMount";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { InboxOutlined } from "@/shared/icons/InboxOutlined";
import { VideoCameraOutlined } from "@/shared/icons/VideoCameraOutlined";
import { insertBlockMediaAndSelect } from "@/utils/blockMediaSelection";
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

const videoUploadDialogRef = ref<YeOverlayExpose | null>(null);
const videoUploadOpen = ref(false);
/** 批量拖入时只有整批结束才关弹窗（见 useBatchUploadGate）；关闭时保活编辑器焦点且保留新选中的视频选区 */
const uploadGate = useBatchUploadGate(videoUploadOpen, () => {
  if (videoUploadDialogRef.value) {
    videoUploadDialogRef.value.runCommandAndClose(() => {}, { restoreSelection: false });
  } else {
    videoUploadOpen.value = false;
  }
});

/**
 * 批量顺序处理本地视频上传（自定义上传逻辑）
 * - 优先用 uploadVideo(file) 返回的 URL，避免把大文件写进文档内容
 * - 未传该回调时，`resolveMediaUrl` 回退为 `URL.createObjectURL(file)` 的 `blob:` 对象 URL
 *   并给出提示；该地址刷新即失效，仅供本地预览
 * - 批量多选时逐条推进插入锚点至刚插入视频正后方，确保多视频正序排布且不互相覆盖，最终选中最后一个视频
 */
async function handleVideoBatchUpload(files: File[]) {
  if (!files.length) return;
  const e = editor.value;
  if (!e || e.isDestroyed || !e.isEditable) return;

  uploadGate.begin();
  let nextInsertRange: { from: number; to: number } = {
    from: e.state.selection.from,
    to: e.state.selection.to,
  };

  try {
    for (const file of files) {
      if (e.isDestroyed || !e.isEditable) break;
      try {
        const url = await resolveMediaUrl({
          file,
          kind: "video",
          upload: props.uploadVideo,
          translate: t,
          overlayPortal: getOverlayContainer.value(),
        });
        if (e.isDestroyed || !e.isEditable) break;

        const docSize = e.state.doc.content.size;
        const from = Math.max(0, Math.min(nextInsertRange.from, docSize));
        const to = Math.max(from, Math.min(nextInsertRange.to, docSize));

        const inserted = e
          .chain()
          .command(({ tr, commands }) =>
            insertBlockMediaAndSelect(
              { tr, commands },
              { type: "video", attrs: { src: url } },
              { from, to },
              "video",
            ),
          )
          .run();

        if (inserted) {
          const afterPos = e.state.selection.to;
          nextInsertRange = { from: afterPos, to: afterPos };
          uploadGate.markSuccess();
        }
      } catch (err) {
        console.error("[VideoUpload] Local upload failed:", err);
        feedback.toast(t("messages.videoUploadFailed"), "error");
      }
    }
  } finally {
    uploadGate.end();
  }
}
</script>
