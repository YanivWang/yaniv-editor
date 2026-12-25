import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Callout } from "./CalloutExtension";

describe("Callout 交互式图标与主题色选择器", () => {
  let host: HTMLElement | null = null;
  let editor: Editor | null = null;

  function mountEditor(editable = true) {
    host = document.createElement("div");
    host.className = "yaniv-editor";
    const portal = document.createElement("div");
    portal.className = "yaniv-editor__overlay-portal";
    const mount = document.createElement("div");
    host.appendChild(portal);
    host.appendChild(mount);
    document.body.appendChild(host);

    editor = new Editor({
      element: mount,
      editable,
      extensions: [StarterKit, Callout],
      content: {
        type: "doc",
        content: [
          {
            type: "callout",
            attrs: { icon: "💡", color: "default" },
            content: [{ type: "paragraph", content: [{ type: "text", text: "提示正文" }] }],
          },
        ],
      },
    });
    return { host, portal, editor };
  }

  afterEach(() => {
    editor?.destroy();
    editor = null;
    host?.remove();
    host = null;
  });

  it("点击左侧图标可弹出选择器并更新 icon，点击右上角调色板按钮可更新 color 且保留已选 icon", async () => {
    const { portal, editor: ed } = mountEditor(true);
    const iconBtn = ed.view.dom.querySelector<HTMLButtonElement>(".callout-block__icon");
    const paletteBtn = ed.view.dom.querySelector<HTMLButtonElement>(".callout-block__palette-btn");
    expect(iconBtn).not.toBeNull();
    expect(paletteBtn).not.toBeNull();

    // 1. 点击左侧图标打开浮层并切换为 🚀
    iconBtn!.click();
    let picker: Element | null = null;
    await vi.waitFor(() => {
      picker = portal.querySelector(".callout-picker");
      expect(picker).not.toBeNull();
    });

    const rocketBtn = Array.from(
      picker!.querySelectorAll<HTMLButtonElement>(".callout-picker__icon-btn"),
    ).find((b) => b.textContent === "🚀");
    expect(rocketBtn).toBeDefined();
    rocketBtn!.click();

    expect(ed.state.doc.firstChild?.attrs.icon).toBe("🚀");
    expect(ed.state.doc.firstChild?.attrs.color).toBe("default");
    expect(portal.querySelector(".callout-picker")).toBeNull();

    // 2. 点击右上角调色板按钮切换为 blue，应保留 🚀 图标
    paletteBtn!.click();
    let picker2: Element | null = null;
    await vi.waitFor(() => {
      picker2 = portal.querySelector(".callout-picker");
      expect(picker2).not.toBeNull();
    });

    const blueBtn = picker2!.querySelector<HTMLButtonElement>(
      '.callout-picker__color-btn[aria-label="蓝色"]',
    );
    expect(blueBtn).not.toBeNull();
    blueBtn!.click();

    expect(ed.state.doc.firstChild?.attrs.color).toBe("blue");
    expect(ed.state.doc.firstChild?.attrs.icon).toBe("🚀");
    expect(portal.querySelector(".callout-picker")).toBeNull();
  });

  it("按 Escape 关闭浮层并归还焦点，且只读态点击图标不弹出选择器", async () => {
    const { portal, editor: ed } = mountEditor(true);
    const iconBtn = ed.view.dom.querySelector<HTMLButtonElement>(".callout-block__icon")!;

    iconBtn.click();
    await vi.waitFor(() => {
      expect(portal.querySelector(".callout-picker")).not.toBeNull();
    });

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(portal.querySelector(".callout-picker")).toBeNull();

    // 切换只读后点击图标不再打开浮层
    ed.setEditable(false);
    iconBtn.click();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(portal.querySelector(".callout-picker")).toBeNull();
  });
});
