<template>
  <div
    ref="toolbarRef"
    class="inline-toolbar"
    role="toolbar"
    :aria-label="t('editor.toolbarLabel')"
  >
    <div class="inline-toolbar__track">
      <div v-if="config.undoRedo" class="inline-toolbar__group">
        <component :is="UndoRedoButton" :editor="editor" />
      </div>
      <div v-if="config.heading || config.font" class="inline-toolbar__group">
        <component :is="HeadingControl" v-if="config.heading" variant="dropdown" :editor="editor" />
        <template v-if="config.font">
          <component :is="FontFamilySelect" :editor="editor" />
          <component :is="FontSizeSelect" :editor="editor" />
        </template>
      </div>
      <div v-if="config.textFormat || config.clearFormat" class="inline-toolbar__group">
        <component :is="TextFormatButtons" v-if="config.textFormat" :editor="editor" />
        <component :is="ClearFormatButton" v-if="config.clearFormat" :editor="editor" />
      </div>
      <div v-if="config.list || config.align" class="inline-toolbar__group">
        <component :is="ListTools" v-if="config.list" :editor="editor" />
        <component :is="AlignDropdown" v-if="config.align" :editor="editor" />
      </div>
      <div
        v-if="config.link || config.emoji || config.mention || config.image || config.codeBlock"
        class="inline-toolbar__group"
      >
        <component :is="LinkButton" v-if="config.link" :editor="editor" />
        <component :is="EmojiPickerButton" v-if="config.emoji" :editor="editor" />
        <component :is="MentionTriggerButton" v-if="config.mention" :editor="editor" />
        <component
          :is="ImageUpload"
          v-if="config.image"
          :editor="editor"
          :upload-image="uploadImage"
          :max-image-size-bytes="maxImageSizeBytes"
        />
        <component :is="CodeBlockDropdown" v-if="config.codeBlock" :editor="editor" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * InlineToolbar — maps InlineToolbarConfig to /inline toolbar components.
 *
 * 10 个基础排版按钮已由 `src/inline.ts` 顶层公开导出并位于同步启动闭包内，直接静态导入以消除
 * 无收益的转发空壳 chunk 与首屏异步闪跳；仅 3 个未公开静态导出的重型评论积木
 *（EmojiPickerButton / ImageUpload / MentionTriggerButton）走 `defineGatedAsyncComponent` 按需分包。
 */
import { ref } from "vue";

import { AlignDropdown } from "@/components/editor/align";
import { CodeBlockDropdown } from "@/components/editor/code-block";
import { FontFamilySelect, FontSizeSelect } from "@/components/editor/font";
import { ClearFormatButton } from "@/components/editor/format-clear";
import { HeadingControl } from "@/components/editor/heading";
import { LinkButton } from "@/components/editor/link";
import { ListTools } from "@/components/editor/list";
import { TextFormatButtons } from "@/components/editor/text-format";
import { UndoRedoButton } from "@/components/editor/undo-redo";
import { useRovingTabindex } from "@/composables/useRovingTabindex";
import type { InlineToolbarConfig } from "@/configs/inlineTypes";
import type { MediaUploadHandler } from "@/core/editorTypes";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { defineGatedAsyncComponent } from "@/shared/gatedAsyncComponent";

import type { Editor } from "@tiptap/vue-3";

const t = useEditorT();

const toolbarRef = ref<HTMLElement | null>(null);
useRovingTabindex(toolbarRef);

interface Props {
  editor: Editor;
  config: InlineToolbarConfig;
  uploadImage?: MediaUploadHandler;
  maxImageSizeBytes?: number;
}

defineProps<Props>();

const EmojiPickerButton = defineGatedAsyncComponent(
  "EmojiPickerButton",
  () => import("@/components/editor/emoji/EmojiPickerButton.vue"),
);
const MentionTriggerButton = defineGatedAsyncComponent(
  "MentionTriggerButton",
  () => import("@/components/editor/mention/MentionTriggerButton.vue"),
);
const ImageUpload = defineGatedAsyncComponent(
  "ImageUpload",
  () => import("@/components/editor/image/ImageUpload.vue"),
);
</script>
