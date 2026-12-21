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
  /** 自动粘贴转换触发时的可选诊断回调 */
  onAutoPasteWarnings?: (warnings: MarkdownTransformWarning[]) => void;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    markdownPaste: {
      /** 将给定 Markdown 源文本作为单步可撤销编辑操作插入当前选区 */
      insertMarkdown: (
        markdown: string,
        options?: {
          profile?: "default" | "ai-strict";
          mentionResolver?: (handle: string) =>
            | {
                id: string;
                label: string;
                href?: string;
                type?: "user" | "page";
              }
            | null
            | undefined;
          insertAt?: number;
          onWarnings?: (
            warnings: Array<{
              code:
                | "LOSSY_IMAGE_ATTRS"
                | "UNSAFE_MEDIA_URL_REJECTED"
                | "STRICT_MEDIA_STRIPPED"
                | "LOSSY_TABLE_STRUCTURE"
                | "LOSSY_TABLE_STYLE"
                | "LOSSY_CALLOUT_ATTRS"
                | "LOSSY_TOGGLE_FLATTENED"
                | "LOSSY_COLUMN_FLATTENED"
                | "LOSSY_MENTION_METADATA"
                | "LOSSY_MEDIA_DOWNGRADED"
                | "LOSSY_VISUAL_MARK"
                | "LOSSY_BLOCK_STYLE"
                | "SCHEMA_NODE_UNSUPPORTED"
                | "SCHEMA_MARK_UNSUPPORTED"
                | "UNSAFE_LINK_URL_STRIPPED";
              path: string;
              nodeOrMark: string;
              message: string;
            }>,
          ) => void;
        },
      ) => ReturnType;
      /** 显式按 Markdown 解析插入给定文本（未传文本时尝试从系统剪贴板读取纯文本） */
      pasteAsMarkdown: (
        markdown?: string,
        options?: {
          profile?: "default" | "ai-strict";
          mentionResolver?: (handle: string) =>
            | {
                id: string;
                label: string;
                href?: string;
                type?: "user" | "page";
              }
            | null
            | undefined;
          insertAt?: number;
          onWarnings?: (
            warnings: Array<{
              code:
                | "LOSSY_IMAGE_ATTRS"
                | "UNSAFE_MEDIA_URL_REJECTED"
                | "STRICT_MEDIA_STRIPPED"
                | "LOSSY_TABLE_STRUCTURE"
                | "LOSSY_TABLE_STYLE"
                | "LOSSY_CALLOUT_ATTRS"
                | "LOSSY_TOGGLE_FLATTENED"
                | "LOSSY_COLUMN_FLATTENED"
                | "LOSSY_MENTION_METADATA"
                | "LOSSY_MEDIA_DOWNGRADED"
                | "LOSSY_VISUAL_MARK"
                | "LOSSY_BLOCK_STYLE"
                | "SCHEMA_NODE_UNSUPPORTED"
                | "SCHEMA_MARK_UNSUPPORTED"
                | "UNSAFE_LINK_URL_STRIPPED";
              path: string;
              nodeOrMark: string;
              message: string;
            }>,
          ) => void;
        },
      ) => ReturnType;
    };
  }
}

export const markdownPastePluginKey = new PluginKey("markdownPaste");

/** `Cmd/Ctrl + Shift + V` 纯文本粘贴按键与紧随原生 `paste` 事件之间的最大时间窗（毫秒） */
const PLAIN_PASTE_SHORTCUT_WINDOW_MS = 250;

function isSelectionInCodeContext(state: EditorState): boolean {
  const { $from, $to } = state.selection;
  if ($from.parent.type.spec.code || $to.parent.type.spec.code) {
    return true;
  }
  const activeMarks = state.storedMarks ?? $from.marks();
  return activeMarks.some((mark) => Boolean(mark.type.spec.code || mark.type.name === "code"));
}

function resolveConfiguredMentionResolver(
  config: boolean | MarkdownPasteConfig | undefined,
  fallback?: MentionResolver,
): MentionResolver | undefined {
  if (typeof config === "object" && config !== null && config.mentionResolver) {
    return config.mentionResolver;
  }
  return fallback;
}
function resolveAutoDetectEnabled(config: boolean | MarkdownPasteConfig | undefined): boolean {
  if (config === false) return false;
  if (typeof config === "object" && config !== null && config.autoDetect === false) {
    return false;
  }
  return true;
}

