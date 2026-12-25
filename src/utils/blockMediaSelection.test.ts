// @vitest-environment jsdom

import { Table, TableCell } from "@tiptap/extension-table";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableRow } from "@tiptap/extension-table-row";
import { NodeSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { mount } from "@vue/test-utils";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { defineComponent, h, nextTick, ref, shallowRef } from "vue";

import ImageUpload from "@/components/editor/image/ImageUpload.vue";
import VideoUpload from "@/components/editor/video/VideoUpload.vue";
import { insertBlockMediaAt } from "@/components/tools/block-menu/blockMenuActions";
import { provideEditorRoot, provideOverlayPortal, provideYanivEditor } from "@/core/editorContext";
import { provideEditorLocale } from "@/core/infra/useEditorLocale";
import { EDITOR_ROOT_CLASS, OVERLAY_PORTAL_CLASS } from "@/core/overlayPortal";
import { ResizableImage } from "@/extensions/resizableImage";
import { Video } from "@/extensions/video";
import {
  installBrowserStubs,
  installLayoutStubs,
  waitForLocaleMessages,
} from "@/testing/mountEditor";
import { executeImageBatchUploadWorkflow } from "@/utils/imageUploadWorkflow";

import type { Content } from "@tiptap/core";
import type { VueWrapper } from "@vue/test-utils";

beforeAll(() => {
  installBrowserStubs();
  installLayoutStubs();
});

let editor: Editor | null = null;
let wrapper: VueWrapper | null = null;

function createEditor(content: Content = "<p></p>"): Editor {
  const el = document.createElement("div");
  document.body.appendChild(el);
  editor = new Editor({
    element: el,
    extensions: [
      StarterKit.configure({ trailingNode: false }),
      ResizableImage.configure({ inline: false, allowBase64: true }),
      Video,
      Table,
      TableRow,
      TableCell,
      TableHeader,
    ],
    content,
  });
  return editor;
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
});

