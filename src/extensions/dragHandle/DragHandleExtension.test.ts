// @vitest-environment jsdom

/**
 * DragHandle 的块菜单、块转换与拖拽生命周期。
 *
 * **为什么这些能在 jsdom 里测。** 这个扩展里真正依赖浏览器的只有「指针落在哪个块上」
 * 这一步（`posAtCoords` / `elementFromPoint` / `getBoundingClientRect`），jsdom 里
 * 要么不存在要么恒为 0。这里把 `view.posAtCoords` 换成确定输入，断言的是扩展**自己的
 * 产出**——命中了哪个节点、菜单渲染成什么、转换后的文档长什么样、销毁时收回了什么，
 * 都与布局无关。真实几何（gutter 命中、hover 显隐、拖放落点）由
 * `e2e/drag-handle.spec.ts` 在真实 Chromium 里验收，两者不重叠。
 *
 * ⚠️ 断言里的末尾 `<p></p>` 是 StarterKit 自带的 `trailingNode`（文档最后一个块不是
 * 段落时自动补一个），不是本扩展的产物——实测确认，别当成缺陷。
 */
import { Plugin, PluginKey } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { installBrowserStubs, installLayoutStubs } from "@/testing/mountEditor";

import { Callout } from "../callout/CalloutExtension";
import { ToggleBlock } from "../toggle/ToggleExtension";

import { DragHandleExtension } from "./DragHandleExtension";

import type { DragInsertMenuContext, DragHandleOptions } from "./DragHandleExtension";

beforeAll(() => {
  installBrowserStubs();
  installLayoutStubs();
});

const editors: Editor[] = [];

interface Harness {
  editor: Editor;
  portal: HTMLElement;
  handle: HTMLElement;
  plusButton: HTMLElement;
  menu: HTMLElement;
  /** 把指针停在 `pos` 所在的块上（替代真实几何命中），让 currentTarget 落位 */
  hover: (pos: number) => void;
  /** 只改「指针下方是哪个块」，不移动指针 */
  setPointerPos: (pos: number) => void;
  /** 把指针移到某个元素上（mousemove 只挂在 document 上） */
  movePointerTo: (target: EventTarget | null) => void;
  /** 打开块菜单并按 `data-item-id` 点一项 */
  runMenuItem: (itemId: string) => void;
  itemIds: () => string[];
}

function createHarness(content: string, options: DragHandleOptions = {}): Harness {
  const root = document.createElement("div");
  root.className = "yaniv-editor";
  const portal = document.createElement("div");
  portal.className = "yaniv-editor__overlay-portal";
  const host = document.createElement("div");
  root.append(portal, host);
  document.body.append(root);

  const editor = new Editor({
    element: host,
    extensions: [
      StarterKit,
      ToggleBlock,
      Callout,
      DragHandleExtension.configure({ getMenuLabel: (key) => key, ...options }),
    ],
    content,
  });
  editors.push(editor);

  const handleRoot = editor.view.dom.parentElement!;
  const handle = handleRoot.querySelector<HTMLElement>(".drag-handle")!;
  const plusButton = handleRoot.querySelector<HTMLElement>(".drag-handle-plus")!;
  const menu = portal.querySelector<HTMLElement>(".drag-handle-menu")!;

  const setPointerPos = (pos: number) => {
    (editor.view as unknown as { posAtCoords: unknown }).posAtCoords = () => ({
      pos,
      inside: -1,
    });
  };

  const movePointerTo = (target: EventTarget | null) => {
    const event = new MouseEvent("mousemove", { clientX: 5, clientY: 5, bubbles: true });
    Object.defineProperty(event, "target", { value: target });
    document.dispatchEvent(event);
  };

  const hover = (pos: number) => {
    setPointerPos(pos);
    movePointerTo(editor.view.dom.firstElementChild);
  };

  const itemIds = () =>
    [...menu.querySelectorAll<HTMLElement>(".drag-handle-menu__item")].map(
      (item) => item.dataset.itemId ?? "",
    );

  const runMenuItem = (itemId: string) => {
    if (!menu.classList.contains("is-visible")) handle.click();
    menu.querySelector<HTMLElement>(`[data-item-id="${itemId}"]`)!.click();
  };

  return {
    editor,
    portal,
    handle,
    plusButton,
    menu,
    hover,
    runMenuItem,
    itemIds,
    setPointerPos,
    movePointerTo,
  };
}

