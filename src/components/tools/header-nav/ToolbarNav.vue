<template>
  <div class="document-toolbar-container">
    <div
      ref="toolbarRef"
      class="document-toolbar"
      :class="{ 'is-compact': isCompactMode }"
      role="toolbar"
      :aria-label="t('editor.toolbarLabel')"
    >
      <div ref="sectionsRef" class="toolbar-sections">
        <!-- 编辑 -->
        <section
          v-if="showSection.history"
          class="toolbar-section toolbar-section--history"
          :aria-label="t('editor.toolbarSectionHistory')"
        >
          <div
            v-if="config.undoRedo || config.formatPainter || config.clearFormat"
            class="tool-row"
          >
            <UndoRedoButton v-if="config.undoRedo" />
            <FormatPainterButton v-if="config.formatPainter" />
            <ClearFormatButton v-if="config.clearFormat" />
          </div>
        </section>

        <!-- 字体 -->
        <section
          v-if="showSection.typography"
          class="toolbar-section toolbar-section--typography"
          :aria-label="t('editor.toolbarSectionTypography')"
        >
          <div v-if="config.font" class="tool-row tool-row--font">
            <FontFamilySelect />
            <FontSizeSelect />
          </div>

          <div
            v-if="config.textFormat || config.subscriptSuperscript || config.colorPicker"
            class="tool-row"
          >
            <TextFormatButtons v-if="config.textFormat" />
            <SubscriptSuperscriptButton v-if="config.subscriptSuperscript" />
            <template v-if="config.colorPicker">
              <ColorPicker
                :icon="TextColorIcon"
                type="text"
                :model-value="currentTextColor"
                :title="t('editor.textColor')"
                @select="setTextColor"
              />
              <ColorPicker
                :icon="BackgroundColorIcon"
                type="background"
                :model-value="currentBgColor"
                :title="t('editor.backgroundColor')"
                @select="setHighlight"
              />
            </template>
          </div>
        </section>

        <!-- 段落 -->
        <section
          v-if="showSection.paragraph"
          class="toolbar-section toolbar-section--paragraph"
          :aria-label="t('editor.toolbarSectionParagraph')"
        >
          <div v-if="config.heading || config.list || config.align" class="tool-row">
            <HeadingControl v-if="config.heading" variant="dropdown" />
            <ListTools v-if="config.list" />
            <AlignDropdown v-if="config.align" />
          </div>
        </section>

        <!-- 插入 -->
        <section
          v-if="showSection.insert"
          class="toolbar-section toolbar-section--insert"
          :aria-label="t('editor.toolbarSectionInsert')"
        >
          <div v-if="config.link || config.table || config.image || config.video" class="tool-row">
            <LinkButton v-if="config.link" />
            <TableButton v-if="config.table" />
            <ImageUpload
              v-if="config.image"
              :upload-image="uploadImage"
              :max-image-size-bytes="maxImageSizeBytes"
            />
            <VideoUpload v-if="config.video" :upload-video="uploadVideo" />
          </div>

          <div v-if="config.codeBlock || config.math" class="tool-row">
            <CodeBlockDropdown v-if="config.codeBlock" />
            <MathButton v-if="config.math" />
          </div>
        </section>

        <!-- 文档资源 -->
        <section
          v-if="showSection.document"
          class="toolbar-section toolbar-section--document"
          :aria-label="t('editor.toolbarSectionDocument')"
        >
          <div v-if="config.word || config.template || config.gallery" class="tool-row">
            <WordButton
              v-if="config.word"
              :upload-image="uploadImage"
              :max-image-size-bytes="maxImageSizeBytes"
            />
            <TemplateButton v-if="config.template" :custom-templates="customTemplates" />
            <GalleryButton v-if="config.gallery" :images="galleryImages" />
          </div>
        </section>

        <!-- 工具 -->
        <section
          v-if="showSection.tools"
          class="toolbar-section toolbar-section--tools"
          :aria-label="t('editor.toolbarSectionTools')"
        >
          <div v-if="config.searchReplace || config.outline" class="tool-row">
            <FindReplaceButton v-if="config.searchReplace" />
            <OutlineToggleButton v-if="config.outline" />
          </div>
        </section>

        <!-- 智能 -->
        <section
          v-if="showSection.assistant"
          class="toolbar-section toolbar-section--assistant"
          :aria-label="t('editor.toolbarSectionAssistant')"
        >
          <div v-if="config.ai && editor" class="tool-row">
            <AiMenuButton
              :editor="editor"
              :icon="ThunderboltOutlined"
              :label="t('editor.ai')"
              :title="t('editor.ai')"
            />
          </div>
        </section>

        <section v-if="slots.extra" class="toolbar-section toolbar-section--slot">
          <div class="tool-row">
            <slot name="extra" />
          </div>
        </section>

        <section v-if="slots.right" class="toolbar-section toolbar-section--slot">
          <div class="tool-row">
            <slot name="right" />
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * ToolbarNav - 公共工具栏组件
 * @description 桌面自然工具带；窄屏 / 窄容器（<= 768px）按需加载单行溢出「更多」折叠菜单
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useSlots, watch } from "vue";

