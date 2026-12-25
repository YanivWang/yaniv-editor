/**
 * FormatPainter Extension - 格式刷
 * @description 采样当前选区样式并应用到目标选区
 */
import { Extension } from "@tiptap/core";
import "@tiptap/extension-highlight";
import { NodeSelection, Plugin, TextSelection } from "@tiptap/pm/state";

import type { Editor } from "@tiptap/core";

// 为自定义命令添加类型声明，以扩展 RawCommands
declare module "@tiptap/core" {
  interface Storage {
    formatPainter: {
      isActive: boolean;
      isContinuous: boolean;
      formats: {
        bold?: boolean;
        italic?: boolean;
        underline?: boolean;
        strike?: boolean;
        subscript?: boolean;
        superscript?: boolean;
        color?: string | null;
        highlight?: string | null;
        fontFamily?: string | null;
        fontSize?: string | null;
        textAlign?: "left" | "center" | "right" | "justify" | null;
        lineHeight?: string | null;
      };
    };
  }

  interface Commands<ReturnType> {
    formatPainter: {
      /**
       * 开启格式刷并采样当前选区样式
       * @param mode - 模式：1 为单次模式（默认），2 为连续模式
       */
      startFormatPainting: (mode?: 1 | 2) => ReturnType;
      /** 开启格式刷连续应用模式 */
      startContinuousFormatPainting: () => ReturnType;
      /** 将采样到的样式应用到当前选区 */
      applyFormat: () => ReturnType;
      /** 取消格式刷：复位激活态、清空采样格式、移除光标样式 */
      cancelFormatPainting: () => ReturnType;
    };
  }
}

export interface FormatPainterStorage {
  /** 格式刷是否激活 */
  isActive: boolean;
  /** 是否为连续应用模式 */
  isContinuous: boolean;
  /** 采样的格式 */
  formats: {
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strike?: boolean;
    subscript?: boolean;
    superscript?: boolean;
    color?: string | null;
    highlight?: string | null;
    fontFamily?: string | null;
    fontSize?: string | null;
    textAlign?: "left" | "center" | "right" | "justify" | null;
    lineHeight?: string | null;
  };
}

/** 采样得到的格式集合（`FormatPainterStorage["formats"]` 的别名） */
type FormatPainterFormats = FormatPainterStorage["formats"];

/**
 * 采样当前选区的格式样式
 * @param editor - Tiptap 编辑器实例
 * @returns 格式对象，如果采样失败则返回 null
 * @description 从编辑器中提取当前选区的所有格式信息，包括文本样式、颜色、对齐等
 */
function sampleFormats(editor: Editor): FormatPainterFormats | null {
  try {
    const formats: FormatPainterFormats = {};

    // 基础文本样式
    formats.bold = editor.isActive("bold");
    formats.italic = editor.isActive("italic");
    formats.underline = editor.isActive("underline");
    formats.strike = editor.isActive("strike");
    formats.subscript = editor.isActive("subscript");
    formats.superscript = editor.isActive("superscript");

    // 从 textStyle 中获取颜色和字体样式
    const textStyleAttrs = editor.getAttributes("textStyle") as {
      color?: string;
      fontFamily?: string;
      fontSize?: string;
    };
    formats.color = textStyleAttrs?.color ?? null;
    formats.fontFamily = textStyleAttrs?.fontFamily ?? null;
    formats.fontSize = textStyleAttrs?.fontSize ?? null;
    // 行高是**段落级节点属性**（见 extensions/lineHeight.ts），不在 textStyle mark 上。
    // 此前从 textStyleAttrs 读，恒为 undefined —— 整段复制行高的逻辑从未生效过。
    formats.lineHeight =
      (editor.getAttributes("paragraph").lineHeight as string | undefined) ??
      (editor.getAttributes("heading").lineHeight as string | undefined) ??
      null;

    // 从 highlight mark 中获取背景高亮颜色
    const highlightAttrs = editor.getAttributes("highlight") as { color?: string };
    formats.highlight = highlightAttrs?.color ?? null;

    // 对齐（可能存在于段落或标题上）
    const paragraphAttrs = editor.getAttributes("paragraph") as {
      textAlign?: "left" | "center" | "right" | "justify";
    };
    const headingAttrs = editor.getAttributes("heading") as {
      textAlign?: "left" | "center" | "right" | "justify";
    };
    formats.textAlign = paragraphAttrs?.textAlign ?? headingAttrs?.textAlign ?? null;

    return formats;
  } catch (error) {
    return null;
  }
}

/**
 * 更新格式刷光标样式
 * @param editor - Tiptap 编辑器实例
 * @param add - 是否添加样式类，true 为添加，false 为移除
 * @description 添加或移除格式刷光标样式类
 */
function updateCursorStyle(editor: Editor, add: boolean): void {
  try {
    const dom = editor.view.dom;
    if (add) {
      dom.classList.add("cursor-format-painter");
    } else {
      dom.classList.remove("cursor-format-painter");
    }
  } catch (error) {
    // ignore
  }
}

