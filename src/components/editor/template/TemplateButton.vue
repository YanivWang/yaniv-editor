<template>
  <ToolbarGroup>
    <ToolbarButton
      :icon="SnippetsOutlined"
      :title="t('editor.insertTemplate')"
      @click="templateModalOpen = true"
    />
  </ToolbarGroup>

  <!-- 模板选择模态框 -->
  <YeDialog
    ref="dialogRef"
    v-model:open="templateModalOpen"
    :title="t('editor.insertTemplate')"
    :close-label="t('editor.close')"
    :show-footer="false"
    :width="640"
    wrap-class-name="yaniv-editor-modal"
  >
    <div class="template-list">
      <button
        v-for="tpl in allTemplates"
        :key="tpl.key"
        type="button"
        class="template-card"
        @click="insertTemplate(tpl)"
      >
        <div class="template-card__icon">
          <FileTextOutlined />
        </div>
        <div class="template-card__body">
          <div class="template-card__name">{{ t(tpl.nameKey as any) }}</div>
          <div class="template-card__desc">{{ t(tpl.descKey as any) }}</div>
        </div>
      </button>
    </div>
  </YeDialog>
</template>

<script setup lang="ts">
/**
 * TemplateButton - 模板插入按钮
 * @description 支持从内置模板和自定义模板中选择并插入到编辑器
 */
import { computed, ref } from "vue";

import { ToolbarGroup, ToolbarButton } from "@/components/base";
import type { YeOverlayExpose } from "@/components/primitives/exposeTypes";
import YeDialog from "@/components/primitives/YeDialog.vue";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { FileTextOutlined } from "@/shared/icons/FileTextOutlined";
import { SnippetsOutlined } from "@/shared/icons/SnippetsOutlined";
import { createCommandRunner } from "@/utils/editorCommands";

import { builtinTemplates } from "./templates";

import type { TemplateItem } from "./templates";
import type { Editor } from "@tiptap/vue-3";

const t = useEditorT();

// ===== Props =====
interface Props {
  editor?: Editor | null;
  /** 自定义模板列表（可选，会追加到内置模板后面） */
  customTemplates?: TemplateItem[];
}

const props = withDefaults(defineProps<Props>(), {
  customTemplates: () => [],
});

const editor = useYanivEditor(() => props.editor);
const runCommand = createCommandRunner(editor);

const templateModalOpen = ref(false);
const dialogRef = ref<YeOverlayExpose | null>(null);

const allTemplates = computed(() => [...builtinTemplates, ...props.customTemplates]);

function insertTemplate(tpl: TemplateItem) {
  if (dialogRef.value) {
    dialogRef.value.runCommandAndClose(() => {
      runCommand((chain) => chain.insertContent(tpl.content))();
    });
  } else {
    runCommand((chain) => chain.insertContent(tpl.content))();
    templateModalOpen.value = false;
  }
}
</script>

<style scoped>
.template-list {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
  max-height: 400px;
  padding: 4px;
  overflow-y: auto;
}

.template-card {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 14px;

  /* 由 div 改为 button 以获得原生键盘可达性，需重置浏览器默认按钮样式 */
  font: inherit;
  color: inherit;
  text-align: left;
  appearance: none;
  cursor: pointer;
  background: none;
  border: var(--ye-border-width) solid var(--ye-border);
  border-radius: 8px;
  transition: all 0.2s;
}

.template-card:hover {
  background: #f0f5ff;
  border-color: var(--ye-primary);
}

[data-color-mode="dark"] .template-card:hover {
  background: #1a3a4d;
  border-color: #4fc3f7;
}

.template-card__icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  font-size: 20px;
  color: var(--ye-primary);
  background: #e6f4ff;
  border-radius: 8px;
}

[data-color-mode="dark"] .template-card__icon {
  color: #4fc3f7;
  background: #1a4d6e;
}

.template-card__body {
  flex: 1;
  min-width: 0;
}

.template-card__name {
  margin-bottom: 4px;
  font-size: 14px;
  font-weight: 500;
  color: #262626;
}

[data-color-mode="dark"] .template-card__name {
  color: #e0e0e0;
}

.template-card__desc {
  font-size: 12px;
  line-height: 1.4;
  color: #8c8c8c;
}

@media (width <= 480px) {
  .template-list {
    grid-template-columns: 1fr;
  }
}
</style>
