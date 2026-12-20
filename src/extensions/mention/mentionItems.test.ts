import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { afterEach, describe, expect, it } from "vitest";

import { insertBlockMentionAt } from "@/components/tools/block-menu/blockMenuActions";
import {
  Mention,
  mentionPluginKey,
  resolveMentionItems,
  type MentionItem,
} from "@/extensions/mention";

let editor: Editor | null = null;

function mount(options?: Parameters<typeof Mention.configure>[0], content = "<p></p>"): Editor {
  const element = document.createElement("div");
  document.body.appendChild(element);
  editor = new Editor({
    element,
    extensions: [StarterKit, options ? Mention.configure(options) : Mention],
    content,
  });
  return editor;
}

const HOST_ITEMS: MentionItem[] = [
  { id: "u-1", label: "Ada Lovelace", href: "/people/ada", type: "user" },
  { id: "p-1", label: "Release plan", href: "/pages/release", type: "page" },
];

afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
});

describe("resolveMentionItems（闭环 H9：彻底移除硬编码假数据回退）", () => {
  it("未注入时返回空数组 []，绝不回退任何硬编码中文假人数据", () => {
    const items = resolveMentionItems(mount());
    expect(items).toEqual([]);
  });

  it("宿主注入后返回宿主数据", () => {
    const items = resolveMentionItems(mount({ getSuggestionItems: () => HOST_ITEMS }));
    expect(items).toEqual(HOST_ITEMS);
  });

  it("每次调用现取 —— 宿主换数据后无需重建 session", () => {
    let current = HOST_ITEMS;
    const e = mount({ getSuggestionItems: () => current });
    expect(resolveMentionItems(e)[0].label).toBe("Ada Lovelace");

    current = [{ id: "u-2", label: "Grace Hopper", type: "user" }];
    expect(resolveMentionItems(e)[0].label).toBe("Grace Hopper");
  });

  it("宿主显式返回空数组 [] 时原样返回 []，展示无匹配结果而非假数据", () => {
    const items = resolveMentionItems(mount({ getSuggestionItems: () => [] }));
    expect(items).toEqual([]);
  });

  it("editor 为空或已销毁时安全返回 [] 不抛错", () => {
    const e = mount({ getSuggestionItems: () => HOST_ITEMS });
    e.destroy();
    expect(resolveMentionItems(e)).toEqual([]);
    expect(resolveMentionItems(null)).toEqual([]);
  });
});

