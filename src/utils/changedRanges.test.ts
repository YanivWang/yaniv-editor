// @vitest-environment jsdom
/**
 * G6 变更区间提取与增量安全守卫回归测试（StepMap / AttrStep / AddMarkStep / 未知 Step Fail-Closed / O(1) 复杂度）。
 */
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TextStyle } from "@tiptap/extension-text-style";
import { Step, StepMap, StepResult } from "@tiptap/pm/transform";
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { afterEach, describe, expect, it } from "vitest";

import { FontSize } from "@/extensions/fontSize";
import { createLinkExtension } from "@/extensions/linkExtension";
import { ResizableImage } from "@/extensions/resizableImage";
import { SafeColor } from "@/extensions/safeStyleExtensions";
import {
  TableCellWithBackground,
  TableHeaderWithBackground,
} from "@/extensions/table/TableCellWithBackground";
import { Video } from "@/extensions/video";

import {
  collectChangedRanges,
  collectTopLevelBlockRanges,
  forEachChangedNode,
} from "./changedRanges";
import { AttributeStyleGuard } from "./styleValuePolicy";

import type { Node as ProseMirrorNode, Schema } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";

/** 模拟无 StepMap 且结构未知的自定义 Step，验证 Fail-Closed 回退全树扫描 */
class UnknownCustomStep extends Step {
  apply(doc: ProseMirrorNode): StepResult {
    return StepResult.ok(doc);
  }
  getMap(): StepMap {
    return StepMap.empty;
  }
  invert(): Step {
    return new UnknownCustomStep();
  }
  map(): Step {
    return new UnknownCustomStep();
  }
  toJSON(): { stepType: string } {
    return { stepType: "customUnknownOp" };
  }
  static fromJSON(_schema: Schema): Step {
    return new UnknownCustomStep();
  }
}

let editor: Editor | null = null;

