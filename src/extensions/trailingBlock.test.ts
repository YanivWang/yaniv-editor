// @vitest-environment jsdom

import { Table, TableCell } from "@tiptap/extension-table";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableRow } from "@tiptap/extension-table-row";
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { ContentAdapter } from "@/core/session/contentAdapter";
import { parseMarkdownToDoc, serializeDocToMarkdown } from "@/markdown";
import { installBrowserStubs, installLayoutStubs } from "@/testing/mountEditor";
import { executeImageBatchUploadWorkflow } from "@/utils/imageUploadWorkflow";

import { ResizableImage } from "./resizableImage";
import { docNeedsTrailingBlock, TRAILING_BLOCK_CLASS, TrailingBlock } from "./trailingBlock";

import type { Content } from "@tiptap/core";

beforeAll(() => {
  installBrowserStubs();
  installLayoutStubs();
  if (typeof document.elementFromPoint !== "function") {
    document.elementFromPoint = () => null;
  }
});

let editor: Editor | null = null;

function createTestEditor(content: Content = "<p></p>", editable = true): Editor {
  const el = document.createElement("div");
  document.body.appendChild(el);
  editor = new Editor({
    element: el,
    editable,
    extensions: [
      StarterKit.configure({ trailingNode: false }),
      ResizableImage.configure({ inline: false, allowBase64: true }),
      Table,
      TableRow,
      TableCell,
      TableHeader,
      TrailingBlock.configure({ height: 36 }),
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

describe("TrailingBlock 零 AST 污染虚拟尾随点击区", () => {
  it("空段落结尾时不挂载多余 widget，且文档 AST 保持原样", () => {
    const ed = createTestEditor("<p></p>");
    expect(docNeedsTrailingBlock(ed.state.doc)).toBe(false);
    expect(ed.view.dom.querySelector(`.${TRAILING_BLOCK_CLASS}`)).toBeNull();
    expect(ed.state.doc.childCount).toBe(1);
  });

  it("文末是块级图片时：挂载虚拟 widget 且绝不污染 getHTML / getJSON", () => {
    const ed = createTestEditor('<img src="https://cdn.example.com/hero.png">');
    expect(docNeedsTrailingBlock(ed.state.doc)).toBe(true);
    expect(ed.state.doc.childCount).toBe(1);
    expect(ed.state.doc.lastChild?.type.name).toBe("image");
    expect(ed.getHTML()).toBe('<img src="https://cdn.example.com/hero.png">');

    const widget = ed.view.dom.querySelector<HTMLElement>(`.${TRAILING_BLOCK_CLASS}`);
    expect(widget).not.toBeNull();
    expect(widget?.getAttribute("contenteditable")).toBe("false");
    expect(widget?.getAttribute("aria-hidden")).toBe("true");
  });

  it("点击虚拟尾随块后在图片下方插入真实空段落、落入光标并自动移除 widget", () => {
    const ed = createTestEditor('<img src="https://cdn.example.com/hero.png">');
    const widget = ed.view.dom.querySelector<HTMLElement>(`.${TRAILING_BLOCK_CLASS}`)!;
    expect(widget).not.toBeNull();

    const ev = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
    widget.dispatchEvent(ev);

    expect(ev.defaultPrevented).toBe(true);
    expect(ed.state.doc.childCount).toBe(2);
    expect(ed.state.doc.child(0).type.name).toBe("image");
    expect(ed.state.doc.child(1).type.name).toBe("paragraph");
    expect(ed.state.doc.child(1).content.size).toBe(0);
    // 光标已落入新段落内，且末尾已是空段后 widget 自动收起
    expect(ed.state.selection.$from.parent.type.name).toBe("paragraph");
    expect(ed.view.dom.querySelector(`.${TRAILING_BLOCK_CLASS}`)).toBeNull();
  });

  it("点击 .ProseMirror 最后一个真实块下方的空白纸面同样在文末追加空段落", () => {
    const ed = createTestEditor("<table><tr><td>A</td><td>B</td></tr></table>");
    expect(ed.state.doc.childCount).toBe(1);

    const tableBlockEl =
      ed.view.dom.querySelector<HTMLElement>(".tableWrapper") ??
      ed.view.dom.querySelector<HTMLElement>("table")!;
    tableBlockEl.getBoundingClientRect = () => ({
      top: 0,
      bottom: 120,
      left: 0,
      right: 400,
      width: 400,
      height: 120,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // 点在表格上方/内部（clientY <= 120）不触发追加
    const insideEv = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientY: 60,
    });
    ed.view.dom.dispatchEvent(insideEv);
    expect(ed.state.doc.childCount).toBe(1);

    // 点在表格下方大片空白纸面（clientY = 260 > 120）触发追加空段
    const belowEv = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientY: 260,
    });
    ed.view.dom.dispatchEvent(belowEv);
    expect(belowEv.defaultPrevented).toBe(true);
    expect(ed.state.doc.childCount).toBe(2);
    expect(ed.state.doc.lastChild?.type.name).toBe("paragraph");
  });

  it("只读 preview 态下不渲染 widget，且点击不改动文档", () => {
    const ed = createTestEditor('<img src="https://cdn.example.com/hero.png">', false);
    expect(ed.view.dom.querySelector(`.${TRAILING_BLOCK_CLASS}`)).toBeNull();

    // 切到可编辑态后立即出现，再切回只读态自动卸载
    ed.setEditable(true);
    expect(ed.view.dom.querySelector(`.${TRAILING_BLOCK_CLASS}`)).not.toBeNull();

    ed.setEditable(false);
    expect(ed.view.dom.querySelector(`.${TRAILING_BLOCK_CLASS}`)).toBeNull();
    expect(ed.state.doc.childCount).toBe(1);
  });

  it("右键或带 Shift 修饰键点击虚拟尾随块不误插段落", () => {
    const ed = createTestEditor('<img src="https://cdn.example.com/hero.png">');
    const widget = ed.view.dom.querySelector<HTMLElement>(`.${TRAILING_BLOCK_CLASS}`)!;

    widget.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 2 }),
    );
    widget.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        shiftKey: true,
      }),
    );

    expect(ed.state.doc.childCount).toBe(1);
  });
});