/** jsdom 没有 DataTransfer，用最小替身驱动真实的 dragstart 处理器 */
function fireDragStart(handle: HTMLElement): Record<string, string> {
  const data: Record<string, string> = {};
  const dataTransfer = {
    clearData: () => {},
    setData: (format: string, value: string) => {
      data[format] = value;
    },
    setDragImage: () => {},
    effectAllowed: "",
  } as unknown as DataTransfer;

  const event = new Event("dragstart", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  handle.dispatchEvent(event);
  return data;
}

function countDragImages(): number {
  return document.querySelectorAll(".drag-handle__drag-image").length;
}

/**
 * document 上的监听账本。
 *
 * 「销毁后监听还在不在」不能靠 `expect(dispatch).not.toThrow()` 判——jsdom 里事件
 * 处理器抛出的错**不冒泡到 `dispatchEvent` 的调用点**，那样写恒真（方法论 13）。
 * 只能直接记账。实测基线：建一个编辑器净增 selectionchange / mousemove / mousedown /
 * keydown 各 1，销毁后全部归零。
 */
function trackDocumentListeners() {
  const live = new Map<string, Set<unknown>>();
  const originalAdd = document.addEventListener.bind(document);
  const originalRemove = document.removeEventListener.bind(document);

  document.addEventListener = ((type: string, fn: unknown, options: unknown) => {
    if (!live.has(type)) live.set(type, new Set());
    live.get(type)!.add(fn);
    return originalAdd(type, fn as EventListener, options as never);
  }) as typeof document.addEventListener;

  document.removeEventListener = ((type: string, fn: unknown, options: unknown) => {
    live.get(type)?.delete(fn);
    return originalRemove(type, fn as EventListener, options as never);
  }) as typeof document.removeEventListener;

  return {
    count: (type: string) => live.get(type)?.size ?? 0,
    restore: () => {
      document.addEventListener = originalAdd;
      document.removeEventListener = originalRemove;
    },
  };
}

afterEach(() => {
  while (editors.length) {
    const editor = editors.pop();
    if (editor && !editor.isDestroyed) editor.destroy();
  }
  document.body.innerHTML = "";
});

describe("块转换：内容必须原样搬过去", () => {
  it("转成标题保留 mark 与链接的 href", () => {
    const h = createHarness(
      '<p>普通<strong>加粗</strong><a href="https://example.com">链接</a></p>',
    );
    h.hover(2);
    h.runMenuItem("heading1");

    const html = h.editor.getHTML();
    expect(html).toContain("<h1>");
    expect(html).toContain("<strong>加粗</strong>");
    expect(html).toContain('href="https://example.com"');
  });

  it("转成正文保留斜体", () => {
    const h = createHarness("<h2><em>斜体</em>标题</h2>");
    h.hover(2);
    h.runMenuItem("paragraph");

    expect(h.editor.getHTML()).toBe("<p><em>斜体</em>标题</p>");
  });

  it("转成引用保留段落里的换行节点", () => {
    const h = createHarness("<p>上<br>下</p>");
    h.hover(2);
    h.runMenuItem("blockquote");

    expect(h.editor.getHTML()).toContain("<blockquote><p>上<br>下</p></blockquote>");
  });

  it("多块源逐块产出，不把各块文字粘成一段", () => {
    const h = createHarness("<ul><li><p>甲</p></li><li><p>乙</p></li></ul>");
    h.hover(4);
    h.runMenuItem("paragraph");

    expect(h.editor.getHTML()).toBe("<p>甲</p><p>乙</p>");
  });

  it("多块源转标题时每块各得一个标题", () => {
    const h = createHarness("<ul><li><p>甲</p></li><li><p>乙</p></li></ul>");
    h.hover(4);
    h.runMenuItem("heading2");

    expect(h.editor.getHTML()).toContain("<h2>甲</h2><h2>乙</h2>");
  });

  it("正文转列表时保留 mark", () => {
    const h = createHarness("<p>要<strong>点</strong></p>");
    h.hover(2);
    h.runMenuItem("bulletList");

    expect(h.editor.getHTML()).toContain("<ul><li><p>要<strong>点</strong></p></li></ul>");
  });

  it("toggle 与 callout 都按块级容器构造并保留 mark", () => {
    const toggle = createHarness("<p>折<strong>叠</strong></p>");
    toggle.hover(2);
    toggle.runMenuItem("toggleBlock");
    expect(toggle.editor.getHTML()).toContain('data-type="toggle"');
    expect(toggle.editor.getHTML()).toContain("<strong>叠</strong>");

    const callout = createHarness("<p>提<em>示</em></p>");
    callout.hover(2);
    callout.runMenuItem("callout");
    expect(callout.editor.getHTML()).toContain('data-type="callout"');
    expect(callout.editor.getHTML()).toContain("<em>示</em>");
  });

  it("多行代码块转正文时换行用 hardBreak 表达，getHTML→setContent 往返无损", () => {
    const h = createHarness("<pre><code>甲\n乙\n丙</code></pre>");
    h.hover(2);
    h.runMenuItem("paragraph");

    const html = h.editor.getHTML();
    expect(html).toBe("<p>甲<br>乙<br>丙</p>");

    // 字面 `\n` 会在 HTML 解析时被折叠成空格；hardBreak 才是往返稳定的表达
    h.editor.commands.setContent(html);
    expect(h.editor.getHTML()).toBe(html);
    expect(h.editor.state.doc.textContent).not.toContain(" ");
  });

  it("转成代码块时剥掉 mark（schema 只收纯文本）并把换行还原成 \\n", () => {
    const h = createHarness("<p>上<strong>粗</strong><br>下</p>");
    h.hover(2);
    h.runMenuItem("codeBlock");

    expect(h.editor.getHTML()).toContain("<pre><code>上粗\n下</code></pre>");
  });

  it("没有行内内容的块（分割线）转正文得到一个空段落", () => {
    const h = createHarness("<hr><p>后</p>");
    h.hover(0);
    h.runMenuItem("paragraph");

    expect(h.editor.getHTML()).toBe("<p></p><p>后</p>");
  });
});

describe("块菜单：结构、目标与开合", () => {
  it("hover 后手柄与 + 号可见，菜单按 locale key 取文案", () => {
    const h = createHarness("<p>甲</p>");
    h.hover(2);

    expect(h.handle.classList.contains("is-visible")).toBe(true);
    expect(h.plusButton.classList.contains("is-visible")).toBe(true);
    expect(h.handle.getAttribute("aria-label")).toBe("editor.dragHandleOpenMenu");
    expect(h.plusButton.getAttribute("aria-label")).toBe("editor.dragHandleAddBlock");

    h.handle.click();
    expect(h.itemIds()).toEqual([
      "duplicate",
      "delete",
      "turnInto",
      "paragraph",
      "heading1",
      "heading2",
      "heading3",
      "blockquote",
      "bulletList",
      "orderedList",
      "taskList",
      "codeBlock",
      "toggleBlock",
      "callout",
    ]);
    expect(
      h.menu.querySelector('[data-item-id="duplicate"] .drag-handle-menu__label')?.textContent,
    ).toBe("dragMenu.duplicateBlock");
    expect(h.menu.querySelector('[data-item-id="delete"]')?.classList.contains("is-danger")).toBe(
      true,
    );
    // 「转换为」为独立 <button role="menuitem" aria-haspopup="menu">，与兄弟子菜单同处 role="none" 包装层（零嵌套 <button>）
    const turnIntoEl = h.menu.querySelector<HTMLElement>('[data-item-id="turnInto"]');
    expect(turnIntoEl?.tagName).toBe("BUTTON");
    expect(turnIntoEl?.getAttribute("aria-haspopup")).toBe("menu");
    expect(turnIntoEl?.getAttribute("aria-expanded")).toBe("false");
    expect(turnIntoEl?.querySelector("button")).toBeNull();
    expect(h.menu.querySelector('[data-item-id="paragraph"]')?.tagName).toBe("BUTTON");
  });

  it("指针落在块与块的边界上时回退到相邻块", () => {
    // pos 6 是文档末尾，$pos.depth 为 0、没有任何候选块，只能靠 nodeBefore 兜住
    const h = createHarness("<p>甲</p><p>乙</p>");
    h.hover(6);
    h.runMenuItem("delete");

    expect(h.editor.getHTML()).toBe("<p>甲</p>");
  });

  it("菜单挂在 overlay portal 内而不是 body 上", () => {
    const h = createHarness("<p>甲</p>");
    expect(h.menu.parentElement?.classList.contains("yaniv-editor__overlay-portal")).toBe(true);
  });

  it("删除的是命中的那个块", () => {
    const h = createHarness("<p>甲</p><p>乙</p><p>丙</p>");
    h.hover(4); // 第二段内部（段落各占 3：pos 0 / 3 / 6）
    h.runMenuItem("delete");

    expect(h.editor.getHTML()).toBe("<p>甲</p><p>丙</p>");
  });

  it("创建副本插在原块之后、光标落进副本，并保留 mark", () => {
    const h = createHarness("<p>甲</p><p>乙<strong>丙</strong></p><p>丁</p>");
    h.hover(4); // 第二段，pos 3、nodeSize 4

    h.runMenuItem("duplicate");

    expect(h.editor.getHTML()).toBe(
      "<p>甲</p><p>乙<strong>丙</strong></p><p>乙<strong>丙</strong></p><p>丁</p>",
    );
    /**
     * 副本与原块内容相同，插在原块**之前**得到的 HTML 一模一样——只断言 HTML 是恒真的。
     * 能区分两者的是光标：插在 pos 7（原块之后）时选区落进新副本，插在 pos 3 时落在 4。
     */
    expect(h.editor.state.selection.from).toBe(8);
  });

  it("再点一次手柄收起菜单", () => {
    const h = createHarness("<p>甲</p>");
    h.hover(2);

    h.handle.click();
    expect(h.menu.classList.contains("is-visible")).toBe(true);

    h.handle.click();
    expect(h.menu.classList.contains("is-visible")).toBe(false);
    expect(h.menu.childElementCount).toBe(0);
  });

  it("Enter / 空格键也能打开菜单（手柄是 role=button）", () => {
    const h = createHarness("<p>甲</p>");
    h.hover(2);

    expect(h.handle.getAttribute("role")).toBe("button");
    expect(h.handle.getAttribute("tabindex")).toBe("0");

    h.handle.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(h.menu.classList.contains("is-visible")).toBe(true);
  });

  it("Escape 关闭菜单并收起手柄", () => {
    const h = createHarness("<p>甲</p>");
    h.hover(2);
    h.handle.click();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    expect(h.menu.classList.contains("is-visible")).toBe(false);
    expect(h.handle.classList.contains("is-visible")).toBe(false);
  });

  it("点编辑器外部关闭菜单，点菜单自身不关", () => {
    const h = createHarness("<p>甲</p>");
    h.hover(2);
    h.handle.click();

    const inside = new MouseEvent("mousedown", { bubbles: true });
    Object.defineProperty(inside, "target", { value: h.menu });
    document.dispatchEvent(inside);
    expect(h.menu.classList.contains("is-visible")).toBe(true);

    const outside = new MouseEvent("mousedown", { bubbles: true });
    Object.defineProperty(outside, "target", { value: document.body });
    document.dispatchEvent(outside);
    expect(h.menu.classList.contains("is-visible")).toBe(false);
  });

  it("指针移到菜单上时不重新做块命中，菜单保持打开", () => {
    const h = createHarness("<p>甲</p><p>乙</p>");
    h.hover(2);
    h.handle.click();
    expect(h.menu.classList.contains("is-visible")).toBe(true);

    /**
     * 块菜单比触发它的块高得多（真实浏览器实测段落 26px、菜单 139px），
     * 指针从手柄移向菜单项时，按指针 Y 去探内容会命中菜单下方的块——
     * 这里用 `setPointerPos` 模拟那一刻，菜单不得被关掉。
     */
    h.setPointerPos(6);
    h.movePointerTo(h.menu.querySelector('[data-item-id="turnInto"]'));

    expect(h.menu.classList.contains("is-visible")).toBe(true);
    expect(h.itemIds()).toContain("turnInto");
  });

  it("指针移到块选择器上时不关闭插入菜单", () => {
    const picker = document.createElement("div");
    picker.className = "block-picker-menu";
    document.body.append(picker);

    let closed = 0;
    const h = createHarness("<p>甲</p><p>乙</p>", {
      onOpenInsertMenu: () => {},
      onCloseInsertMenu: () => (closed += 1),
    });
    h.hover(2);
    h.plusButton.click();
    expect(h.editor.storage.dragHandle.insertMenuOpen).toBe(true);

    // 块选择器由 BlockPickerMenu 渲染在 overlay portal 里，同样属于「自己的浮层」
    h.setPointerPos(6);
    h.movePointerTo(picker);

    expect(h.editor.storage.dragHandle.insertMenuOpen).toBe(true);
    expect(closed).toBe(0);
  });

  it("只读时不出手柄，且已开的菜单被收掉", () => {
    const h = createHarness("<p>甲</p>");
    h.hover(2);
    h.handle.click();
    expect(h.menu.classList.contains("is-visible")).toBe(true);

    h.editor.setEditable(false);

    expect(h.menu.classList.contains("is-visible")).toBe(false);
    expect(h.handle.classList.contains("is-visible")).toBe(false);

    h.hover(2);
    expect(h.handle.classList.contains("is-visible")).toBe(false);
  });
});

describe("+ 号的插入菜单通知", () => {
  it("交出目标块的位置与插入点", () => {
    const contexts: DragInsertMenuContext[] = [];
    const h = createHarness("<p>甲</p><p>乙</p>", {
      onOpenInsertMenu: (context) => contexts.push(context),
    });
    h.hover(4); // 第二段内部：pos 3，nodeSize 3

    h.plusButton.click();

    expect(contexts).toHaveLength(1);
    expect(contexts[0].targetPos).toBe(3);
    expect(contexts[0].targetNodeSize).toBe(3);
    expect(contexts[0].insertPos).toBe(6);
    expect(h.editor.storage.dragHandle.insertMenuOpen).toBe(true);
  });

  it("再点一次关闭，并通知宿主", () => {
    let closed = 0;
    const h = createHarness("<p>甲</p>", {
      onOpenInsertMenu: () => {},
      onCloseInsertMenu: () => (closed += 1),
    });
    h.hover(2);

    h.plusButton.click();
    h.plusButton.click();

    expect(closed).toBe(1);
    expect(h.editor.storage.dragHandle.insertMenuOpen).toBe(false);
  });

  it("宿主没接 onOpenInsertMenu 时不置位（否则状态再也回不去）", () => {
    const h = createHarness("<p>甲</p>");
    h.hover(2);

    h.plusButton.click();

    expect(h.editor.storage.dragHandle.insertMenuOpen).toBe(false);
  });
});

describe("拖拽生命周期与资源收回", () => {
  it("dragstart 建立 NodeSelection、写好两种剪贴板格式并置位 storage", () => {
    const h = createHarness("<p>甲<strong>乙</strong></p><p>丙</p>");
    h.hover(2);

    const data = fireDragStart(h.handle);

    expect(h.editor.state.selection.constructor.name).toBe("NodeSelection");
    expect(data["text/html"]).toBe("<p>甲<strong>乙</strong></p>");
    expect(data["text/plain"]).toBe("甲乙");
    expect(h.editor.storage.dragHandle.isDragging).toBe(true);
    expect(h.handle.classList.contains("is-dragging")).toBe(true);
    expect(h.editor.view.dragging).not.toBeNull();
    expect(countDragImages()).toBe(1);
  });

  it("dragend 收回影像并复位 storage", () => {
    const h = createHarness("<p>甲</p>");
    h.hover(2);
    fireDragStart(h.handle);

    h.handle.dispatchEvent(new Event("dragend", { bubbles: true }));

    expect(countDragImages()).toBe(0);
    expect(h.editor.storage.dragHandle.isDragging).toBe(false);
    expect(h.handle.classList.contains("is-dragging")).toBe(false);
  });

  it("拖拽途中被销毁时也要收回影像（它挂在 body，不随编辑器消失）", () => {
    const h = createHarness("<p>甲</p>");
    h.hover(2);
    fireDragStart(h.handle);
    expect(countDragImages()).toBe(1);

    h.editor.destroy();

    expect(countDragImages()).toBe(0);
  });

  it("一个实例的 dragend 不得清掉另一个实例的影像", () => {
    const a = createHarness("<p>甲</p>");
    a.hover(2);
    fireDragStart(a.handle);

    const b = createHarness("<p>乙</p>");
    b.hover(2);
    fireDragStart(b.handle);
    expect(countDragImages()).toBe(2);

    b.handle.dispatchEvent(new Event("dragend", { bubbles: true }));

    expect(countDragImages()).toBe(1);
  });

  it("销毁时摘掉全部 document 级监听与自建 DOM", () => {
    const tracker = trackDocumentListeners();
    try {
      const h = createHarness("<p>甲</p>");
      h.hover(2);
      h.handle.click();

      expect(tracker.count("mousemove")).toBe(1);
      expect(tracker.count("mousedown")).toBe(1);
      expect(tracker.count("keydown")).toBe(1);

      h.editor.destroy();

      expect(tracker.count("mousemove")).toBe(0);
      expect(tracker.count("mousedown")).toBe(0);
      expect(tracker.count("keydown")).toBe(0);

      expect(document.querySelector(".drag-handle")).toBeNull();
      expect(document.querySelector(".drag-handle-plus")).toBeNull();
      expect(document.querySelector(".drag-handle-menu")).toBeNull();
    } finally {
      tracker.restore();
    }
  });
});

describe("G1：块菜单目标 tr.mapping 实时映射与节点身份复核", () => {
  it("打开块菜单后，外部在目标块前方插入新段落时，动作精确作用于映射后的原目标块而非原整数偏移", () => {
    const h = createHarness("<p>第一段</p><p>目标段落</p><p>第三段</p>");
    // 第二段（目标段落）起始 pos = 5，nodeSize = 6
    h.hover(7);
    h.handle.click();
    expect(h.menu.classList.contains("is-visible")).toBe(true);

    // 模拟外部受控同步在文档开头 pos = 0 插入一段 <p>置顶插队</p>（nodeSize = 6）
    // 此时旧偏移 pos = 5 落在新插入段与原第一段上！原目标段落已推到 pos = 11
    h.editor.view.dispatch(
      h.editor.state.tr.insert(
        0,
        h.editor.state.schema.nodes.paragraph.create(null, h.editor.state.schema.text("置顶插队")),
      ),
    );

    // 菜单保持打开且点击删除只删掉「目标段落」
    expect(h.menu.classList.contains("is-visible")).toBe(true);
    h.menu.querySelector<HTMLElement>('[data-item-id="delete"]')!.click();

    expect(h.editor.getHTML()).toBe("<p>置顶插队</p><p>第一段</p><p>第三段</p>");
  });

  it("打开块菜单后，若目标块自身被外部篡改或整文档替换（含同位置同类型段落），立即关闭菜单并阻断误覆盖", () => {
    const h = createHarness("<p>甲</p><p>乙</p>");
    h.hover(2); // 锁定第一段 <p>甲</p>（pos = 0）
    h.handle.click();
    const staleDeleteBtn = h.menu.querySelector<HTMLElement>('[data-item-id="delete"]')!;
    expect(h.menu.classList.contains("is-visible")).toBe(true);

    // 整文档替换为同结构甚至首段同为 paragraph 的新文档
    const schema = h.editor.state.schema;
    const replacementDoc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, schema.text("全新首段")),
      schema.nodes.paragraph.create(null, schema.text("全新次段")),
    ]);
    h.editor.view.dispatch(
      h.editor.state.tr.replaceWith(0, h.editor.state.doc.content.size, replacementDoc.content),
    );

    // 菜单已自动关闭；即便外部持有旧按钮引用强行 click，身份复核也会拦截，绝不误删「全新首段」
    expect(h.menu.classList.contains("is-visible")).toBe(false);
    staleDeleteBtn.click();
    expect(h.editor.getHTML()).toBe("<p>全新首段</p><p>全新次段</p>");
  });

  it("+ 号插入菜单通过 resolveInsertPos 动态跟随前方插入，整文档替换后自动失效关闭", () => {
    const contexts: DragInsertMenuContext[] = [];
    let closedCount = 0;
    const h = createHarness("<p>甲</p><p>乙</p>", {
      onOpenInsertMenu: (ctx) => contexts.push(ctx),
      onCloseInsertMenu: () => {
        closedCount += 1;
      },
    });
    h.hover(2); // 第一段 <p>甲</p>：pos 0, nodeSize 3, 初始 insertPos 3
    h.plusButton.click();
    expect(contexts).toHaveLength(1);
    expect(contexts[0].resolveInsertPos?.()).toBe(3);

    // 在开头插入一段 <p>前置</p>（nodeSize 4），原第一段移动到 pos 4，insertPos 应实时变为 7
    const schema = h.editor.state.schema;
    h.editor.view.dispatch(
      h.editor.state.tr.insert(0, schema.nodes.paragraph.create(null, schema.text("前置"))),
    );
    expect(contexts[0].resolveInsertPos?.()).toBe(7);

    // 整文档替换后目标块失效：自动通知关闭插入菜单且 resolveInsertPos 返回 null
    const nextDoc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, schema.text("新文档")),
    ]);
    h.editor.view.dispatch(
      h.editor.state.tr.replaceWith(0, h.editor.state.doc.content.size, nextDoc.content),
    );
    expect(closedCount).toBe(1);
    expect(h.editor.storage.dragHandle.insertMenuOpen).toBe(false);
    expect(contexts[0].resolveInsertPos?.()).toBeNull();
  });

  it("retainInsertBookmark 让异步媒体上传书签在 UI 菜单关闭与外部点击后继续跟踪 tr.mapping，且 notifyInsertMenuClosed 立即复位 aria-expanded", () => {
    const contexts: DragInsertMenuContext[] = [];
    const h = createHarness("<p>首段</p><p>目标锚点段</p>", {
      onOpenInsertMenu: (ctx) => contexts.push(ctx),
    });

    const secondPos = h.editor.state.doc.firstChild!.nodeSize;
    h.hover(secondPos + 1);
    h.plusButton.click();

    expect(h.plusButton.getAttribute("aria-expanded")).toBe("true");
    const ctx = contexts[0];
    const release = ctx.retainInsertBookmark!();

    // 模拟 BlockPickerMenu 选择「视频/图片」后先关闭 UI 菜单，且用户在等待上传期间点击了外部文档并插入前置段落
    h.editor.storage.dragHandle.insertMenuOpen = false;
    ctx.notifyInsertMenuClosed!();
    expect(h.plusButton.getAttribute("aria-expanded")).toBe("false");
    document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

    const { schema } = h.editor.state;
    const prefixNode = schema.nodes.paragraph.create(null, schema.text("上传期间新插段落"));
    h.editor.view.dispatch(h.editor.state.tr.insert(0, prefixNode));

    // 异步上传完成后仍能解析到经 tr.mapping 推进的最新插入位置
    expect(ctx.resolveInsertPos!()).toBe(ctx.insertPos + prefixNode.nodeSize);

    // 释放异步租约后，书签彻底注销
    release();
    expect(ctx.resolveInsertPos!()).toBeNull();
  });

  it("不变量 #38：动态 registerPlugin 重建 ProseMirror Plugin View 时，已打开的 + 插入菜单书签与失效关闭契约不丢失", () => {
    const contexts: DragInsertMenuContext[] = [];
    let closedCount = 0;
    const h = createHarness("<p>第一段</p><p>第二段</p>", {
      onOpenInsertMenu: (ctx) => contexts.push(ctx),
      onCloseInsertMenu: () => {
        closedCount += 1;
      },
    });

    h.hover(2);
    h.plusButton.click();
    expect(contexts).toHaveLength(1);
    const originalInsertPos = contexts[0].insertPos;

    // 动态注册一个新插件（模拟 BubbleMenu 挂载引发 destroyPluginViews -> 重新创建所有 Plugin View）
    const dynamicKey = new PluginKey("dynamicProbe");
    h.editor.registerPlugin(new Plugin({ key: dynamicKey }));

    const rebuiltPlus = h.editor.view.dom.parentElement!.querySelector(".drag-handle-plus")!;
    expect(rebuiltPlus.getAttribute("aria-expanded")).toBe("true");
    // 书签跨 View 存活，插入位置依然有效
    expect(contexts[0].resolveInsertPos!()).toBe(originalInsertPos);

    // View 重建后发生整文档替换，仍必须自动触发 onCloseInsertMenu 并复位新 plusButton 的 aria-expanded
    const { schema } = h.editor.state;
    const replaced = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, schema.text("全新文档")),
    ]);
    h.editor.view.dispatch(
      h.editor.state.tr.replaceWith(0, h.editor.state.doc.content.size, replaced.content),
    );
    expect(closedCount).toBe(1);
    expect(rebuiltPlus.getAttribute("aria-expanded")).toBe("false");
    expect(contexts[0].resolveInsertPos!()).toBeNull();

    h.editor.unregisterPlugin(dynamicKey);
  });
});