export const MarkdownPaste = Extension.create<MarkdownPasteExtensionOptions>({
  name: "markdownPaste",

  // 优先级低于 OfficePaste (1000) 与 PasteImage (100)，确保专用高优粘贴通道先行处理
  priority: 90,

  addOptions() {
    return {
      getConfig: undefined,
      getMentionResolver: undefined,
      onAutoPasteWarnings: undefined,
    };
  },

  addCommands() {
    const extOptions = this.options;
    return {
      insertMarkdown:
        (markdown: string, cmdOptions?: InsertMarkdownCommandOptions) =>
        ({ editor, tr, dispatch }) => {
          if (!editor.isEditable || !editor.view?.editable) return false;
          if (!markdown) return false;
          // `editor.can().insertMarkdown(...)` 探测阶段严禁直接派发副作用事务
          if (!dispatch) return true;
          // `insertMarkdown` 内部自行构造并 dispatch 带 closeHistory 的单笔事务，必须阻止 Tiptap CommandManager 二次派发初始 tr
          tr.setMeta("preventDispatch", true);
          return insertMarkdown(editor, markdown, {
            mentionResolver:
              cmdOptions?.mentionResolver ??
              resolveConfiguredMentionResolver(
                extOptions.getConfig?.(),
                extOptions.getMentionResolver?.(),
              ),
            profile: cmdOptions?.profile,
            insertAt: cmdOptions?.insertAt,
            onWarnings: cmdOptions?.onWarnings ?? extOptions.onAutoPasteWarnings,
          });
        },
      pasteAsMarkdown:
        (markdown?: string, cmdOptions?: InsertMarkdownCommandOptions) =>
        ({ editor, tr, dispatch }) => {
          if (!editor.isEditable || !editor.view?.editable) return false;
          if (!dispatch) return true;
          tr.setMeta("preventDispatch", true);
          const resolvedMention =
            cmdOptions?.mentionResolver ??
            resolveConfiguredMentionResolver(
              extOptions.getConfig?.(),
              extOptions.getMentionResolver?.(),
            );
          if (typeof markdown === "string") {
            return insertMarkdown(editor, markdown, {
              mentionResolver: resolvedMention,
              profile: cmdOptions?.profile,
              insertAt: cmdOptions?.insertAt,
              onWarnings: cmdOptions?.onWarnings ?? extOptions.onAutoPasteWarnings,
            });
          }
          void pasteClipboardAsMarkdown(editor, undefined, {
            mentionResolver: resolvedMention,
            profile: cmdOptions?.profile,
            insertAt: cmdOptions?.insertAt,
            onWarnings: cmdOptions?.onWarnings ?? extOptions.onAutoPasteWarnings,
          });
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Alt-v": () => {
        if (!this.editor.isEditable) return false;
        void pasteClipboardAsMarkdown(this.editor, undefined, {
          mentionResolver: resolveConfiguredMentionResolver(
            this.options.getConfig?.(),
            this.options.getMentionResolver?.(),
          ),
          onWarnings: this.options.onAutoPasteWarnings,
        });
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
            // 记录用户按下 Cmd/Ctrl + Shift + V 纯文本粘贴快捷键：紧随的原生 paste 必须 100% 保持纯文本
            if (
              (event.metaKey || event.ctrlKey) &&
              event.shiftKey &&
              !event.altKey &&
              event.key.toLowerCase() === "v"
            ) {
              lastPlainTextShortcutAt = Date.now();
            }
            return false;
          },

          handlePaste(view, event) {
            const clipboard = event.clipboardData;
            if (!clipboard || !view.editable || !editor.isEditable) {
              return false;
            }

            const now = Date.now();
            const isPlainTextShortcut =
              lastPlainTextShortcutAt > 0 &&
              now - lastPlainTextShortcutAt <= PLAIN_PASTE_SHORTCUT_WINDOW_MS;
            lastPlainTextShortcutAt = 0;

            const plainText = clipboard.getData("text/plain") || "";
            const html = clipboard.getData("text/html") || "";
            const hasFiles =
              (clipboard.files?.length ?? 0) > 0 ||
              Array.from(clipboard.items ?? []).some((item) => item.kind === "file");

            const decision = classifyClipboardForMarkdown({
              plainText,
              html,
              hasFiles,
              inCodeContext: isSelectionInCodeContext(view.state),
              isPlainTextShortcut,
              autoDetect: resolveAutoDetectEnabled(extOptions.getConfig?.()),
            });

            if (!decision.shouldParseAsMarkdown) {
              return false;
            }

            return insertMarkdown(editor, plainText, {
              mentionResolver: resolveConfiguredMentionResolver(
                extOptions.getConfig?.(),
                extOptions.getMentionResolver?.(),
              ),
              onWarnings: extOptions.onAutoPasteWarnings,
            });
          },
        },
      }),
    ];
  },
});
