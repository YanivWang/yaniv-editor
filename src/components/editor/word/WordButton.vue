<template>
  <ToolbarGroup>
    <ToolbarDropdownButton
      :icon="FileWordOutlined"
      :title="t('editor.word')"
      :items="menuItems"
      placement="bottomLeft"
    />
  </ToolbarGroup>

  <!-- 导入 Word 文件（支持在光标处插入 / 替换整个文档双模式） -->
  <YeDialog
    v-model:open="importModalOpen"
    :title="t('editor.importWord')"
    :close-label="t('editor.close')"
    :show-footer="false"
    wrap-class-name="yaniv-editor-modal"
  >
    <div style="margin-bottom: 12px">
      <div
        role="group"
        :aria-label="t('editor.importWordModeLabel')"
        style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px"
      >
        <YeButton
          size="sm"
          :variant="importMode === 'insert' ? 'primary' : 'default'"
          :aria-pressed="importMode === 'insert'"
          :disabled="importing"
          @click="importMode = 'insert'"
        >
          {{ t("editor.importWordModeInsert") }}
        </YeButton>
        <YeButton
          size="sm"
          :variant="importMode === 'replace' ? 'primary' : 'default'"
          :aria-pressed="importMode === 'replace'"
          :disabled="importing"
          @click="importMode = 'replace'"
        >
          {{ t("editor.importWordModeReplace") }}
        </YeButton>
      </div>
      <p style="margin: 8px 0 0; font-size: 12px; color: var(--ye-text-secondary)">
        {{
          importMode === "insert"
            ? t("editor.importWordModeInsertHint")
            : t("editor.importWordModeReplaceHint")
        }}
      </p>
    </div>

    <YeUploadDropzone
      accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      :disabled="importing"
      :aria-label="t('editor.importWord')"
      @select-file="handleImport"
    >
      <p class="ye-upload-dropzone__icon">
        <InboxOutlined />
      </p>
      <p class="ye-upload-dropzone__text">{{ t("editor.clickOrDragUploadWord") }}</p>
      <p class="ye-upload-dropzone__hint">{{ t("editor.onlySupportDocx") }}</p>
    </YeUploadDropzone>
    <div
      v-if="importing"
      style="margin-top: 12px; color: var(--ye-text-secondary); text-align: center"
    >
      {{ t("editor.importing") }}
    </div>
  </YeDialog>

  <!-- 覆盖确认：导入会替换整个文档 -->
  <YeDialog
    v-model:open="replaceConfirmOpen"
    :title="t('editor.importWordReplaceTitle')"
    :close-label="t('editor.close')"
    :ok-text="t('editor.importWordReplaceConfirm')"
    :cancel-text="t('editor.cancel')"
    :ok-danger="true"
    wrap-class-name="yaniv-editor-modal"
    @ok="confirmReplaceImport"
    @cancel="cancelReplaceImport"
  >
    {{ t("editor.importWordReplaceHint") }}
  </YeDialog>

  <!-- 并发编辑冲突确认：异步转换/传图期间文档被修改时禁止静默覆盖 -->
  <YeDialog
    v-model:open="conflictConfirmOpen"
    :title="t('editor.importWordConflictTitle')"
    :close-label="t('editor.close')"
    :ok-text="
      pendingConflictMode === 'insert'
        ? t('editor.importWordConflictInsertConfirm')
        : t('editor.importWordConflictConfirm')
    "
    :cancel-text="t('editor.cancel')"
    :ok-danger="pendingConflictMode === 'replace'"
    wrap-class-name="yaniv-editor-modal"
    @ok="confirmConflictImport"
    @cancel="cancelConflictImport"
  >
    {{
      pendingConflictMode === "insert"
        ? t("editor.importWordConflictInsertHint")
        : t("editor.importWordConflictHint")
    }}
  </YeDialog>

  <!-- 导出文件名输入框 -->
  <YeDialog
    v-model:open="exportModalOpen"
    :title="t('editor.exportWord')"
    :close-label="t('editor.close')"
    :ok-disabled="exporting"
    wrap-class-name="yaniv-editor-modal"
    @open-auto-focus="onExportModalOpenAutoFocus"
    @ok="doExport"
  >
    <YeInput
      ref="exportInputRef"
      v-model="exportFilename"
      :placeholder="t('editor.exportFilenamePlaceholder')"
      :aria-label="t('editor.exportWord')"
      :disabled="exporting"
      @press-enter="doExport"
    />
    <div
      v-if="exporting"
      style="margin-top: 12px; color: var(--ye-text-secondary); text-align: center"
    >
      {{ t("editor.exporting") }}
    </div>
  </YeDialog>
