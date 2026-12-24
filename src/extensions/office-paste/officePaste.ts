import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";

import {
  DEFAULT_LARGE_PASTE_SLICE_BUDGET_MS,
  DEFAULT_LARGE_PASTE_THRESHOLD_CHARS,
  shouldInterceptLargePaste,
  startLargePastePipeline,
  type ActiveLargePasteTask,
  type LargePasteOutcome,
} from "./largePastePipeline";
import {
  mergeOfficeHtmlTransforms,
  applyOfficeHtmlTransforms,
  transformExcelPaste,
  type OfficeHtmlTransformsConfig,
} from "./pipeline";
import { hasImageInPastePayload, isOfficeHtml, isOfficeLikeClipboardData } from "./utils";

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
  /** 实例级本地化文案解析器（用于超长粘贴进度浮层） */
  getLocaleText?: (key: string, params?: Record<string, string | number>) => string;
  /** 超长粘贴完成/取消/拒写后的可选回调 */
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
      getLocaleText: undefined,
      onLargePasteSettled: undefined,
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const options = this.options;
    let activeLargePaste: ActiveLargePasteTask | null = null;
    let lastPlainTextShortcutAt = 0;

    const cancelActiveLargePaste = () => {
      if (activeLargePaste) {
        activeLargePaste.cancel();
        activeLargePaste = null;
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
          destroy() {
            cancelActiveLargePaste();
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

            const isPlainTextShortcut =
              lastPlainTextShortcutAt > 0 &&
              Date.now() - lastPlainTextShortcutAt <= PLAIN_PASTE_SHORTCUT_WINDOW_MS;
            lastPlainTextShortcutAt = 0;

            const rawHtml = e.clipboardData.getData("text/html") || "";
            const plainText = e.clipboardData.getData("text/plain") || "";
            // 纯文本快捷粘贴（Cmd/Ctrl+Shift+V）严禁消费富文本 HTML
            const effectiveHtml = isPlainTextShortcut ? "" : rawHtml;

            if (
              !shouldInterceptLargePaste(effectiveHtml, plainText, options.largePasteThresholdChars)
            ) {
              return false;
            }

            const files = Array.from(e.clipboardData.files || []);
            const items = Array.from(e.clipboardData.items || []);
            const hasImageFile =
              files.some((f) => f.type.startsWith("image/")) ||
              items.some((item) => item.kind === "file" && item.type.startsWith("image/"));
            const hasAnyFile = files.length > 0 || items.some((item) => item.kind === "file");
            const officeLike = !isPlainTextShortcut && isOfficeLikeClipboardData(e.clipboardData);

            // 非 Office 剪贴板包含真实图片文件时必须放行给 PasteImage 走托管上传管线（严守不变量 #72）
            if (!officeLike && hasImageFile) {
              return false;
            }

            const inCodeContext = isSelectionInCodeContext(view.state);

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

            const hasImage = hasImageInPastePayload(files, effectiveHtml);
            if (officeLike && hasImage) {
              options.onPasteFromOfficeWithImages?.();
              (
                e as ClipboardEvent & { skipInlineImagePasteFromOffice?: boolean }
              ).skipInlineImagePasteFromOffice = true;
            }

            e.preventDefault();
            cancelActiveLargePaste();

            const task = startLargePastePipeline({
              editor,
              snapshot: { html: effectiveHtml, plainText, inCodeContext },
              imagePlaceholderHtml: options.imagePlaceholderHtml,
              htmlTransforms: options.htmlTransforms,
              excelTablePaste: options.excelTablePaste !== false,
              sliceBudgetMs: options.largePasteSliceBudgetMs,
              minChunkDelayMs: options.largePasteMinChunkDelayMs,
              getLocaleText: options.getLocaleText,
              onSettled: (outcome) => {
                if (activeLargePaste === task) activeLargePaste = null;
                options.onLargePasteSettled?.(outcome);
              },
            });
            activeLargePaste = task;
            return true;
          },
        },

        transformPastedHTML(html) {
          if (!html || !isOfficeHtml(html)) return html;

          const transforms = mergeOfficeHtmlTransforms(options.htmlTransforms);
          return applyOfficeHtmlTransforms(html, {
            imagePlaceholderHtml: options.imagePlaceholderHtml,
            transforms,
          });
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
