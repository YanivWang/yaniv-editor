import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";

import {
  classifyClipboardForMarkdown,
  insertMarkdown,
  pasteClipboardAsMarkdown,
  type InsertMarkdownCommandOptions,
  type MarkdownTransformWarning,
  type MentionResolver,
} from "@/markdown/index";

export interface MarkdownPasteConfig {
  /** 是否开启剪贴板保守高置信度 Markdown 自动识别，默认 `true` */
  autoDetect?: boolean;
  /** 可选受权 `@handle` 提及解析器（默认不传，严禁从普通文本臆造用户 ID） */
  mentionResolver?: MentionResolver;
}

export interface MarkdownPasteExtensionOptions {
  /** 动态读取宿主自动识别开关（`false` 或 `{ autoDetect: false }` 关闭自动识别，显式命令始终可用） */
  getConfig?: () => boolean | MarkdownPasteConfig | undefined;
  /** 动态读取可选受权 `@mention` 解析器 */
  getMentionResolver?: () => MentionResolver | undefined;
  /** 实例级本地化文案解析器（供异步剪贴板读取失败/为空提示使用） */
  getLocaleText?: (key: string) => string;
  /** 自动粘贴转换触发时的可选诊断回调 */
  onAutoPasteWarnings?: (warnings: MarkdownTransformWarning[]) => void;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    markdownPaste: {
      /** 将给定 Markdown 源文本作为单步可撤销编辑操作插入当前选区 */
      insertMarkdown: (markdown: string, options?: InsertMarkdownCommandOptions) => ReturnType;
      /** 显式按 Markdown 解析插入给定文本（未传文本时尝试从系统剪贴板读取纯文本） */
      pasteAsMarkdown: (markdown?: string, options?: InsertMarkdownCommandOptions) => ReturnType;
    };
  }
}

export const markdownPastePluginKey = new PluginKey("markdownPaste");

/** `Cmd/Ctrl + Shift + V`（含 macOS `Cmd + Option + Shift + V`）纯文本粘贴按键与紧随原生 `paste` 事件之间的最大时间窗（毫秒） */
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

function resolveMentionResolver(
  config: boolean | MarkdownPasteConfig | undefined,
  fallback?: MentionResolver,
): MentionResolver | undefined {
  return (typeof config === "object" && config?.mentionResolver) || fallback;
}

function buildInsertOpts(
  extOptions: MarkdownPasteExtensionOptions,
  cmdOptions?: InsertMarkdownCommandOptions,
): InsertMarkdownCommandOptions {
  return {
    ...cmdOptions,
    mentionResolver:
      cmdOptions?.mentionResolver ??
      resolveMentionResolver(extOptions.getConfig?.(), extOptions.getMentionResolver?.()),
    getLocaleText: cmdOptions?.getLocaleText ?? extOptions.getLocaleText,
    onWarnings: cmdOptions?.onWarnings ?? extOptions.onAutoPasteWarnings,
  };
}

export const MarkdownPaste = Extension.create<MarkdownPasteExtensionOptions>({
  name: "markdownPaste",
  priority: 90,

  addOptions() {
    return {
      getConfig: undefined,
      getMentionResolver: undefined,
      getLocaleText: undefined,
      onAutoPasteWarnings: undefined,
    };
  },

  addStorage() {
    return {
      classifyClipboard: classifyClipboardForMarkdown,
    };
  },

  addCommands() {
    const extOptions = this.options;
    return {
      insertMarkdown:
        (markdown: string, cmdOptions?: InsertMarkdownCommandOptions) =>
        ({ editor, tr, dispatch }) => {
          if (!editor.isEditable || !editor.view?.editable || !markdown) return false;
          if (!dispatch) return true;
          tr.setMeta("preventDispatch", true);
          return insertMarkdown(editor, markdown, buildInsertOpts(extOptions, cmdOptions));
        },
      pasteAsMarkdown:
        (markdown?: string, cmdOptions?: InsertMarkdownCommandOptions) =>
        ({ editor, tr, dispatch }) => {
          if (!editor.isEditable || !editor.view?.editable || markdown === "") return false;
          if (!dispatch) return true;
          tr.setMeta("preventDispatch", true);
          const opts = buildInsertOpts(extOptions, cmdOptions);
          if (typeof markdown === "string") return insertMarkdown(editor, markdown, opts);
          void pasteClipboardAsMarkdown(editor, undefined, opts);
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Alt-v": () => {
        if (!this.editor.isEditable) return false;
        void pasteClipboardAsMarkdown(this.editor, undefined, buildInsertOpts(this.options));
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const extOptions = this.options;
    let lastPlainTextShortcutAt = 0;

    return [
      new Plugin({
        key: markdownPastePluginKey,
        props: {
          handleKeyDown(_view, event) {
            const isVKey = event.key.toLowerCase() === "v" || event.code === "KeyV";
            if (isVKey && event.shiftKey && (event.metaKey || (event.ctrlKey && !event.altKey))) {
              lastPlainTextShortcutAt = Date.now();
            }
            return false;
          },

          handlePaste(view, event) {
            const clipboard = event.clipboardData;
            if (!clipboard || !view.editable || !editor.isEditable) return false;

            const isPlainTextShortcut =
              lastPlainTextShortcutAt > 0 &&
              Date.now() - lastPlainTextShortcutAt <= PLAIN_PASTE_SHORTCUT_WINDOW_MS;
            lastPlainTextShortcutAt = 0;

            const plainText = clipboard.getData("text/plain") || "";
            const cfg = extOptions.getConfig?.();
            const decision = classifyClipboardForMarkdown({
              plainText,
              html: clipboard.getData("text/html") || "",
              hasFiles:
                (clipboard.files?.length ?? 0) > 0 ||
                Array.from(clipboard.items ?? []).some((item) => item.kind === "file"),
              inCodeContext: isSelectionInCodeContext(view.state),
              isPlainTextShortcut,
              autoDetect: cfg !== false && !(typeof cfg === "object" && cfg?.autoDetect === false),
            });
            if (!decision.shouldParseAsMarkdown) return false;

            insertMarkdown(editor, plainText, buildInsertOpts(extOptions));
            return true;
          },
        },
      }),
    ];
  },
});
