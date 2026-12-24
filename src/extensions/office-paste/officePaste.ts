import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";

import type { MediaUploadHandler } from "@/core/editorTypes";

import {
  DEFAULT_LARGE_PASTE_SLICE_BUDGET_MS,
  DEFAULT_LARGE_PASTE_THRESHOLD_CHARS,
  shouldInterceptLargePaste,
  startLargePastePipeline,
  type ActiveLargePasteTask,
  type LargePasteOutcome,
} from "./largePastePipeline";
import {
  materializeOfficeImageMarkers,
  type OfficeImageRecoveryResult,
} from "./officeImageRecovery";
import { extractAndNormalizeOfficeImageSlots } from "./officeImageSlots";
import {
  mergeOfficeHtmlTransforms,
  applyOfficeHtmlTransforms,
  transformExcelPaste,
  type OfficeHtmlTransformsConfig,
} from "./pipeline";
import { hasImageInPastePayload, isOfficeHtml, isOfficeLikeClipboardData } from "./utils";

import type { RtfParserLimits } from "./rtfImageParser";

/** 纯文本粘贴快捷键（`Cmd/Ctrl+Shift+V` / macOS `Cmd+Option+Shift+V`）与紧随原生 `paste` 事件的时间窗 */
const PLAIN_PASTE_SHORTCUT_WINDOW_MS = 250;

function isSelectionInCodeContext(state: EditorState): boolean {
  const { $from, $to, from, to, empty } = state.selection;
  if ($from.parent.type.spec.code || $to.parent.type.spec.code) {
    return true;
  }
  const activeMarks = state.storedMarks ?? $from.marks();
  if (activeMarks.some((mark) => Boolean(mark.type.spec.code || mark.type.name === "code"))) {
    return true;
  }
  const codeType = state.schema.marks.code;
  if (
    !empty &&
    codeType &&
    $from.parent.inlineContent &&
    $from.sameParent($to) &&
    state.doc.rangeHasMark(from, to, codeType)
  ) {
    return true;
  }
  return false;
}

type MarkdownPasteClassifier = (input: {
  plainText: string;
  html: string;
  hasFiles: boolean;
  inCodeContext: boolean;
  isPlainTextShortcut: boolean;
  autoDetect: boolean;
}) => { shouldParseAsMarkdown: boolean };

function resolveMarkdownClassifier(editor: {
  storage?: unknown;
  extensionManager?: {
    extensions?: Array<{
      name?: string;
      options?: { getConfig?: () => boolean | { autoDetect?: boolean } | undefined };
    }>;
  };
}): MarkdownPasteClassifier | null {
  const mdExt = editor.extensionManager?.extensions?.find((ext) => ext.name === "markdownPaste");
  if (!mdExt) return null;
  const cfg = mdExt.options?.getConfig?.();
  const autoDetectOn = cfg !== false && !(typeof cfg === "object" && cfg?.autoDetect === false);
  if (!autoDetectOn) return null;
  const storageMap = editor.storage as
    Record<string, { classifyClipboard?: MarkdownPasteClassifier } | undefined> | undefined;
  return storageMap?.markdownPaste?.classifyClipboard ?? null;
}

export interface OfficePasteOptions {
  /**
   * 剪贴中含图片（常见 Word 结构化粘贴）：提示用户内容由 HTML + 占位处理
   */
  onPasteFromOfficeWithImages?: () => void;
  /** 替代 VML/HTML 内的图片片段 */
  imagePlaceholderHtml: string;
  /**
   * HTML transform 逐项开关（默认全开）；用于宿主对齐或 A/B
   */
  htmlTransforms?: Partial<OfficeHtmlTransformsConfig>;
  /** 是否处理从 Excel 复制的表格粘贴；默认 true */
  excelTablePaste?: boolean;
  /** 超长文档粘贴前置拦截阈值（HTML 或纯文本字符数，默认 64KB） */
  largePasteThresholdChars?: number;
  /** 超长粘贴后台单时间片预算（毫秒，默认 12ms） */
  largePasteSliceBudgetMs?: number;
  /** 超长粘贴每时间片最小让出延迟（毫秒，默认 0，供测试跨越 `newGroupDelay`） */
  largePasteMinChunkDelayMs?: number;
  /** 动态获取实例级图片上传处理器（用于 4.1 节 RTF 图片保守恢复，免重建 Session） */
  getUploadImage?: () => MediaUploadHandler | undefined;
  /** 动态获取实例级单图体积上限（字节） */
  getMaxImageSizeBytes?: () => number | undefined;
  /** 单次粘贴图片累计上传总字节上限（默认 32 MB） */
  maxTotalImageUploadBytes?: number;
  /** 会话级 `blob:` URL 登记器（组件卸载时统一 `URL.revokeObjectURL`） */
  registerSessionBlobUrl?: ((blobUrl: string) => void) | null;
  /** 受限 RTF 解析安全阈值覆写 */
  rtfLimits?: RtfParserLimits;
  /** 实例级本地化文案解析器（用于超长粘贴进度浮层） */
  getLocaleText?: (key: string, params?: Record<string, string | number>) => string;
  /** 超长粘贴 / RTF 异步图片恢复完成/取消/拒写后的可选回调 */
  onLargePasteSettled?: (outcome: LargePasteOutcome) => void;
}

