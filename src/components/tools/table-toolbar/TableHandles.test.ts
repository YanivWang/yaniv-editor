// @vitest-environment jsdom

import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { mount } from "@vue/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { defineComponent, h, nextTick, ref, shallowRef } from "vue";

import { provideEditorRoot, provideOverlayPortal, provideYanivEditor } from "@/core/editorContext";
import { provideEditorLocale } from "@/core/infra/useEditorLocale";
import { EDITOR_ROOT_CLASS, OVERLAY_PORTAL_CLASS } from "@/core/overlayPortal";
import {
  TableCellWithBackground,
  TableHeaderWithBackground,
} from "@/extensions/table/TableCellWithBackground";
import { installBrowserStubs } from "@/testing/mountEditor";

import TableHandles from "./TableHandles.vue";

beforeAll(installBrowserStubs);

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function makeDomRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON() {
      return { left, top, width, height, right: left + width, bottom: top + height };
    },
  };
}

async function settle(rounds = 20): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await nextTick();
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe("TableHandles — 悬停渲染、选行列联动与四边/缝隙快捷增行列", () => {
  it("悬停表格后展示行列句柄与底/右加行列条，支持点击选整行/选整列及追加行列", async () => {
    const root = document.createElement("div");
    root.className = EDITOR_ROOT_CLASS;
    const portal = document.createElement("div");
    portal.className = OVERLAY_PORTAL_CLASS;
    const editorHost = document.createElement("div");
    root.append(editorHost, portal);
    document.body.append(root);

    editor = new Editor({
      element: editorHost,
      extensions: [
        StarterKit,
        Table.configure({ resizable: true }),
        TableRow,
        TableHeaderWithBackground,
        TableCellWithBackground,
      ],
      content: `<table><tbody>
        <tr><th><p>H1</p></th><th><p>H2</p></th></tr>
        <tr><td><p>A1</p></td><td><p>B1</p></td></tr>
      </tbody></table>`,
    });

    const tableEl = editor.view.dom.querySelector("table")!;
    const wrapperEl = tableEl.closest<HTMLElement>(".tableWrapper");
    const cells = Array.from(tableEl.querySelectorAll<HTMLElement>("th, td"));

    vi.spyOn(tableEl, "getBoundingClientRect").mockReturnValue(makeDomRect(120, 120, 400, 120));
    if (wrapperEl) {
      vi.spyOn(wrapperEl, "getBoundingClientRect").mockReturnValue(makeDomRect(120, 120, 420, 120));
    }
    vi.spyOn(cells[0], "getBoundingClientRect").mockReturnValue(makeDomRect(120, 120, 200, 60));
    vi.spyOn(cells[1], "getBoundingClientRect").mockReturnValue(makeDomRect(320, 120, 200, 60));
    vi.spyOn(cells[2], "getBoundingClientRect").mockReturnValue(makeDomRect(120, 180, 200, 60));
    vi.spyOn(cells[3], "getBoundingClientRect").mockReturnValue(makeDomRect(320, 180, 200, 60));

    const editorRef = shallowRef<Editor | null>(editor);
    const Host = defineComponent({
      setup() {
        provideEditorRoot(ref(root));
        provideOverlayPortal(ref(portal));
        provideYanivEditor(editorRef);
        provideEditorLocale(ref("zh-CN"));
        return () => h(TableHandles);
      },
    });

    const wrapper = mount(Host, { attachTo: root });
    await settle();

    // 悬停到首行第一格中央：出现行句柄、列句柄、底部加行条、右侧加列条
    cells[0].dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, clientX: 200, clientY: 150 }),
    );
    await nextTick();

    const rowHandle = portal.querySelector<HTMLButtonElement>(".ye-th-handle--row");
    const colHandle = portal.querySelector<HTMLButtonElement>(".ye-th-handle--col");
    const extendRow = portal.querySelector<HTMLButtonElement>(".ye-th-extend--row");
    const extendCol = portal.querySelector<HTMLButtonElement>(".ye-th-extend--col");

    expect(rowHandle).not.toBeNull();
    expect(colHandle).not.toBeNull();
    expect(extendRow).not.toBeNull();
    expect(extendCol).not.toBeNull();
    expect(rowHandle?.getAttribute("aria-label")).toBe("选中整行");
    expect(colHandle?.getAttribute("aria-label")).toBe("选中整列");
    expect(extendRow?.getAttribute("aria-label")).toBe("在末尾添加行");
    expect(extendCol?.getAttribute("aria-label")).toBe("在末尾添加列");

    // 单击行句柄：选中整行并激活高亮
    rowHandle?.click();
    await nextTick();
    expect(editor.state.selection).toBeInstanceOf(CellSelection);
    expect((editor.state.selection as CellSelection).isRowSelection()).toBe(true);
    expect(portal.querySelector(".ye-th-handle--row.is-active")).not.toBeNull();

    // 单击列句柄：切换为选中整列并激活高亮
    colHandle?.click();
    await nextTick();
    expect(editor.state.selection).toBeInstanceOf(CellSelection);
    expect((editor.state.selection as CellSelection).isColSelection()).toBe(true);
    expect(portal.querySelector(".ye-th-handle--col.is-active")).not.toBeNull();

    // 单击底部加行条：2 行 -> 3 行
    extendRow?.click();
    await nextTick();
    const mapAfterRow = TableMap.get(editor.state.doc.firstChild!);
    expect(mapAfterRow.height).toBe(3);

    // 重新悬停后单击右侧加列条：2 列 -> 3 列
    const latestCells = Array.from(
      editor.view.dom.querySelectorAll<HTMLElement>("table th, table td"),
    );
    vi.spyOn(latestCells[0], "getBoundingClientRect").mockReturnValue(
      makeDomRect(120, 120, 200, 60),
    );
    latestCells[0].dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, clientX: 200, clientY: 150 }),
    );
    await nextTick();
    portal.querySelector<HTMLButtonElement>(".ye-th-extend--col")?.click();
    await nextTick();
    const mapAfterCol = TableMap.get(editor.state.doc.firstChild!);
    expect(mapAfterCol.width).toBe(3);

    // 悬停到行边界附近：出现行间 `+` 圆点，hover 出现蓝线，点击中间插行
    latestCells[0].dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, clientX: 128, clientY: 178 }),
    );
    await nextTick();
    const rowInsertDot = portal.querySelector<HTMLButtonElement>(".ye-th-dot");
    expect(rowInsertDot).not.toBeNull();
    expect(rowInsertDot?.getAttribute("aria-label")).toBe("在此处插入行");
    rowInsertDot?.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
    await nextTick();
    expect(portal.querySelector(".ye-th-line--row")).not.toBeNull();

    rowInsertDot?.click();
    await nextTick();
    expect(TableMap.get(editor.state.doc.firstChild!).height).toBe(4);

    // 卸载组件不抛错且清空浮层
    wrapper.unmount();
    expect(portal.querySelector(".ye-table-handles")).toBeNull();
  });

  it("宽表横向溢出被 .tableWrapper 裁切时隐藏右侧扩展条，且拖选期间隐藏全部句柄", async () => {
    const root = document.createElement("div");
    root.className = EDITOR_ROOT_CLASS;
    const portal = document.createElement("div");
    portal.className = OVERLAY_PORTAL_CLASS;
    const editorHost = document.createElement("div");
    root.append(editorHost, portal);
    document.body.append(root);

    editor = new Editor({
      element: editorHost,
      extensions: [
        StarterKit,
        Table.configure({ resizable: true }),
        TableRow,
        TableHeaderWithBackground,
        TableCellWithBackground,
      ],
      content: "<table><tbody><tr><td><p>A1</p></td><td><p>B1</p></td></tr></tbody></table>",
    });

    const tableEl = editor.view.dom.querySelector("table")!;
    const wrapperEl = tableEl.closest<HTMLElement>(".tableWrapper");
    const cells = Array.from(tableEl.querySelectorAll<HTMLElement>("td"));

    // 模拟 table 比 .tableWrapper 宽（右侧超出 wrapper 200px）
    vi.spyOn(tableEl, "getBoundingClientRect").mockReturnValue(makeDomRect(100, 100, 700, 60));
    if (wrapperEl) {
      vi.spyOn(wrapperEl, "getBoundingClientRect").mockReturnValue(makeDomRect(100, 100, 500, 60));
    }
    vi.spyOn(cells[0], "getBoundingClientRect").mockReturnValue(makeDomRect(100, 100, 350, 60));

    const editorRef = shallowRef<Editor | null>(editor);
    const Host = defineComponent({
      setup() {
        provideEditorRoot(ref(root));
        provideOverlayPortal(ref(portal));
        provideYanivEditor(editorRef);
        provideEditorLocale(ref("zh-CN"));
        return () => h(TableHandles);
      },
    });

    const wrapper = mount(Host, { attachTo: root });
    await settle();

    cells[0].dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, clientX: 200, clientY: 130 }),
    );
    await nextTick();

    // 底部条可见但宽度被裁剪为 wrapper 宽度 500px；右侧条被隐藏
    expect(portal.querySelector(".ye-th-extend--row")).not.toBeNull();
    expect(portal.querySelector(".ye-th-extend--col")).toBeNull();

    // 编辑器内按下鼠标拖选：立即隐藏句柄防遮挡
    cells[0].dispatchEvent(new Event("pointerdown", { bubbles: true }));
    cells[0].dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, clientX: 220, clientY: 130 }),
    );
    await nextTick();
    expect(portal.querySelector(".ye-table-handles")).toBeNull();

    // 松开鼠标并移动后恢复
    window.dispatchEvent(new Event("pointerup"));
    cells[0].dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, clientX: 220, clientY: 130 }),
    );
    await nextTick();
    expect(portal.querySelector(".ye-table-handles")).not.toBeNull();

    wrapper.unmount();
  });
});
