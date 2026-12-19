/**
 * LineHeight Extension - 行间距扩展
 *
 * **行高是段落级属性，挂在 `paragraph` / `heading` 节点上，不是 textStyle mark 的属性。**
 * 这一点与 `@tiptap/extension-text-style` 里同名的官方 `LineHeight` 不同——后者把它做成
 * mark 属性。本仓库注册的是单独的 `TextStyle`（不含官方 LineHeight），因此没有冲突；
 * 但那个包的**全局命令类型声明**仍会生效，`setLineHeight` 的类型来自它。
 * 读这个属性时要按本实现的位置走 `getAttributes("paragraph" | "heading")`，
 * 而不是 `getAttributes("textStyle")`。
 */

import { Extension } from "@tiptap/core";

import { createStyleAndAttrGuardPlugin, normalizeSafeLineHeight } from "@/utils/styleValuePolicy";

export interface LineHeightOptions {
  types: string[];
}

export const LineHeight = Extension.create<LineHeightOptions>({
  name: "lineHeight",

  addOptions() {
    return {
      types: ["paragraph", "heading"],
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          lineHeight: {
            /**
             * 默认必须是 `null`，不能填具体值。
             */
            default: null,
            parseHTML: (element) => normalizeSafeLineHeight(element.style.lineHeight),
            renderHTML: (attributes) => {
              const safe = normalizeSafeLineHeight(attributes.lineHeight);
              if (!safe) {
                return {};
              }
              return {
                style: `line-height: ${safe}`,
              };
            },
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [createStyleAndAttrGuardPlugin({ nodes: this.options.types })];
  },

  addCommands() {
    return {
      setLineHeight:
        (lineHeight: string) =>
        ({ commands }) => {
          const safe = normalizeSafeLineHeight(lineHeight);
          if (!safe) return false;
          return this.options.types.some((type) =>
            commands.updateAttributes(type, { lineHeight: safe }),
          );
        },
      unsetLineHeight:
        () =>
        ({ commands }) => {
          return this.options.types.some((type) =>
            commands.updateAttributes(type, { lineHeight: null }),
          );
        },
    };
  },
});
