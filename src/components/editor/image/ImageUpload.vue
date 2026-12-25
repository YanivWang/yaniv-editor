<template>
  <ToolbarGroup>
    <ToolbarDropdownButton
      :icon="PictureOutlined"
      :title="t('editor.image')"
      :items="imageMenuItems"
      placement="bottomLeft"
    />
  </ToolbarGroup>

  <!-- 网络上传图片模态框 -->
  <YeDialog
    ref="imageDialogRef"
    v-model:open="imageModalOpen"
    :title="t('editor.insertImage')"
    :close-label="t('editor.close')"
    wrap-class-name="yaniv-editor-modal"
    @open-auto-focus="onImageModalOpenAutoFocus"
    @ok="applyImage"
  >
    <YeInput
      ref="imageUrlInputRef"
      v-model="imageUrl"
      :placeholder="t('editor.imagePlaceholder')"
      :aria-label="t('editor.insertImage')"
      @press-enter="applyImage"
    />
  </YeDialog>

  <!-- 本地上传图片（拖拽上传，支持批量） -->
  <YeDialog
    ref="localUploadDialogRef"
    v-model:open="localUploadOpen"
    :title="t('editor.localUploadImage')"
    :close-label="t('editor.close')"
    :show-footer="false"
    wrap-class-name="yaniv-editor-modal"
  >
    <YeUploadDropzone
      accept="image/*"
      multiple
      :aria-label="t('editor.localUploadImage')"
      @select-files="handleLocalBatchUpload"
    >
      <p class="ye-upload-dropzone__icon">
        <InboxOutlined />
      </p>
      <p class="ye-upload-dropzone__text">{{ t("editor.clickOrDragUpload") }}</p>
      <p class="ye-upload-dropzone__hint">{{ t("editor.onlySupportImage") }}</p>
    </YeUploadDropzone>
  </YeDialog>
</template>

<script setup lang="ts">
/**
 * ImageUpload - 图片上传组件
 * @description 支持本地上传和网络上传图片
 */
import { computed, ref } from "vue";

import { ToolbarGroup, ToolbarDropdownButton } from "@/components/base";
import type { YeInputExpose, YeOverlayExpose } from "@/components/primitives/exposeTypes";
import YeDialog from "@/components/primitives/YeDialog.vue";
import YeInput from "@/components/primitives/YeInput.vue";
import YeUploadDropzone from "@/components/primitives/YeUploadDropzone.vue";
import { useBatchUploadGate } from "@/composables/useBatchUploadGate";
import { useOverlayFeedback } from "@/composables/useOverlayFeedback";
import { useOverlayMountTarget } from "@/composables/useOverlayMount";
import type { MenuItemConfig } from "@/configs/toolbarTypes";
import { useSessionBlobRegistryOptional, useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { InboxOutlined } from "@/shared/icons/InboxOutlined";
import { LinkOutlined } from "@/shared/icons/LinkOutlined";
import { PictureOutlined } from "@/shared/icons/PictureOutlined";
import { UploadOutlined } from "@/shared/icons/UploadOutlined";
import { insertBlockMediaAndSelect } from "@/utils/blockMediaSelection";
import { createCommandRunner } from "@/utils/editorCommands";
import { executeImageBatchUploadWorkflow } from "@/utils/imageUploadWorkflow";
import { normalizeSafeMediaUrl } from "@/utils/safeUrl";

import type { Editor } from "@tiptap/vue-3";

const t = useEditorT();
const getOverlayContainer = useOverlayMountTarget();
const feedback = useOverlayFeedback();

// ===== Props =====
interface Props {
  editor?: Editor | null;
  /** 图片上传函数（可选） */
  uploadImage?: (file: File) => Promise<string>;
  /** 单张图片字节上限（可选，默认 10 MB） */
  maxImageSizeBytes?: number;
}

const props = withDefaults(defineProps<Props>(), {
  uploadImage: undefined,
  maxImageSizeBytes: undefined,
});

const editor = useYanivEditor(() => props.editor);
const registerSessionBlobUrl = useSessionBlobRegistryOptional();
const runCommand = createCommandRunner(editor);

// ===== 状态 =====
const imageDialogRef = ref<YeOverlayExpose | null>(null);
const localUploadDialogRef = ref<YeOverlayExpose | null>(null);
const imageUrlInputRef = ref<YeInputExpose | null>(null);
const imageModalOpen = ref(false);
const imageUrl = ref("");
const localUploadOpen = ref(false);
/** 批量拖入时只有整批结束才关弹窗（见 useBatchUploadGate）；关闭时保活编辑器焦点且保留新选中的图片选区 */
const localUploadGate = useBatchUploadGate(localUploadOpen, () => {
  if (localUploadDialogRef.value) {
    localUploadDialogRef.value.runCommandAndClose(() => {}, { restoreSelection: false });
  } else {
    localUploadOpen.value = false;
  }
});

// ===== 媒体上传菜单项 =====
const imageMenuItems = computed<MenuItemConfig[]>(() => [
  {
    key: "upload-local",
    label: t("editor.localUpload"),
    icon: UploadOutlined,
    action: () => (localUploadOpen.value = true),
  },
  {
    key: "upload-url",
    label: t("editor.webUpload"),
    icon: LinkOutlined,
    action: () => (imageModalOpen.value = true),
  },
]);

function onImageModalOpenAutoFocus(event: Event) {
  if (!imageUrlInputRef.value) return;
  event.preventDefault();
  imageUrlInputRef.value.focus();
}

/**
 * 插入图片（网络上传）
 */
function applyImage() {
  const safeUrl = normalizeSafeMediaUrl(imageUrl.value, "image");
  if (imageUrl.value && !safeUrl) {
    feedback.toast(t("editor.enterValidLink"), "warning");
    return;
  }

  if (safeUrl) {
    const insert = () =>
      runCommand((chain) =>
        chain.command(({ tr, commands }) =>
          insertBlockMediaAndSelect(
            { tr, commands },
            { type: "image", attrs: { src: safeUrl } },
            undefined,
            "image",
          ),
        ),
      )();
    if (imageDialogRef.value) {
      imageDialogRef.value.runCommandAndClose(insert);
    } else {
      insert();
      imageModalOpen.value = false;
    }
  } else {
    imageModalOpen.value = false;
  }
  imageUrl.value = "";
}

/**
 * 处理本地图片上传（自定义上传逻辑）
 * - 若父组件提供 uploadImage(file) 回调则使用其返回的 URL（再过一遍媒体 URL 白名单）
 * - 否则由 `resolveMediaUrl` 回退为 `URL.createObjectURL(file)` 生成的 `blob:` 对象 URL，
 *   并弹出「未配置上传处理器」提示。该地址只在当前页面会话内有效，刷新即失效，
 *   不适合持久化——生产集成必须传 `uploadImage`。
 */
async function handleLocalBatchUpload(files: File[]) {
  if (!files.length) return;
  localUploadGate.begin();
  try {
    const results = await executeImageBatchUploadWorkflow({
      editor: editor.value,
      files,
      upload: props.uploadImage,
      maxBytes: props.maxImageSizeBytes,
      translate: t,
      overlayPortal: getOverlayContainer.value(),
      registerSessionBlobUrl,
    });
    if (results.some((r) => r.ok || r.reason === "schema-missing")) {
      localUploadGate.markSuccess();
    }
  } finally {
    localUploadGate.end();
  }
}
</script>
