/**
 * 经过单属性 CSS 文法白名单封装的官方文本样式与高亮扩展（修复 Blocker #2）。
 *
 * 官方 `@tiptap/extension-color` / `font-family` / `highlight` / `text-align` 在 `parseHTML` 中
 * 未执行 CSS 值文法校验、且 `renderHTML` 直接将属性值拼入 `style` 字符串：
 * 当外部 HTML 作为 `initialContent` 进入编辑器时（尤其 `mode="preview"` 只读态不触发后续事务），
 * `<mark data-color="red; position:fixed; inset:0">` 或 `<span style="color: var(--x)">` 会直穿渲染。
 */
import { getStyleProperty } from "@tiptap/core";
import { Color } from "@tiptap/extension-color";
import { FontFamily } from "@tiptap/extension-font-family";
import { Highlight } from "@tiptap/extension-highlight";
import { TextAlign } from "@tiptap/extension-text-align";

import {
  normalizeSafeCssColor,
  normalizeSafeFontFamily,
  normalizeSafeTextAlign,
} from "@/utils/styleValuePolicy";

export const SafeColor = Color.extend({
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          color: {
            default: null,
            parseHTML: (element: HTMLElement) =>
              normalizeSafeCssColor(
                getStyleProperty(element, "color") || element.style.color || null,
              ),
            renderHTML: (attributes: Record<string, unknown>) => {
              const safe = normalizeSafeCssColor(attributes.color);
              if (!safe) return {};
              return { style: `color: ${safe}` };
            },
          },
        },
      },
    ];
  },
});

export const SafeFontFamily = FontFamily.extend({
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          fontFamily: {
            default: null,
            parseHTML: (element: HTMLElement) =>
              normalizeSafeFontFamily(
                getStyleProperty(element, "font-family") || element.style.fontFamily || null,
              ),
            renderHTML: (attributes: Record<string, unknown>) => {
              const safe = normalizeSafeFontFamily(attributes.fontFamily);
              if (!safe) return {};
              return { style: `font-family: ${safe}` };
            },
          },
        },
      },
    ];
  },
});

export const SafeHighlight = Highlight.extend({
  addAttributes() {
    if (!this.options.multicolor) {
      return {};
    }
    return {
      color: {
        default: null,
        parseHTML: (element) =>
          normalizeSafeCssColor(
            element.getAttribute("data-color") ||
              getStyleProperty(element, "background-color") ||
              element.style.backgroundColor ||
              null,
          ),
        renderHTML: (attributes) => {
          const safe = normalizeSafeCssColor(attributes.color);
          if (!safe) return {};
          return {
            "data-color": safe,
            style: `background-color: ${safe}; color: inherit`,
          };
        },
      },
    };
  },
});

export const SafeTextAlign = TextAlign.extend({
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          textAlign: {
            default: this.options.defaultAlignment,
            parseHTML: (element: HTMLElement) => {
              const safe = normalizeSafeTextAlign(element.style.textAlign);
              return safe && this.options.alignments.includes(safe)
                ? safe
                : this.options.defaultAlignment;
            },
            renderHTML: (attributes: Record<string, unknown>) => {
              const safe = normalizeSafeTextAlign(attributes.textAlign);
              if (!safe || !this.options.alignments.includes(safe)) return {};
              return { style: `text-align: ${safe}` };
            },
          },
        },
      },
    ];
  },
});
