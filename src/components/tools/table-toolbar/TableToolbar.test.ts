// @vitest-environment jsdom

import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TextAlign } from "@tiptap/extension-text-align";
import { CellSelection } from "@tiptap/pm/tables";
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { mount } from "@vue/test-utils";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { defineComponent, h, nextTick, ref, shallowRef } from "vue";

import { provideEditorRoot, provideOverlayPortal, provideYanivEditor } from "@/core/editorContext";
import { provideEditorLocale } from "@/core/infra/useEditorLocale";
import { EDITOR_ROOT_CLASS, OVERLAY_PORTAL_CLASS } from "@/core/overlayPortal";
import {
  TableCellWithBackground,
  TableHeaderWithBackground,
} from "@/extensions/table/TableCellWithBackground";
import { installBrowserStubs } from "@/testing/mountEditor";

import TableToolbar from "./TableToolbar.vue";

beforeAll(installBrowserStubs);

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
});

function findCellPositions(e: Editor): number[] {
  const positions: number[] = [];
  e.state.doc.descendants((node, pos) => {
    if (node.type.name === "tableCell" || node.type.name === "tableHeader") {
      positions.push(pos);
    }
  });
  return positions;
}

describe("TableToolbar — 结构操作、对齐下拉与单元格背景色", () => {
  it("渲染结构按钮、对齐下拉与单元格背景色选择器，并支持多格批量设置与清空背景色", async () => {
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
        TextAlign.configure({ types: ["heading", "paragraph"] }),
        Table.configure({ resizable: true }),
        TableRow,
        TableHeaderWithBackground,
        TableCellWithBackground,
      ],
      content: "<table><tbody><tr><td><p>A1</p></td><td><p>B1</p></td></tr></tbody></table>",
    });

    const cells = findCellPositions(editor);
    editor.view.dispatch(
      editor.state.tr.setSelection(CellSelection.create(editor.state.doc, cells[0], cells[1])),
    );

    const emittedColorModel = ref<string | undefined>(undefined);
    const pickerActions: { select?: (color: string, meta?: { cleared?: boolean }) => void } = {};

    const ColorPickerStub = defineComponent({
      props: {
        modelValue: { type: String, default: undefined },
        title: { type: String, default: "" },
      },
      emits: ["select"],
      setup(props, { emit }) {
        pickerActions.select = (color: string, meta?: { cleared?: boolean }) =>
          emit("select", color, meta);
        return () => {
          emittedColorModel.value = props.modelValue;
          return h("button", {
            type: "button",
            class: "stub-cell-color",
            "data-title": props.title,
            "data-color": props.modelValue,
          });
        };
      },
    });

    const editorRef = shallowRef<Editor | null>(editor);
    const Host = defineComponent({
      setup() {
        provideEditorRoot(ref(root));
        provideOverlayPortal(ref(portal));
        provideYanivEditor(editorRef);
        provideEditorLocale(ref("zh-CN"));
        return () => h(TableToolbar);
      },
    });

    const wrapper = mount(Host, {
      attachTo: root,
      global: {
        stubs: {
          BubbleMenu: { template: '<div class="bubble-stub"><slot /></div>' },
          YeTooltip: { template: "<span><slot /></span>" },
          AlignDropdown: { template: '<div class="align-dropdown-stub" />' },
          ColorPicker: ColorPickerStub,
        },
      },
    });

    for (let i = 0; i < 20; i += 1) {
      await nextTick();
      await new Promise((r) => setTimeout(r, 5));
    }

    expect(wrapper.find(".align-dropdown-stub").exists()).toBe(true);
    const colorStub = wrapper.find(".stub-cell-color");
    expect(colorStub.exists()).toBe(true);
    expect(colorStub.attributes("data-title")).toBe("单元格背景色");
    expect(colorStub.attributes("data-color")).toBe("transparent");

    // 批量设置两格背景色
    pickerActions.select?.("#fef3c7");
    await nextTick();
    expect(emittedColorModel.value).toBe("#fef3c7");
    expect(editor.getHTML()).toContain('data-background-color="#fef3c7"');

    // 批量清空两格背景色
    pickerActions.select?.("transparent", { cleared: true });
    await nextTick();
    expect(emittedColorModel.value).toBe("transparent");
    expect(editor.getHTML()).not.toContain("data-background-color");

    wrapper.unmount();
  });
});
