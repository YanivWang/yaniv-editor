import { Editor } from "@tiptap/core";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";
import { redo, undo } from "@tiptap/pm/history";
import { Slice } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import YanivEditor from "@/core/YanivEditor.vue";
import YanivInlineEditor from "@/core/YanivInlineEditor.vue";
import { Callout } from "@/extensions/callout";
import { createLinkExtension } from "@/extensions/linkExtension";
import { MathExtension } from "@/extensions/math";
import { MaxLengthGuard } from "@/extensions/maxLengthGuard";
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
  computeMarkdownConfidenceScore,
  insertMarkdown,
  MarkdownPaste,
  pasteClipboardAsMarkdown,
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

  describe("3. 批次 2 红队审计全量回归防线（Blocker-2 / High 3-4 / Medium 1）", () => {
    it("[Blocker-2] 块间边界 insertAt 严禁钻入下方表格，且后置 closeHistory 封口隔离后续打字", () => {
      const ed = createTestEditor({
        content: "<p>甲</p><table><tbody><tr><th><p>表头</p></th></tr></tbody></table><p>尾段</p>",
      });
      const initialJson = ed.getJSON();
      // <p>甲</p> 占 [0, 3]，位置 3 正是 <p> 与 <table> 之间的块边界
      expect(ed.state.doc.resolve(3).parent.inlineContent).toBe(false);

      expect(insertMarkdown(ed, "## 边界插入标题\n\n边界段落", { insertAt: 3 })).toBe(true);
      expect(ed.state.doc.child(0).type.name).toBe("paragraph");
      expect(ed.state.doc.child(1).type.name).toBe("heading");
      expect(ed.state.doc.child(2).type.name).toBe("paragraph");
      expect(ed.state.doc.child(3).type.name).toBe("table");
      expect(ed.state.doc.child(3).textContent).toBe("表头");
      expect(ed.state.doc.child(4).type.name).toBe("paragraph");

      const jsonAfterInsert = ed.getJSON();
      // 紧接着在插入落点继续打字，验证后置 closeHistory 封口使两者分属不同 Undo 组
      ed.view.dispatch(ed.state.tr.insertText("后续输入"));
      expect(ed.getText()).toContain("边界段落后续输入");

      expect(undo(ed.state, ed.view.dispatch)).toBe(true);
      expect(ed.getJSON()).toEqual(jsonAfterInsert);

      expect(undo(ed.state, ed.view.dispatch)).toBe(true);
      expect(ed.getJSON()).toEqual(initialJson);
    });

    it("[High-3] 异步 pasteClipboardAsMarkdown：失败不删 deleteRange 且可见反馈、成功单步撤销、SelectionBookmark 随编辑映射、MaxLengthGuard 拦截返回 false", async () => {
      const root = document.createElement("div");
      root.className = "yaniv-editor";
      const portal = document.createElement("div");
      portal.className = "yaniv-editor__overlay-portal";
      const host = document.createElement("div");
      root.append(portal, host);
      document.body.append(root);

      const ed = new Editor({
        element: host,
        extensions: [
          StarterKit.configure({ link: false }),
          createLinkExtension(),
          MaxLengthGuard.configure({ getMaxLength: () => 25 }),
          MarkdownPaste,
        ],
        content: "<p>前缀 /md</p>",
      });
      editor = ed;

      // 1) 剪贴板权限拒绝：绝不误删 /md 且在实例 overlayPortal 展示可见提示
      const readTextMock = vi.fn().mockRejectedValueOnce(new Error("denied"));
      Object.defineProperty(navigator, "clipboard", {
        value: { readText: readTextMock },
        configurable: true,
      });

      const failed = await pasteClipboardAsMarkdown(ed, undefined, {
        deleteRange: { from: 4, to: 7 },
        getLocaleText: (k) => `LOC:${k}`,
      });
      expect(failed).toBe(false);
      expect(ed.getText()).toBe("前缀 /md");
      expect(portal.textContent).toContain("LOC:editor.pasteAsMarkdown");
      expect(portal.textContent).toContain("LOC:messages.clipboardReadFailed");

      // 2) 读取成功：同一笔 closeHistory 事务内先删 /md 再插 Markdown，1 次 Undo 完整恢复 `/md`
      readTextMock.mockResolvedValueOnce("**加粗**");
      const ok = await pasteClipboardAsMarkdown(ed, undefined, {
        deleteRange: { from: 4, to: 7 },
        getLocaleText: (k) => `LOC:${k}`,
      });
      expect(ok).toBe(true);
      expect(ed.getHTML()).toContain("<strong>加粗</strong>");
      expect(ed.getText()).not.toContain("/md");

      expect(undo(ed.state, ed.view.dispatch)).toBe(true);
      expect(ed.getText()).toBe("前缀 /md");

      // 3) MaxLengthGuard 拒写时 insertMarkdown 返回真实 false，而 handlePaste 消费事件返回 true 防止原生二次粘贴
      const tooLongMd =
        "## 超过二十五个字符上限的超级长标题内容一二三四五六七八九十\n\n- 列表一\n- 列表二";
      expect(insertMarkdown(ed, tooLongMd)).toBe(false);

      const pasteEv = createClipboardEventStub({ plainText: tooLongMd, html: "" });
      let handled = false;
      ed.view.someProp("handlePaste", (fn) => {
        if (fn(ed.view, pasteEv, null as never)) {
          handled = true;
          return true;
        }
        return false;
      });
      expect(handled).toBe(true);
    });

    it("[High-4 & Medium-1] 范围选中 code 豁免、macOS Cmd+Opt+Shift+V、HTML 仅扫标签区、单 # 脚本不误转与 100KB 线性防回溯", () => {
      // 1) 双击范围选中 `<code>inline</code>`（选区含 code Mark）必须豁免自动 Markdown 转换
      const ed = createTestEditor({ content: "<p>前缀 <code>inline</code> 后缀</p>" });
      let codeStart = -1;
      let codeEnd = -1;
      ed.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "inline") {
          codeStart = pos;
          codeEnd = pos + node.text.length;
        }
      });
      // 选区从 `inline` 前一个空格开始跨入 `<code>`：此时 $from.marks() 不含 code，全靠 rangeHasMark 命中
      ed.commands.setTextSelection({ from: codeStart - 1, to: codeEnd });
      const pasteEvent = createClipboardEventStub(MIME_FIXTURES.aiCopyMarkdownButton);
      let handled = false;
      ed.view.someProp("handlePaste", (fn) => {
        if (fn(ed.view, pasteEvent, Slice.empty)) {
          handled = true;
          return true;
        }
        return false;
      });
      expect(handled).toBe(false);

      // 2) macOS Cmd + Option + Shift + V（event.key === "◊", event.code === "KeyV"）必须豁免
      const edMac = createTestEditor({ content: "<p></p>" });
      const macKey = new KeyboardEvent("keydown", {
        key: "◊",
        code: "KeyV",
        metaKey: true,
        altKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      edMac.view.someProp("handleKeyDown", (fn) => fn(edMac.view, macKey));
      let macHandled = false;
      edMac.view.someProp("handlePaste", (fn) => {
        if (fn(edMac.view, pasteEvent, Slice.empty)) {
          macHandled = true;
          return true;
        }
        return false;
      });
      expect(macHandled).toBe(false);

      // 3) VS Code 语法高亮源码正文里讨论 `mso-list` 与 `data-type="callout"` 绝不误判为 office/semantic
      const vscodeDiscussingOfficeHtml = `<div style="font-family: Menlo, monospace; white-space: pre;"><span>// fix mso-list &amp; data-type="callout"</span></div>`;
      expect(classifyClipboardHtml(vscodeDiscussingOfficeHtml)).toBe("code-editor-wrapper");

      // 普通网页多段带样式 `<p>` 必须归类为 semantic-rich-html 保留原生富文本
      const webStyledParas = `<p style="font-size: 16px; color: #222;">第一段</p><p style="font-size: 16px;">第二段</p>`;
      expect(classifyClipboardHtml(webStyledParas)).toBe("semantic-rich-html");

      // 4) `# 安装依赖\npnpm install` 两行 Shell 脚本仅记 1 分，不误转 Markdown
      const shellDecision = classifyClipboardForMarkdown({
        plainText: "# 安装依赖\npnpm install",
        html: "",
      });
      expect(shellDecision.confidenceScore).toBeLessThan(2);
      expect(shellDecision.shouldParseAsMarkdown).toBe(false);

      // 5) 100KB 畸形未闭合围栏与公式文本 + 32KB 未闭合 `[` 表格行均线性收敛（零 O(N²) / ReDoS 卡顿）
      const hostileLarge = `${"```\n".repeat(15000)}${"$$\n".repeat(15000)}`;
      const t0 = performance.now();
      computeMarkdownConfidenceScore(hostileLarge);
      expect(performance.now() - t0).toBeLessThan(150);

      const hostileBrackets = `|${"[".repeat(32000)}|\n| --- |`;
      const t1 = performance.now();
      computeMarkdownConfidenceScore(hostileBrackets);
      expect(performance.now() - t1).toBeLessThan(150);

      // 6) >32KB JSON 源码在截断前经首尾护栏短路返回 0 分，不被内嵌 Markdown 片段误转换
      const hugeJson = `{"readme": "# 标题\\n- 列表\\n[doc](https://example.com)", "pad": "${"a".repeat(40000)}"}`;
      expect(computeMarkdownConfidenceScore(hugeJson)).toBe(0);

      // 7) 跨块全选文档中仅某一段含单个 `<code>` 时不误豁免整篇替换，且 editor.can().pasteAsMarkdown("") 返回 false
      const edSelectAll = createTestEditor({ content: "<p>前文 <code>x</code></p><p>后文</p>" });
      edSelectAll.commands.selectAll();
      let handledAll = false;
      edSelectAll.view.someProp("handlePaste", (fn) => {
        if (fn(edSelectAll.view, pasteEvent, Slice.empty)) {
          handledAll = true;
          return true;
        }
        return false;
      });
      expect(handledAll).toBe(true);
      expect(edSelectAll.can().pasteAsMarkdown("")).toBe(false);
    });
  });
});