describe("块级图片键盘与历史 JSON 无损兼容", () => {
  it("选中文档首块图片后按 Enter，在图片正下方插入空段落并聚焦", () => {
    const ed = createTestEditor('<img src="https://cdn.example.com/hero.png">');
    ed.commands.setNodeSelection(0);

    const enterEvent = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    ed.view.dom.dispatchEvent(enterEvent);

    expect(ed.state.doc.childCount).toBe(2);
    expect(ed.state.doc.child(0).type.name).toBe("image");
    expect(ed.state.doc.child(1).type.name).toBe("paragraph");
    expect(ed.state.selection.$from.parent.type.name).toBe("paragraph");
  });

  it("ContentAdapter 无损升格历史内联图片 JSON（含图文混排与段落对齐继承）", () => {
    const ed = createTestEditor("<p></p>");
    const legacyJson = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { textAlign: "center" },
          content: [{ type: "image", attrs: { src: "https://cdn.example.com/only.png" } }],
        },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "前文" },
            { type: "image", attrs: { src: "https://cdn.example.com/mid.png" } },
            { type: "text", text: "后文" },
          ],
        },
      ],
    };

    const parsed = ContentAdapter.parseContentToDoc(legacyJson, ed.schema);
    expect(parsed.childCount).toBe(4);
    expect(parsed.child(0).type.name).toBe("image");
    expect(parsed.child(0).attrs.align).toBe("center");
    expect(parsed.child(1).type.name).toBe("paragraph");
    expect(parsed.child(1).textContent).toBe("前文");
    expect(parsed.child(2).type.name).toBe("image");
    expect(parsed.child(2).attrs.src).toBe("https://cdn.example.com/mid.png");
    expect(parsed.child(3).type.name).toBe("paragraph");
    expect(parsed.child(3).textContent).toBe("后文");
  });

  it("块级图片在非空段落末尾批量上传 3 张严格保持 [1, 2, 3] 原始顺序", async () => {
    const ed = createTestEditor("<p>开头</p>");
    ed.commands.setTextSelection(ed.state.doc.content.size - 1);

    const files = [
      new File(["1"], "1.png", { type: "image/png" }),
      new File(["2"], "2.png", { type: "image/png" }),
      new File(["3"], "3.png", { type: "image/png" }),
    ];
    let seq = 0;
    const results = await executeImageBatchUploadWorkflow({
      editor: ed,
      files,
      upload: async () => `https://cdn.example.com/${++seq}.png`,
    });

    expect(results.every((r) => r.ok)).toBe(true);
    const srcs: string[] = [];
    ed.state.doc.forEach((node) => {
      if (node.type.name === "image") srcs.push(String(node.attrs.src));
    });
    expect(srcs).toEqual([
      "https://cdn.example.com/1.png",
      "https://cdn.example.com/2.png",
      "https://cdn.example.com/3.png",
    ]);
  });

  it("块级图片 Markdown 双向往返无损，且表格内含块级图片不误报 LOSSY_TABLE_STRUCTURE", () => {
    const ed = createTestEditor(
      '<p>标题</p><img src="https://cdn.example.com/a.png" alt="封面"><table><tr><td><img src="https://cdn.example.com/cell.png" alt="格图"></td></tr></table>',
    );
    const serialized = serializeDocToMarkdown(ed.state.doc);
    expect(serialized.markdown).toContain("![封面](https://cdn.example.com/a.png)");
    expect(serialized.markdown).toContain("![格图](https://cdn.example.com/cell.png)");
    expect(serialized.warnings.some((w) => w.code === "LOSSY_TABLE_STRUCTURE")).toBe(false);

    const parsed = parseMarkdownToDoc(serialized.markdown);
    expect(parsed.doc.child(0).type.name).toBe("paragraph");
    expect(parsed.doc.child(1).type.name).toBe("image");
    expect(parsed.doc.child(1).attrs.src).toBe("https://cdn.example.com/a.png");
  });
});