</template>

<script setup lang="ts">
/**
 * WordButton - Word 导入/导出按钮组件
 * @description 支持受限安全 .docx 导入（并发编辑冲突二次确认、单步可撤销写入）与 Schema JSON 直出高保真 .docx 导出
 */
import { computed, onBeforeUnmount, ref } from "vue";

import { ToolbarGroup, ToolbarDropdownButton } from "@/components/base";
import type { YeInputExpose } from "@/components/primitives/exposeTypes";
import YeButton from "@/components/primitives/YeButton.vue";
import YeDialog from "@/components/primitives/YeDialog.vue";
import YeInput from "@/components/primitives/YeInput.vue";
import YeUploadDropzone from "@/components/primitives/YeUploadDropzone.vue";
import { useOverlayFeedback } from "@/composables/useOverlayFeedback";
import type { MenuItemConfig } from "@/configs/toolbarTypes";
import { useSessionBlobRegistryOptional, useYanivEditor } from "@/core/editorContext";
import type { MediaUploadHandler } from "@/core/editorTypes";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { ExportOutlined } from "@/shared/icons/ExportOutlined";
import { FileWordOutlined } from "@/shared/icons/FileWordOutlined";
import { ImportOutlined } from "@/shared/icons/ImportOutlined";
import { InboxOutlined } from "@/shared/icons/InboxOutlined";
import { isOptionalPeerMissingError } from "@/utils/optionalPeer";

