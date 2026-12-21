import { Editor } from "@tiptap/core";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";
import { redo, undo } from "@tiptap/pm/history";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import YanivEditor from "@/core/YanivEditor.vue";
import YanivInlineEditor from "@/core/YanivInlineEditor.vue";
import { Callout } from "@/extensions/callout";
import { createLinkExtension } from "@/extensions/linkExtension";
import { MathExtension } from "@/extensions/math";
import { Mention } from "@/extensions/mention";
import { ResizableImage } from "@/extensions/resizableImage";
import {
  TableCellWithBackground,
  TableHeaderWithBackground,
} from "@/extensions/table/TableCellWithBackground";
import {
  installBrowserStubs,
  installLayoutStubs,
  mountEditor,
  unmountAll,
} from "@/testing/mountEditor";

import {
  classifyClipboardForMarkdown,
  classifyClipboardHtml,
  MarkdownPaste,
  type MarkdownPasteConfig,
} from "@yanivjs/yaniv-editor/markdown";

/** 真实剪贴板 MIME 回归测试样本集（闭环 B6 & 3.3 节） */
const MIME_FIXTURES = {
  vscodeHighlightedMarkdown: {
    plainText: [
      "# v0.5.0 Release Notes",
      "",
      "- [x] Isomorphic Markdown AST compiler",
      "- [ ] Multi-source clipboard routing",
      "",
      "```ts",
      "export const ready = true;",
      "```",
    ].join("\n"),
    html: `<meta charset='utf-8'><div style="color: #d4d4d4;background-color: #1e1e1e;font-family: Menlo, Monaco, 'Courier New', monospace;font-size: 12px;line-height: 18px;white-space: pre;"><div><span style="color: #569cd6;font-weight: bold;"># v0.5.0 Release Notes</span></div><br><div><span style="color: #6796e6;">- [x]</span><span style="color: #d4d4d4;"> Isomorphic Markdown AST compiler</span></div><div><span style="color: #6796e6;">- [ ]</span><span style="color: #d4d4d4;"> Multi-source clipboard routing</span></div></div>`,
  },
  aiCopyMarkdownButton: {
    plainText: [
      "## 方案对比",
      "",
      "> [!TIP]",
      "> 推荐使用无 DOM 同构双向 AST 管线。",
      "",
      "| 方案 | SSR 安全 |",
      "| :--- | :---: |",
      "| MDAST | 支持 |",
    ].join("\n"),
    html: "",
  },
  browserSelectedRenderedRichHtml: {
    plainText: "## 方案对比\n\n- 第一项重点\n- 第二项重点",
    html: `<meta charset='utf-8'><h2>方案对比</h2><ul><li><strong>第一项重点</strong></li><li><em>第二项重点</em></li></ul>`,
  },
  prosemirrorInternalSlice: {
    plainText: "# 内部标题\n\n- 列表项",
    html: `<div data-pm-slice="0 0 []"><h1>内部标题</h1><ul><li><p>列表项</p></li></ul></div>`,
  },
  wordDesktopOfficeHtml: {
    plainText: "# 财务季度报告\n\n1. 营收增长\n2. 成本优化",
    html: `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><body><p class="MsoNormal">财务季度报告</p></body></html>`,
  },
};

function createClipboardEventStub(data: {
  plainText?: string;
  html?: string;
  files?: File[];
}): ClipboardEvent {
  const files = data.files ?? [];
  const clipboardData = {
    getData: (type: string) => {
      if (type === "text/plain") return data.plainText ?? "";
      if (type === "text/html") return data.html ?? "";
      return "";
    },
    files,
    items: files.map((f) => ({ kind: "file", type: f.type, getAsFile: () => f })),
  };
  const ev = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(ev, "clipboardData", { value: clipboardData });
  return ev;
}