function canSampleFromSelection(editor: Editor): boolean {
  const sel = editor.state.selection;
  if (!sel || sel instanceof NodeSelection) return false;
  return Boolean(sel.$from?.parent?.isTextblock);
}

/**
 * 解析折叠光标所在词的文档范围（用于支持与 Word/飞书一致的「单击目标词应用格式」）。
 * 优先使用 `Intl.Segmenter` 精确切分中英文词边界，不支持的环境回退到 Unicode 词字符扫描。
 */
function resolveWordRangeAtCursor(editor: Editor): { from: number; to: number } | null {
  const { selection } = editor.state;
  if (!selection.empty || selection instanceof NodeSelection) return null;
  const { $from } = selection;
  if (!$from.parent.isTextblock) return null;

  const text = $from.parent.textContent;
  if (!text) return null;

  const blockStart = $from.start();
  const offset = $from.parentOffset;

  const IntlWithSegmenter = Intl as typeof Intl & {
    Segmenter?: new (
      locales?: string,
      options?: { granularity?: "grapheme" | "word" | "sentence" },
    ) => {
      segment(input: string): Iterable<{ segment: string; index: number; isWordLike?: boolean }>;
    };
  };

  if (typeof IntlWithSegmenter.Segmenter === "function") {
    try {
      const segmenter = new IntlWithSegmenter.Segmenter(undefined, { granularity: "word" });
      for (const part of segmenter.segment(text)) {
        const start = part.index;
        const end = start + part.segment.length;
        if (offset >= start && offset <= end && part.isWordLike) {
          return { from: blockStart + start, to: blockStart + end };
        }
      }
    } catch {
      // 回退至正则词边界扫描
    }
  }

  const isWordChar = (ch: string) => /[\p{L}\p{N}_]/u.test(ch);
  let start = offset;
  let end = offset;
  if (start > 0 && (end >= text.length || !isWordChar(text[end])) && isWordChar(text[start - 1])) {
    start -= 1;
  }
  if (start < text.length && isWordChar(text[start])) {
    while (start > 0 && isWordChar(text[start - 1])) start -= 1;
    end = start + 1;
    while (end < text.length && isWordChar(text[end])) end += 1;
    return { from: blockStart + start, to: blockStart + end };
  }

  return null;
}

