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
 * 所有子工具项一律走 `defineGatedAsyncComponent` 动态分包，关闭的开关 0 字节进入首屏 chunk（闭环 M2）。
 */
import { ref } from "vue";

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

const UndoRedoButton = defineGatedAsyncComponent("UndoRedoButton", () =>
  import("@/components/editor/undo-redo").then((m) => m.UndoRedoButton),
);
const HeadingControl = defineGatedAsyncComponent("HeadingControl", () =>
  import("@/components/editor/heading").then((m) => m.HeadingControl),
);
const TextFormatButtons = defineGatedAsyncComponent("TextFormatButtons", () =>
  import("@/components/editor/text-format").then((m) => m.TextFormatButtons),
);
const ListTools = defineGatedAsyncComponent("ListTools", () =>
  import("@/components/editor/list").then((m) => m.ListTools),
);
const AlignDropdown = defineGatedAsyncComponent("AlignDropdown", () =>
  import("@/components/editor/align").then((m) => m.AlignDropdown),
);
const LinkButton = defineGatedAsyncComponent("LinkButton", () =>
  import("@/components/editor/link").then((m) => m.LinkButton),
);
const EmojiPickerButton = defineGatedAsyncComponent("EmojiPickerButton", () =>
  import("@/components/editor/emoji").then((m) => m.EmojiPickerButton),
);
const MentionTriggerButton = defineGatedAsyncComponent("MentionTriggerButton", () =>
  import("@/components/editor/mention").then((m) => m.MentionTriggerButton),
);
const ImageUpload = defineGatedAsyncComponent("ImageUpload", () =>
  import("@/components/editor/image").then((m) => m.ImageUpload),
);
const ClearFormatButton = defineGatedAsyncComponent("ClearFormatButton", () =>
  import("@/components/editor/format-clear").then((m) => m.ClearFormatButton),
);
const FontFamilySelect = defineGatedAsyncComponent("FontFamilySelect", () =>
  import("@/components/editor/font").then((m) => m.FontFamilySelect),
);
const FontSizeSelect = defineGatedAsyncComponent("FontSizeSelect", () =>
  import("@/components/editor/font").then((m) => m.FontSizeSelect),
);
const CodeBlockDropdown = defineGatedAsyncComponent("CodeBlockDropdown", () =>
  import("@/components/editor/code-block").then((m) => m.CodeBlockDropdown),
);
</script>