describe("多源剪贴板优先级路由与编辑器原子命令", () => {
  let editor: Editor | null = null;

  beforeAll(() => {
    installBrowserStubs();
    installLayoutStubs();
  });

  afterEach(() => {
    editor?.destroy();
    editor = null;
    unmountAll();
    vi.restoreAllMocks();
  });

  function createTestEditor(
    options: {
      content?: string;
      getConfig?: () => boolean | MarkdownPasteConfig | undefined;
    } = {},
  ): Editor {
    editor = new Editor({
      extensions: [
        StarterKit.configure({ link: false }),
        createLinkExtension(),
        TaskList,
        TaskItem.configure({ nested: true }),
        Table,
        TableRow,
        TableHeaderWithBackground,
        TableCellWithBackground,
        Callout,
        MathExtension,
        Mention,
        ResizableImage.configure({ inline: true }),
        MarkdownPaste.configure({
          getConfig: options.getConfig,
        }),
      ],
      content: options.content ?? "<p>已有前缀</p>",
    });
    return editor;
  }

  describe("1. MIME 分类器优先级矩阵（纯函数）", () => {
    it("准确区分 VS Code 语法高亮纯文本包装壳 vs 网页真实渲染语义富文本 HTML", () => {
      expect(classifyClipboardHtml(MIME_FIXTURES.vscodeHighlightedMarkdown.html)).toBe(
        "code-editor-wrapper",
      );
      expect(classifyClipboardHtml(MIME_FIXTURES.browserSelectedRenderedRichHtml.html)).toBe(
        "semantic-rich-html",
      );
      expect(classifyClipboardHtml(MIME_FIXTURES.prosemirrorInternalSlice.html)).toBe(
        "prosemirror-slice",
      );
      expect(classifyClipboardHtml(MIME_FIXTURES.wordDesktopOfficeHtml.html)).toBe("office-html");

      const vscodeRoute = classifyClipboardForMarkdown(MIME_FIXTURES.vscodeHighlightedMarkdown);
      expect(vscodeRoute).toMatchObject({
        shouldParseAsMarkdown: true,
        reason: "matched-markdown",
        htmlKind: "code-editor-wrapper",
      });

      const aiBtnRoute = classifyClipboardForMarkdown(MIME_FIXTURES.aiCopyMarkdownButton);
      expect(aiBtnRoute).toMatchObject({
        shouldParseAsMarkdown: true,
        reason: "matched-markdown",
        htmlKind: "empty",
      });

      // 网页框选真实富文本必须保留原生 HTML 粘贴，严禁拿 text/plain 当 Markdown 覆盖
      const richHtmlRoute = classifyClipboardForMarkdown(
        MIME_FIXTURES.browserSelectedRenderedRichHtml,
      );
      expect(richHtmlRoute).toMatchObject({
        shouldParseAsMarkdown: false,
        reason: "semantic-rich-html-preserved",
      });
    });

    it("严格礼让 data-pm-slice、Office HTML、媒体文件、代码上下文与 Cmd/Ctrl+Shift+V，且不误伤日常短句/JSON/HTML 源码", () => {
      expect(classifyClipboardForMarkdown(MIME_FIXTURES.prosemirrorInternalSlice).reason).toBe(
        "prosemirror-internal-slice",
      );
      expect(classifyClipboardForMarkdown(MIME_FIXTURES.wordDesktopOfficeHtml).reason).toBe(
        "office-clipboard",
      );
      expect(
        classifyClipboardForMarkdown({
          ...MIME_FIXTURES.aiCopyMarkdownButton,
          hasFiles: true,
        }).reason,
      ).toBe("has-media-files");
      expect(
        classifyClipboardForMarkdown({
          ...MIME_FIXTURES.aiCopyMarkdownButton,
          inCodeContext: true,
        }).reason,
      ).toBe("in-code-context");
      expect(
        classifyClipboardForMarkdown({
          ...MIME_FIXTURES.aiCopyMarkdownButton,
          isPlainTextShortcut: true,
        }).reason,
      ).toBe("plain-text-shortcut");
      expect(
        classifyClipboardForMarkdown({
          ...MIME_FIXTURES.aiCopyMarkdownButton,
          autoDetect: false,
        }).reason,
      ).toBe("auto-detect-disabled");

      // 普通散文、JSON 对象、HTML 源码不误判为 Markdown
      for (const plain of [
        "今天下午三点开评审会，请准时参加。",
        '{"name": "@yanivjs/yaniv-editor", "version": "0.5.0"}',
        '<div class="card"><h1>Raw HTML</h1></div>',
      ]) {
        const res = classifyClipboardForMarkdown({ plainText: plain });
        expect(res.shouldParseAsMarkdown).toBe(false);
        expect(res.reason).toBe("low-markdown-confidence");
      }
    });
  });

  describe("2. Editor 粘贴集成、代码区豁免、纯文本快捷键与单步原子 Undo/Redo", () => {
    it("粘贴 VS Code 包装壳 Markdown 自动转为富文本节点，且单次 Undo 精确撤回整次粘贴而不吞噬前置打字历史", () => {
      const ed = createTestEditor({ content: "<p>初始段落</p>" });

      // 模拟用户先正常打字
      ed.commands.focus("end");
      ed.commands.insertContent(" 补充文字");
      const snapshotBeforePaste = ed.getJSON();

      // 触发粘贴 VS Code 语法高亮包装壳 Markdown
      const pasteEvent = createClipboardEventStub(MIME_FIXTURES.vscodeHighlightedMarkdown);
      let handled = false;
      ed.view.someProp("handlePaste", (fn) => {
        if (fn(ed.view, pasteEvent, null as never)) {
          handled = true;
          return true;
        }
        return false;
      });

      expect(handled).toBe(true);
      const afterPasteTypes = (ed.getJSON().content ?? []).map((n) => n.type);
      expect(afterPasteTypes).toContain("heading");
      expect(afterPasteTypes).toContain("taskList");
      expect(afterPasteTypes).toContain("codeBlock");

      // 单次 Undo 必须 100% 回到粘贴前那一刻（保留「 补充文字」）
      expect(undo(ed.state, ed.view.dispatch)).toBe(true);
      expect(ed.getJSON()).toEqual(snapshotBeforePaste);

      // 单次 Redo 完整恢复粘贴后的富文本结构
      expect(redo(ed.state, ed.view.dispatch)).toBe(true);
      expect((ed.getJSON().content ?? []).map((n) => n.type)).toEqual(afterPasteTypes);
    });

    it("光标处于 codeBlock 或激活行内 code Mark 时粘贴 Markdown 保持纯文本不转换", () => {
      const ed = createTestEditor({ content: "<pre><code>const a = 1;</code></pre>" });
      ed.commands.setTextSelection(3);

      const pasteEvent = createClipboardEventStub(MIME_FIXTURES.aiCopyMarkdownButton);
      let handled = false;
      ed.view.someProp("handlePaste", (fn) => {
        if (fn(ed.view, pasteEvent, null as never)) {
          handled = true;
          return true;
        }
        return false;
      });
      expect(handled).toBe(false);

      // 行内 code Mark 同样豁免自动 Markdown 转换
      const edInline = createTestEditor({ content: "<p>前缀 <code>inline</code> 后缀</p>" });
      edInline.commands.setTextSelection(6);
      let inlineHandled = false;
      edInline.view.someProp("handlePaste", (fn) => {
        if (fn(edInline.view, pasteEvent, null as never)) {
          inlineHandled = true;
          return true;
        }
        return false;
      });
      expect(inlineHandled).toBe(false);
    });

    it("按下 Cmd/Ctrl + Shift + V 紧随的 paste 事件 100% 保持纯文本不转换", () => {
      const ed = createTestEditor({ content: "<p></p>" });
      ed.commands.focus("end");

      const keyEvent = new KeyboardEvent("keydown", {
        key: "V",
        metaKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      ed.view.someProp("handleKeyDown", (fn) => fn(ed.view, keyEvent));

      const pasteEvent = createClipboardEventStub(MIME_FIXTURES.aiCopyMarkdownButton);
      let handled = false;
      ed.view.someProp("handlePaste", (fn) => {
        if (fn(ed.view, pasteEvent, null as never)) {
          handled = true;
          return true;
        }
        return false;
      });
      expect(handled).toBe(false);
    });

    it("动态关闭 autoDetect 后自动粘贴不触发，但显式 pasteAsMarkdown / insertMarkdown 命令正常转换；preview 只读态硬拦截", async () => {
      let config: boolean | MarkdownPasteConfig = false;
      const ed = createTestEditor({
        content: "<p></p>",
        getConfig: () => config,
      });

      const pasteEvent = createClipboardEventStub(MIME_FIXTURES.aiCopyMarkdownButton);
      let autoHandled = false;
      ed.view.someProp("handlePaste", (fn) => {
        if (fn(ed.view, pasteEvent, null as never)) {
          autoHandled = true;
          return true;
        }
        return false;
      });
      expect(autoHandled).toBe(false);

      // 显式命令即使在 autoDetect=false 时也正常工作
      config = {
        autoDetect: false,
        mentionResolver: (h) => (h === "bob" ? { id: "u_bob", label: "Bob" } : null),
      };
      expect(ed.commands.pasteAsMarkdown("### 显式插入 @bob")).toBe(true);
      const jsonStr = JSON.stringify(ed.getJSON());
      expect(jsonStr).toContain('"type":"heading"');
      expect(jsonStr).toContain('"id":"u_bob"');

      // 切到 preview 只读态后，显式命令与自动粘贴一律拦截返回 false
      const readonlySnapshot = ed.getJSON();
      ed.setEditable(false);
      expect(ed.commands.insertMarkdown("# 只读越权写入")).toBe(false);
      expect(ed.commands.pasteAsMarkdown("# 只读越权粘贴")).toBe(false);
      expect(ed.getJSON()).toEqual(readonlySnapshot);
    });

    it("YanivEditor 与 YanivInlineEditor 未传 markdownPaste prop 时不被 Vue Boolean Casting 误铸为 false", async () => {
      // 1) YanivEditor：完整还原 H2 与无序列表
      const fullWrapper = await mountEditor(YanivEditor, { mode: "edit" });
      const fullEd = (
        fullWrapper.vm as unknown as { getEditor: () => import("@tiptap/vue-3").Editor | null }
      ).getEditor()!;
      const fullPaste = createClipboardEventStub({
        plainText: "## 默认开启自动识别\n\n- 列表一\n- 列表二",
        html: "<div><span>## 默认开启自动识别</span></div>",
      });
      let fullHandled = false;
      fullEd.view.someProp("handlePaste", (fn) => {
        if (fn(fullEd.view, fullPaste, null as never)) {
          fullHandled = true;
          return true;
        }
        return false;
      });
      expect(fullHandled).toBe(true);
      expect(fullEd.getHTML()).toContain("<h2>默认开启自动识别</h2>");
      expect(fullEd.getHTML()).toContain("<ul>");

      // 2) YanivInlineEditor（默认轻量 Schema 无 heading/list 节点）：同样触发自动识别并按裁剪 Schema 优雅降级为段落
      const inlineWrapper = await mountEditor(YanivInlineEditor, { mode: "edit" });
      const inlineEd = (
        inlineWrapper.vm as unknown as { getEditor: () => import("@tiptap/vue-3").Editor | null }
      ).getEditor()!;
      const inlinePaste = createClipboardEventStub({
        plainText: "## 默认开启自动识别\n\n- 列表一\n- 列表二",
        html: "<div><span>## 默认开启自动识别</span></div>",
      });
      let inlineHandled = false;
      inlineEd.view.someProp("handlePaste", (fn) => {
        if (fn(inlineEd.view, inlinePaste, null as never)) {
          inlineHandled = true;
          return true;
        }
        return false;
      });
      expect(inlineHandled).toBe(true);
      expect(inlineEd.getHTML()).toContain("<p>默认开启自动识别</p>");
      expect(inlineEd.getHTML()).toContain("• 列表一");
    });
  });
});
