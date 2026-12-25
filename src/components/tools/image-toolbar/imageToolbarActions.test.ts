import { Editor } from "@tiptap/core";
import TextAlign from "@tiptap/extension-text-align";
import { NodeSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";

import { ResizableImage } from "@/extensions/resizableImage";

import { applyImageAlign, findSelectedImage } from "./imageToolbarActions";

let editor: Editor | null = null;

function mount(content: string, inline = false): Editor {
  editor = new Editor({
    extensions: [
      StarterKit.configure({ trailingNode: false }),
      ResizableImage.configure({ inline }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
    ],
    content,
  });
  return editor;
}

function imagePos(ed: Editor): number {
  let pos = -1;
  ed.state.doc.descendants((node, p) => {
    if (node.type.name === "image" && pos === -1) pos = p;
  });
  return pos;
}

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("applyImageAlign", () => {
  it("块级图片只对齐图片节点自身，不碰后面的段落", () => {
    const ed = mount('<img src="/a.png"><p>后面的段落</p>');
    applyImageAlign(ed, imagePos(ed), "right");

    const html = ed.getHTML();
    expect(html).toContain('data-align="right"');
    expect(html).toContain("<p>后面的段落</p>");
  });

  it("显式 inline: true 时只对齐图片所在段落，不碰后面的段落", () => {
    const ed = mount('<p><img src="/a.png"></p><p>后面的段落</p>', true);
    applyImageAlign(ed, imagePos(ed), "right");

    const html = ed.getHTML();
    // 回归：终点曾用 `start + parent.nodeSize`（比内容末尾多 2），
    // 选区伸进下一个块，把后面那段也一起右对齐了。
    expect(html).toContain('<p style="text-align: right;"><img');
    expect(html).toContain("<p>后面的段落</p>");
  });

  it("把 align 写进图片节点自身，且保持图片 NodeSelection 选中态不丢失并可单步撤回", () => {
    const ed = mount('<img src="/a.png">');
    const pos = imagePos(ed);
    ed.commands.setNodeSelection(pos);
    applyImageAlign(ed, pos, "center");

    let align: unknown = null;
    ed.state.doc.descendants((node) => {
      if (node.type.name === "image") align = node.attrs.align;
    });
    expect(align).toBe("center");
    expect(ed.state.selection instanceof NodeSelection).toBe(true);
    expect(ed.state.selection.from).toBe(pos);

    ed.commands.undo();
    expect(ed.getHTML()).not.toContain('data-align="center"');
  });

  it("前后都有段落时也只影响中间的图片节点", () => {
    const ed = mount('<p>前面</p><img src="/a.png"><p>后面</p>');
    applyImageAlign(ed, imagePos(ed), "center");

    const html = ed.getHTML();
    expect(html).toContain("<p>前面</p>");
    expect(html).toContain("<p>后面</p>");
    expect(html.match(/data-align="center"/g)).toHaveLength(1);
  });

  it("位于引用块等容器内时只改图片节点属性", () => {
    const ed = mount('<blockquote><img src="/a.png"></blockquote><p>后面</p>');
    const pos = imagePos(ed);
    applyImageAlign(ed, pos, "right");

    expect(ed.getHTML()).toContain('data-align="right"');
    expect(ed.getHTML()).toContain("<p>后面</p>");
  });
});

describe("findSelectedImage", () => {
  it("节点选择时返回选区起点", () => {
    const ed = mount('<p>前</p><img src="/a.png">');
    const pos = imagePos(ed);
    ed.commands.setNodeSelection(pos);

    expect(findSelectedImage(ed)).toMatchObject({ pos });
  });

  it("inline 模式下光标在图片之后或之前时返回图片自身的位置", () => {
    const ed = mount('<p><img src="/a.png"></p>', true);
    const pos = imagePos(ed);

    ed.commands.setTextSelection(pos + 1);
    expect(findSelectedImage(ed).pos).toBe(pos);

    ed.commands.setTextSelection(pos);
    expect(findSelectedImage(ed).pos).toBe(pos);
  });

  /**
   * 回归：「复制块」走 `node.copy(node.content)`，副本与原块共享同一批子节点实例，
   * 文档里两处 image 于是是同一个对象。此前用 `descendants` 按身份反查位置，
   * 命中的是**最后**一处（回调返回 false 只是不再向下递归，并不终止遍历），
   * 选中前一张图时会操作到后一张图。
   */
  it("重复块共享节点实例时仍返回选区处那一张", () => {
    const ed = mount('<img src="/a.png">');

    // 复刻 duplicateTargetNode 的做法：直接复制块级 image 节点
    const { state } = ed;
    const firstImg = state.doc.child(0);
    ed.view.dispatch(state.tr.insert(firstImg.nodeSize, firstImg.copy(firstImg.content)));

    const positions: number[] = [];
    const nodes: unknown[] = [];
    ed.state.doc.descendants((node, p) => {
      if (node.type.name === "image") {
        positions.push(p);
        nodes.push(node);
      }
    });
    expect(positions).toHaveLength(2);
    expect(nodes[0]).not.toBeNull();

    ed.commands.setNodeSelection(positions[0]);
    expect(findSelectedImage(ed).pos).toBe(positions[0]);

    ed.commands.setNodeSelection(positions[1]);
    expect(findSelectedImage(ed).pos).toBe(positions[1]);
  });

  it("光标不挨着图片时返回空", () => {
    const ed = mount("<p>纯文本</p>");
    ed.commands.setTextSelection(2);

    expect(findSelectedImage(ed)).toEqual({ node: null, pos: null });
  });

  it("editor 为空时返回空", () => {
    expect(findSelectedImage(null)).toEqual({ node: null, pos: null });
  });
});