describe("块级插图自动选中刚插入的图片（NodeSelection）", () => {
  it("空行后紧跟有内容标题时：setImage 单事务替换空行并选中图片，光标不落进标题开头，按 Enter 在图与标题间新起空段", () => {
    const ed = createEditor("<p></p><h1>Yaniv Editor — Full</h1>");
    ed.commands.setTextSelection(1);

    let txCount = 0;
    const onTx = () => {
      txCount += 1;
    };
    ed.on("transaction", onTx);
    expect(ed.commands.setImage({ src: "https://cdn.example.com/banner.png" })).toBe(true);
    ed.off("transaction", onTx);

    // 0. 插入与选中严格合并在单笔事务内完成（零光标闪烁，单步历史）
    expect(txCount).toBe(1);

    // 1. 文档结构干净（无多余空行）：[image, h1]
    expect(ed.state.doc.childCount).toBe(2);
    expect(ed.state.doc.child(0).type.name).toBe("image");
    expect(ed.state.doc.child(1).type.name).toBe("heading");
    expect(ed.state.doc.child(1).textContent).toBe("Yaniv Editor — Full");

    // 2. 选区原子落到刚插入的 image 节点上（NodeSelection），而非下一行标题开头
    const sel = ed.state.selection;
    expect(sel instanceof NodeSelection).toBe(true);
    if (sel instanceof NodeSelection) {
      expect(sel.from).toBe(0);
      expect(sel.node.type.name).toBe("image");
      expect(sel.node.attrs.src).toBe("https://cdn.example.com/banner.png");
    }

    // 3. 单次 undo 即完整撤回插图，redo 恢复后再测按 Enter
    expect(ed.commands.undo()).toBe(true);
    expect(ed.state.doc.child(0).type.name).toBe("paragraph");
    expect(ed.state.doc.child(1).type.name).toBe("heading");
    expect(ed.commands.redo()).toBe(true);
    expect(ed.state.doc.child(0).type.name).toBe("image");
    ed.commands.setNodeSelection(0);

    // 4. 选中图片后按 Enter：在图片正下方、标题上方插入新段落，绝不改写原有标题
    const enterEvent = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    ed.view.dom.dispatchEvent(enterEvent);
    expect(ed.state.doc.childCount).toBe(3);
    expect(ed.state.doc.child(0).type.name).toBe("image");
    expect(ed.state.doc.child(1).type.name).toBe("paragraph");
    expect(ed.state.doc.child(2).type.name).toBe("heading");
    expect(ed.state.doc.child(2).textContent).toBe("Yaniv Editor — Full");
    expect(ed.state.selection.$from.parent.type.name).toBe("paragraph");
  });

  it("非空段落中间插入块级图片时精准选中新插入的中间图片", () => {
    const ed = createEditor("<p>前文后文</p>");
    // "前文" 占 1..3，将光标放在 "前文|后文"
    ed.commands.setTextSelection(3);

    expect(ed.commands.setImage({ src: "https://cdn.example.com/mid.png" })).toBe(true);

    expect(ed.state.doc.childCount).toBe(3);
    expect(ed.state.doc.child(0).textContent).toBe("前文");
    expect(ed.state.doc.child(1).type.name).toBe("image");
    expect(ed.state.doc.child(2).textContent).toBe("后文");

    const sel = ed.state.selection;
    expect(sel instanceof NodeSelection).toBe(true);
    if (sel instanceof NodeSelection) {
      expect(sel.node.type.name).toBe("image");
      expect(sel.node.attrs.src).toBe("https://cdn.example.com/mid.png");
      // p("前文") 占 0..4，image 起点精确为 4
      expect(sel.from).toBe(4);
    }
  });

  it("紧邻旧图片之前插入新图片时：严格命中新图片，绝不误扫后方紧邻的旧图片", () => {
    const ed = createEditor('<p></p><img src="https://cdn.example.com/old.png">');
    ed.commands.setTextSelection(1);

    expect(ed.commands.setImage({ src: "https://cdn.example.com/new.png" })).toBe(true);

    expect(ed.state.doc.childCount).toBe(2);
    const sel = ed.state.selection;
    expect(sel instanceof NodeSelection).toBe(true);
    if (sel instanceof NodeSelection) {
      expect(sel.from).toBe(0);
      expect(sel.node.attrs.src).toBe("https://cdn.example.com/new.png");
    }
  });

  it("紧邻旧图片之后插入新图片时：严格命中新图片而非前方旧图片", () => {
    const ed = createEditor('<img src="https://cdn.example.com/old.png"><p></p>');
    // old 占 0..1，空段占 1..3，光标在 2
    ed.commands.setTextSelection(2);

    expect(ed.commands.setImage({ src: "https://cdn.example.com/new.png" })).toBe(true);

    expect(ed.state.doc.childCount).toBe(2);
    const sel = ed.state.selection;
    expect(sel instanceof NodeSelection).toBe(true);
    if (sel instanceof NodeSelection) {
      expect(sel.from).toBe(1);
      expect(sel.node.attrs.src).toBe("https://cdn.example.com/new.png");
    }
  });

  it("表格单元格内空行插图时同样自动选中单元格内的新图片", () => {
    const ed = createEditor("<table><tr><td><p></p></td><td><p>右侧</p></td></tr></table>");
    // 定位第一个单元格内空段落
    let cellEmptyPos = -1;
    ed.state.doc.descendants((node, pos) => {
      if (cellEmptyPos === -1 && node.type.name === "paragraph" && node.content.size === 0) {
        cellEmptyPos = pos + 1;
        return false;
      }
      return true;
    });
    expect(cellEmptyPos).toBeGreaterThan(0);
    ed.commands.setTextSelection(cellEmptyPos);

    expect(ed.commands.setImage({ src: "https://cdn.example.com/cell.png" })).toBe(true);
    const sel = ed.state.selection;
    expect(sel instanceof NodeSelection).toBe(true);
    if (sel instanceof NodeSelection) {
      expect(sel.node.type.name).toBe("image");
      expect(sel.node.attrs.src).toBe("https://cdn.example.com/cell.png");
    }
  });

  it("批量上传工作流在标题上方空行上传 3 张图：正序排布且最终选中最后一张图", async () => {
    const ed = createEditor("<p></p><h1>Yaniv Editor — Full</h1>");
    ed.commands.setTextSelection(1);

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
    expect(ed.state.doc.childCount).toBe(4);
    expect(ed.state.doc.child(0).attrs.src).toBe("https://cdn.example.com/1.png");
    expect(ed.state.doc.child(1).attrs.src).toBe("https://cdn.example.com/2.png");
    expect(ed.state.doc.child(2).attrs.src).toBe("https://cdn.example.com/3.png");
    expect(ed.state.doc.child(3).type.name).toBe("heading");

    const sel = ed.state.selection;
    expect(sel instanceof NodeSelection).toBe(true);
    if (sel instanceof NodeSelection) {
      expect(sel.node.type.name).toBe("image");
      expect(sel.node.attrs.src).toBe("https://cdn.example.com/3.png");
    }
  });

  it("insertBlockMediaAt 插入图片块时自动选中刚插入的图片", () => {
    const ed = createEditor("<p></p><h1>正文</h1>");
    insertBlockMediaAt(ed, 1, "image", "https://cdn.example.com/menu.png");

    const sel = ed.state.selection;
    expect(sel instanceof NodeSelection).toBe(true);
    if (sel instanceof NodeSelection) {
      expect(sel.node.attrs.src).toBe("https://cdn.example.com/menu.png");
    }
  });

  it("ImageUpload 本地上传弹窗插入后关闭弹窗：焦点回到编辑器正文且保留刚选中的图片选区", async () => {
    const ed = createEditor("<p></p><h1>Yaniv Editor — Full</h1>");
    ed.commands.setTextSelection(1);

    let localeCtx: { messages: { value: unknown } } | null = null;
    const Host = defineComponent({
      setup() {
        const root = document.createElement("div");
        root.className = EDITOR_ROOT_CLASS;
        const portal = document.createElement("div");
        portal.className = OVERLAY_PORTAL_CLASS;
        root.append(portal);
        document.body.append(root);

        provideYanivEditor(shallowRef<Editor | null>(ed));
        provideEditorRoot(ref(root));
        provideOverlayPortal(ref(portal));
        localeCtx = provideEditorLocale(ref<string | undefined>("zh-CN"));
        return () =>
          h(ImageUpload, {
            editor: ed,
            uploadImage: async () => "https://cdn.example.com/local-dialog.png",
          });
      },
    });

    wrapper = mount(Host, { attachTo: document.body });
    await waitForLocaleMessages(localeCtx!);

    // 打开下拉并点「本地上传」
    const triggerBtn = wrapper.find("button").element as HTMLButtonElement;
    triggerBtn.focus();
    triggerBtn.click();
    await nextTick();
    await new Promise((r) => setTimeout(r, 0));

    const menuItems = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(menuItems.length).toBeGreaterThanOrEqual(1);
    menuItems[0].click();

    for (let attempt = 0; attempt < 40; attempt += 1) {
      await nextTick();
      if (document.querySelector('input[type="file"]')) break;
      await new Promise((r) => setTimeout(r, 0));
    }

    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();

    const file = new File(["img"], "pic.png", { type: "image/png" });
    Object.defineProperty(input!, "files", { value: [file], configurable: true });
    input!.dispatchEvent(new Event("change", { bubbles: true }));

    for (let attempt = 0; attempt < 40; attempt += 1) {
      await nextTick();
      if (!document.querySelector('[role="dialog"]')) break;
      await new Promise((r) => setTimeout(r, 0));
    }
    await new Promise((r) => setTimeout(r, 10));

    // 弹窗已关、选区稳稳停在新插的图片上，且焦点归还编辑器而非退回工具栏按钮
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(ed.state.selection instanceof NodeSelection).toBe(true);
    if (ed.state.selection instanceof NodeSelection) {
      expect(ed.state.selection.node.attrs.src).toBe("https://cdn.example.com/local-dialog.png");
    }
    expect(document.activeElement).not.toBe(triggerBtn);
    expect(document.activeElement).toBe(ed.view.dom);
  });

  it("ImageUpload 网络上传弹窗在标题上方空行插图后：关闭弹窗、选中图片且焦点回到编辑器正文", async () => {
    const ed = createEditor("<p></p><h1>Yaniv Editor — Full</h1>");
    ed.commands.setTextSelection(1);

    let localeCtx: { messages: { value: unknown } } | null = null;
    const Host = defineComponent({
      setup() {
        const root = document.createElement("div");
        root.className = EDITOR_ROOT_CLASS;
        const portal = document.createElement("div");
        portal.className = OVERLAY_PORTAL_CLASS;
        root.append(portal);
        document.body.append(root);

        provideYanivEditor(shallowRef<Editor | null>(ed));
        provideEditorRoot(ref(root));
        provideOverlayPortal(ref(portal));
        localeCtx = provideEditorLocale(ref<string | undefined>("zh-CN"));
        return () => h(ImageUpload, { editor: ed });
      },
    });

    wrapper = mount(Host, { attachTo: document.body });
    await waitForLocaleMessages(localeCtx!);

    const triggerBtn = wrapper.find("button").element as HTMLButtonElement;
    triggerBtn.click();
    await nextTick();
    await new Promise((r) => setTimeout(r, 0));

    const menuItems = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(menuItems.length).toBeGreaterThanOrEqual(2);
    menuItems[1].click();

    for (let attempt = 0; attempt < 40; attempt += 1) {
      await nextTick();
      if (document.querySelector('[role="dialog"] input')) break;
      await new Promise((r) => setTimeout(r, 0));
    }

    const urlInput = document.querySelector<HTMLInputElement>('[role="dialog"] input');
    expect(urlInput).not.toBeNull();
    urlInput!.value = "https://cdn.example.com/web-dialog.png";
    urlInput!.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
    urlInput!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    for (let attempt = 0; attempt < 40; attempt += 1) {
      await nextTick();
      if (!document.querySelector('[role="dialog"]')) break;
      await new Promise((r) => setTimeout(r, 0));
    }
    await new Promise((r) => setTimeout(r, 10));

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(ed.state.doc.childCount).toBe(2);
    expect(ed.state.selection instanceof NodeSelection).toBe(true);
    if (ed.state.selection instanceof NodeSelection) {
      expect(ed.state.selection.node.attrs.src).toBe("https://cdn.example.com/web-dialog.png");
    }
    expect(document.activeElement).toBe(ed.view.dom);
  });
});

