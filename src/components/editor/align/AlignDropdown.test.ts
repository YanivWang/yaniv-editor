/**
 * 对齐下拉的菜单项必须带选中态；位于表格单元格内时自动扩展垂直对齐选项。
 *
 * 按钮图标会跟着当前对齐变，但菜单**打开后**没有 `active` 就看不出选中哪一项
 * ——本仓库其它下拉（代码块 / 上下标 / 标题）都设了它。
 */
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TextAlign } from "@tiptap/extension-text-align";
import { CellSelection } from "@tiptap/pm/tables";
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { defineComponent, h, nextTick, ref, watchEffect } from "vue";

import type { MenuItemConfig } from "@/configs/toolbarTypes";
import { provideEditorLocale } from "@/core/infra/useEditorLocale";
import {
  TableCellWithBackground,
  TableHeaderWithBackground,
} from "@/extensions/table/TableCellWithBackground";

import AlignDropdown from "./AlignDropdown.vue";

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
});

/** 用桩替掉 ToolbarDropdownButton，实时把最新 items 暴露出来断言 */
const captured = ref<MenuItemConfig[]>([]);
const DropdownStub = defineComponent({
  props: { items: { type: Array, default: () => [] } },
  setup(props) {
    watchEffect(() => {
      captured.value = props.items as MenuItemConfig[];
    });
    return () => h("div");
  },
});

function mountDropdown(e: Editor) {
  // 组件用 useEditorT()，必须在祖先里提供 locale 上下文
  const Host = defineComponent({
    setup() {
      provideEditorLocale(ref<string | undefined>("zh-CN"));
      return () => h(AlignDropdown, { editor: e });
    },
  });

  return mount(Host, {
    global: { stubs: { ToolbarDropdownButton: DropdownStub } },
  });
}

function mountWith(align: "left" | "center" | "right" | "justify") {
  const el = document.createElement("div");
  document.body.append(el);
  editor = new Editor({
    element: el,
    extensions: [StarterKit, TextAlign.configure({ types: ["heading", "paragraph"] })],
    content: "<p>文字</p>",
  });
  editor.commands.setTextSelection(2);
  editor.commands.setTextAlign(align);

  return mountDropdown(editor);
}

function mountWithTable(
  content = "<p>表外段落</p><table><tbody><tr><td><p>A1</p></td><td><p>B1</p></td></tr><tr><td><p>A2</p></td><td><p>B2</p></td></tr></tbody></table>",
) {
  const el = document.createElement("div");
  document.body.append(el);
  editor = new Editor({
    element: el,
    extensions: [
      StarterKit,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Table.configure({ resizable: true }),
      TableRow,
      TableHeaderWithBackground,
      TableCellWithBackground,
    ],
    content,
  });
  return mountDropdown(editor);
}

function findCellPositions(e: Editor): number[] {
  const positions: number[] = [];
  e.state.doc.descendants((node, pos) => {
    if (node.type.name === "tableCell" || node.type.name === "tableHeader") {
      positions.push(pos);
    }
  });
  return positions;
}

describe("AlignDropdown", () => {
  it("四个菜单项都带 active 字段", () => {
    mountWith("left");
    expect(captured.value).toHaveLength(4);
    for (const item of captured.value) {
      expect(item, `${item.key} 应声明 active`).toHaveProperty("active");
      expect(typeof item.active).toBe("boolean");
    }
  });

  it("当前对齐方式对应的项被标记为选中，且只有一项", () => {
    for (const align of ["left", "center", "right", "justify"] as const) {
      mountWith(align);
      const active = captured.value.filter((i) => i.active);
      expect(active, `${align} 应恰有一项选中`).toHaveLength(1);
      expect(active[0].key).toBe(`align-${align}`);
      editor?.destroy();
      editor = null;
    }
  });

  it("表外段落仅展示水平对齐；进入单元格后自动追加分割线与顶/中/底垂直对齐并支持点击切换", async () => {
    mountWithTable();
    const e = editor!;

    // 表外段落：只有 4 项水平对齐
    e.commands.setTextSelection(2);
    await nextTick();
    expect(captured.value.map((i) => i.key)).toEqual([
      "align-left",
      "align-center",
      "align-right",
      "align-justify",
    ]);

    // 光标进入第一个单元格：扩展出分割线 + 3 项垂直对齐，默认高亮顶对齐
    const cells = findCellPositions(e);
    e.commands.setTextSelection(cells[0] + 2);
    await nextTick();
    expect(captured.value.map((i) => i.key)).toEqual([
      "align-left",
      "align-center",
      "align-right",
      "align-justify",
      "align-vertical-divider",
      "vertical-align-top",
      "vertical-align-middle",
      "vertical-align-bottom",
    ]);
    expect(captured.value.find((i) => i.key === "vertical-align-top")?.active).toBe(true);

    // 点击居中水平对齐 + 垂直居中，两者同时生效且同时高亮
    captured.value.find((i) => i.key === "align-center")?.action?.();
    captured.value.find((i) => i.key === "vertical-align-middle")?.action?.();
    await nextTick();

    expect(captured.value.find((i) => i.key === "align-center")?.active).toBe(true);
    expect(captured.value.find((i) => i.key === "vertical-align-middle")?.active).toBe(true);
    expect(captured.value.find((i) => i.key === "vertical-align-top")?.active).toBe(false);
    expect(e.getHTML()).toContain('data-vertical-align="middle"');
    expect(e.getHTML()).toContain("vertical-align: middle");

    // 切换到底对齐
    captured.value.find((i) => i.key === "vertical-align-bottom")?.action?.();
    await nextTick();
    expect(captured.value.find((i) => i.key === "vertical-align-bottom")?.active).toBe(true);
    expect(e.getHTML()).toContain("vertical-align: bottom");
  });

  it("多单元格 CellSelection：混合态无垂直高亮，点击对齐后批量作用于全部选中单元格", async () => {
    mountWithTable(
      '<table><tbody><tr><td style="vertical-align: middle"><p>A1</p></td><td style="vertical-align: bottom"><p>B1</p></td></tr></tbody></table>',
    );
    const e = editor!;
    const cells = findCellPositions(e);
    expect(cells).toHaveLength(2);

    // 创建跨 A1..B1 的 CellSelection
    const sel = CellSelection.create(e.state.doc, cells[0], cells[1]);
    e.view.dispatch(e.state.tr.setSelection(sel));
    await nextTick();

    // 两格垂直对齐不一致：三项垂直对齐均应为未选中
    expect(
      captured.value
        .filter((i) => i.key.startsWith("vertical-align-"))
        .every((i) => i.active === false),
    ).toBe(true);

    // 批量设为垂直居中 + 水平居中
    captured.value.find((i) => i.key === "vertical-align-middle")?.action?.();
    captured.value.find((i) => i.key === "align-center")?.action?.();
    await nextTick();

    expect(captured.value.find((i) => i.key === "vertical-align-middle")?.active).toBe(true);

    const updatedCells: Array<{ verticalAlign?: unknown; textAlign?: unknown }> = [];
    e.state.doc.descendants((node) => {
      if (node.type.name === "tableCell") {
        const firstPara = node.firstChild;
        updatedCells.push({
          verticalAlign: node.attrs.verticalAlign,
          textAlign: firstPara?.attrs?.textAlign,
        });
      }
    });
    expect(updatedCells).toEqual([
      { verticalAlign: "middle", textAlign: "center" },
      { verticalAlign: "middle", textAlign: "center" },
    ]);
  });
});