export const OfficePaste = Extension.create<OfficePasteOptions>({
  name: "officePaste",

  priority: 1000,

  addOptions() {
    return {
      onPasteFromOfficeWithImages: undefined,
      imagePlaceholderHtml: "<span data-office-paste-image>[图片将由文档 HTML 带入]</span>",
      htmlTransforms: undefined as OfficePasteOptions["htmlTransforms"],
      excelTablePaste: true,
      largePasteThresholdChars: DEFAULT_LARGE_PASTE_THRESHOLD_CHARS,
      largePasteSliceBudgetMs: DEFAULT_LARGE_PASTE_SLICE_BUDGET_MS,
      largePasteMinChunkDelayMs: 0,
      getUploadImage: undefined,
      getMaxImageSizeBytes: undefined,
      maxTotalImageUploadBytes: undefined,
      registerSessionBlobUrl: undefined,
      rtfLimits: undefined,
      getLocaleText: undefined,
      onLargePasteSettled: undefined,
    };
  },

  addStorage() {
    return {
      activeLargePaste: null as ActiveLargePasteTask | null,
    };
  },

  /**
   * 严守不变量 #38：在扩展 `onDestroy()` 中止在途异步粘贴/传图任务，
   * 绝不写在 ProseMirror `Plugin.view().destroy()`（`registerPlugin` 挂卸气泡菜单会重建 view 导致误断流）。
   */
  onDestroy() {
    const active = this.storage.activeLargePaste as ActiveLargePasteTask | null;
    if (active) {
      active.cancel();
      this.storage.activeLargePaste = null;
    }
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const options = this.options;
    const storage = this.storage as { activeLargePaste: ActiveLargePasteTask | null };
    let lastPlainTextShortcutAt = 0;

    const cancelActiveLargePaste = () => {
      if (storage.activeLargePaste) {
        storage.activeLargePaste.cancel();
        storage.activeLargePaste = null;
      }
    };

    const plugin = new Plugin({
      key: new PluginKey("tpOfficePaste"),

      view() {
        return {
          update(view) {
            if (!view.editable || !editor.isEditable) {
              cancelActiveLargePaste();
            }
          },
        };
      },

      props: {
        handleKeyDown(_view, event) {
          const isVKey = event.key.toLowerCase() === "v" || event.code === "KeyV";
          if (isVKey && event.shiftKey && (event.metaKey || (event.ctrlKey && !event.altKey))) {
            lastPlainTextShortcutAt = Date.now();
          }
          return false;
        },

        handleDOMEvents: {
          paste(view, event) {
            const e = event as ClipboardEvent | undefined;
            if (!e?.clipboardData || !view.editable || !editor.isEditable) return false;

            // 任意新粘贴进入时立即取消前序仍在途的异步粘贴，杜绝混合快粘贴乱序写回（清零红队 M5）
            cancelActiveLargePaste();

            const isPlainTextShortcut =
              lastPlainTextShortcutAt > 0 &&
              Date.now() - lastPlainTextShortcutAt <= PLAIN_PASTE_SHORTCUT_WINDOW_MS;
            lastPlainTextShortcutAt = 0;

            const rawHtml = e.clipboardData.getData("text/html") || "";
            const plainText = e.clipboardData.getData("text/plain") || "";
            const rawRtf =
              e.clipboardData.getData("text/rtf") ||
              e.clipboardData.getData("application/rtf") ||
              "";
            // 纯文本快捷粘贴（Cmd/Ctrl+Shift+V）严禁消费富文本 HTML / RTF
            const effectiveHtml = isPlainTextShortcut ? "" : rawHtml;
            const effectiveRtf = isPlainTextShortcut ? "" : rawRtf;

            const files = Array.from(e.clipboardData.files || []);
            const items = Array.from(e.clipboardData.items || []);
            const hasImageFile =
              files.some((f) => f.type.startsWith("image/")) ||
              items.some((item) => item.kind === "file" && item.type.startsWith("image/"));
            const hasAnyFile = files.length > 0 || items.some((item) => item.kind === "file");
            const officeLike = !isPlainTextShortcut && isOfficeLikeClipboardData(e.clipboardData);
            const inCodeContext = isSelectionInCodeContext(view.state);

            const isLargePaste = shouldInterceptLargePaste(
              effectiveHtml,
              plainText,
              options.largePasteThresholdChars,
            );
            const transforms = mergeOfficeHtmlTransforms(options.htmlTransforms);
            const hasImageInHtml = hasImageInPastePayload([], effectiveHtml);
            const hasAnyImage = hasImageInPastePayload(files, effectiveHtml);
            const isOfficeRtfImagePaste =
              !isPlainTextShortcut &&
              !inCodeContext &&
              transforms.imagePlaceholder &&
              Boolean(view.state.schema.nodes.image) &&
              Boolean(effectiveHtml && effectiveRtf) &&
              isOfficeHtml(effectiveHtml) &&
              hasImageInHtml;

            if (!isLargePaste && !isOfficeRtfImagePaste) {
              return false;
            }

            // 非 Office 剪贴板包含真实图片文件时必须放行给 PasteImage 走托管上传管线（严守不变量 #72）
            if (!officeLike && hasImageFile) {
              return false;
            }

            // 纯文本大段高置信度 Markdown 放行给 MarkdownPaste 走双向 MDAST 解析（通过扩展 storage 读取，零模块耦合）
            if (!isPlainTextShortcut && !effectiveHtml.trim() && !inCodeContext) {
              const classifyMd = resolveMarkdownClassifier(editor);
              if (
                classifyMd &&
                classifyMd({
                  plainText,
                  html: "",
                  hasFiles: hasAnyFile,
                  inCodeContext: false,
                  isPlainTextShortcut: false,
                  autoDetect: true,
                }).shouldParseAsMarkdown
              ) {
                return false;
              }
            }

            if (officeLike && hasAnyImage) {
              // 带 RTF 且 Schema 支持图片时仅在存在降级占位时触发温和提示；其余场景保留既有提示语义
              if (!effectiveRtf || !view.state.schema.nodes.image) {
                options.onPasteFromOfficeWithImages?.();
              }
              (
                e as ClipboardEvent & { skipInlineImagePasteFromOffice?: boolean }
              ).skipInlineImagePasteFromOffice = true;
            }

            e.preventDefault();

            const task = startLargePastePipeline({
              editor,
              snapshot: {
                html: effectiveHtml,
                plainText,
                rtf: effectiveRtf || undefined,
                inCodeContext,
              },
              imagePlaceholderHtml: options.imagePlaceholderHtml,
              htmlTransforms: options.htmlTransforms,
              excelTablePaste: options.excelTablePaste !== false,
              sliceBudgetMs: options.largePasteSliceBudgetMs,
              minChunkDelayMs: options.largePasteMinChunkDelayMs,
              uploadImage: options.getUploadImage?.(),
              maxImageSizeBytes: options.getMaxImageSizeBytes?.(),
              maxTotalImageUploadBytes: options.maxTotalImageUploadBytes,
              registerSessionBlobUrl: options.registerSessionBlobUrl,
              rtfLimits: options.rtfLimits,
              showProgressImmediately: isLargePaste,
              onImageRecoveryFallback:
                effectiveRtf && Boolean(view.state.schema.nodes.image)
                  ? () => {
                      options.onPasteFromOfficeWithImages?.();
                    }
                  : undefined,
              getLocaleText: options.getLocaleText,
              onSettled: (outcome) => {
                if (storage.activeLargePaste === task) storage.activeLargePaste = null;
                options.onLargePasteSettled?.(outcome);
              },
            });
            storage.activeLargePaste = task;
            return true;
          },
        },

        transformPastedHTML(html) {
          if (!html || !isOfficeHtml(html)) return html;

          const transforms = mergeOfficeHtmlTransforms(options.htmlTransforms);
          if (!transforms.imagePlaceholder) {
            return applyOfficeHtmlTransforms(html, {
              imagePlaceholderHtml: options.imagePlaceholderHtml,
              transforms,
            });
          }

          // 与 4.1/4.2 异步管线统一行为（清零红队 L2）：同步无 RTF 路径同样先归并逻辑槽位、
          // 剥离列表装饰图、保留合法安全 http(s): 外链图，本地槽位则降级为明确占位提示
          const extracted = extractAndNormalizeOfficeImageSlots(html);
          const cleaned = applyOfficeHtmlTransforms(extracted.htmlWithMarkers, {
            imagePlaceholderHtml: options.imagePlaceholderHtml,
            transforms: { ...transforms, imagePlaceholder: false },
          });
          const syncFallbackRecovery: OfficeImageRecoveryResult = {
            extracted,
            slotOutcomes: new Map(
              extracted.slots.map((s) => [
                s.markerAttrValue,
                { kind: "placeholder" as const, warningCode: "RTF_MISSING" as const },
              ]),
            ),
            warnings: [],
            recoveredCount: 0,
            placeholderCount: extracted.slots.length,
            uniqueUploadCount: 0,
            createdBlobUrls: [],
            cancelled: false,
          };
          return materializeOfficeImageMarkers(
            cleaned,
            syncFallbackRecovery,
            options.imagePlaceholderHtml,
          );
        },

        handlePaste(view, event) {
          const e = event as ClipboardEvent | undefined;
          if (!e?.clipboardData) return false;

          const html = e.clipboardData.getData("text/html") || "";
          const files = Array.from(e.clipboardData.files || []);
          const officeLike = isOfficeLikeClipboardData(e.clipboardData);
          const hasImage = hasImageInPastePayload(files, html);

          if (officeLike && hasImage) {
            options.onPasteFromOfficeWithImages?.();
            (
              e as ClipboardEvent & { skipInlineImagePasteFromOffice?: boolean }
            ).skipInlineImagePasteFromOffice = true;
          }

          if (options.excelTablePaste !== false && transformExcelPaste(view, e)) {
            return true;
          }

          return false;
        },
      },
    });

    return [plugin];
  },
});