function mountEditor(content: string): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  editor = new Editor({
    element,
    extensions: [
      StarterKit.configure({ link: false }),
      createLinkExtension(),
      TextStyle,
      SafeColor,
      FontSize,
      ResizableImage.configure({ inline: true, allowBase64: true }),
      Video,
      Table.configure({ resizable: true }),
      TableRow,
      TableHeaderWithBackground,
      TableCellWithBackground,
      AttributeStyleGuard,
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

describe("changedRanges — 增量区间提取与 O(1) 复杂度护栏", () => {
  it("200 段大文档局部打字时仅扫描极少数变更节点，绝不退化为全树遍历", () => {
    const paragraphs = Array.from({ length: 200 }, (_, i) => `<p>第 ${i + 1} 段正文内容</p>`).join(
      "",
    );
    const ed = mountEditor(paragraphs);

    const endPos = ed.state.doc.content.size - 1;
    const tr = ed.state.tr.insertText("A", endPos);

    let visitedCount = 0;
    forEachChangedNode([tr], tr.doc, () => {
      visitedCount += 1;
    });

    // 文档总节点数 >= 400（200 paragraph + 200 text），增量仅触及末尾段落及邻近边界（<= 8 节点）
    expect(ed.state.doc.childCount).toBe(200);
    expect(visitedCount).toBeGreaterThan(0);
    expect(visitedCount).toBeLessThanOrEqual(8);
  });

  it("未知自定义 Step（含带 pos 字段的自定义批量 Step）必须 Fail-Closed 回退全文档扫描", () => {
    const ed = mountEditor("<p>段落一</p><p>段落二</p><p>段落三</p>");
    const fakeTr = {
      docChanged: true,
      steps: [new UnknownCustomStep()],
      mapping: { maps: [StepMap.empty], map: (pos: number) => pos },
    } as unknown as Transaction;

    expect(collectChangedRanges([fakeTr], ed.state.doc)).toEqual([
      { from: 0, to: ed.state.doc.content.size },
    ]);

    // 红队 [M-1]：带 pos: number 但非内置 attr/addNodeMark/removeNodeMark 的自定义批量 Step 绝不可走单点窄扫描
    const bulkStep = Object.assign(new UnknownCustomStep(), { pos: 1 });
    const bulkTr = {
      docChanged: true,
      steps: [bulkStep],
      mapping: { maps: [StepMap.empty], map: (pos: number) => pos },
    } as unknown as Transaction;
    expect(collectChangedRanges([bulkTr], ed.state.doc)).toEqual([
      { from: 0, to: ed.state.doc.content.size },
    ]);
  });

  it("collectTopLevelBlockRanges 精准对齐完整顶层块且不越界污染相邻块", () => {
    const ed = mountEditor("<p>首段</p><table><tr><td>表格单元</td></tr></table><p>尾段</p>");
    const doc = ed.state.doc;
    const p1Size = doc.child(0).nodeSize;
    const tableSize = doc.child(1).nodeSize;

    // 落在表格单元格内部一点，应精确扩展到整张表格（[p1Size, p1Size + tableSize]），不碰首段与尾段
    const innerTablePos = p1Size + 4;
    const blocks = collectTopLevelBlockRanges(doc, [{ from: innerTablePos, to: innerTablePos }]);
    expect(blocks).toEqual([{ from: p1Size, to: p1Size + tableSize }]);
  });
});

describe("增量安全守卫语义等价与反绕过回归（AttrStep / AddMarkStep / 跨步偏移 / 表格 / Undo）", () => {
  it("AttrStep（tr.setNodeAttribute）修改图片 src 为 javascript: 时必须即时清除", () => {
    const ed = mountEditor(
      '<p>前置</p><p><img src="https://cdn.example.com/ok.png"></p><p>后置</p>',
    );

    let imgPos = -1;
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === "image") imgPos = pos;
    });
    expect(imgPos).toBeGreaterThan(0);

    // 直接使用底层 AttrStep（StepMap 为空）注入恶意 src
    ed.view.dispatch(ed.state.tr.setNodeAttribute(imgPos, "src", "javascript:alert(1)"));

    let nextSrc: unknown = "<missing>";
    ed.state.doc.descendants((node) => {
      if (node.type.name === "image") nextSrc = node.attrs.src;
    });
    expect(nextSrc).toBeNull();
    expect(JSON.stringify(ed.getJSON())).not.toContain("javascript:");
  });

  it("AttrStep（tr.setNodeAttribute）注入表格单元格恶意 backgroundColor / align / colwidth 必须即时清除", () => {
    const ed = mountEditor(
      "<p>首段</p><table><tr><td>cell-1</td><td>cell-2</td></tr></table><p>末段</p>",
    );

    let cellPos = -1;
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === "tableCell" && cellPos === -1) cellPos = pos;
    });
    expect(cellPos).toBeGreaterThan(0);

    const tr = ed.state.tr
      .setNodeAttribute(cellPos, "backgroundColor", "red; position: fixed; inset: 0")
      .setNodeAttribute(cellPos, "align", "left; z-index: 99999");
    ed.view.dispatch(tr);

    const json = JSON.stringify(ed.getJSON());
    expect(json).not.toContain("position: fixed");
    expect(json).not.toContain("z-index");
  });

  it("跨多步偏移漂移：先用 AddMarkStep 注入恶意链接与样式，同事务再在前部插入大量正文，仍精确映射拦截", () => {
    const ed = mountEditor("<p>首段内容</p><p>目标锚文本</p><p>尾段内容</p>");
    const targetFrom = ed.state.doc.child(0).nodeSize + 1;
    const targetTo = targetFrom + 5;

    const linkMark = ed.schema.marks.link.create({ href: "javascript:alert(1)" });
    const styleMark = ed.schema.marks.textStyle.create({
      color: "red; position: fixed; inset: 0",
      fontSize: "14px; background: url(https://evil.example/a)",
    });

    // 第 1、2 步在后部加恶意 mark，第 3 步在文档开头大段插入把后部坐标大幅向后推移
    const tr = ed.state.tr
      .addMark(targetFrom, targetTo, linkMark)
      .addMark(targetFrom, targetTo, styleMark)
      .insertText("大段前置位移文本".repeat(20), 1);
    ed.view.dispatch(tr);

    const json = JSON.stringify(ed.getJSON());
    expect(json).not.toContain("javascript:");
    expect(json).not.toContain("position: fixed");
    expect(json).not.toContain("evil.example");
    expect(ed.getText()).toContain("目标锚文本");

    // Undo / Redo 绝不可把被拦截的恶意 href / style 撤回或重做出来
    ed.commands.undo();
    expect(JSON.stringify(ed.getJSON())).not.toContain("javascript:");
    expect(JSON.stringify(ed.getJSON())).not.toContain("position: fixed");
    ed.commands.redo();
    expect(JSON.stringify(ed.getJSON())).not.toContain("javascript:");
    expect(JSON.stringify(ed.getJSON())).not.toContain("position: fixed");
  });

  it("大文档局部粘贴多处嵌套表格与媒体恶意载荷时全量精确清洗，不遗漏任意节点", () => {
    const bulk = Array.from({ length: 60 }, (_, i) => `<p>常规安全段落 ${i}</p>`).join("");
    const ed = mountEditor(bulk);

    ed.commands.insertContentAt(ed.state.doc.content.size - 1, [
      {
        type: "paragraph",
        content: [
          { type: "image", attrs: { src: "vbscript:msgbox(1)" } },
          {
            type: "text",
            text: "坏链接",
            marks: [{ type: "link", attrs: { href: "data:text/html,<svg onload=1>" } }],
          },
        ],
      },
      { type: "video", attrs: { src: "javascript:evil()" } },
    ]);

    const json = JSON.stringify(ed.getJSON());
    expect(json).not.toContain("vbscript:");
    expect(json).not.toContain("data:text/html");
    expect(json).not.toContain("javascript:");
    expect(ed.getText()).toContain("坏链接");
  });
});
