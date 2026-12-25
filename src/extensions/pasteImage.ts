/**
 * PasteImage Extension - 统一剪贴板粘贴与外部文件拖拽图片扩展（闭环 H10）
 *
 * 核心职责：
 * 1. Office 结构化 HTML 粘贴时让路给 `OfficePaste` 流水线；
 * 2. 剪贴板图片粘贴（`handlePaste`）与外部文件拖入（`handleDrop`）全部统一收口至实例级
 *    `executeImageUploadWorkflow`：调用最新 `getUploadImage()`、校验 MIME 白名单与大小上限、
 *    随并发事务实时映射插入锚点、并在未配置 `uploadImage` 时使用 `blob:` 会话预览（严禁直塞 Base64 DataURL）。
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

import type { MediaUploadHandler } from "@/core/editorTypes";
import { isOfficeHtml } from "@/extensions/office-paste/utils";
import { executeImageBatchUploadWorkflow } from "@/utils/imageUploadWorkflow";

import type { EditorView } from "@tiptap/pm/view";

export interface PasteImageOptions {
  getUploadImage?: () => MediaUploadHandler | undefined;
  getMaxImageBytes?: () => number | undefined;
  registerSessionBlobUrl?: (blobUrl: string) => void;
  getIsEditable?: () => boolean;
  getLocaleText?: (key: string) => string;
  getOverlayPortal?: () => HTMLElement | null;
}

const IMAGE_NAME_FALLBACK_RE = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg)$/i;

export const pasteImagePluginKey = new PluginKey("pasteImage");

export const PasteImage = Extension.create<PasteImageOptions>({
  name: "pasteImage",

  addOptions() {
    return {
      getUploadImage: undefined,
      getMaxImageBytes: undefined,
      registerSessionBlobUrl: undefined,
      getIsEditable: undefined,
      getLocaleText: undefined,
      getOverlayPortal: undefined,
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const options = this.options;

    const checkEditable = (view: EditorView): boolean => {
      if (!view.editable || !editor.isEditable) return false;
      if (options.getIsEditable && !options.getIsEditable()) return false;
      return true;
    };

    return [
      new Plugin({
        key: pasteImagePluginKey,
        props: {
          handlePaste: (view: EditorView, event: ClipboardEvent) => {
            if (!view || !event.clipboardData) {
              return false;
            }
            if (!checkEditable(view) || !view.state.schema.nodes.image) {
              return false;
            }

            const typed = event as ClipboardEvent & { skipInlineImagePasteFromOffice?: boolean };
            if (typed.skipInlineImagePasteFromOffice) {
              return false;
            }

            const htmlSnippet = event.clipboardData.getData("text/html") || "";
            if (htmlSnippet && isOfficeHtml(htmlSnippet)) {
              return false;
            }

            const items = Array.from(event.clipboardData.items ?? []);
            const imageFiles = items
              .filter((item) => item.type.includes("image"))
              .map((item) => item.getAsFile())
              .filter((f): f is File => f !== null);
            if (imageFiles.length === 0) {
              return false;
            }

            const initialRange = {
              from: view.state.selection.from,
              to: view.state.selection.to,
            };

            void executeImageBatchUploadWorkflow({
              editor,
              files: imageFiles,
              upload: options.getUploadImage?.(),
              maxBytes: options.getMaxImageBytes?.(),
              initialRange,
              isEditable: () => checkEditable(view),
              translate: options.getLocaleText,
              overlayPortal: options.getOverlayPortal?.(),
              registerSessionBlobUrl: options.registerSessionBlobUrl,
            });

            return true;
          },

          handleDrop: (view: EditorView, event: DragEvent, _slice, moved) => {
            if (moved || !view || !event.dataTransfer?.files?.length) {
              return false;
            }
            if (!checkEditable(view) || !view.state.schema.nodes.image) {
              return false;
            }

            const imageFiles = Array.from(event.dataTransfer.files).filter(
              (file) =>
                file.type.toLowerCase().startsWith("image/") ||
                (!file.type && IMAGE_NAME_FALLBACK_RE.test(file.name)),
            );

            if (imageFiles.length === 0) {
              return false;
            }

            event.preventDefault();

            let coordsPos: number | undefined;
            try {
              coordsPos = view.posAtCoords({
                left: event.clientX,
                top: event.clientY,
              })?.pos;
            } catch {
              coordsPos = undefined;
            }
            const dropPos = typeof coordsPos === "number" ? coordsPos : view.state.selection.from;

            void executeImageBatchUploadWorkflow({
              editor,
              files: imageFiles,
              upload: options.getUploadImage?.(),
              maxBytes: options.getMaxImageBytes?.(),
              initialRange: { from: dropPos, to: dropPos },
              isEditable: () => checkEditable(view),
              translate: options.getLocaleText,
              overlayPortal: options.getOverlayPortal?.(),
              registerSessionBlobUrl: options.registerSessionBlobUrl,
            }).then((results) => {
              if (
                results.some((r) => r.ok) &&
                !editor.isDestroyed &&
                checkEditable(view) &&
                !editor.isFocused
              ) {
                editor.commands.focus();
              }
            });

            return true;
          },
        },
      }),
    ];
  },
});