import { AlignDropdown } from "@/components/editor/align";
import { BackgroundColorIcon, TextColorIcon } from "@/components/editor/color/ColorIcons";
import { FontFamilySelect, FontSizeSelect } from "@/components/editor/font";
import { ClearFormatButton } from "@/components/editor/format-clear";
import { HeadingControl } from "@/components/editor/heading";
import { ImageUpload } from "@/components/editor/image";
import { LinkButton } from "@/components/editor/link";
import { ListTools } from "@/components/editor/list";
import type { TemplateItem } from "@/components/editor/template/templates";
import { TextFormatButtons } from "@/components/editor/text-format";
import { UndoRedoButton } from "@/components/editor/undo-redo";
import { useEditorColorState } from "@/composables/useEditorColorState";
import { useRovingTabindex } from "@/composables/useRovingTabindex";
import { useYanivEditor } from "@/core/editorContext";
import type { GalleryImage, MediaUploadHandler } from "@/core/editorTypes";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { defineGatedAsyncComponent } from "@/shared/gatedAsyncComponent";
import { ThunderboltOutlined } from "@/shared/icons/ThunderboltOutlined";

import { FULL_TOOLBAR_CONFIG } from "./toolbarConfig";

import type { ToolbarToolsConfig } from "./toolbarConfig";
import type { ToolbarOverflowController } from "./toolbarOverflowController";
import type { Editor } from "@tiptap/vue-3";

const CodeBlockDropdown = defineGatedAsyncComponent("CodeBlockDropdown", () =>
  import("@/components/editor/code-block").then((m) => m.CodeBlockDropdown),
);
const SubscriptSuperscriptButton = defineGatedAsyncComponent("SubscriptSuperscriptButton", () =>
  import("@/components/editor/subscript-superscript").then((m) => m.SubscriptSuperscriptButton),
);

const ColorPicker = defineGatedAsyncComponent(
  "ColorPicker",
  () => import("@/components/editor/color/ColorPicker.vue"),
);
const AiMenuButton = defineGatedAsyncComponent("AiMenuButton", () =>
  import("@/features/ai").then((m) => m.AiMenuButton),
);
const FindReplaceButton = defineGatedAsyncComponent("FindReplaceButton", () =>
  import("@/components/editor/find-replace").then((m) => m.FindReplaceButton),
);
const FormatPainterButton = defineGatedAsyncComponent("FormatPainterButton", () =>
  import("@/components/editor/format-painter").then((m) => m.FormatPainterButton),
);
const GalleryButton = defineGatedAsyncComponent("GalleryButton", () =>
  import("@/components/editor/gallery").then((m) => m.GalleryButton),
);
const MathButton = defineGatedAsyncComponent("MathButton", () =>
  import("@/components/editor/math").then((m) => m.MathButton),
);
const OutlineToggleButton = defineGatedAsyncComponent("OutlineToggleButton", () =>
  import("@/components/editor/outline").then((m) => m.OutlineToggleButton),
);
const TableButton = defineGatedAsyncComponent("TableButton", () =>
  import("@/components/editor/table").then((m) => m.TableButton),
);
const TemplateButton = defineGatedAsyncComponent("TemplateButton", () =>
  import("@/components/editor/template").then((m) => m.TemplateButton),
);
const VideoUpload = defineGatedAsyncComponent("VideoUpload", () =>
  import("@/components/editor/video").then((m) => m.VideoUpload),
);
const WordButton = defineGatedAsyncComponent(
  "WordButton",
  () => import("@/components/editor/word/WordButton.vue"),
);

const toolbarRef = ref<HTMLElement | null>(null);
const sectionsRef = ref<HTMLElement | null>(null);
useRovingTabindex(toolbarRef);

const t = useEditorT();

