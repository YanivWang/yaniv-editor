import { afterEach, describe, expect, it, vi } from "vitest";

import { createToolbarOverflowController } from "./toolbarOverflowController";

function mockRect(el: Element, rect: Partial<DOMRect>) {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    x: rect.left ?? 0,
    y: rect.top ?? 0,
    left: rect.left ?? 0,
    top: rect.top ?? 0,
    right: (rect.left ?? 0) + (rect.width ?? 0),
    bottom: (rect.top ?? 0) + (rect.height ?? 0),
    width: rect.width ?? 0,
    height: rect.height ?? 0,
    toJSON: () => ({}),
  });
}

describe("toolbarOverflowController（窄屏单行更多折叠菜单）", () => {
  let root: HTMLElement | null = null;

  afterEach(() => {
    root?.remove();
    root = null;
    vi.restoreAllMocks();
  });

  function setup(toolbarWidth: number, rowWidths: Record<string, number>) {
    root = document.createElement("div");
    root.className = "yaniv-editor";
    const portal = document.createElement("div");
    portal.className = "yaniv-editor__overlay-portal";
    const toolbarEl = document.createElement("div");
    Object.defineProperty(toolbarEl, "clientWidth", { value: toolbarWidth, configurable: true });
    const sectionsEl = document.createElement("div");

    const sections: Record<string, HTMLElement> = {};
    const rows: Record<string, HTMLElement> = {};
    for (const [id, width] of Object.entries(rowWidths)) {
      const sec = document.createElement("section");
      sec.className = "toolbar-section";
      const row = document.createElement("div");
      row.className = "tool-row";
      row.dataset.id = id;
      mockRect(row, { width, height: 32 });
      sec.appendChild(row);
      sectionsEl.appendChild(sec);
      sections[id] = sec;
      rows[id] = row;
    }

    toolbarEl.appendChild(sectionsEl);
    root.appendChild(portal);
    root.appendChild(toolbarEl);
    document.body.appendChild(root);

    const ctrl = createToolbarOverflowController({
      toolbarEl,
      sectionsEl,
      moreLabel: "更多工具",
    });

    return { portal, sections, rows, ctrl };
  }

  it("窄容器放不下末尾分组时移入溢出托盘，支持点击展开、Escape、外点关闭与销毁无损归位", () => {
    const { portal, sections, rows, ctrl } = setup(360, {
      history: 120,
      format: 150,
      paragraph: 140,
      insert: 130,
    });

    expect(sections.history.contains(rows.history)).toBe(true);
    expect(sections.format.contains(rows.format)).toBe(true);
    expect(ctrl.trayEl.contains(rows.paragraph)).toBe(true);
    expect(ctrl.trayEl.contains(rows.insert)).toBe(true);
    expect(sections.paragraph.hidden).toBe(true);
    expect(ctrl.triggerBtn.parentElement?.hidden).toBe(false);
    expect(ctrl.trayEl.hidden).toBe(true);

    ctrl.triggerBtn.click();
    expect(ctrl.trayEl.hidden).toBe(false);
    expect(ctrl.triggerBtn.getAttribute("aria-expanded")).toBe("true");

    // 点击二级下拉菜单不关闭托盘
    const submenu = document.createElement("div");
    submenu.setAttribute("role", "menu");
    portal.appendChild(submenu);
    submenu.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(ctrl.trayEl.hidden).toBe(false);
    submenu.remove();

    // Escape 关闭托盘
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(ctrl.trayEl.hidden).toBe(true);
    expect(ctrl.triggerBtn.getAttribute("aria-expanded")).toBe("false");

    // 重新打开后点击外部关闭
    ctrl.setOpen(true);
    expect(ctrl.trayEl.hidden).toBe(false);
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(ctrl.trayEl.hidden).toBe(true);

    // 销毁后全部工具行无损归位回原 section
    ctrl.destroy();
    expect(sections.paragraph.contains(rows.paragraph)).toBe(true);
    expect(sections.insert.contains(rows.insert)).toBe(true);
    expect(sections.paragraph.hidden).toBe(false);
    expect(portal.contains(ctrl.trayEl)).toBe(false);
  });

  it("宽容器足以容纳全部单元时隐藏更多按钮且无溢出", () => {
    const { ctrl } = setup(720, {
      history: 120,
      format: 150,
      paragraph: 140,
      insert: 130,
    });
    expect(ctrl.trayEl.children.length).toBe(0);
    expect(ctrl.triggerBtn.parentElement?.hidden).toBe(true);
    ctrl.destroy();
  });
});