export const FormatPainter = Extension.create<Record<string, never>, FormatPainterStorage>({
  name: "formatPainter",

  addStorage() {
    return {
      isActive: false,
      isContinuous: false,
      formats: {},
    };
  },

  addCommands() {
    return {
      /**
       * 采样当前选区的格式
       * @param mode - 模式：1 为单次模式（默认），2 为连续模式
       * @description 获取选中文本的所有格式信息并保存，根据 mode 决定是单次还是连续应用
       */
      startFormatPainting:
        (mode?: 1 | 2) =>
        ({ editor }) => {
          // 允许拖选或折叠光标位于文本块内直接采样当前光标格式（对齐 Word / 飞书 / Google Docs）
          try {
            if (!canSampleFromSelection(editor)) {
              return false;
            }
          } catch (error) {
            return false;
          }

          // 采样格式信息
          const formats = sampleFormats(editor);
          if (!formats) {
            return false;
          }

          this.storage.formats = formats;
          this.storage.isActive = true;
          this.storage.isContinuous = mode === 2;

          // 更新光标样式
          updateCursorStyle(editor, true);

          return true;
        },

      /**
       * 采样当前选区的格式（连续应用模式）
       * @description `startFormatPainting(2)` 的语义化别名——此前是整段复制，
       * 两份实现分头演进的风险大于省下的一次转发。
       */
      startContinuousFormatPainting:
        () =>
        ({ commands }) =>
          commands.startFormatPainting(2),

      /**
       * 将保存的格式应用到当前选区
       * @description 将之前采样的格式应用到当前选中的文本
       */
      applyFormat:
        () =>
        ({ editor, chain }) => {
          // 检查格式刷是否已激活
          if (!this.storage.isActive) {
            return false;
          }

          // 检查是否有选中内容
          try {
            const sel = editor.state.selection;
            if (!sel || sel.empty) {
              return false;
            }
          } catch (error) {
            return false;
          }

          const formats = this.storage.formats;
          if (!formats || Object.keys(formats).length === 0) {
            return false;
          }

          const { from, to } = editor.state.selection;

          try {
            // 必须使用命令 props 的 chain，避免 editor.chain() 二次 dispatch 导致 transaction 不匹配
            let cmd = chain().focus();

            if (formats.bold) cmd = cmd.setMark("bold");
            else cmd = cmd.unsetMark("bold");

            if (formats.italic) cmd = cmd.setMark("italic");
            else cmd = cmd.unsetMark("italic");

            if (formats.underline) cmd = cmd.setMark("underline");
            else cmd = cmd.unsetMark("underline");

            if (formats.strike) cmd = cmd.setMark("strike");
            else cmd = cmd.unsetMark("strike");

            cmd = cmd.unsetMark("subscript").unsetMark("superscript");
            if (formats.subscript) cmd = cmd.setMark("subscript");
            else if (formats.superscript) cmd = cmd.setMark("superscript");

            const textStyleAttrs: Record<string, string> = {};
            if (formats.color) textStyleAttrs.color = formats.color;
            if (formats.fontFamily) textStyleAttrs.fontFamily = formats.fontFamily;
            if (formats.fontSize) textStyleAttrs.fontSize = formats.fontSize;

            if (Object.keys(textStyleAttrs).length > 0) {
              cmd = cmd.setMark("textStyle", textStyleAttrs);
            } else {
              cmd = cmd.unsetMark("textStyle");
            }

            if (formats.highlight) {
              cmd = cmd.setHighlight({ color: formats.highlight });
            } else {
              cmd = cmd.unsetHighlight();
            }

            if (formats.textAlign) {
              cmd = cmd.setTextSelection({ from, to }).setTextAlign(formats.textAlign);
            }

            if (formats.lineHeight) {
              cmd = cmd.setTextSelection({ from, to }).setLineHeight(formats.lineHeight);
            }

            if (!cmd.run()) {
              return false;
            }
          } catch (error) {
            return false;
          }

          if (!this.storage.isContinuous) {
            this.storage.isActive = false;
            updateCursorStyle(editor, false);
          }

          return true;
        },

      /**
       * 取消格式刷
       * @description 复位激活标志与连续模式、清空采样到的格式，并移除编辑区上的格式刷光标样式。
       * 采样结果只存在扩展 storage 里，不落任何持久化存储。
       */
      cancelFormatPainting:
        () =>
        ({ editor }) => {
          this.storage.isActive = false;
          this.storage.isContinuous = false;
          this.storage.formats = {};
          updateCursorStyle(editor, false);
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const storage = this.storage;
    const editor = this.editor;
    return [
      new Plugin({
        props: {
          // 监听键盘事件，ESC 键退出格式刷
          handleKeyDown(_view, event: KeyboardEvent) {
            if (storage.isActive && event.key === "Escape") {
              editor?.commands.cancelFormatPainting();
              return true; // 阻止默认行为
            }
            return false;
          },

          // 监听鼠标抬起事件，在格式刷激活时自动应用格式（支持拖选区间与单击目标词）
          handleDOMEvents: {
            mouseup: () => {
              if (storage.isActive && editor) {
                // 使用 requestAnimationFrame 代替 setTimeout，确保在下一帧执行
                requestAnimationFrame(() => {
                  // 再次检查格式刷是否仍然激活（可能在延迟期间被取消）
                  if (!storage.isActive || !editor || editor.isDestroyed) {
                    return;
                  }

                  try {
                    const { state, view } = editor;
                    const { selection } = state;

                    if (!selection.empty) {
                      editor.commands.applyFormat();
                      return;
                    }

                    // 单击折叠光标：自动识别光标所在词并刷入格式，刷完后光标归位原点击位置
                    const wordRange = resolveWordRangeAtCursor(editor);
                    if (wordRange) {
                      const clickPos = selection.from;
                      view.dispatch(
                        state.tr.setSelection(
                          TextSelection.create(state.doc, wordRange.from, wordRange.to),
                        ),
                      );
                      editor.commands.applyFormat();
                      const nextDoc = editor.state.doc;
                      const clampedPos = Math.min(clickPos, nextDoc.content.size);
                      editor.view.dispatch(
                        editor.state.tr.setSelection(
                          TextSelection.create(nextDoc, clampedPos, clampedPos),
                        ),
                      );
                    }
                  } catch (error) {
                    // ignore
                  }
                });
              }
              return false;
            },
          },
        },

        /**
         * 退出编辑态时自清格式刷状态。
         *
         * 激活标志、采样到的 formats 与写在编辑区上的光标样式都归本扩展所有，
         * 复位责任因此也在这里：格式刷按钮是随顶栏一起被 `v-if` 卸载的，
         * 卸载路径不会调用 cancelFormatPainting，否则残留的激活态与 painter
         * 光标会一直带进 preview。
         */
        view() {
          let wasEditable: boolean | null = null;

          return {
            update(view) {
              const isEditable = view.editable;
              if (wasEditable === isEditable) return;

              // 只在 true → false 这一次翻转时清理；wasEditable 先更新，避免同一状态重复处理
              const leftEditMode = wasEditable === true && !isEditable;
              wasEditable = isEditable;

              if (leftEditMode && storage.isActive && editor && !editor.isDestroyed) {
                editor.commands.cancelFormatPainting();
              }
            },
          };
        },
      }),
    ];
  },
});