interface Props {
  editor?: Editor | null;
  config?: ToolbarToolsConfig;
  uploadImage?: MediaUploadHandler;
  maxImageSizeBytes?: number;
  uploadVideo?: MediaUploadHandler;
  galleryImages?: GalleryImage[];
  customTemplates?: TemplateItem[];
}

const props = defineProps<Props>();
const slots = useSlots();
const editor = useYanivEditor(() => props.editor);
const isCompactMode = ref(false);

let overflowCtrl: ToolbarOverflowController | null = null;
let mobileQuery: MediaQueryList | null = null;
let unmounted = false;

const config = computed<ToolbarToolsConfig>(() => ({
  ...FULL_TOOLBAR_CONFIG,
  ...props.config,
}));

const showSection = computed(() => {
  const c = config.value;
  return {
    history: !!(c.undoRedo || c.formatPainter || c.clearFormat),
    typography: !!(c.font || c.textFormat || c.subscriptSuperscript || c.colorPicker),
    paragraph: !!(c.heading || c.list || c.align),
    insert: !!(c.link || c.table || c.image || c.video || c.codeBlock || c.math),
    document: !!(c.word || c.template || c.gallery),
    tools: !!(c.searchReplace || c.outline),
    assistant: !!(c.ai && editor.value),
  };
});

function updateCompactMode(event?: MediaQueryListEvent | MediaQueryList): void {
  isCompactMode.value = Boolean(event?.matches);
}

watch(isCompactMode, (compact) => {
  if (!compact) {
    overflowCtrl?.destroy();
    overflowCtrl = null;
    return;
  }
  if (overflowCtrl || !toolbarRef.value || !sectionsRef.value) return;
  void import("./toolbarOverflowController").then(({ createToolbarOverflowController }) => {
    if (
      unmounted ||
      !isCompactMode.value ||
      overflowCtrl ||
      !toolbarRef.value ||
      !sectionsRef.value
    ) {
      return;
    }
    overflowCtrl = createToolbarOverflowController({
      toolbarEl: toolbarRef.value,
      sectionsEl: sectionsRef.value,
      moreLabel: t("editor.close") === "Close" ? "More tools" : "更多工具",
    });
  });
});

watch(
  config,
  () => {
    if (!overflowCtrl) return;
    overflowCtrl.restoreAll();
    void nextTick(() => overflowCtrl?.measure());
  },
  { flush: "sync" },
);

onMounted(() => {
  mobileQuery = window.matchMedia("(width <= 768px)");
  updateCompactMode(mobileQuery);
  mobileQuery.addEventListener("change", updateCompactMode);
});

onBeforeUnmount(() => {
  unmounted = true;
  mobileQuery?.removeEventListener("change", updateCompactMode);
  mobileQuery = null;
  overflowCtrl?.destroy();
  overflowCtrl = null;
});

const { currentTextColor, currentBgColor, setTextColor, setHighlight } =
  useEditorColorState(editor);
</script>

<style lang="scss">
.document-toolbar {
  padding: 6px 12px;
}

.document-toolbar.is-compact {
  display: flex;
  gap: 4px;
  align-items: center;
  padding: 6px 8px;
}

.document-toolbar .toolbar-sections {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 0;
  align-items: center;
  justify-content: center;
  min-width: 0;
}

.document-toolbar.is-compact .toolbar-sections {
  flex: 1 1 auto;
  flex-wrap: nowrap;
  justify-content: flex-start;
  overflow: hidden;
}

.document-toolbar .toolbar-section {
  display: inline-flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: 4px 6px;
  align-items: center;
  min-width: 0;
  max-width: 100%;
  min-height: 32px;
}

.document-toolbar .toolbar-section[hidden] {
  display: none;
}

.document-toolbar .toolbar-section:not([hidden]) ~ .toolbar-section:not([hidden]) {
  padding-left: 8px;
  margin-left: 8px;
  border-left: var(--ye-border-width) solid var(--ye-toolbar-divider);
}

.document-toolbar .tool-row {
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  align-items: center;
  min-width: 0;
}

.document-toolbar .tool-row + .tool-row {
  padding-left: 6px;
  border-left: var(--ye-border-width) solid var(--ye-toolbar-divider);
}

@media (width <= 768px) {
  .document-toolbar .toolbar-section:not([hidden]) ~ .toolbar-section:not([hidden]) {
    padding-left: 6px;
    margin-left: 6px;
  }

  .document-toolbar .tool-row + .tool-row {
    padding-left: 4px;
  }
}
</style>