import type { WordImportMode, WordImportResult } from "./wordImport";
import type { Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/vue-3";

const t = useEditorT();
const feedback = useOverlayFeedback();

// ===== Props =====
interface Props {
  editor?: Editor | null;
  uploadImage?: MediaUploadHandler;
  maxImageSizeBytes?: number;
}

const props = withDefaults(defineProps<Props>(), {
  editor: undefined,
  uploadImage: undefined,
  maxImageSizeBytes: undefined,
});

const editor = useYanivEditor(() => props.editor);
const registerSessionBlobUrl = useSessionBlobRegistryOptional();

// ===== 状态 =====
const importModalOpen = ref(false);
const importMode = ref<WordImportMode>("replace");
const exportModalOpen = ref(false);
const exportFilename = ref("document");
const exportInputRef = ref<YeInputExpose | null>(null);
const importing = ref(false);
const exporting = ref(false);

function onExportModalOpenAutoFocus(event: Event) {
  if (exporting.value || !exportInputRef.value) return;
  event.preventDefault();
  exportInputRef.value.focus();
}

let savedSelection: { from: number; to: number } | undefined;
let savedDocSnapshot: unknown = null;

// ===== 覆盖确认与并发编辑冲突确认 =====
const replaceConfirmOpen = ref(false);
let pendingImportFile: File | null = null;

type BoundEditor = NonNullable<typeof editor.value>;

const conflictConfirmOpen = ref(false);
const pendingConflictMode = ref<WordImportMode>("replace");
let pendingConflict: {
  editor: BoundEditor;
  mode: WordImportMode;
  selection?: { from: number; to: number };
  result: WordImportResult;
  commitFn: typeof import("./wordImport").commitImportedWordHtml;
  revokeFn: typeof import("./wordImport").revokeWordImportBlobUrls;
} | null = null;

let activeImportController: AbortController | null = null;

function documentHasContent(e: BoundEditor): boolean {
  if (e.getText().trim().length > 0) return true;
  const doc = e.state.doc;
  if (doc.childCount > 1) return true;
  let hasStructuredContent = false;
  doc.descendants((node) => {
    if (node.isAtom && !node.isText) {
      hasStructuredContent = true;
      return false;
    }
    if (node.isBlock && node.type.name !== "paragraph" && node.type.name !== "doc") {
      hasStructuredContent = true;
      return false;
    }
    return true;
  });
  return hasStructuredContent;
}

function clearPendingConflict(revoke = true) {
  if (pendingConflict && revoke) {
    pendingConflict.revokeFn(pendingConflict.result.createdBlobUrls);
  }
  pendingConflict = null;
  conflictConfirmOpen.value = false;
}

function confirmReplaceImport() {
  replaceConfirmOpen.value = false;
  const file = pendingImportFile;
  pendingImportFile = null;
  if (file) void runImport(file, "replace");
}

function cancelReplaceImport() {
  replaceConfirmOpen.value = false;
  pendingImportFile = null;
}

function confirmConflictImport() {
  const pending = pendingConflict;
  clearPendingConflict(false);
  if (!pending) return;

  if (pending.editor !== editor.value || pending.editor.isDestroyed || !pending.editor.isEditable) {
    pending.revokeFn(pending.result.createdBlobUrls);
    feedback.toast(t("messages.wordImportFailed"), "error");
    return;
  }

  const committed = pending.commitFn(pending.editor, pending.result.html, {
    mode: pending.mode,
    selection: pending.selection,
    createdBlobUrls: pending.result.createdBlobUrls,
    registerSessionBlobUrl,
  });
  if (committed) {
    importModalOpen.value = false;
    savedSelection = undefined;
    savedDocSnapshot = null;
    feedback.toast(t("messages.wordImportSuccess"), "success");
  } else {
    feedback.toast(t("messages.wordImportFailed"), "error");
  }
}

function cancelConflictImport() {
  clearPendingConflict(true);
}

function openImportModal() {
  const e = editor.value;
  if (e && !e.isDestroyed) {
    savedSelection = { from: e.state.selection.from, to: e.state.selection.to };
    savedDocSnapshot = e.state.doc;
    importMode.value = documentHasContent(e) ? "insert" : "replace";
  } else {
    savedSelection = undefined;
    savedDocSnapshot = null;
    importMode.value = "replace";
  }
  importModalOpen.value = true;
}

onBeforeUnmount(() => {
  activeImportController?.abort();
  activeImportController = null;
  clearPendingConflict(true);
});

// ===== 菜单项 =====
const menuItems = computed<MenuItemConfig[]>(() => [
  {
    key: "import-word",
    label: t("editor.importWord"),
    icon: ImportOutlined,
    action: openImportModal,
  },
  {
    key: "export-word",
    label: t("editor.exportWord"),
    icon: ExportOutlined,
    action: () => {
      exportFilename.value = "document";
      exportModalOpen.value = true;
    },
  },
]);

/** 真正执行安全导入（显式绑定发起时刻目标实例，避免退订时读取最新 editor.value） */
async function executeImportForEditor(targetEditor: BoundEditor, file: File, mode: WordImportMode) {
  if (targetEditor.isDestroyed || !targetEditor.isEditable) return;

  activeImportController?.abort();
  clearPendingConflict(true);
  const controller = new AbortController();
  activeImportController = controller;

  const validSavedSelection =
    savedSelection && savedDocSnapshot === targetEditor.state.doc ? savedSelection : undefined;
  let trackedSelection =
    mode === "insert"
      ? (validSavedSelection ?? {
          from: targetEditor.state.selection.from,
          to: targetEditor.state.selection.to,
        })
      : undefined;

  let docModifiedDuringImport = false;
  const onTransaction = ({ transaction }: { transaction: Transaction }) => {
    if (transaction.docChanged) {
      docModifiedDuringImport = true;
      if (trackedSelection) {
        const mappedFrom = transaction.mapping.map(trackedSelection.from);
        const mappedTo = transaction.mapping.map(trackedSelection.to);
        trackedSelection = {
          from: Math.min(mappedFrom, mappedTo),
          to: Math.max(mappedFrom, mappedTo),
        };
      }
    }
  };
  targetEditor.on("transaction", onTransaction);

  importing.value = true;
  try {
    const wordImportMod = await import("./wordImport");
    const result = await wordImportMod.convertWordToHtml(file, {
      uploadImage: props.uploadImage,
      maxImageSizeBytes: props.maxImageSizeBytes,
      registerSessionBlobUrl,
      signal: controller.signal,
    });

    if (controller.signal.aborted || targetEditor.isDestroyed || !targetEditor.isEditable) {
      wordImportMod.revokeWordImportBlobUrls(result.createdBlobUrls);
      return;
    }

    if (!result.html.trim()) {
      wordImportMod.revokeWordImportBlobUrls(result.createdBlobUrls);
      feedback.toast(t("messages.wordImportFailed"), "error");
      return;
    }

    if (docModifiedDuringImport) {
      pendingConflict = {
        editor: targetEditor,
        mode,
        selection: trackedSelection,
        result,
        commitFn: wordImportMod.commitImportedWordHtml,
        revokeFn: wordImportMod.revokeWordImportBlobUrls,
      };
      pendingConflictMode.value = mode;
      conflictConfirmOpen.value = true;
      return;
    }

    const committed = wordImportMod.commitImportedWordHtml(targetEditor, result.html, {
      mode,
      selection: trackedSelection,
      createdBlobUrls: result.createdBlobUrls,
      registerSessionBlobUrl,
    });
    if (committed) {
      importModalOpen.value = false;
      savedSelection = undefined;
      savedDocSnapshot = null;
      feedback.toast(t("messages.wordImportSuccess"), "success");
    } else {
      feedback.toast(t("messages.wordImportFailed"), "error");
    }
  } catch (err) {
    console.error("[WordButton] Import failed:", err);
    if (isOptionalPeerMissingError(err)) {
      feedback.toast(t("messages.optionalPeerMissing", { pkg: err.peerName }), "error");
    } else {
      const { isDocxSecurityGuardError } = await import("./docxZipGuard");
      if (isDocxSecurityGuardError(err)) {
        feedback.toast(t("messages.wordImportSecurityBlocked"), "error");
      } else {
        feedback.toast(t("messages.wordImportFailed"), "error");
      }
    }
  } finally {
    if (!targetEditor.isDestroyed) targetEditor.off("transaction", onTransaction);
    if (activeImportController === controller) {
      activeImportController = null;
      importing.value = false;
    }
  }
}

async function runImport(file: File, mode: WordImportMode = importMode.value) {
  const targetEditor = editor.value;
  if (!targetEditor) return;
  await executeImportForEditor(targetEditor, file, mode);
}

/**
 * 处理 Word 文件导入。
 * `insert` 模式直接单步可撤销插入光标处；`replace` 模式下非空文档先弹确认，空文档直接导入。
 */
async function handleImport(file: File) {
  const e = editor.value;
  if (!e || e.isDestroyed || !e.isEditable) {
    feedback.toast(t("messages.wordImportFailed"), "error");
    return;
  }

  if (importMode.value === "replace" && documentHasContent(e)) {
    pendingImportFile = file;
    replaceConfirmOpen.value = true;
    return;
  }
  await runImport(file, importMode.value);
}

/**
 * 执行 Word 导出（直接消费 Schema `JSONContent` 直出高保真 OOXML）
 */
async function doExport() {
  const e = editor.value;
  if (!e || e.isDestroyed) return;

  exporting.value = true;
  try {
    const [{ exportDocJsonToWord }, { loadFileSaverPeer }] = await Promise.all([
      import("./wordExport"),
      import("@/utils/optionalPeer"),
    ]);
    const name = exportFilename.value.trim() || "document";
    const { blob } = await exportDocJsonToWord(e.getJSON());
    const saveAs = await loadFileSaverPeer();
    saveAs(blob, `${name}.docx`);
    exportModalOpen.value = false;
    feedback.toast(t("messages.wordExportSuccess"), "success");
  } catch (err) {
    console.error("[WordButton] Export failed:", err);
    if (isOptionalPeerMissingError(err)) {
      feedback.toast(t("messages.optionalPeerMissing", { pkg: err.peerName }), "error");
    } else {
      feedback.toast(t("messages.wordExportFailed"), "error");
    }
  } finally {
    exporting.value = false;
  }
}
</script>
