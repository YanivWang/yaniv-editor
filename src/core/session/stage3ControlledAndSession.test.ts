// @vitest-environment jsdom

import { Extension, type AnyExtension, type JSONContent } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";

import type { ContentSyncDiagnostic, EditorSessionErrorDiagnostic } from "@/core/editorTypes";
import YanivEditor from "@/core/YanivEditor.vue";
import YanivInlineEditor from "@/core/YanivInlineEditor.vue";
import {
  installBrowserStubs,
  installLayoutStubs,
  mountEditor,
  unmountAll,
} from "@/testing/mountEditor";
import { countGraphemes } from "@/utils/graphemeCount";

beforeAll(() => {
  installBrowserStubs();
  installLayoutStubs();
});

afterEach(() => {
  unmountAll();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("阶段 3 核心工程闭环：受控同步(B5)、两阶段恢复与子树守卫(B6)、字素上限(H11)、安全 editorProps & 动态 placeholder(H12)、无障碍 Emoji(L2)", () => {
  it("B5：等价 HTML（<b> vs <strong>）回传触发 doc.eq 零事务短路——光标保持在原偏移 4 不跳变、Undo 历史不丢失、零回声", async () => {
    const updates: string[] = [];
    const wrapper = await mountEditor(YanivInlineEditor, {
      content: "<p>Hello <strong>world</strong></p>",
      "onUpdate:content": (val: string) => updates.push(val),
    });

    const exposed = wrapper.vm as unknown as {
      getEditor: () => NonNullable<ReturnType<InstanceType<typeof YanivInlineEditor>["getEditor"]>>;
    };
    const editor = exposed.getEditor();

    // 用户先做一次真实编辑建立可撤销的 Undo 历史，并将光标精确放在偏移 4
    editor.chain().focus().insertContentAt(1, "A").run();
    expect(editor.can().undo()).toBe(true);
    editor.commands.setTextSelection(4);
    expect(editor.state.selection.from).toBe(4);

    const currentHtml = editor.getHTML(); // 内部为 <strong>
    const equivalentNormalizedHtml = currentHtml
      .replace(/<strong>/g, "<b>")
      .replace(/<\/strong>/g, "</b>");
    expect(equivalentNormalizedHtml).not.toBe(currentHtml);

    let dispatchedDocChanges = 0;
    const countTx = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) dispatchedDocChanges += 1;
    };
    editor.on("transaction", countTx);
    updates.length = 0;

    // 宿主回传语义等价的 <b> HTML
    await wrapper.setProps({ content: equivalentNormalizedHtml });
    await nextTick();
    await flushPromises();

    // 验证 0 文档替换事务、光标纹丝不动仍在 4（绝不跳到末尾）、Undo 历史仍可撤销、0 回声 emit！
    expect(dispatchedDocChanges).toBe(0);
    expect(editor.state.selection.from).toBe(4);
    expect(editor.can().undo()).toBe(true);
    expect(updates).toEqual([]);

    // 真实逐键打字场景回归：用户在段落末尾敲下尾随空格（产出 `<p>... </p>`）经受控 v-model:content 回传（含标签规范化 `<b>`）时，绝不被 HTML 尾随空白折叠吞掉空格！
    editor.view.dispatch(editor.state.tr.insertText(" ", editor.state.doc.content.size - 1));
    const htmlWithTrailingSpace = editor.getHTML();
    expect(
      htmlWithTrailingSpace.endsWith(" </p>") || htmlWithTrailingSpace.endsWith(" </strong></p>"),
    ).toBe(true);
    await wrapper.setProps({ content: htmlWithTrailingSpace });
    await nextTick();
    expect(editor.getHTML()).toBe(htmlWithTrailingSpace);

    await wrapper.setProps({
      content: htmlWithTrailingSpace.replace(/<strong>/g, "<b>").replace(/<\/strong>/g, "</b>"),
    });
    await nextTick();
    expect(editor.getHTML()).toBe(htmlWithTrailingSpace);

    editor.off("transaction", countTx);
  });

  it("B5：受控 content='' 精确清空 Full/Inline 文档；非法受控输入与篡改 contentFormat 产出 content-error 诊断且不静默清空；@update-html 按需惰性序列化", async () => {
    const contentErrors: ContentSyncDiagnostic[] = [];
    // 未传 onUpdate-html 监听器，验证 getHTML 不被多余调用
    const wrapper = await mountEditor(YanivEditor, {
      preset: "basic",
      contentFormat: "json",
      content: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "受控初始正文" }] }],
      },
      "onContent-error": (diag: ContentSyncDiagnostic) => contentErrors.push(diag),
    });

    const exposed = wrapper.vm as unknown as {
      getEditor: () => NonNullable<ReturnType<InstanceType<typeof YanivEditor>["getEditor"]>>;
      getText: () => string;
    };
    const editor = exposed.getEditor();
    expect(exposed.getText()).toContain("受控初始正文");

    // 1. 验证未绑定 @update-html 时，用户编辑 0 次调用 editor.getHTML()
    const getHtmlSpy = vi.spyOn(editor, "getHTML");
    editor.chain().focus("end").insertContent("!").run();
    await nextTick();
    expect(getHtmlSpy).not.toHaveBeenCalled();
    getHtmlSpy.mockRestore();

    // 2. 向 contentFormat="json" 实例传入非法字符串 → 发出 invalid-content 诊断，绝不静默清空已有文档！
    await wrapper.setProps({ content: "invalid-raw-string" as never });
    await nextTick();
    expect(contentErrors.some((e) => e.reason === "invalid-content")).toBe(true);
    expect(exposed.getText()).toContain("受控初始正文!");

    // 3. 运行期试图篡改固定的 contentFormat → 发出 format-immutable 诊断
    await wrapper.setProps({ contentFormat: "html" });
    await nextTick();
    expect(contentErrors.some((e) => e.reason === "format-immutable")).toBe(true);

    // 4. 传入 content="" → 受控清空为空段落文档！
    await wrapper.setProps({ content: "" });
    await nextTick();
    expect(exposed.getText().trim()).toBe("");
    expect(editor.can().undo()).toBe(false);
  });

  it("B5：中文 IME composing 期间缓冲外部受控更新，compositionend 后自动对齐", async () => {
    const wrapper = await mountEditor(YanivInlineEditor, {
      content: "<p>拼音输入前</p>",
    });
    const editor = (
      wrapper.vm as unknown as {
        getEditor: () => NonNullable<
          ReturnType<InstanceType<typeof YanivInlineEditor>["getEditor"]>
        >;
      }
    ).getEditor();

    editor.view.dom.dispatchEvent(new CompositionEvent("compositionstart"));
    await wrapper.setProps({ content: "<p>外部权威修订</p>" });
    await nextTick();

    // IME 组词未结束前绝不强行打断替换 DOM
    expect(editor.getText()).toBe("拼音输入前");

    // 结束 IME 组词后自动应用缓冲修订
    editor.view.dom.dispatchEvent(new CompositionEvent("compositionend"));
    await flushPromises();
    await nextTick();
    expect(editor.getText()).toBe("外部权威修订");
  });

  it("B6：extraExtensions 递归守护 addExtensions() 深层子扩展只读事务，精准拦截重名/PluginKey 冲突并保留 lastGoodSnapshot 恢复", async () => {
    const sessionErrors: EditorSessionErrorDiagnostic[] = [];
    const sharedKey = new PluginKey("customConflictKey");

    const DeepChildExt = Extension.create({
      name: "deepChildExt",
      addCommands() {
        return {
          deepWrite:
            () =>
            ({ tr, dispatch }: { tr: any; dispatch?: (t: any) => void }) => {
              if (dispatch) dispatch(tr.insertText("非法只读写入", 1));
              return true;
            },
        } as never;
      },
    });
    const ParentBundleExt = Extension.create({
      name: "parentBundleExt",
      addExtensions() {
        return [DeepChildExt];
      },
    });

    const wrapper = await mountEditor(YanivInlineEditor, {
      extraExtensions: [{ key: "bundle", revision: 1, create: () => ParentBundleExt }],
      "onSession-error": (diag: EditorSessionErrorDiagnostic) => sessionErrors.push(diag),
    });

    const getEditor = () =>
      (
        wrapper.vm as unknown as {
          getEditor: () => ReturnType<InstanceType<typeof YanivInlineEditor>["getEditor"]>;
        }
      ).getEditor();

    const ed1 = getEditor()!;
    ed1.commands.setContent("<p>珍贵草稿</p>");
    const triggerSubWrite = () =>
      (ed1.commands as unknown as { deepWrite: () => boolean }).deepWrite();

    // 1. 切换 preview 模式后，深层 addExtensions() 子扩展发起的写入事务被只读守卫拦截！
    await wrapper.setProps({ mode: "preview" });
    await nextTick();
    triggerSubWrite();
    expect(ed1.getText()).toBe("珍贵草稿");

    await wrapper.setProps({ mode: "edit" });
    await nextTick();

    // 2. 注入 PluginKey 冲突扩展 → 精准报 extension-conflict，随后移除冲突扩展从 lastGoodSnapshot 无损恢复「珍贵草稿」！
    const KeyOwnerA = Extension.create({
      name: "keyOwnerA",
      addProseMirrorPlugins() {
        return [new Plugin({ key: sharedKey })];
      },
    });
    const KeyOwnerB = Extension.create({
      name: "keyOwnerB",
      addProseMirrorPlugins() {
        return [new Plugin({ key: sharedKey })];
      },
    });

    await wrapper.setProps({
      extraExtensions: [
        { key: "conflict-pair", revision: 2, create: () => [KeyOwnerA, KeyOwnerB] },
      ],
    });
    await flushPromises();
    await nextTick();

    expect(sessionErrors.some((e) => e.kind === "extension-conflict")).toBe(true);
    expect(wrapper.find(".yaniv-editor__error").exists()).toBe(true);

    // 修复配置移除冲突扩展 → 自动从 lastGoodSnapshot 无损找回「珍贵草稿」！
    await wrapper.setProps({
      extraExtensions: [{ key: "clean", revision: 3, create: () => KeyOwnerA }],
    });
    await flushPromises();
    await nextTick();
    await vi.waitFor(() => {
      expect(getEditor()).not.toBeNull();
    });
    expect(getEditor()!.getText()).toBe("珍贵草稿");
  });

  it("B6：文档已含无子原子节点（image）时关闭 gate 拒绝静默蒸发数据，报 content-incompatible 并在重开 gate 后完整恢复", async () => {
    const sessionErrors: EditorSessionErrorDiagnostic[] = [];
    const wrapper = await mountEditor(YanivInlineEditor, {
      toolbar: { textFormat: true, image: true },
      "onSession-error": (diag: EditorSessionErrorDiagnostic) => sessionErrors.push(diag),
    });

    const getEditor = () =>
      (
        wrapper.vm as unknown as {
          getEditor: () => ReturnType<InstanceType<typeof YanivInlineEditor>["getEditor"]>;
        }
      ).getEditor();

    getEditor()!
      .chain()
      .focus()
      .insertContent('<p>带图评论<img src="https://cdn.example.com/keep.png"></p>')
      .run();
    expect(getEditor()!.getHTML()).toContain("https://cdn.example.com/keep.png");

    // 运行时关闭 image gate → 触发 content-incompatible 保护，绝不静默蒸发图片
    await wrapper.setProps({ toolbar: { textFormat: true, image: false } });
    await flushPromises();
    await nextTick();

    const errDiag = sessionErrors.find((e) => e.kind === "content-incompatible");
    expect(errDiag).toBeDefined();
    expect(errDiag?.incompatibleNodes).toContain("image");

    // 重新打开 image gate → 图片与文字从 lastGoodSnapshot 100% 无损恢复！
    await wrapper.setProps({ toolbar: { textFormat: true, image: true } });
    await flushPromises();
    await nextTick();
    await vi.waitFor(() => {
      expect(getEditor()).not.toBeNull();
    });
    expect(getEditor()!.getHTML()).toContain("https://cdn.example.com/keep.png");
    expect(getEditor()!.getText()).toContain("带图评论");
  });

  it("H11 & H12：Intl.Segmenter 字素簇 maxLength 零静默裁剪 + 允许删减超长旧文 + 动态 maxLength/placeholder/editorProps 免 Session 重建", async () => {
    // 1. 纯函数 ZWJ 组合表情计数验证：家庭表情 1 + 肤色点赞 1 + 换行 1 + 2 字母 = 5
    expect(countGraphemes("👨‍👩‍👧‍👦👍🏽\nab")).toBe(5);

    const hostKeySpy = vi.fn(() => false);
    // 初始文档有 8 个字素，但 maxLength 设为 5 → 绝不静默裁剪旧数据！
    const wrapper = await mountEditor(YanivInlineEditor, {
      content: "<p>历史超长旧文👨‍👩‍👧‍👦!</p>",
      maxLength: 5,
      placeholder: "初始占位",
      editorProps: {
        attributes: { class: "host-custom-cls", "data-host-tag": "v1" },
        handleKeyDown: hostKeySpy,
      },
    });

    const exposed = wrapper.vm as unknown as {
      getEditor: () => NonNullable<ReturnType<InstanceType<typeof YanivInlineEditor>["getEditor"]>>;
      getCharacterCount: () => number;
    };
    const initialEditorInstance = exposed.getEditor();

    // 旧数据完整保留（8 字素：历 史 超 长 旧 文 👨‍👩‍👧‍👦 !）
    expect(exposed.getCharacterCount()).toBe(8);
    expect(initialEditorInstance.getText()).toBe("历史超长旧文👨‍👩‍👧‍👦!");

    // 核心类名 inline-prose 与宿主 host-custom-cls 深合并共存
    expect(initialEditorInstance.view.dom.classList.contains("inline-prose")).toBe(true);
    expect(initialEditorInstance.view.dom.classList.contains("host-custom-cls")).toBe(true);
    expect(initialEditorInstance.view.dom.getAttribute("data-host-tag")).toBe("v1");

    // 尝试继续新增输入 → 被 MaxLengthGuard 拦截
    initialEditorInstance.chain().focus("end").insertContent("新").run();
    expect(initialEditorInstance.getText()).toBe("历史超长旧文👨‍👩‍👧‍👦!");

    // 在超长旧文档中执行删减（删掉末尾 "!👨‍👩‍👧‍👦 旧文"，从 8 减至 4）→ 正常放行！
    initialEditorInstance.commands.deleteRange({
      from: 5,
      to: initialEditorInstance.state.doc.content.size - 1,
    });
    expect(exposed.getCharacterCount()).toBe(4);

    // 此时输入 1 个 7 码点的家庭 ZWJ Emoji（4 + 1 = 5 <= 5）→ 精确按 1 个字素放行！再输第 6 个则被拦！
    initialEditorInstance.chain().focus("end").insertContent("👨‍👩‍👧‍👦").run();
    expect(exposed.getCharacterCount()).toBe(5);
    initialEditorInstance.chain().focus("end").insertContent("X").run();
    expect(exposed.getCharacterCount()).toBe(5);

    // 动态调大 maxLength、动态切换 placeholder（含 "" 禁用）与 editorProps → 编辑器实例 0 重建！
    await wrapper.setProps({
      maxLength: 20,
      placeholder: "",
      editorProps: {
        attributes: { class: "host-custom-v2", "data-host-tag": "v2" },
        handleKeyDown: hostKeySpy,
      },
    });
    await nextTick();

    expect(exposed.getEditor()).toBe(initialEditorInstance);
    expect(initialEditorInstance.view.dom.classList.contains("inline-prose")).toBe(true);
    expect(initialEditorInstance.view.dom.classList.contains("host-custom-v2")).toBe(true);
    expect(initialEditorInstance.view.dom.getAttribute("data-host-tag")).toBe("v2");

    // 调大 maxLength 后立即可以继续输入
    initialEditorInstance.chain().focus("end").insertContent("OK").run();
    expect(exposed.getCharacterCount()).toBe(7);

    // 清空正文后验证 placeholder="" 确实禁用了 data-placeholder 装饰器，再切非空立即恢复
    initialEditorInstance.commands.clearContent();
    initialEditorInstance.commands.focus();
    await nextTick();
    expect(initialEditorInstance.view.dom.querySelector("[data-placeholder]")).toBeNull();

    await wrapper.setProps({ placeholder: "动态新占位" });
    await nextTick();
    expect(exposed.getEditor()).toBe(initialEditorInstance);
    expect(
      initialEditorInstance.view.dom
        .querySelector("[data-placeholder]")
        ?.getAttribute("data-placeholder"),
    ).toBe("动态新占位");
  });

  it("L2：仅开启 toolbar={ emoji: true } 时 Inline 工具栏正常显示，支持二维键盘网格导航及多码点 ZWJ 表情单步插入与单步撤销", async () => {
    const wrapper = await mountEditor(YanivInlineEditor, {
      locale: "en-US",
      toolbar: { emoji: true },
    });

    await flushPromises();
    await nextTick();

    // 仅开启 emoji 时工具栏可见且渲染了 Insert Emoji 按钮
    const toolbar = wrapper.find('[role="toolbar"]');
    expect(toolbar.exists()).toBe(true);
    const emojiTrigger = await vi.waitFor(() => {
      const btn = wrapper.find('button[aria-label="Insert Emoji"]');
      expect(btn.exists()).toBe(true);
      return btn;
    });

    // 打开 Emoji 面板，确认挂载于当前实例 overlay portal 内且具备英文无障碍 aria-label
    await emojiTrigger.trigger("click");
    await flushPromises();
    await nextTick();

    const portal = wrapper.find(".yaniv-editor__overlay-portal");
    const grid = portal.find('[role="grid"]');
    expect(grid.exists()).toBe(true);

    const cells = portal.findAll('[role="gridcell"]');
    expect(cells.length).toBeGreaterThanOrEqual(16);
    expect(cells[0].attributes("aria-label")).toContain("Grinning face");

    // 二维键盘导航：从 0 按 ArrowRight (-> 1) 再按 ArrowDown (-> 1 + 8 = 9)
    await cells[0].trigger("keydown", { key: "ArrowRight" });
    await nextTick();
    expect(cells[1].attributes("tabindex")).toBe("0");

    await cells[1].trigger("keydown", { key: "ArrowDown" });
    await nextTick();
    expect(cells[9].attributes("tabindex")).toBe("0");

    // 切换到 People & Gestures 分类，点击多码点家庭 ZWJ 表情 👨‍👩‍👧‍👦 插入并验证单步 undo 整颗撤销
    const tabs = portal.findAll('[role="tab"]');
    await tabs[1].trigger("click");
    await nextTick();

    const familyBtn = portal.findAll('[role="gridcell"]').find((b) => b.text().includes("👨‍👩‍👧‍👦"))!;
    expect(familyBtn).toBeDefined();

    const editor = (
      wrapper.vm as unknown as {
        getEditor: () => NonNullable<
          ReturnType<InstanceType<typeof YanivInlineEditor>["getEditor"]>
        >;
      }
    ).getEditor();

    await familyBtn.trigger("click");
    await flushPromises();
    await nextTick();

    expect(editor.getText()).toBe("👨‍👩‍👧‍👦");

    // 单步 undo 必须整颗撤销 7 码点 ZWJ 表情，不残留半截孤立码点
    editor.commands.undo();
    expect(editor.getText()).toBe("");

    // [Medium-7] 回归：即使从正文聚焦态点击带 mousedown.prevent 的 Emoji 按钮打开面板，按 Escape 关闭后焦点也必须 100% 归还 Emoji 触发按钮
    editor.commands.focus();
    await emojiTrigger.trigger("mousedown");
    await emojiTrigger.trigger("click");
    await flushPromises();
    await nextTick();

    const firstCell = portal.find('[role="gridcell"]');
    expect(firstCell.exists()).toBe(true);
    firstCell.element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    await flushPromises();
    await nextTick();
    expect(document.activeElement).toBe(emojiTrigger.element);
  });

  it("Blocker-1 & Medium-6 回归：受控模式下同步关闭 image gate 并切换合法纯文本新 content 时零死锁通过；切回 undefined 重建保留当前文档", async () => {
    const sessionErrors: EditorSessionErrorDiagnostic[] = [];
    const wrapper = await mountEditor(YanivInlineEditor, {
      toolbar: { textFormat: true, image: true },
      content: '<p>旧带图帖<img src="https://cdn.example.com/old.png"></p>',
      "onSession-error": (diag: EditorSessionErrorDiagnostic) => sessionErrors.push(diag),
    });

    const getEditor = () =>
      (
        wrapper.vm as unknown as {
          getEditor: () => ReturnType<InstanceType<typeof YanivInlineEditor>["getEditor"]>;
        }
      ).getEditor();

    expect(getEditor()!.getHTML()).toContain("https://cdn.example.com/old.png");

    // 同一轮更新中同时关闭 image gate 并切换受控内容为纯文本 → 以最新权威受控源校验通过，绝不误拿旧含图快照死锁！
    await wrapper.setProps({
      content: "<p>合法纯文本评论</p>",
      toolbar: { textFormat: true, image: false },
    });
    await flushPromises();
    await nextTick();
    await vi.waitFor(() => {
      expect(getEditor()).not.toBeNull();
    });

    expect(sessionErrors).toEqual([]);
    expect(getEditor()!.getText()).toBe("合法纯文本评论");

    // 将受控 content 切回 undefined 后再切换 locale 触发重建 → 绝不被默认占位冲掉会话文档
    const fullWrapper = await mountEditor(YanivEditor, {
      preset: "basic",
      contentFormat: "html",
      content: "<p>受控保留正文</p>",
    });
    const getFullEditor = () =>
      (
        fullWrapper.vm as unknown as {
          getEditor: () => ReturnType<InstanceType<typeof YanivEditor>["getEditor"]>;
        }
      ).getEditor();
    expect(getFullEditor()!.getText()).toBe("受控保留正文");

    await fullWrapper.setProps({ content: undefined });
    await nextTick();
    await fullWrapper.setProps({ locale: "en-US" });
    await flushPromises();
    await nextTick();
    await vi.waitFor(() => {
      expect(getFullEditor()).not.toBeNull();
    });
    expect(getFullEditor()!.getText()).toBe("受控保留正文");
  });

  it("Blocker-2 回归：初始未传 handleDOMEvents，运行期动态新增 mouseenter / focusin DOM 事件处理器时自动补绑监听器且零 Session 重建", async () => {
    const wrapper = await mountEditor(YanivInlineEditor, {
      content: "<p>动态 DOM 事件探测</p>",
    });
    const getEditor = () =>
      (
        wrapper.vm as unknown as {
          getEditor: () => NonNullable<
            ReturnType<InstanceType<typeof YanivInlineEditor>["getEditor"]>
          >;
        }
      ).getEditor();

    const initialEditor = getEditor();
    const mouseEnterSpy = vi.fn(() => false);

    await wrapper.setProps({
      editorProps: {
        handleDOMEvents: {
          mouseenter: mouseEnterSpy,
        },
      },
    });
    await nextTick();

    // 实例未重建，且运行期新注册的 mouseenter 已被 ProseMirror ensureListeners 真实绑定至 view.dom
    expect(getEditor()).toBe(initialEditor);
    initialEditor.view.dom.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
    expect(mouseEnterSpy).toHaveBeenCalledTimes(1);
  });

  it("High-1 回归：preset='full' 启用 UniqueID 时受控写入无 id 标题不污染 Undo 栈（can().undo()===false），且回传等价无 id 标题零事务短路", async () => {
    const wrapper = await mountEditor(YanivEditor, {
      preset: "full",
      contentFormat: "html",
      content: "<h1>产品概览</h1><p>核心参数</p>",
    });

    const getEditor = () =>
      (
        wrapper.vm as unknown as {
          getEditor: () => NonNullable<ReturnType<InstanceType<typeof YanivEditor>["getEditor"]>>;
        }
      ).getEditor();

    const editor = getEditor();
    // UniqueID 已为 h1 自动派生锚点 id，但 Undo 历史必须保持干净为空（严守不变量 #47）
    expect(editor.state.doc.firstChild?.attrs.id).toBeTruthy();
    expect(editor.can().undo()).toBe(false);

    // 用户编辑一次建立真实 Undo 历史，并把光标定位到标题中间
    editor.chain().focus().insertContentAt(2, "V2").run();
    expect(editor.can().undo()).toBe(true);
    editor.commands.setTextSelection(3);

    let docTxCount = 0;
    const onTx = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) docTxCount += 1;
    };
    editor.on("transaction", onTx);

    // 宿主回传语义完全等价但未携带 data-id 的 HTML → areDocsSemanticallyEqual 精确零事务短路！
    await wrapper.setProps({ content: "<h1>产V2品概览</h1><p>核心参数</p>" });
    await nextTick();
    await flushPromises();

    expect(docTxCount).toBe(0);
    expect(editor.state.selection.from).toBe(3);
    expect(editor.can().undo()).toBe(true);

    editor.off("transaction", onTx);
  });

  it("High-2 回归：IME 组词期间暂存受控修订后若发生 Session 重建，新会话首次 compositionend 绝不回放过期旧缓冲", async () => {
    const wrapper = await mountEditor(YanivInlineEditor, {
      locale: "zh-CN",
      content: "<p>初始文本</p>",
    });
    const getEditor = () =>
      (
        wrapper.vm as unknown as {
          getEditor: () => ReturnType<InstanceType<typeof YanivInlineEditor>["getEditor"]>;
        }
      ).getEditor();

    const oldEditor = getEditor()!;
    oldEditor.view.dom.dispatchEvent(new CompositionEvent("compositionstart"));
    // 组词期间宿主先推了一次旧修订，随后在重建前推了最新权威文本并切换 locale 触发重建
    await wrapper.setProps({ content: "<p>已过期的组词期旧修订</p>" });
    await nextTick();
    await wrapper.setProps({
      locale: "en-US",
      content: "<p>新会话权威内容</p>",
    });
    await flushPromises();
    await nextTick();
    await vi.waitFor(() => {
      expect(getEditor()).not.toBeNull();
      expect(getEditor()).not.toBe(oldEditor);
    });

    const newEditor = getEditor()!;
    expect(newEditor.getText()).toBe("新会话权威内容");

    // 用户在新会话输入新内容并触发首次中文输入法结束
    newEditor.chain().focus("end").insertContent("ABC").run();
    newEditor.view.dom.dispatchEvent(new CompositionEvent("compositionstart"));
    newEditor.view.dom.dispatchEvent(new CompositionEvent("compositionend"));
    await flushPromises();
    await nextTick();

    // 绝不被旧会话残留缓冲覆盖！
    expect(newEditor.getText()).toBe("新会话权威内容ABC");
  });

  it("High-4 & Medium-1 & Medium-5 回归：basic/inline 无 extraExtensions 时 preview 严格拦截写入；支持 .extend() this.parent() 子树；超长旧文档放行纯属性变更并发出 @max-length-exceed", async () => {
    // 1. High-4：零 extraExtensions 的 Inline 与 Full basic 在 preview 下均拦截 insertContent
    const inlinePreview = await mountEditor(YanivInlineEditor, {
      mode: "preview",
      content: "<p>只读评论</p>",
    });
    const inlineEd = (
      inlinePreview.vm as unknown as {
        getEditor: () => NonNullable<
          ReturnType<InstanceType<typeof YanivInlineEditor>["getEditor"]>
        >;
      }
    ).getEditor();
    inlineEd.commands.insertContent("非法篡改");
    expect(inlineEd.getText()).toBe("只读评论");

    const basicPreview = await mountEditor(YanivEditor, {
      preset: "basic",
      mode: "preview",
      initialContent: "<p>只读正文</p>",
    });
    const basicEd = (
      basicPreview.vm as unknown as {
        getEditor: () => NonNullable<ReturnType<InstanceType<typeof YanivEditor>["getEditor"]>>;
      }
    ).getEditor();
    basicEd.commands.insertContent("非法篡改");
    expect(basicEd.getText()).toBe("只读正文");

    // 2. Medium-1：通过 .extend() 使用 this.parent() 的复合扩展完整保留父子扩展
    const ChildA = Extension.create({ name: "inheritedChildA" });
    const ChildB = Extension.create({ name: "inheritedChildB" });
    const BaseBundle = Extension.create({
      name: "baseBundle",
      addExtensions() {
        return [ChildA];
      },
    });
    const DerivedBundle = BaseBundle.extend({
      name: "derivedBundle",
      addExtensions() {
        const self = this as unknown as { parent?: () => AnyExtension[] };
        return [...(self.parent?.() ?? []), ChildB];
      },
    });

    const extWrapper = await mountEditor(YanivInlineEditor, {
      extraExtensions: [{ key: "derived", revision: 1, create: () => DerivedBundle }],
    });
    const extEd = (
      extWrapper.vm as unknown as {
        getEditor: () => NonNullable<
          ReturnType<InstanceType<typeof YanivInlineEditor>["getEditor"]>
        >;
      }
    ).getEditor();
    const extNames = extEd.extensionManager.extensions.map((e) => e.name);
    expect(extNames).toContain("inheritedChildA");
    expect(extNames).toContain("inheritedChildB");

    // 3. Medium-5：超长历史旧文档中的折叠 ToggleBlock 允许切换 open 属性展开以便用户删字，而超限插字触发 @max-length-exceed
    const exceedEvents: Array<{ current: number; attempted: number; maxLength: number }> = [];
    const notionWrapper = await mountEditor(YanivEditor, {
      preset: "notion",
      maxLength: 4,
      contentFormat: "json",
      content: {
        type: "doc",
        content: [
          {
            type: "toggleBlock",
            attrs: { open: false },
            content: [{ type: "paragraph", content: [{ type: "text", text: "超长折叠块文本" }] }],
          },
        ],
      },
      "onMax-length-exceed": (payload: { current: number; attempted: number; maxLength: number }) =>
        exceedEvents.push(payload),
    });
    const notionEd = (
      notionWrapper.vm as unknown as {
        getEditor: () => NonNullable<ReturnType<InstanceType<typeof YanivEditor>["getEditor"]>>;
      }
    ).getEditor();

    expect(notionEd.state.doc.firstChild?.attrs.open).toBe(false);
    // 派发纯属性更新展开 ToggleBlock（字素数不变且无 ReplaceStep）→ 必须放行！
    notionEd.view.dispatch(notionEd.state.tr.setNodeMarkup(0, undefined, { open: true }));
    expect(notionEd.state.doc.firstChild?.attrs.open).toBe(true);

    // 尝试继续插入新文字 → 被拦截并触发 @max-length-exceed 事件！
    notionEd.chain().focus("end").insertContent("X").run();
    expect(exceedEvents.length).toBeGreaterThanOrEqual(1);
    expect(exceedEvents[0].maxLength).toBe(4);
    await flushPromises();
  });

  it("G6 惰性序列化：非受控且未监听 @update/@update-html 时高频输入 0 次调用 getJSON()/getHTML()；受控 JSON 同引用回传 O(1) 短路", async () => {
    // 1) 非受控且未绑定 @update / @update-html：连续输入零序列化开销
    const idleWrapper = await mountEditor(YanivEditor, {
      preset: "basic",
      initialContent: "<p>基线段落</p>",
    });
    const idleEd = (
      idleWrapper.vm as unknown as {
        getEditor: () => NonNullable<ReturnType<InstanceType<typeof YanivEditor>["getEditor"]>>;
      }
    ).getEditor();

    const jsonSpy = vi.spyOn(idleEd, "getJSON");
    const htmlSpy = vi.spyOn(idleEd, "getHTML");

    for (let i = 0; i < 10; i += 1) {
      idleEd.commands.insertContentAt(idleEd.state.doc.content.size - 1, String(i));
    }
    await flushPromises();
    expect(jsonSpy).toHaveBeenCalledTimes(0);
    expect(htmlSpy).toHaveBeenCalledTimes(0);

    // 2) 受控 HTML 模式且未监听 @update：高频输入仅调用 getHTML()，0 次冗余调用 getJSON()
    const emittedHtml: string[] = [];
    const htmlCtrlWrapper = await mountEditor(YanivEditor, {
      preset: "basic",
      contentFormat: "html",
      content: "<p>受控HTML</p>",
      "onUpdate:content": (val: string) => emittedHtml.push(val),
    });
    const htmlCtrlEd = (
      htmlCtrlWrapper.vm as unknown as {
        getEditor: () => NonNullable<ReturnType<InstanceType<typeof YanivEditor>["getEditor"]>>;
      }
    ).getEditor();

    const ctrlJsonSpy = vi.spyOn(htmlCtrlEd, "getJSON");
    const ctrlHtmlSpy = vi.spyOn(htmlCtrlEd, "getHTML");
    htmlCtrlEd.commands.insertContentAt(htmlCtrlEd.state.doc.content.size - 1, "!");
    await flushPromises();
    expect(ctrlJsonSpy).toHaveBeenCalledTimes(0);
    expect(ctrlHtmlSpy).toHaveBeenCalledTimes(1);
    expect(emittedHtml).toHaveLength(1);

    // 3) 红队 [H-2]：宿主原地突变同一 JSON 对象后回传绝不可误短路（必须感知变更并清洗）
    let latestJson: JSONContent = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "受控JSON" }] }],
    };
    const jsonCtrlWrapper = await mountEditor(YanivEditor, {
      preset: "basic",
      contentFormat: "json",
      content: latestJson,
      "onUpdate:content": (val: JSONContent) => {
        latestJson = val;
      },
    });
    const jsonCtrlEd = (
      jsonCtrlWrapper.vm as unknown as {
        getEditor: () => NonNullable<ReturnType<InstanceType<typeof YanivEditor>["getEditor"]>>;
      }
    ).getEditor();

    jsonCtrlEd.commands.insertContentAt(jsonCtrlEd.state.doc.content.size - 1, "A");
    await flushPromises();
    const docBeforeEcho = jsonCtrlEd.state.doc;
    const selBeforeEcho = jsonCtrlEd.state.selection.from;
    const dispatchSpy = vi.spyOn(jsonCtrlEd.view, "dispatch");

    // 语义等价回传：由 areDocsSemanticallyEqual 短路，0 事务不重置光标
    await jsonCtrlWrapper.setProps({ content: latestJson });
    await flushPromises();
    expect(dispatchSpy).toHaveBeenCalledTimes(0);
    expect(jsonCtrlEd.state.doc).toBe(docBeforeEcho);
    expect(jsonCtrlEd.state.selection.from).toBe(selBeforeEcho);

    // 同一对象被宿主原地突变后再以新内容强制通知（先切 undefined 再回传同一突变引用）：绝不短路丢失更新
    const mutatedRef = latestJson;
    mutatedRef.content![0].content![0].text = "被原地突变后的正文";
    await jsonCtrlWrapper.setProps({ content: undefined });
    await flushPromises();
    await jsonCtrlWrapper.setProps({ content: mutatedRef });
    await flushPromises();
    expect(jsonCtrlEd.getText()).toBe("被原地突变后的正文");

    // 4) 红队 [H-1]：HTML 受控 + @update 切非受控编辑后，再切回受控传旧 HTML 绝不可被脏缓存短路丢回滚
    let latestHtml = "<p>A1</p>";
    const htmlRollbackWrapper = await mountEditor(YanivEditor, {
      preset: "basic",
      contentFormat: "html",
      content: latestHtml,
      "onUpdate:content": (val: string) => {
        latestHtml = val;
      },
      onUpdate: () => {},
    });
    const htmlRollbackEd = (
      htmlRollbackWrapper.vm as unknown as {
        getEditor: () => NonNullable<ReturnType<InstanceType<typeof YanivEditor>["getEditor"]>>;
      }
    ).getEditor();
    htmlRollbackEd.commands.insertContentAt(htmlRollbackEd.state.doc.content.size - 1, "X");
    await flushPromises();
    const snapshotHtml = latestHtml;
    expect(snapshotHtml).toContain("A1X");

    // 切非受控继续编辑为 A1XY
    await htmlRollbackWrapper.setProps({ content: undefined });
    await flushPromises();
    htmlRollbackEd.commands.insertContentAt(htmlRollbackEd.state.doc.content.size - 1, "Y");
    await flushPromises();
    expect(htmlRollbackEd.getText()).toBe("A1XY");

    // 切回受控传入旧 snapshotHtml 回滚：必须成功回滚回 A1X
    await htmlRollbackWrapper.setProps({ content: snapshotHtml });
    await flushPromises();
    expect(htmlRollbackEd.getText()).toBe("A1X");

    // 5) 红队 [H-3]：YanivInlineEditor 受控未传 onUpdate:content prop 时不吞事件，且支持 onUpdateOnce
    const inlineCtrlWrapper = await mountEditor(YanivInlineEditor, {
      content: "<p>评论初值</p>",
    });
    const inlineCtrlEd = (
      inlineCtrlWrapper.vm as unknown as {
        getEditor: () => NonNullable<
          ReturnType<InstanceType<typeof YanivInlineEditor>["getEditor"]>
        >;
      }
    ).getEditor();
    inlineCtrlEd.commands.insertContentAt(inlineCtrlEd.state.doc.content.size - 1, "!");
    await flushPromises();
    expect(inlineCtrlWrapper.emitted("update:content")?.length).toBeGreaterThanOrEqual(1);

    const onceHits: unknown[] = [];
    const onceWrapper = await mountEditor(YanivEditor, {
      preset: "basic",
      initialContent: "<p>单次监听</p>",
      onUpdateOnce: (payload: unknown) => onceHits.push(payload),
    });
    const onceEd = (
      onceWrapper.vm as unknown as {
        getEditor: () => NonNullable<ReturnType<InstanceType<typeof YanivEditor>["getEditor"]>>;
      }
    ).getEditor();
    onceEd.commands.insertContentAt(onceEd.state.doc.content.size - 1, "1");
    await flushPromises();
    expect(onceHits).toHaveLength(1);
  });
});
