// @vitest-environment jsdom

import { Table, TableCell } from "@tiptap/extension-table";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableRow } from "@tiptap/extension-table-row";
import { redo, undo } from "@tiptap/pm/history";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";

import { sanitizeYanivHtml } from "@/content";
import { ContentAdapter } from "@/core/session/contentAdapter";
import { createLinkExtension } from "@/extensions/linkExtension";
import {
  AiSessionExtension,
  AiSuggestionPopover,
  ContinueWritingExtension,
  CustomAiExtension,
  CustomAiPopover,
  getAiSessionController,
  getAiSessionState,
  PolishExtension,
  renderSafeAiPreviewHtml,
  runAiContinueWritingStream,
  runAiSuggestionStream,
  SummarizeExtension,
  TranslationExtension,
  YanivAiHost,
} from "@/features/ai";
import { serializeDocToMarkdown } from "@/markdown/index";
import { installBrowserStubs, installLayoutStubs } from "@/testing/mountEditor";

import type { AiStreamCallbacks } from "../types";

beforeAll(() => {
  installBrowserStubs();
  installLayoutStubs();
});

const mountedEditors: Editor[] = [];

function createAiTestEditor(content = "<p>alpha beta gamma</p>"): Editor {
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
      StarterKit.configure({ link: false }),
      createLinkExtension(),
      Table,
      TableRow,
      TableHeader,
      TableCell,
      AiSessionExtension,
      PolishExtension,
      SummarizeExtension,
      TranslationExtension,
      ContinueWritingExtension,
      CustomAiExtension,
    ],
    content,
  });
  mountedEditors.push(editor);
  return editor;
}

afterEach(() => {
  while (mountedEditors.length) {
    const ed = mountedEditors.pop();
    if (ed && !ed.isDestroyed) ed.destroy();
  }
  document.body.innerHTML = "";
});

