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

function safeStyleGlobalAttr(
  attr: string,
  cssProp: string,
  domProp: "color" | "fontFamily",
  norm: (raw: unknown) => string | null,
) {
  return {
    [attr]: {
      default: null,
      parseHTML: (el: HTMLElement) =>
        norm(getStyleProperty(el, cssProp) || el.style[domProp] || null),
      renderHTML: (attrs: Record<string, unknown>) => {
        const safe = norm(attrs[attr]);
        return safe ? { style: `${cssProp}: ${safe}` } : {};
      },
    },
  };
}

export const SafeColor = Color.extend({
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: safeStyleGlobalAttr("color", "color", "color", normalizeSafeCssColor),
      },
    ];
  },
});

export const SafeFontFamily = FontFamily.extend({
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: safeStyleGlobalAttr(
          "fontFamily",
          "font-family",
          "fontFamily",
          normalizeSafeFontFamily,
        ),
      },
    ];
  },
});

export const SafeHighlight = Highlight.extend({
  addAttributes() {
    if (!this.options.multicolor) return {};
    return {
      color: {
        default: null,
        parseHTML: (el) =>
          normalizeSafeCssColor(
            el.getAttribute("data-color") ||
              getStyleProperty(el, "background-color") ||
              el.style.backgroundColor ||
              null,
          ),
        renderHTML: (attrs) => {
          const safe = normalizeSafeCssColor(attrs.color);
          return safe
            ? { "data-color": safe, style: `background-color: ${safe}; color: inherit` }
            : {};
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
            parseHTML: (el: HTMLElement) => {
              const safe = normalizeSafeTextAlign(el.style.textAlign);
              return safe && this.options.alignments.includes(safe)
                ? safe
                : this.options.defaultAlignment;
            },
            renderHTML: (attrs: Record<string, unknown>) => {
              const safe = normalizeSafeTextAlign(attrs.textAlign);
              return safe && this.options.alignments.includes(safe)
                ? { style: `text-align: ${safe}` }
                : {};
            },
          },
        },
      },
    ];
  },
});
