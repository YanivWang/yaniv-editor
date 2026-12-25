<template>
  <ToolbarGroup>
    <ToolbarButton
      :icon="AppstoreOutlined"
      :title="t('editor.imageGallery')"
      @click="openGallery"
    />
  </ToolbarGroup>

  <!-- 图库模态框 -->
  <YeDialog
    ref="dialogRef"
    v-model:open="galleryOpen"
    :title="t('editor.imageGallery')"
    :close-label="t('editor.close')"
    :show-footer="false"
    :width="720"
    wrap-class-name="yaniv-editor-modal"
  >
    <!-- 空状态 -->
    <div v-if="galleryImages.length === 0" class="gallery-empty">
      <FileImageOutlined class="gallery-empty__icon" />
      <p class="gallery-empty__text">{{ t("editor.galleryEmpty") }}</p>
      <p class="gallery-empty__hint">{{ t("editor.galleryEmptyHint") }}</p>
    </div>

    <!-- 图片网格 -->
    <div v-else class="gallery-grid">
      <button
        v-for="(img, index) in galleryImages"
        :key="index"
        type="button"
        :class="['gallery-item', { 'is-selected': selectedImages.has(index) }]"
        :aria-pressed="selectedImages.has(index)"
        :aria-label="img.alt || `${t('editor.galleryImage')} ${index + 1}`"
        @click="toggleSelect(index)"
      >
        <img :src="img.src" :alt="img.alt || ''" class="gallery-item__img" />
        <div v-if="selectedImages.has(index)" class="gallery-item__check" aria-hidden="true">
          <CheckCircleFilled />
        </div>
      </button>
    </div>

    <!-- 底部操作栏 -->
    <div v-if="galleryImages.length > 0" class="gallery-footer">
      <span class="gallery-footer__count">
        {{
          t("editor.galleryCount", {
            total: galleryImages.length,
            selected: selectedImages.size,
          })
        }}
      </span>
      <YeButton variant="primary" :disabled="selectedImages.size === 0" @click="insertSelected">
        {{ t("editor.galleryInsert") }}
      </YeButton>
    </div>
  </YeDialog>
</template>

<script setup lang="ts">
/**
 * GalleryButton - 图库按钮
 * @description 传了 `images` prop 就展示外部图库，否则扫描当前文档里已有的图片（按 src 去重）；
 * 均支持多选后一次性插回文档。
 */
import { ref } from "vue";

import { ToolbarGroup, ToolbarButton } from "@/components/base";
import type { YeOverlayExpose } from "@/components/primitives/exposeTypes";
import YeButton from "@/components/primitives/YeButton.vue";
import YeDialog from "@/components/primitives/YeDialog.vue";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { AppstoreOutlined } from "@/shared/icons/AppstoreOutlined";
import { CheckCircleFilled } from "@/shared/icons/CheckCircleFilled";
import { FileImageOutlined } from "@/shared/icons/FileImageOutlined";
import { insertBlockMediaAndSelect } from "@/utils/blockMediaSelection";
import { createCommandRunner } from "@/utils/editorCommands";

import type { Editor } from "@tiptap/vue-3";

const t = useEditorT();

interface GalleryImage {
  src: string;
  alt?: string;
  width?: number;
  height?: number;
}

// ===== Props =====
interface Props {
  editor?: Editor | null;
  /** 外部图片源（可选），如果提供则展示外部图片而非文档内图片 */
  images?: GalleryImage[];
}

const props = withDefaults(defineProps<Props>(), {
  images: undefined,
});

const editor = useYanivEditor(() => props.editor);
const runCommand = createCommandRunner(editor);

// ===== 状态 =====
const galleryOpen = ref(false);
const dialogRef = ref<YeOverlayExpose | null>(null);
const selectedImages = ref<Set<number>>(new Set());
const galleryImages = ref<GalleryImage[]>([]);

/**
 * 从编辑器文档中提取所有图片
 */