describe("v0.5.0 批次 3 — AI 子系统三层解耦、DecorationSet 状态机与防外带沙箱", () => {
  it("不变量 #38：动态挂载/卸载 BubbleMenu 类插件触发全部 Plugin View 重建时，绝不断开在途 AI 流", () => {
    const ed = createAiTestEditor();
    let capturedCallbacks: AiStreamCallbacks | null = null;
    let pluginViewDestroyCount = 0;

    // 预先挂一个观测探针插件确认 reconfigure 真的销毁重建了所有 Plugin Views
    ed.registerPlugin(
      new Plugin({
        key: new PluginKey("viewRebuildProbe"),
        view() {
          return {
            destroy() {
              pluginViewDestroyCount += 1;
            },
          };
        },
      }),
    );

    runAiSuggestionStream(
      ed,
      "beta",
      { from: 7, to: 11 },
      (_text, _sys, cb) => {
        capturedCallbacks = cb;
      },
      "润色失败",
    );

    expect(capturedCallbacks).not.toBeNull();
    capturedCallbacks!.onStart?.();
    capturedCallbacks!.onToken?.("第一段");

    // 模拟 Tiptap BubbleMenu 动态挂载与卸载，强制触发 state.reconfigure -> 全部 Plugin View.destroy()
    const dynamicKey = new PluginKey("simulatedBubbleMenu");
    ed.registerPlugin(new Plugin({ key: dynamicKey }));
    ed.unregisterPlugin(dynamicKey);

    expect(pluginViewDestroyCount).toBeGreaterThanOrEqual(2);
    expect(capturedCallbacks!.signal!.aborted, "Plugin View 重建严禁 abort 在途 AI 请求").toBe(
      false,
    );

    // 后续流式 token 仍正常流入直至完成
    capturedCallbacks!.onToken?.("补充结果");
    capturedCallbacks!.onComplete?.("");

    const state = getAiSessionState(ed.state);
    expect(state.phase).toBe("ready");
    expect(state.suggestedText).toBe("第一段补充结果");
  });

  it("同页双编辑器并发 AI 流 100% 物理隔离互不干扰，且流式期间 0 持久化脏数据触发宿主 update", () => {
    const edA = createAiTestEditor("<p>中文实例正文</p>");
    const edB = createAiTestEditor("<p>English instance body</p>");

    let updatesA = 0;
    let updatesB = 0;
    edA.on("update", () => {
      updatesA += 1;
    });
    edB.on("update", () => {
      updatesB += 1;
    });

    let cbA: AiStreamCallbacks | null = null;
    let cbB: AiStreamCallbacks | null = null;

    runAiSuggestionStream(
      edA,
      "中文实例",
      { from: 1, to: 5 },
      (_t, _s, cb) => {
        cbA = cb;
      },
      "失败A",
      (k) => `ZH:${k}`,
    );
    runAiSuggestionStream(
      edB,
      "English",
      { from: 1, to: 8 },
      (_t, _s, cb) => {
        cbB = cb;
      },
      "FailB",
      (k) => `EN:${k}`,
    );

    expect(cbA!.signal!.aborted).toBe(false);
    expect(cbB!.signal!.aborted).toBe(false);

    cbA!.onStart?.();
    cbB!.onStart?.();
    cbA!.onToken?.("并发流A");
    cbB!.onToken?.("Concurrent B");

    // B 主动取消/放弃，A 不受任何影响
    getAiSessionController(edB).reject();
    expect(cbB!.signal!.aborted).toBe(true);
    expect(cbA!.signal!.aborted).toBe(false);

    cbA!.onToken?.("继续输出");
    cbA!.onComplete?.("");

    expect(getAiSessionState(edA.state).phase).toBe("ready");
    expect(getAiSessionState(edA.state).suggestedText).toBe("并发流A继续输出");
    expect(getAiSessionState(edB.state).phase).toBe("idle");

    // 流式全过程未向文档 AST 写任何临时 Mark，零触发宿主 onUpdate
    expect(updatesA).toBe(0);
    expect(updatesB).toBe(0);
    expect(edA.getHTML()).toBe("<p>中文实例正文</p>");
    expect(JSON.stringify(edA.getJSON())).not.toContain("aiHighlight");
  });

  it("continue 续写模式使用 Decoration.widget 幽灵预览（零提前插空格），stashed 暂存后支持点击或命令重开", () => {
    const ed = createAiTestEditor("<p>人工智能正在重塑编辑器体验</p>");
    const beforeHtml = ed.getHTML();
    const beforeText = ed.getText();
    const endPos = ed.state.doc.content.size - 1;

    let streamCb: AiStreamCallbacks | null = null;
    const mockClient = {
      continueWriting: (_text: string, _sys: string, cb: AiStreamCallbacks) => {
        streamCb = cb;
      },
    } as never;

    runAiContinueWritingStream(
      ed,
      "人工智能正在重塑编辑器体验",
      { from: 1, to: endPos },
      endPos,
      "续写失败",
      mockClient,
    );

    streamCb!.onStart?.();
    streamCb!.onToken?.("，带来非破坏性的创作流。");
    streamCb!.onComplete?.("");

    // 关键断言：接受前文档正文 0 空格插入、getHTML 纹丝不动，幽灵预览仅存在于 DOM Decoration Widget
    expect(ed.getText()).toBe(beforeText);
    expect(ed.getHTML()).toBe(beforeHtml);
    const ghostEl = ed.view.dom.querySelector(".ye-ai-ghost");
    expect(ghostEl).not.toBeNull();
    expect(ghostEl?.textContent).toContain("带来非破坏性的创作流");

    // 取消收起进入 stashed 态：浮层隐藏但锚点装饰与无障碍按钮保留
    const ctrl = getAiSessionController(ed);
    ctrl.cancel();
    expect(ctrl.getState().phase).toBe("stashed");
    expect(ctrl.isVisible()).toBe(false);
    const stashPin = ed.view.dom.querySelector<HTMLButtonElement>(".ye-ai-stash-pin");
    expect(stashPin).not.toBeNull();

    // 点击无障碍暂存徽章重新唤起至 ready 态
    stashPin!.click();
    expect(ctrl.getState().phase).toBe("ready");
    expect(ctrl.isVisible()).toBe(true);

    // 接受建议后写入正文并清空全部装饰
    expect(ed.commands.acceptAiSuggestion()).toBe(true);
    expect(ed.getText()).toBe("人工智能正在重塑编辑器体验，带来非破坏性的创作流。");
    expect(ed.view.dom.querySelector(".ye-ai-ghost")).toBeNull();
    expect(ed.view.dom.querySelector(".ye-ai-stash-pin")).toBeNull();
  });

  it("custom 自定义指令双阶段状态机：prompting -> streaming -> ready -> backToCustomPrompt 重新生成 -> accept", () => {
    const ed = createAiTestEditor("<p>需要改写的核心句子</p>");
    const ctrl = getAiSessionController(ed);

    const calls: Array<{ prompt: string; cb: AiStreamCallbacks }> = [];
    const mockClient = {
      customCommand: (_text: string, prompt: string, _sys: string, cb: AiStreamCallbacks) => {
        calls.push({ prompt, cb });
      },
    } as never;

    ctrl.startCustomSession("需要改写的核心句子", { from: 1, to: 10 }, mockClient);
    expect(ctrl.getState().phase).toBe("prompting");
    expect(ctrl.isVisible()).toBe(true);

    ctrl.executeCustomPrompt("改成正式商务语气");
    expect(ctrl.getState().phase).toBe("streaming");
    calls[0].cb.onStart?.();
    calls[0].cb.onToken?.("第一版商务文案");
    calls[0].cb.onComplete?.("");
    expect(ctrl.getState().phase).toBe("ready");
    expect(ctrl.getState().suggestedText).toBe("第一版商务文案");

    // 点击「修改指令」退回 prompting 阶段调整指令重跑
    ctrl.backToCustomPrompt();
    expect(ctrl.getState().phase).toBe("prompting");
    ctrl.executeCustomPrompt("改成精炼口号");
    calls[1].cb.onStart?.();
    calls[1].cb.onToken?.("**精炼新口号**");
    calls[1].cb.onComplete?.("");

    expect(ctrl.accept()).toBe(true);
    expect(ed.getHTML()).toContain("<strong>精炼新口号</strong>");
  });

  it("防等长篡改指纹校验 (闭环 B4)：选区外部编辑平滑映射坐标；选区内部等长替换立即触发 conflict 并拦截覆盖", () => {
    const ed = createAiTestEditor("<p>prefix alpha suffix</p>");
    const ctrl = getAiSessionController(ed);
    let streamCb: AiStreamCallbacks | null = null;

    // "alpha" 位于 [8, 13]
    expect(ed.state.doc.textBetween(8, 13)).toBe("alpha");
    runAiSuggestionStream(
      ed,
      "alpha",
      { from: 8, to: 13 },
      (_t, _s, cb) => {
        streamCb = cb;
      },
      "失败",
    );
    streamCb!.onStart?.();
    streamCb!.onToken?.("OMEGA");

    // 1) 在选区前方外部 [1, 1] 插入 "NEW "（4 字符）：目标应平滑右移至 [12, 17] 且不触发 conflict
    ed.view.dispatch(ed.state.tr.insertText("NEW ", 1));
    expect(ctrl.getState().phase).toBe("streaming");
    expect(ctrl.getState().range).toEqual({ from: 12, to: 17 });
    expect(ed.state.doc.textBetween(12, 17)).toBe("alpha");

    // 2) 等长篡改攻击：把 [12, 17] 的 5 字符 "alpha" 替换为同样 5 字符的 "bravo"
    ed.view.dispatch(ed.state.tr.insertText("bravo", 12, 17));

    // 插件立即识别篡改转入 conflict，且控制器同步中止在途网络请求
    expect(ctrl.getState().phase).toBe("conflict");
    expect(streamCb!.signal!.aborted).toBe(true);

    // 尝试强行 accept 必须硬拦截返回 false，用户新敲入的 "bravo" 毫发无损
    expect(ctrl.accept()).toBe(false);
    expect(ed.getText()).toBe("NEW prefix bravo suffix");
  });

  it("结构化跨块采纳 + ai-strict 零媒体剥离 + 单步 closeHistory Undo/Redo 零复活 + preview 态硬拦截", () => {
    const ed = createAiTestEditor("<p>原始段落</p>");
    const ctrl = getAiSessionController(ed);

    // 先模拟用户前置正常打字
    ed.commands.focus("end");
    ed.commands.insertContent(" 补充");
    const beforeAiAcceptJson = ed.getJSON();

    // 选中全文 [1, 8] 发起 AI 改写，AI 返回含标题、列表及恶意追踪图片的 Markdown
    let streamCb: AiStreamCallbacks | null = null;
    runAiSuggestionStream(
      ed,
      ed.getText(),
      { from: 1, to: ed.state.doc.content.size - 1 },
      (_t, _s, cb) => {
        streamCb = cb;
      },
      "失败",
    );
    streamCb!.onStart?.();
    streamCb!.onToken?.(
      "## 结构化标题\n\n- 要点 **一**\n- 要点二 ![偷跑探针](https://evil.example/exfil.png)",
    );
    streamCb!.onComplete?.("");

    // 切到 preview 只读态时尝试 accept 必须被硬拦截（闭环 H3）
    // 注意：setEditable(false) 同时触发编辑态丢失自清理；先单独测试只读拦截再测正常采纳与单步撤销
    ed.view.editable = false;
    expect(ctrl.accept()).toBe(false);
    ed.view.editable = true;

    expect(ctrl.accept()).toBe(true);
    const acceptedHtml = ed.getHTML();
    expect(acceptedHtml).toContain("<h2>结构化标题</h2>");
    expect(acceptedHtml).toContain("<ul>");
    expect(acceptedHtml).toContain("<strong>一</strong>");
    // ai-strict 必须剥离外部图片
    expect(acceptedHtml).not.toContain("<img");
    expect(acceptedHtml).not.toContain("evil.example");

    // 1 次 Undo 必须 100% 回到 AI 采纳前（保留前置敲入的「 补充」，且绝无任何 ai-highlight 复活）
    expect(undo(ed.state, ed.view.dispatch)).toBe(true);
    expect(ed.getJSON()).toEqual(beforeAiAcceptJson);
    expect(ed.getHTML()).not.toContain("ai-highlight");

    // 1 次 Redo 完整恢复跨块 AI 采纳结果
    expect(redo(ed.state, ed.view.dispatch)).toBe(true);
    expect(ed.getHTML()).toBe(acceptedHtml);
  });

  it("真实 setEditable(false) 切入 preview 模式立即中止在途 AI 流并清空会话", () => {
    const ed = createAiTestEditor("<p>正文内容</p>");
    let streamCb: AiStreamCallbacks | null = null;
    runAiSuggestionStream(
      ed,
      "正文",
      { from: 1, to: 3 },
      (_t, _s, cb) => {
        streamCb = cb;
      },
      "失败",
    );
    expect(streamCb!.signal!.aborted).toBe(false);

    ed.setEditable(false);
    expect(streamCb!.signal!.aborted).toBe(true);
    expect(getAiSessionState(ed.state).phase).toBe("idle");
  });

  it("历史落库脏数据全链路静默无损解包（ContentAdapter HTML/JSON、/content、/markdown）", () => {
    const ed = createAiTestEditor();
    const legacyHtml =
      '<p>前缀 <span class="ai-highlight" data-original-text="旧词" data-suggested-text="新词" data-is-streaming="true">保留正文<strong>重点</strong></span> 后缀</p>';
    const legacyJson = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "历史落库文本",
              marks: [
                {
                  type: "aiHighlight",
                  attrs: { originalText: "a", suggestedText: "b", isStreaming: true },
                },
                { type: "bold" },
              ],
            },
          ],
        },
      ],
    };

    // 1) ContentAdapter HTML 解析
    const parsedFromHtml = ContentAdapter.parseStrictControlledContent(
      legacyHtml,
      "html",
      ed.state.schema,
    );
    expect(parsedFromHtml.ok).toBe(true);
    if (parsedFromHtml.ok) {
      const jsonStr = JSON.stringify(parsedFromHtml.doc.toJSON());
      expect(jsonStr).not.toContain("aiHighlight");
      expect(jsonStr).not.toContain("新词");
      expect(parsedFromHtml.doc.textContent).toBe("前缀 保留正文重点 后缀");
    }

    // 2) ContentAdapter JSON 适配
    const parsedFromJson = ContentAdapter.parseStrictControlledContent(
      legacyJson,
      "json",
      ed.state.schema,
    );
    expect(parsedFromJson.ok).toBe(true);
    if (parsedFromJson.ok) {
      const jsonStr = JSON.stringify(parsedFromJson.doc.toJSON());
      expect(jsonStr).not.toContain("aiHighlight");
      expect(jsonStr).toContain('"type":"bold"');
      expect(parsedFromJson.doc.textContent).toBe("历史落库文本");
    }

    // 3) /content 静态清洗
    const cleanStaticHtml = sanitizeYanivHtml(legacyHtml);
    expect(cleanStaticHtml).not.toContain("ai-highlight");
    expect(cleanStaticHtml).not.toContain("data-suggested-text");
    expect(cleanStaticHtml).toContain("保留正文<strong>重点</strong>");

    // 4) /markdown 序列化
    const mdOut = serializeDocToMarkdown(legacyJson);
    expect(mdOut.markdown).toBe("**历史落库文本**");
    expect(mdOut.warnings).toEqual([]);
  });

  it("renderSafeAiPreviewHtml 最严零外链防外带沙箱：剥离一切媒体与 CSS url()，仅保留安全超链接", () => {
    const hostileAiMarkdown = [
      "### 预览安全报告",
      "",
      "1. Markdown 外带图片：![tracker](https://evil.example/pixel.png)",
      '2. 原始 HTML 注入：<img src="https://evil.example/raw.jpg" onerror="alert(1)">',
      '3. 嵌入与多媒体：<video src="https://evil.example/v.mp4"></video><iframe src="https://evil.example/frame"></iframe>',
      '4. SVG 与 CSS 外带：<svg><image href="https://evil.example/s.svg"/></svg><div style="background:url(https://evil.example/bg.png)">x</div>',
      "5. 危险链接 [click](javascript:alert(1)) 与合法链接 [文档](https://docs.example.com/guide)",
    ].join("\n");

    const html = renderSafeAiPreviewHtml(hostileAiMarkdown);
    expect(html).toContain("<h3>预览安全报告</h3>");
    expect(html).not.toMatch(/<(?:img|video|audio|iframe|svg|object|embed|style|script)\b/i);
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("https://evil.example/pixel.png");
    expect(html).toContain(
      '<a href="https://docs.example.com/guide" target="_blank" rel="noopener noreferrer nofollow">文档</a>',
    );
  });

  it("声明式 <YanivAiHost :editor='ed' /> 支持外部独立挂载，完整驱动 custom 与 replace 交互闭环", async () => {
    const ed = createAiTestEditor("<p>外部独立宿主测试文本</p>");
    const portal = ed.view.dom
      .closest(".yaniv-editor")!
      .querySelector<HTMLElement>(".yaniv-editor__overlay-portal")!;

    const wrapper = mount(YanivAiHost, {
      attachTo: portal,
      props: {
        editor: ed,
        portalTarget: portal,
        t: (key: string) => `HOST:${key}`,
      },
    });

    try {
      const ctrl = getAiSessionController(ed);
      const calls: Array<{ prompt: string; cb: AiStreamCallbacks }> = [];
      const mockClient = {
        customCommand: (_text: string, prompt: string, _sys: string, cb: AiStreamCallbacks) => {
          calls.push({ prompt, cb });
        },
      } as never;

      ctrl.startCustomSession("外部独立宿主", { from: 1, to: 7 }, mockClient);
      await flushPromises();
      await nextTick();

      expect(portal.textContent).toContain("HOST:editor.customAiCommand");

      ctrl.executeCustomPrompt("翻译并加粗");
      calls[0].cb.onStart?.();
      calls[0].cb.onToken?.("**Independent Host**");
      calls[0].cb.onComplete?.("");
      await flushPromises();
      await nextTick();

      expect(portal.innerHTML).toContain("<strong>Independent Host</strong>");
      ctrl.accept();
      await nextTick();
      expect(ed.getHTML()).toContain("<strong>Independent Host</strong>");
    } finally {
      wrapper.unmount();
    }
  });

  it("后置 closeHistory 封口：前序打字 -> AI accept -> 紧随后续打字，2 次 Undo 依次精确撤回后续打字与整次 AI accept", () => {
    const ed = createAiTestEditor("<p>初始</p>");
    const ctrl = getAiSessionController(ed);

    // 1) 前序打字
    ed.view.dispatch(ed.state.tr.insertText("前序", 3));
    expect(ed.getText()).toBe("初始前序");
    const jsonAfterPrefixTyping = ed.getJSON();

    // 2) AI 采纳替换“初始”（紧接着 0ms 内触发，远小于 500ms newGroupDelay）
    let streamCb: AiStreamCallbacks | null = null;
    runAiSuggestionStream(
      ed,
      "初始",
      { from: 1, to: 3 },
      (_t, _s, cb) => {
        streamCb = cb;
      },
      "失败",
    );
    streamCb!.onStart?.();
    streamCb!.onToken?.("改写");
    streamCb!.onComplete?.("");
    expect(ctrl.accept()).toBe(true);
    expect(ed.getText()).toBe("改写前序");
    const jsonAfterAccept = ed.getJSON();

    // 3) 紧接着在 0ms 内于 AI accept 落点光标处继续打字（与 AI 替换点紧邻：若缺少后置 closeHistory 封口，必会被并入同一次 AI accept 历史组！）
    ed.view.dispatch(ed.state.tr.insertText("后续"));
    expect(ed.getText()).toBe("改写后续前序");

    // 第 1 次 Undo：只撤回后续打字，保留 AI 采纳结果
    expect(undo(ed.state, ed.view.dispatch)).toBe(true);
    expect(ed.getJSON()).toEqual(jsonAfterAccept);
    expect(ed.getText()).toBe("改写前序");

    // 第 2 次 Undo：精确撤回整次 AI 采纳，保留前序打字
    expect(undo(ed.state, ed.view.dispatch)).toBe(true);
    expect(ed.getJSON()).toEqual(jsonAfterPrefixTyping);
    expect(ed.getText()).toBe("初始前序");
  });

  it(".ye-ai-stash-pin 具备 contentEditable=false 且拦截 Enter/Space 键盘事件防 ProseMirror splitBlock", () => {
    const ed = createAiTestEditor("<p>需要暂存的文本</p>");
    const ctrl = getAiSessionController(ed);
    let streamCb: AiStreamCallbacks | null = null;

    runAiSuggestionStream(
      ed,
      "暂存",
      { from: 3, to: 5 },
      (_t, _s, cb) => {
        streamCb = cb;
      },
      "失败",
    );
    streamCb!.onStart?.();
    streamCb!.onToken?.("新建议");
    streamCb!.onComplete?.("");
    ctrl.cancel();
    expect(ctrl.getState().phase).toBe("stashed");

    const stashPin = ed.view.dom.querySelector<HTMLButtonElement>(".ye-ai-stash-pin");
    expect(stashPin).not.toBeNull();
    expect(stashPin!.contentEditable).toBe("false");

    const paraCountBefore = ed.state.doc.childCount;
    const enterEv = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    stashPin!.dispatchEvent(enterEv);
    expect(enterEv.defaultPrevented).toBe(true);
    expect(ctrl.getState().phase).toBe("ready");
    expect(ed.state.doc.childCount).toBe(paraCountBefore);

    // 再次暂存并用 Space 键重开
    ctrl.cancel();
    const stashPin2 = ed.view.dom.querySelector<HTMLButtonElement>(".ye-ai-stash-pin");
    const spaceEv = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    stashPin2!.dispatchEvent(spaceEv);
    expect(spaceEv.defaultPrevented).toBe(true);
    expect(ctrl.getState().phase).toBe("ready");
    expect(ed.state.doc.childCount).toBe(paraCountBefore);
  });

  it("continue 模式在锚点处直接打字立即转入 conflict，锚点之前远端编辑仍平滑右移", () => {
    const ed = createAiTestEditor("<p>prefix anchor</p>");
    const ctrl = getAiSessionController(ed);
    let streamCb: AiStreamCallbacks | null = null;
    const mockClient = {
      continueWriting: (_text: string, _sys: string, cb: AiStreamCallbacks) => {
        streamCb = cb;
      },
    } as never;

    const anchorPos = ed.state.doc.content.size - 1; // 14 ("prefix anchor" 末尾)
    runAiContinueWritingStream(
      ed,
      "anchor",
      { from: 8, to: anchorPos },
      anchorPos,
      "续写失败",
      mockClient,
    );
    streamCb!.onStart?.();
    streamCb!.onToken?.(" continued");

    // 1) 远端前方 [1, 1] 插入 "XX "：锚点平滑右移 3 位，不冲突
    ed.view.dispatch(ed.state.tr.insertText("XX ", 1));
    expect(ctrl.getState().phase).toBe("streaming");
    expect(ctrl.getState().insertPos).toBe(anchorPos + 3);

    // 2) 直接在当前续写锚点处打字 -> 立即触发 conflict 并中止流
    const currentAnchor = ctrl.getState().insertPos;
    ed.view.dispatch(ed.state.tr.insertText("!", currentAnchor));
    expect(ctrl.getState().phase).toBe("conflict");
    expect(streamCb!.signal!.aborted).toBe(true);
    expect(ctrl.accept()).toBe(false);
  });

  it("accept() 空白保留与特殊父容器安全 fitting：单行连接空格、codeBlock 剥围栏、tableCell 展平嵌套表、整段替换零空段落", () => {
    // 1) 行内续写保留前导与尾随连接空格
    const edSpace = createAiTestEditor("<p>hello</p>");
    const mockContinue = (reply: string) =>
      ({
        continueWriting: (_t: string, _s: string, cb: AiStreamCallbacks) => {
          cb.onStart?.();
          cb.onToken?.(reply);
          cb.onComplete?.("");
        },
      }) as never;
    runAiContinueWritingStream(
      edSpace,
      "hello",
      { from: 1, to: 6 },
      6,
      "失败",
      mockContinue(" **world** "),
    );
    expect(getAiSessionController(edSpace).accept()).toBe(true);
    expect(edSpace.getHTML()).toBe("<p>hello <strong>world</strong> </p>");

    // 2) codeBlock 内自动剥离 AI 包裹的外层 ```lang 围栏
    const edCode = createAiTestEditor("<pre><code>oldCode()</code></pre>");
    runAiSuggestionStream(
      edCode,
      "oldCode()",
      { from: 1, to: 10 },
      (_t, _s, cb) => {
        cb.onStart?.();
        cb.onToken?.("```ts\nconst answer = 42;\n```");
        cb.onComplete?.("");
      },
      "失败",
    );
    expect(getAiSessionController(edCode).accept()).toBe(true);
    expect(edCode.state.doc.firstChild?.type.name).toBe("codeBlock");
    expect(edCode.state.doc.firstChild?.textContent).toBe("const answer = 42;");
    expect(edCode.getHTML()).toContain("<pre><code>const answer = 42;</code></pre>");

    // 3) tableCell 内 AI 返回 Markdown 表格时安全展平，严禁嵌套非法子 <table>
    const edTable = createAiTestEditor(
      "<table><tbody><tr><td><p>cellText</p></td><td><p>other</p></td></tr></tbody></table>",
    );
    const cellFrom = edTable.state.doc
      .textBetween(0, edTable.state.doc.content.size)
      .indexOf("cellText");
    expect(cellFrom).toBeGreaterThanOrEqual(0);
    // 精确定位 cellText 所在的文档区间
    let textStart = -1;
    let textEnd = -1;
    edTable.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === "cellText") {
        textStart = pos;
        textEnd = pos + node.text.length;
      }
    });
    runAiSuggestionStream(
      edTable,
      "cellText",
      { from: textStart, to: textEnd },
      (_t, _s, cb) => {
        cb.onStart?.();
        cb.onToken?.("| 列A | 列B |\n| --- | --- |\n| 值1 | 值2 |");
        cb.onComplete?.("");
      },
      "失败",
    );
    expect(getAiSessionController(edTable).accept()).toBe(true);
    expect(() => edTable.state.doc.check()).not.toThrow();
    expect(edTable.view.dom.querySelectorAll("table")).toHaveLength(1);
    expect(edTable.getText()).toContain("列A | 列B");
    expect(edTable.getText()).toContain("值1 | 值2");

    // 4) 整段跨块替换零首尾幽灵空段落
    const edBlock = createAiTestEditor("<p>整段原文</p>");
    runAiSuggestionStream(
      edBlock,
      "整段原文",
      { from: 1, to: 5 },
      (_t, _s, cb) => {
        cb.onStart?.();
        cb.onToken?.("## 二级标题\n\n新正文段落");
        cb.onComplete?.("");
      },
      "失败",
    );
    expect(getAiSessionController(edBlock).accept()).toBe(true);
    expect(edBlock.state.doc.childCount).toBe(2);
    expect(edBlock.getHTML()).toBe("<h2>二级标题</h2><p>新正文段落</p>");
  });

  it("受控关闭复位 suppressCloseCancel，且 <CustomAiPopover> 按 sessionId 隔离输入态", async () => {
    const portal = document.createElement("div");
    portal.className = "yaniv-editor__overlay-portal";
    document.body.append(portal);

    const wrapper = mount(AiSuggestionPopover, {
      attachTo: portal,
      props: {
        visible: true,
        originalText: "旧词",
        suggestedText: "新词",
        portalTarget: portal,
        t: (k) => k,
      },
    });
    try {
      // 点击 accept（会置 suppressCloseCancel = true），随后父组件直接受控把 visible 置为 false
      const acceptBtn = Array.from(portal.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("editor.accept"),
      );
      expect(acceptBtn).toBeDefined();
      acceptBtn!.click();
      expect(wrapper.emitted("accept")).toHaveLength(1);

      await wrapper.setProps({ visible: false });
      await wrapper.setProps({ visible: true });

      // 再次打开后，经 YePopover @update:open(false)（如 Esc / 点外部）必须正常发出 cancel
      const popoverStub = wrapper.findComponent({ name: "YePopover" });
      popoverStub.vm.$emit("update:open", false);
      await nextTick();
      expect(wrapper.emitted("cancel")).toHaveLength(1);
    } finally {
      wrapper.unmount();
    }

    // 验证 YanivAiHost 对 CustomAiPopover 的 sessionId :key 隔离
    const ed = createAiTestEditor("<p>第一段 第二段</p>");
    const hostPortal = ed.view.dom
      .closest(".yaniv-editor")!
      .querySelector<HTMLElement>(".yaniv-editor__overlay-portal")!;
    const hostWrapper = mount(YanivAiHost, {
      attachTo: hostPortal,
      props: { editor: ed, portalTarget: hostPortal, t: (k) => k },
    });
    try {
      const ctrl = getAiSessionController(ed);
      const mockClient = { customCommand: vi.fn() } as never;
      ctrl.startCustomSession("第一段", { from: 1, to: 4 }, mockClient);
      await flushPromises();
      await nextTick();

      const ta1 = hostPortal.querySelector("textarea")!;
      ta1.value = "残留指令草稿";
      ta1.dispatchEvent(new Event("input"));
      await nextTick();
      expect(ta1.value).toBe("残留指令草稿");

      // 开启全新 custom 会话 -> sessionId 变化 -> textarea 必须彻底重置为空
      ctrl.startCustomSession("第二段", { from: 5, to: 8 }, mockClient);
      await flushPromises();
      await nextTick();
      const ta2 = hostPortal.querySelector("textarea")!;
      expect(ta2.value).toBe("");
    } finally {
      hostWrapper.unmount();
    }
  });

  it("YanivAiHost 独立无上下文挂载零递归、卸载解绑宿主翻译器、全文总结锚定当前光标且滚动关闭后清监听", async () => {
    const ed = createAiTestEditor("<p>第一段</p><p>第二段</p>");
    const hostPortal = ed.view.dom
      .closest(".yaniv-editor")!
      .querySelector<HTMLElement>(".yaniv-editor__overlay-portal")!;
    const ctrl = getAiSessionController(ed);
    ctrl.bindLocale((k) => `EXT:${k}`);

    // 1) 无 props.t 且无 EditorLocaleKey 注入：绝不自绑定引发递归，且透传扩展级翻译器
    const bareWrapper = mount(YanivAiHost, {
      attachTo: hostPortal,
      props: { editor: ed, portalTarget: hostPortal },
    });
    try {
      ctrl.startReplaceSession("第一段", { from: 1, to: 4 });
      await flushPromises();
      await nextTick();
      expect(hostPortal.textContent).toContain("EXT:editor.aiSuggestion");
    } finally {
      bareWrapper.unmount();
    }

    // 2) 传入显式 props.t 时覆盖生效，卸载后立即解绑并恢复扩展级翻译器
    const addDocSpy = vi.spyOn(document, "addEventListener");
    const rmDocSpy = vi.spyOn(document, "removeEventListener");
    const coordsSpy = vi.spyOn(ed.view, "coordsAtPos").mockImplementation((pos) => ({
      left: pos * 10,
      right: pos * 10 + 20,
      top: pos * 5,
      bottom: pos * 5 + 20,
    }));

    const titledWrapper = mount(YanivAiHost, {
      attachTo: hostPortal,
      props: { editor: ed, portalTarget: hostPortal, t: (k) => `HOST:${k}` },
    });
    try {
      expect(ctrl.translate("editor.aiSuggestion")).toBe("HOST:editor.aiSuggestion");
      // 将光标放在首段内 pos=2，触发空选区全文总结 [0, docSize] -> 应锚定在光标 pos=2 而非 docSize
      ed.commands.setTextSelection(2);
      const docSize = ed.state.doc.content.size;
      ctrl.startReplaceSession("第一段 第二段", { from: 0, to: docSize });
      await flushPromises();
      await nextTick();

      const popover = titledWrapper.findComponent(AiSuggestionPopover);
      expect(popover.props("position")).toEqual({ top: 2 * 5 + 20 + 8, left: 2 * 10 });
      expect(addDocSpy).toHaveBeenCalledWith(
        "scroll",
        expect.any(Function),
        expect.objectContaining({ capture: true, passive: true }),
      );

      ctrl.reject();
      await nextTick();
      expect(rmDocSpy).toHaveBeenCalledWith(
        "scroll",
        expect.any(Function),
        expect.objectContaining({ capture: true }),
      );
    } finally {
      titledWrapper.unmount();
      coordsSpy.mockRestore();
      addDocSpy.mockRestore();
      rmDocSpy.mockRestore();
    }

    // 卸载后宿主翻译器闭包必须已被解绑，恢复扩展级翻译器
    expect(ctrl.translate("editor.aiSuggestion")).toBe("EXT:editor.aiSuggestion");
  });

  it("editor.can() 干跑零副作用，且无 YanivAiHost 时 setEditable(false, false) 仍立即中止在途流", () => {
    const ed = createAiTestEditor("<p>可探测正文</p>");
    const ctrl = getAiSessionController(ed);
    const portal = ed.view.dom
      .closest(".yaniv-editor")!
      .querySelector<HTMLElement>(".yaniv-editor__overlay-portal")!;

    // 折叠光标在段首 pos=1：polish / translate / customAi / continueWriting 均不可用，summarize 可用（全文回退）
    ed.commands.setTextSelection(1);
    expect(ed.can().polish()).toBe(false);
    expect(ed.can().translate()).toBe(false);
    expect(ed.can().customAi()).toBe(false);
    expect(ed.can().continueWriting()).toBe(false);
    expect(ed.can().summarize()).toBe(true);
    // 干跑零副作用：不创建会话、不弹任何 notice 提示
    expect(ctrl.getState().phase).toBe("idle");
    expect(portal.textContent?.trim() ?? "").toBe("");

    // 选中文字后：各命令 can() 返回 true 但依然不启动任何会话
    ed.commands.setTextSelection({ from: 1, to: 6 });
    expect(ed.can().polish()).toBe(true);
    expect(ed.can().translate()).toBe(true);
    expect(ed.can().customAi()).toBe(true);
    expect(ed.can().continueWriting()).toBe(true);
    expect(ctrl.getState().phase).toBe("idle");

    // AiSessionExtension 四个命令在 idle 态干跑全返回 false
    expect(ed.can().acceptAiSuggestion()).toBe(false);
    expect(ed.can().rejectAiSuggestion()).toBe(false);
    expect(ed.can().stashAiSuggestion()).toBe(false);
    expect(ed.can().reopenAiSuggestion()).toBe(false);

    // 发起一条流，随后在不挂载 YanivAiHost 且不发 update 事件的 setEditable(false, false) 下验证中止
    let streamCb: AiStreamCallbacks | null = null;
    runAiSuggestionStream(
      ed,
      "可探测正文",
      { from: 1, to: 6 },
      (_t, _s, cb) => {
        streamCb = cb;
      },
      "失败",
    );
    expect(ed.can().rejectAiSuggestion()).toBe(true);
    expect(ed.can().stashAiSuggestion()).toBe(true);
    expect(ed.can().acceptAiSuggestion()).toBe(false);

    ed.setEditable(false, false);
    expect(streamCb!.signal!.aborted).toBe(true);
    expect(getAiSessionState(ed.state).phase).toBe("idle");
    expect(ed.can().polish()).toBe(false);
    expect(ed.can().summarize()).toBe(false);
  });

  it("红队复审 5 项边界清零：外部 destroy 关浮层、首 token 前取消回 idle、accept 失败不锁 Esc、stash 徽章吃宿主文案、heading 整行替换零空标题", async () => {
    // 1) 外部直接 ed.destroy() 时 YanivAiHost 立即收起浮层并移除 document/window 监听
    const edDestroy = createAiTestEditor("<p>即将销毁</p>");
    const destroyPortal = edDestroy.view.dom
      .closest(".yaniv-editor")!
      .querySelector<HTMLElement>(".yaniv-editor__overlay-portal")!;
    const rmDocSpy = vi.spyOn(document, "removeEventListener");
    const destroyHost = mount(YanivAiHost, {
      attachTo: destroyPortal,
      props: { editor: edDestroy, portalTarget: destroyPortal, t: (k) => `HOST:${k}` },
    });
    try {
      const ctrl = getAiSessionController(edDestroy);
      ctrl.startReplaceSession("即将销毁", { from: 1, to: 5 });
      await flushPromises();
      await nextTick();
      expect(destroyPortal.querySelector(".ai-suggestion-content")).not.toBeNull();

      edDestroy.destroy();
      await flushPromises();
      await nextTick();
      expect(destroyPortal.querySelector(".ai-suggestion-content")).toBeNull();
      expect(rmDocSpy).toHaveBeenCalledWith(
        "scroll",
        expect.any(Function),
        expect.objectContaining({ capture: true }),
      );
    } finally {
      destroyHost.unmount();
      rmDocSpy.mockRestore();
    }

    // 2) 首 token 到达前取消 -> 直接回 idle，不留下空 stashed 徽章
    const edPreToken = createAiTestEditor("<p>等待首token</p>");
    let preCb: AiStreamCallbacks | null = null;
    runAiSuggestionStream(
      edPreToken,
      "等待首token",
      { from: 1, to: 9 },
      (_t, _s, cb) => {
        preCb = cb;
      },
      "失败",
    );
    getAiSessionController(edPreToken).cancel();
    expect(preCb!.signal!.aborted).toBe(true);
    expect(getAiSessionState(edPreToken.state).phase).toBe("idle");
    expect(edPreToken.view.dom.querySelector(".ye-ai-stash-pin")).toBeNull();

    // 3) accept 事件未关闭弹窗时，微任务复位 suppressCloseCancel，随后 Esc/@update:open(false) 正常发出 cancel
    const p3 = document.createElement("div");
    p3.className = "yaniv-editor__overlay-portal";
    document.body.append(p3);
    const popW = mount(AiSuggestionPopover, {
      attachTo: p3,
      props: {
        visible: true,
        originalText: "a",
        suggestedText: "b",
        portalTarget: p3,
        t: (k) => k,
      },
    });
    try {
      const acceptBtn = Array.from(p3.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("editor.accept"),
      )!;
      acceptBtn.click();
      await Promise.resolve();
      // 父组件故意不关 visible（模拟 accept 失败），立刻触发外点/Esc 关闭
      popW.findComponent({ name: "YePopover" }).vm.$emit("update:open", false);
      await nextTick();
      expect(popW.emitted("cancel")).toHaveLength(1);
    } finally {
      popW.unmount();
    }

    // 4) 独立挂载 <YanivAiHost :t="..." /> 时，.ye-ai-stash-pin 使用宿主翻译而非裸 key
    const edPin = createAiTestEditor("<p>标题内容</p>");
    const pinPortal = edPin.view.dom
      .closest(".yaniv-editor")!
      .querySelector<HTMLElement>(".yaniv-editor__overlay-portal")!;
    const pinHost = mount(YanivAiHost, {
      attachTo: pinPortal,
      props: { editor: edPin, portalTarget: pinPortal, t: (k) => `CUSTOM:${k}` },
    });
    try {
      runAiSuggestionStream(
        edPin,
        "标题内容",
        { from: 1, to: 5 },
        (_t, _s, cb) => {
          cb.onStart?.();
          cb.onToken?.("新内容");
          cb.onComplete?.("");
        },
        "失败",
      );
      getAiSessionController(edPin).cancel();
      const pin = edPin.view.dom.querySelector<HTMLButtonElement>(".ye-ai-stash-pin");
      expect(pin?.getAttribute("aria-label")).toBe("CUSTOM:editor.aiReopenStashed");
    } finally {
      pinHost.unmount();
    }

    // 5) 选中整行 heading 替换跨块内容不残留前置幽灵空 <h1></h1>
    const edHeading = createAiTestEditor("<h1>旧标题</h1><p>原有尾段</p>");
    runAiSuggestionStream(
      edHeading,
      "旧标题",
      { from: 1, to: 4 },
      (_t, _s, cb) => {
        cb.onStart?.();
        cb.onToken?.("## 新二级标题\n\n新正文段落");
        cb.onComplete?.("");
      },
      "失败",
    );
    expect(getAiSessionController(edHeading).accept()).toBe(true);
    expect(edHeading.state.doc.childCount).toBe(3);
    expect(edHeading.getHTML()).toBe("<h2>新二级标题</h2><p>新正文段落</p><p>原有尾段</p>");

    // 6) CustomAiPopover 在结果态与冲突态不得抢焦到底部按钮（仅输入态允许 trapOpenFocus）
    const pCustom = document.createElement("div");
    pCustom.className = "yaniv-editor__overlay-portal";
    document.body.append(pCustom);
    const customTrigger = document.createElement("button");
    customTrigger.type = "button";
    document.body.append(customTrigger);
    customTrigger.focus();

    const customResultW = mount(CustomAiPopover, {
      attachTo: pCustom,
      props: {
        visible: true,
        isResultStage: true,
        suggestedText: "生成结果",
        portalTarget: pCustom,
        t: (k) => k,
      },
    });
    try {
      await nextTick();
      await flushPromises();
      expect(customResultW.findComponent({ name: "YePopover" }).props("trapOpenFocus")).toBe(false);
      expect(pCustom.contains(document.activeElement)).toBe(false);
    } finally {
      customResultW.unmount();
    }

    const customConflictW = mount(CustomAiPopover, {
      attachTo: pCustom,
      props: {
        visible: true,
        isConflict: true,
        portalTarget: pCustom,
        t: (k) => k,
      },
    });
    try {
      await nextTick();
      await flushPromises();
      expect(customConflictW.findComponent({ name: "YePopover" }).props("trapOpenFocus")).toBe(
        false,
      );
      expect(pCustom.contains(document.activeElement)).toBe(false);
    } finally {
      customConflictW.unmount();
    }
  });
});