describe("Mention 实例级键盘所有权与多实例隔离（闭环 H9）", () => {
  it("同页双编辑器实例：键盘 ArrowDown / Enter 严格只作用于当前激活实例，零跨实例串台，且过滤 IME composing", () => {
    const elA = document.createElement("div");
    const elB = document.createElement("div");
    document.body.append(elA, elB);

    const editorA = new Editor({
      element: elA,
      extensions: [StarterKit, Mention.configure({ getSuggestionItems: () => HOST_ITEMS })],
      content: "<p></p>",
    });
    const editorB = new Editor({
      element: elB,
      extensions: [
        StarterKit,
        Mention.configure({
          getSuggestionItems: () => [{ id: "u-b", label: "Bob", type: "user" }],
        }),
      ],
      content: "<p></p>",
    });

    try {
      // 两个实例同时处于 `@` 激活态
      editorA.chain().focus().insertContent("@").run();
      editorB.chain().focus().insertContent("@").run();
      expect(mentionPluginKey.getState(editorA.state)?.active).toBe(true);
      expect(mentionPluginKey.getState(editorB.state)?.active).toBe(true);

      // 1. IME composing 期间的 Enter 绝不误触发 Mention 插入（真实浏览器中 view.composing 为 true）
      const imeEnter = new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(imeEnter, "isComposing", { value: true });
      const mentionPluginA = editorA.state.plugins.find((p) => p.spec.key === mentionPluginKey)!;
      expect(mentionPluginA.props.handleKeyDown?.call(mentionPluginA, editorA.view, imeEnter)).toBe(
        false,
      );
      expect(JSON.stringify(editorA.getJSON())).not.toContain("Ada Lovelace");
      expect(mentionPluginKey.getState(editorA.state)?.active).toBe(true);

      // 2. 在实例 A 上按 ArrowDown -> Enter，应只选中实例 A 的第 2 项（Release plan），实例 B 纹丝不动
      editorA.view.dom.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
      expect(mentionPluginKey.getState(editorA.state)?.selectedIndex).toBe(1);
      expect(mentionPluginKey.getState(editorB.state)?.selectedIndex).toBe(0);

      editorA.view.dom.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      expect(JSON.stringify(editorA.getJSON())).toContain("Release plan");
      expect(mentionPluginKey.getState(editorA.state)?.active).toBe(false);
      // 实例 B 保持激活且未被实例 A 抢键污染
      expect(mentionPluginKey.getState(editorB.state)?.active).toBe(true);
      expect(JSON.stringify(editorB.getJSON())).not.toContain("Bob");

      // 3. 在实例 B 按 Escape 统一在状态机内 deactivate，且紧接的空事务不会死灰复燃
      editorB.view.dom.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      expect(mentionPluginKey.getState(editorB.state)?.active).toBe(false);
      editorB.view.dispatch(editorB.state.tr);
      expect(mentionPluginKey.getState(editorB.state)?.active).toBe(false);
    } finally {
      editorA.destroy();
      editorB.destroy();
    }
  });

  it("High-5 回归：紧邻非空白字符的超长邮箱跨任意窗口边界绝不伪装行首误弹 @ 菜单；焦点移入自身候选菜单时不提前清空 range", () => {
    const root = document.createElement("div");
    root.className = "yaniv-editor";
    const ownMenu = document.createElement("div");
    ownMenu.setAttribute("data-yaniv-mention-menu", "true");
    const menuBtn = document.createElement("button");
    ownMenu.appendChild(menuBtn);
    const hostEl = document.createElement("div");
    root.append(ownMenu, hostEl);
    document.body.appendChild(root);

    const e = new Editor({
      element: hostEl,
      extensions: [StarterKit, Mention.configure({ getSuggestionItems: () => HOST_ITEMS })],
      content: "<p></p>",
    });

    try {
      // 1) 逐段输入超长邮箱：覆盖 `@` 后 39 字符（旧 40 窗口边界）与 63 字符（64 窗口边界）
      e.chain().focus().insertContent("contact@").run();
      expect(mentionPluginKey.getState(e.state)?.active).toBe(false);

      e.chain().focus().insertContent("a".repeat(39)).run();
      expect(mentionPluginKey.getState(e.state)?.active).toBe(false);

      e.chain().focus().insertContent("b".repeat(24)).run(); // 共 63 个字符
      expect(mentionPluginKey.getState(e.state)?.active).toBe(false);

      // 2) 空白后正常输入 `@Ada` 激活提及，当 blur 的 relatedTarget 指向自身候选按钮时保持 active 与替换 range
      e.chain().focus().insertContent(" @Ada").run();
      expect(mentionPluginKey.getState(e.state)?.active).toBe(true);
      const activeRange = mentionPluginKey.getState(e.state)?.range;
      expect(activeRange).not.toBeNull();

      const mentionPlugin = e.state.plugins.find((p) => p.spec.key === mentionPluginKey)!;
      const blurToOwnMenu = new FocusEvent("blur", { relatedTarget: menuBtn });
      mentionPlugin.props.handleDOMEvents?.blur?.call(mentionPlugin, e.view, blurToOwnMenu);

      // 仍保持激活且 range 未丢，随后执行 insertMention 精确替换 `@Ada` 而非残留 `@Ada<span...>@Ada Lovelace`
      expect(mentionPluginKey.getState(e.state)?.active).toBe(true);
      e.chain().focus().insertMention(HOST_ITEMS[0]).run();
      expect(e.getText()).not.toContain("@Ada");
      expect(e.getHTML()).toContain("@Ada Lovelace");
    } finally {
      e.destroy();
    }
  });
});

describe("块菜单的「页面链接」", () => {
  it("注入了宿主候选项时插入第一条，未注入候选项时插入 @ 触发搜索而不塞假数据", () => {
    const withHost = mount({ getSuggestionItems: () => HOST_ITEMS });
    insertBlockMentionAt(withHost, 0);
    expect(JSON.stringify(withHost.getJSON())).toContain("Ada Lovelace");
    withHost.destroy();

    const withoutHost = mount();
    insertBlockMentionAt(withoutHost, 0);
    const json = JSON.stringify(withoutHost.getJSON());
    expect(json).not.toContain("page-docs");
    expect(withoutHost.getText()).toContain("@");
  });
});