describe("G3：隐藏态退出 Tab 序与完整 WAI-ARIA Menu 键盘状态机", () => {
  it("隐藏态下 handle 与 plusButton 均为 tabindex=-1 且 aria-hidden=true，显示态恢复可聚焦", () => {
    const h = createHarness("<p>甲</p>");

    // 初始隐藏态：绝不进入 Tab 顺序
    expect(h.handle.getAttribute("tabindex")).toBe("-1");
    expect(h.handle.getAttribute("aria-hidden")).toBe("true");
    expect(h.plusButton.tabIndex).toBe(-1);
    expect(h.plusButton.getAttribute("aria-hidden")).toBe("true");

    // Hover 显示后：可聚焦且移除 aria-hidden
    h.hover(2);
    expect(h.handle.getAttribute("tabindex")).toBe("0");
    expect(h.handle.hasAttribute("aria-hidden")).toBe(false);
    expect(h.plusButton.tabIndex).toBe(0);
    expect(h.plusButton.hasAttribute("aria-hidden")).toBe(false);
  });

  it("支持 Enter 打开菜单 → ArrowDown/Up 漫游 → ArrowRight 进子菜单 → ArrowLeft 退回父项 → Escape 回焦手柄", () => {
    const h = createHarness("<p>键盘转换<strong>保留加粗</strong></p><p>尾段保持段落</p>");
    h.hover(2);
    h.handle.focus();

    // 1. 在手柄上按 Enter 打开菜单并自动聚焦第 0 项 duplicate
    h.handle.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(h.menu.classList.contains("is-visible")).toBe(true);
    expect(h.handle.getAttribute("aria-expanded")).toBe("true");
    expect((document.activeElement as HTMLElement)?.dataset.itemId).toBe("duplicate");

    // 2. ArrowDown 两次走到 turnInto
    h.menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect((document.activeElement as HTMLElement)?.dataset.itemId).toBe("delete");
    h.menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    const turnIntoBtn = document.activeElement as HTMLElement;
    expect(turnIntoBtn?.dataset.itemId).toBe("turnInto");
    expect(turnIntoBtn?.getAttribute("aria-expanded")).toBe("false");

    // 3. ArrowRight 展开二级子菜单并聚焦首项 paragraph，且一级与二级 [role="menu"] 互不嵌套（闭环 High-6）
    h.menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(turnIntoBtn.getAttribute("aria-expanded")).toBe("true");
    expect((document.activeElement as HTMLElement)?.dataset.itemId).toBe("paragraph");
    const menusInShell = h.menu.querySelectorAll('[role="menu"]');
    expect(menusInShell.length).toBe(2);
    for (const menuNode of menusInShell) {
      expect(menuNode.querySelector('[role="menu"]')).toBeNull();
    }

    // 4. 子菜单内 ArrowDown 移到 heading1，再按 ArrowLeft 收起子菜单并把焦点归还 turnInto（一级菜单仍开着）
    const submenu = h.menu.querySelector<HTMLElement>(".drag-handle-menu__submenu")!;
    submenu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect((document.activeElement as HTMLElement)?.dataset.itemId).toBe("heading1");

    submenu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(turnIntoBtn.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(turnIntoBtn);
    expect(h.menu.classList.contains("is-visible")).toBe(true);

    // 5. 一级菜单按 Escape 关闭菜单并将焦点归还 handle
    h.menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(h.menu.classList.contains("is-visible")).toBe(false);
    expect(h.handle.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(h.handle);

    // 6. 再次键盘打开并通过子菜单激活 heading2 完成真实块转换
    h.handle.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    h.menu.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect((document.activeElement as HTMLElement)?.dataset.itemId).toBe("turnInto");
    h.menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    const nextSubmenu = h.menu.querySelector<HTMLElement>(".drag-handle-menu__submenu")!;
    nextSubmenu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    nextSubmenu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    const h2Btn = document.activeElement as HTMLButtonElement;
    expect(h2Btn.dataset.itemId).toBe("heading2");
    h2Btn.click();

    expect(h.editor.getHTML()).toBe(
      "<h2>键盘转换<strong>保留加粗</strong></h2><p>尾段保持段落</p>",
    );
    expect(h.menu.classList.contains("is-visible")).toBe(false);
  });
});
