import { defineComponent, h, markRaw } from "vue";

import { HighlightOutlined } from "@/shared/icons/HighlightOutlined";

/** 文字颜色图标：仅显示 A，底部色条由 ColorPicker 动态渲染 */
export const TextColorIcon = markRaw(
  defineComponent({
    name: "TextColorIcon",
    render() {
      return h("span", { class: "color-icon color-icon--text" }, "A");
    },
  }),
);

/** 背景颜色图标：荧光笔，底部色条由 ColorPicker 动态渲染 */
export const BackgroundColorIcon = markRaw(
  defineComponent({
    name: "BackgroundColorIcon",
    render() {
      return h("span", { class: "color-icon color-icon--background" }, [h(HighlightOutlined)]);
    },
  }),
);
