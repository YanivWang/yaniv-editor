/**
 * FontSize Extension - 字号扩展
 * @description 自定义字号扩展（全通路执行 CSS 字号文法与范围白名单校验）
 */

import { Extension } from "@tiptap/core";

import { createStyleAndAttrGuardPlugin, normalizeSafeFontSize } from "@/utils/styleValuePolicy";

export const FontSize = Extension.create({
  name: "fontSize",

  addOptions() {
    return {
      types: ["textStyle"],
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (element) => normalizeSafeFontSize(element.style.fontSize),
            renderHTML: (attributes) => {
              const safe = normalizeSafeFontSize(attributes.fontSize);
              if (!safe) {
                return {};
              }
              return {
                style: `font-size: ${safe}`,
              };
            },
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [createStyleAndAttrGuardPlugin({ marks: ["textStyle"] })];
  },

  addCommands() {
    return {
      setFontSize:
        (fontSize: string) =>
        ({ chain }) => {
          const safe = normalizeSafeFontSize(fontSize);
          if (!safe) return false;
          return chain().setMark("textStyle", { fontSize: safe }).run();
        },
      unsetFontSize:
        () =>
        ({ chain }) => {
          return chain().setMark("textStyle", { fontSize: null }).removeEmptyTextStyle().run();
        },
    };
  },
});