describe("块级图片按方向删除落点（Backspace 退回上一块末尾 / Delete 落下一块开头）", () => {
  function pressKey(ed: Editor, key: "Backspace" | "Delete", shiftKey = false): void {
    const ev = new KeyboardEvent("keydown", {
      key,
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    ed.view.dom.dispatchEvent(ev);
  }

  it("在「表格示例」与表格之间的空行插图后：Backspace 删图不留空行且光标退回「表格示例」末尾，Delete 则落进表格首格开头", () => {
    const ed = createEditor(
      "<h2>表格示例</h2><p></p><table><tr><th>功能</th><th>操作</th></tr></table>",
    );
    // 定位到 h2 与 table 之间的空段落（h2 占 0..6，p 占 6..8，光标在 7）
    ed.commands.setTextSelection(7);
    expect(ed.commands.setImage({ src: "https://cdn.example.com/mid.png" })).toBe(true);
    expect(ed.state.selection instanceof NodeSelection).toBe(true);

    // 1) Backspace：移除图片不留空行，光标稳稳退回「表格示例」末尾（绝不掉进表格「功能」格）
    pressKey(ed, "Backspace");
    expect(ed.state.doc.childCount).toBe(2);
    expect(ed.state.doc.child(0).type.name).toBe("heading");
    expect(ed.state.doc.child(1).type.name).toBe("table");
    expect(ed.state.selection.$from.parent.type.name).toBe("heading");
    expect(ed.state.selection.$from.parent.textContent).toBe("表格示例");
    expect(ed.state.selection.$from.parentOffset).toBe(4);

    // 2) 重新在两块之间插图并测试 Delete：落进下一块（表格第一格「功能」开头）
    ed.commands.insertContentAt(6, { type: "paragraph" });
    ed.commands.setTextSelection(7);
    expect(ed.commands.setImage({ src: "https://cdn.example.com/mid2.png" })).toBe(true);
    pressKey(ed, "Delete");
    expect(ed.state.doc.childCount).toBe(2);
    expect(ed.state.selection.$from.parent.textContent).toBe("功能");
    expect(ed.state.selection.$from.parentOffset).toBe(0);
  });

  it("连续两张图片：Backspace 删掉后一张自动选中前一张，再按 Backspace 退回上一块末尾", () => {
    const ed = createEditor(
      '<h2>标题</h2><img src="https://cdn.example.com/1.png"><img src="https://cdn.example.com/2.png"><table><tr><td>格</td></tr></table>',
    );
    // h2 占 0..4，img1 在 4..5，img2 在 5..6
    ed.commands.setNodeSelection(5);
    pressKey(ed, "Backspace");

    expect(ed.state.selection instanceof NodeSelection).toBe(true);
    if (ed.state.selection instanceof NodeSelection) {
      expect(ed.state.selection.node.attrs.src).toBe("https://cdn.example.com/1.png");
    }

    pressKey(ed, "Backspace");
    expect(ed.state.selection.$from.parent.type.name).toBe("heading");
    expect(ed.state.selection.$from.parent.textContent).toBe("标题");
    expect(ed.state.selection.$from.parentOffset).toBe(2);
  });

  it("文档首块图片按 Backspace 时回落至下一块开头；唯一块图片删后安全回落至空段落", () => {
    const edFirst = createEditor(
      '<img src="https://cdn.example.com/first.png"><table><tr><th>功能</th></tr></table>',
    );
    edFirst.commands.setNodeSelection(0);
    pressKey(edFirst, "Backspace");
    expect(edFirst.state.doc.childCount).toBe(1);
    expect(edFirst.state.selection.$from.parent.textContent).toBe("功能");
    expect(edFirst.state.selection.$from.parentOffset).toBe(0);
    edFirst.destroy();

    const edOnly = createEditor('<img src="https://cdn.example.com/only.png">');
    edOnly.commands.setNodeSelection(0);
    pressKey(edOnly, "Backspace");
    expect(edOnly.state.doc.childCount).toBe(1);
    expect(edOnly.state.doc.child(0).type.name).toBe("paragraph");
    expect(edOnly.state.selection.$from.parent.type.name).toBe("paragraph");
  });

  it("表格单元格内唯一图片或首个图片按 Backspace 删后绝不越狱跳到左侧单元格", () => {
    // 1) 右侧单元格唯一图片
    const edSolo = createEditor(
      '<table><tr><td><p>左侧</p></td><td><img src="https://cdn.example.com/cell.png"></td></tr></table>',
    );
    let imgPos = -1;
    edSolo.state.doc.descendants((node, pos) => {
      if (node.type.name === "image") {
        imgPos = pos;
        return false;
      }
      return true;
    });
    expect(imgPos).toBeGreaterThan(0);
    edSolo.commands.setNodeSelection(imgPos);
    pressKey(edSolo, "Backspace");

    // 应留在右侧单元格新补出的空段落，而不是跑去「左侧」单元格
    expect(edSolo.state.selection.$from.parent.type.name).toBe("paragraph");
    expect(edSolo.state.selection.$from.parent.textContent).toBe("");
    edSolo.destroy();

    // 2) 右侧单元格首图 + 下方段落
    const edFirstInCell = createEditor(
      '<table><tr><td><p>左侧</p></td><td><img src="https://cdn.example.com/cell2.png"><p>下方</p></td></tr></table>',
    );
    let imgPos2 = -1;
    edFirstInCell.state.doc.descendants((node, pos) => {
      if (node.type.name === "image") {
        imgPos2 = pos;
        return false;
      }
      return true;
    });
    edFirstInCell.commands.setNodeSelection(imgPos2);
    pressKey(edFirstInCell, "Backspace");

    expect(edFirstInCell.state.selection.$from.parent.textContent).toBe("下方");
    expect(edFirstInCell.state.selection.$from.parentOffset).toBe(0);
  });
});

describe("块级视频与图片完全对齐（自动选中、Enter 起新段、方向删除、批量上传防覆盖）", () => {
  function pressKey(ed: Editor, key: "Enter" | "Backspace" | "Delete"): void {
    const ev = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
    });
    ed.view.dom.dispatchEvent(ev);
  }

  it("在「表格示例」与表格间空行 setVideo：单事务自动选中、Enter 下方起新段、Backspace 退回上一行末尾、Delete 落表格首格", () => {
    const ed = createEditor(
      "<h2>表格示例</h2><p></p><table><tr><th>功能</th><th>操作</th></tr></table>",
    );
    ed.commands.setTextSelection(7);

    let txCount = 0;
    const onTx = () => {
      txCount += 1;
    };
    ed.on("transaction", onTx);
    expect(ed.commands.setVideo({ src: "https://cdn.example.com/demo.mp4" })).toBe(true);
    ed.off("transaction", onTx);

    expect(txCount).toBe(1);
    expect(ed.state.doc.childCount).toBe(3);
    expect(ed.state.selection instanceof NodeSelection).toBe(true);
    if (ed.state.selection instanceof NodeSelection) {
      expect(ed.state.selection.node.type.name).toBe("video");
      expect(ed.state.selection.node.attrs.src).toBe("https://cdn.example.com/demo.mp4");
    }

    // 选中视频按 Enter：在视频与表格之间插入空段落，不改写表格
    pressKey(ed, "Enter");
    expect(ed.state.doc.childCount).toBe(4);
    expect(ed.state.doc.child(1).type.name).toBe("video");
    expect(ed.state.doc.child(2).type.name).toBe("paragraph");
    expect(ed.state.doc.child(3).type.name).toBe("table");
    expect(ed.state.selection.$from.parent.type.name).toBe("paragraph");

    // 删掉刚插入的空段并选中视频按 Backspace：移除视频不留空行，光标退回「表格示例」末尾
    ed.commands.deleteRange({ from: 7, to: 9 });
    ed.commands.setNodeSelection(6);
    pressKey(ed, "Backspace");
    expect(ed.state.doc.childCount).toBe(2);
    expect(ed.state.selection.$from.parent.type.name).toBe("heading");
    expect(ed.state.selection.$from.parent.textContent).toBe("表格示例");
    expect(ed.state.selection.$from.parentOffset).toBe(4);

    // 重新插入并按 Delete：光标落进下方表格第一格「功能」开头
    ed.commands.insertContentAt(6, { type: "paragraph" });
    ed.commands.setTextSelection(7);
    expect(ed.commands.setVideo({ src: "https://cdn.example.com/demo2.mp4" })).toBe(true);
    pressKey(ed, "Delete");
    expect(ed.state.doc.childCount).toBe(2);
    expect(ed.state.selection.$from.parent.textContent).toBe("功能");
    expect(ed.state.selection.$from.parentOffset).toBe(0);
  });

  it("insertBlockMediaAt 插入视频块时自动选中视频节点", () => {
    const ed = createEditor("<p></p><h1>正文</h1>");
    insertBlockMediaAt(ed, 1, "video", "https://cdn.example.com/menu.mp4");

    expect(ed.state.selection instanceof NodeSelection).toBe(true);
    if (ed.state.selection instanceof NodeSelection) {
      expect(ed.state.selection.node.type.name).toBe("video");
      expect(ed.state.selection.node.attrs.src).toBe("https://cdn.example.com/menu.mp4");
    }
  });

  it("VideoUpload 批量上传 2 个视频：正序不互相覆盖、选中最后一个视频、关闭弹窗且焦点归还编辑器", async () => {
    const ed = createEditor("<p></p><h1>Yaniv Editor — Full</h1>");
    ed.commands.setTextSelection(1);

    let seq = 0;
    let localeCtx: { messages: { value: unknown } } | null = null;
    const Host = defineComponent({
      setup() {
        const root = document.createElement("div");
        root.className = EDITOR_ROOT_CLASS;
        const portal = document.createElement("div");
        portal.className = OVERLAY_PORTAL_CLASS;
        root.append(portal);
        document.body.append(root);

        provideYanivEditor(shallowRef<Editor | null>(ed));
        provideEditorRoot(ref(root));
        provideOverlayPortal(ref(portal));
        localeCtx = provideEditorLocale(ref<string | undefined>("zh-CN"));
        return () =>
          h(VideoUpload, {
            editor: ed,
            uploadVideo: async () => `https://cdn.example.com/v${++seq}.mp4`,
          });
      },
    });

    wrapper = mount(Host, { attachTo: document.body });
    await waitForLocaleMessages(localeCtx!);

    const triggerBtn = wrapper.find("button").element as HTMLButtonElement;
    triggerBtn.focus();
    triggerBtn.click();

    for (let attempt = 0; attempt < 40; attempt += 1) {
      await nextTick();
      if (document.querySelector('input[type="file"]')) break;
      await new Promise((r) => setTimeout(r, 0));
    }

    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();

    const files = [
      new File(["v1"], "1.mp4", { type: "video/mp4" }),
      new File(["v2"], "2.mp4", { type: "video/mp4" }),
    ];
    Object.defineProperty(input!, "files", { value: files, configurable: true });
    input!.dispatchEvent(new Event("change", { bubbles: true }));

    for (let attempt = 0; attempt < 40; attempt += 1) {
      await nextTick();
      if (!document.querySelector('[role="dialog"]')) break;
      await new Promise((r) => setTimeout(r, 0));
    }
    await new Promise((r) => setTimeout(r, 10));

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(ed.state.doc.childCount).toBe(3);
    expect(ed.state.doc.child(0).attrs.src).toBe("https://cdn.example.com/v1.mp4");
    expect(ed.state.doc.child(1).attrs.src).toBe("https://cdn.example.com/v2.mp4");
    expect(ed.state.doc.child(2).type.name).toBe("heading");

    expect(ed.state.selection instanceof NodeSelection).toBe(true);
    if (ed.state.selection instanceof NodeSelection) {
      expect(ed.state.selection.node.attrs.src).toBe("https://cdn.example.com/v2.mp4");
    }
    expect(document.activeElement).not.toBe(triggerBtn);
    expect(document.activeElement).toBe(ed.view.dom);
  });
});
