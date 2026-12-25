// @vitest-environment jsdom
/**
 * G6 YanivPlaceholder 增量顶层块装饰维护回归测试。
 */
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { afterEach, describe, expect, it } from "vitest";

import { Callout } from "./callout";
import { ToggleBlock } from "./toggle";
import { YanivPlaceholder } from "./yanivPlaceholder";

let editor: Editor | null = null;

function mountEditor(content: string, placeholderText = "请输入内容..."): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  editor = new Editor({
    element,
    extensions: [
      StarterKit,
      Callout,
      ToggleBlock,
      YanivPlaceholder.configure({
        placeholder: ({ node }) => {
          if (node.type.name === "heading") return "标题占位";
          if (node.type.name === "callout") return "高亮块占位";
          if (node.type.name === "toggleBlock") return "折叠块占位";
          return placeholderText;
        },
        includeChildren: true,
        showOnlyWhenEditable: true,
        showOnlyCurrent: false,
      }),
    ],
    content,
  });
  return editor;
}

afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
});

describe("YanivPlaceholder — 增量装饰维护与边界语义等价", () => {
  it("空文档与非空文档切换时 is-editor-empty 类同步更新，无过期残留", () => {
    const ed = mountEditor("<p></p>");
    const firstP = () => ed.view.dom.querySelector("p")!;

    expect(firstP().classList.contains("is-empty")).toBe(true);
    expect(firstP().classList.contains("is-editor-empty")).toBe(true);
    expect(firstP().getAttribute("data-placeholder")).toBe("请输入内容...");

    // 输入文字：立刻清除空节点与空文档类
    ed.commands.insertContent("你好");
    expect(firstP().classList.contains("is-empty")).toBe(false);
    expect(firstP().classList.contains("is-editor-empty")).toBe(false);

    // 删光文字：恢复空节点与空文档类
    ed.commands.selectAll();
    ed.commands.deleteSelection();
    expect(firstP().classList.contains("is-empty")).toBe(true);
    expect(firstP().classList.contains("is-editor-empty")).toBe(true);
  });

  it("多空段落间移动光标：仅当前聚焦空段落展示占位，离开后旧段落占位清除；空标题始终保留占位", () => {
    const ed = mountEditor("<h1></h1><p></p><p></p><p>非空段落</p>");
    const h1 = () => ed.view.dom.querySelector("h1")!;
    const ps = () => Array.from(ed.view.dom.querySelectorAll("p"));

    // 光标移到第 1 个空段落
    const p1Pos = ed.state.doc.child(0).nodeSize + 1;
    const p2Pos = p1Pos + ed.state.doc.child(1).nodeSize;

    ed.commands.setTextSelection(p1Pos);
    expect(h1().classList.contains("is-empty")).toBe(true);
    expect(ps()[0].classList.contains("is-empty")).toBe(true);
    expect(ps()[1].classList.contains("is-empty")).toBe(false);

    // 光标移到第 2 个空段落：第 1 个空段落占位必须清除，第 2 个显示，相邻空标题绝不被误删
    ed.commands.setTextSelection(p2Pos);
    expect(h1().classList.contains("is-empty")).toBe(true);
    expect(ps()[0].classList.contains("is-empty")).toBe(false);
    expect(ps()[1].classList.contains("is-empty")).toBe(true);
  });

  it("修改相邻块内容时绝不误删相邻空标题的占位装饰", () => {
    const ed = mountEditor("<h1></h1><p>正文</p><h2></h2>");
    const h1 = () => ed.view.dom.querySelector("h1")!;
    const h2 = () => ed.view.dom.querySelector("h2")!;

    expect(h1().classList.contains("is-empty")).toBe(true);
    expect(h2().classList.contains("is-empty")).toBe(true);

    // 仅编辑中间段落：紧邻前后两个空标题的装饰必须完好保留
    const midPos = ed.state.doc.child(0).nodeSize + 2;
    ed.commands.insertContentAt(midPos, "追加文字");
    expect(h1().classList.contains("is-empty")).toBe(true);
    expect(h2().classList.contains("is-empty")).toBe(true);
  });

  it("Notion 容器（Callout / ToggleBlock）视觉空态联动与内嵌输入清除占位", () => {
    const ed = mountEditor(
      '<div data-type="callout"><p></p></div><div data-type="toggle"><p></p></div>',
    );
    const calloutEl = () => ed.view.dom.querySelector('[data-type="callout"]')!;
    const toggleEl = () => ed.view.dom.querySelector(".toggle-block")!;

    expect(calloutEl().classList.contains("is-empty")).toBe(true);
    expect(toggleEl().classList.contains("is-empty")).toBe(true);
    // 空容器已挂载容器级 placeholder，内部空段落不再重复挂 is-empty，彻底消除双占位重叠
    expect(calloutEl().querySelector("p")?.classList.contains("is-empty")).toBe(false);
    expect(toggleEl().querySelector("p")?.classList.contains("is-empty")).toBe(false);

    // 向 Callout 内部段落写入文字：Callout 容器占位消失，相邻 ToggleBlock 占位保持完好
    ed.commands.insertContentAt(2, "高亮块内容");
    expect(calloutEl().classList.contains("is-empty")).toBe(false);
    expect(toggleEl().classList.contains("is-empty")).toBe(true);
  });

  it("setEditable(false/true) 切换与 yaniv:placeholderRefresh 元信息刷新即时生效", () => {
    let dynamicText = "旧占位文案";
    const element = document.createElement("div");
    document.body.appendChild(element);
    editor = new Editor({
      element,
      extensions: [
        StarterKit,
        YanivPlaceholder.configure({
          placeholder: () => dynamicText,
          showOnlyWhenEditable: true,
          showOnlyCurrent: false,
        }),
      ],
      content: "<p></p>",
    });

    expect(editor.view.dom.querySelector("p")?.getAttribute("data-placeholder")).toBe("旧占位文案");

    // 切换只读：占位立即隐藏
    editor.setEditable(false);
    expect(editor.view.dom.querySelector("p")?.classList.contains("is-empty")).toBe(false);

    // 恢复可编辑：实时兜底立刻显示占位
    editor.setEditable(true);
    expect(editor.view.dom.querySelector("p")?.classList.contains("is-empty")).toBe(true);

    // 动态切语言 + refresh meta：全量刷新生效
    dynamicText = "New Placeholder";
    editor.view.dispatch(editor.state.tr.setMeta("yaniv:placeholderRefresh", true));
    expect(editor.view.dom.querySelector("p")?.getAttribute("data-placeholder")).toBe(
      "New Placeholder",
    );
  });
});