function collectImagesFromDoc(): GalleryImage[] {
  const ed = editor.value;
  if (!ed) return [];

  const images: GalleryImage[] = [];
  const seen = new Set<string>();

  ed.state.doc.descendants((node) => {
    if (node.type.name === "image" && node.attrs.src) {
      // 去重：同一 src 只收录一次
      if (!seen.has(node.attrs.src)) {
        seen.add(node.attrs.src);
        images.push({
          src: node.attrs.src,
          alt: node.attrs.alt || "",
          width: node.attrs.width || undefined,
          height: node.attrs.height || undefined,
        });
      }
    }
  });

  return images;
}

/**
 * 打开图库
 */
function openGallery() {
  selectedImages.value = new Set();
  // 使用外部图片源或从文档中提取
  galleryImages.value = props.images ?? collectImagesFromDoc();
  galleryOpen.value = true;
}

/**
 * 切换图片选中状态
 */
function toggleSelect(index: number) {
  const newSet = new Set(selectedImages.value);
  if (newSet.has(index)) {
    newSet.delete(index);
  } else {
    newSet.add(index);
  }
  selectedImages.value = newSet;
}

/**
 * 插入选中的图片
 */
function insertSelected() {
  const sorted = [...selectedImages.value].sort((a, b) => a - b);
  const contents = sorted.map((index) => {
    const img = galleryImages.value[index];
    return {
      type: "image" as const,
      attrs: {
        src: img.src,
        alt: img.alt || "",
        ...(img.width ? { width: img.width } : {}),
        ...(img.height ? { height: img.height } : {}),
      },
    };
  });

  if (dialogRef.value) {
    dialogRef.value.runCommandAndClose(() => {
      if (contents.length > 0) {
        runCommand((chain) =>
          chain.command(({ tr, commands }) =>
            insertBlockMediaAndSelect({ tr, commands }, contents, undefined, "image"),
          ),
        )();
      }
    });
  } else {
    if (contents.length > 0) {
      runCommand((chain) =>
        chain.command(({ tr, commands }) =>
          insertBlockMediaAndSelect({ tr, commands }, contents, undefined, "image"),
        ),
      )();
    }
    galleryOpen.value = false;
  }
}
</script>

<style scoped>
/* ===== 空状态 ===== */
.gallery-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px 24px;
  color: var(--ye-text-muted);
}

.gallery-empty__icon {
  margin-bottom: 16px;
  font-size: 48px;
  color: var(--ye-border-hover);
}

.gallery-empty__text {
  margin-bottom: 8px;
  font-size: 16px;
  color: var(--ye-text-secondary);
}

.gallery-empty__hint {
  font-size: 13px;
  color: var(--ye-text-muted);
}

/* ===== 图片网格 ===== */
.gallery-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  max-height: 420px;
  padding: 4px;
  overflow-y: auto;
}

@media (width <= 640px) {
  .gallery-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

.gallery-item {
  position: relative;
  aspect-ratio: 1;

  /* 由 div 改为 button 以获得原生键盘可达性，需重置浏览器默认按钮样式 */
  padding: 0;
  overflow: hidden;
  font: inherit;
  color: inherit;
  appearance: none;
  cursor: pointer;
  background: var(--ye-bg-secondary);
  border: 2px solid transparent;
  border-radius: 8px;
  transition: all 0.2s;
}

.gallery-item:hover,
.gallery-item.is-selected {
  border-color: var(--ye-primary);
}

.gallery-item__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.gallery-item__check {
  position: absolute;
  top: 6px;
  right: 6px;
  font-size: 20px;
  line-height: 1;
  color: var(--ye-primary);
  background: var(--ye-bg);
  border-radius: 50%;
}

/* ===== 底部操作栏 ===== */
.gallery-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 12px;
  margin-top: 16px;
  border-top: var(--ye-border-width) solid var(--ye-border);
}

.gallery-footer__count {
  font-size: 13px;
  color: var(--ye-text-muted);
}
</style>
