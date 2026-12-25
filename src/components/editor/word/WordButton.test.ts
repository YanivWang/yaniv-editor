// @vitest-environment jsdom

import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { defineComponent, h, ref } from "vue";

import {
  provideEditorRoot,
  provideOverlayPortal,
  provideSessionBlobRegistry,
} from "@/core/editorContext";
import { provideEditorLocale } from "@/core/infra/useEditorLocale";
import { EDITOR_ROOT_CLASS, OVERLAY_PORTAL_CLASS } from "@/core/overlayPortal";
import { installBrowserStubs, installLayoutStubs } from "@/testing/mountEditor";

import { DocxSecurityGuardError } from "./docxZipGuard";
import WordButton from "./WordButton.vue";

import type { WordImportResult } from "./wordImport";
import type { VueWrapper } from "@vue/test-utils";

const convertWordToHtml = vi.fn<(...args: unknown[]) => Promise<WordImportResult>>(async () => ({
  html: "<p>导入的内容</p>",
  messages: [],
  warnings: [],
  createdBlobUrls: [],
}));
const commitImportedWordHtml = vi.fn<(...args: unknown[]) => boolean>(() => true);
const revokeWordImportBlobUrls = vi.fn<(...args: unknown[]) => void>();

vi.mock("./wordImport", () => ({
  convertWordToHtml: (...args: unknown[]) => convertWordToHtml(...args),
  commitImportedWordHtml: (...args: unknown[]) => commitImportedWordHtml(...args),
  revokeWordImportBlobUrls: (...args: unknown[]) => revokeWordImportBlobUrls(...args),
  importWordFile: vi.fn(),
}));

beforeAll(() => {
  installBrowserStubs();
  installLayoutStubs();
});

const editors: Editor[] = [];
let wrapper: VueWrapper | null = null;

function mountButton(content: string) {
  const root = document.createElement("div");
  root.className = EDITOR_ROOT_CLASS;
  const portal = document.createElement("div");
  portal.className = OVERLAY_PORTAL_CLASS;
  root.append(portal);
  const host = document.createElement("div");
  root.append(host);
  document.body.append(root);

  const editor = new Editor({ element: host, extensions: [StarterKit], content });
  editors.push(editor);
  const registeredBlobs: string[] = [];

  wrapper = mount(
    defineComponent({
      setup() {
        provideEditorRoot(ref(root));
        provideOverlayPortal(ref(portal));
        provideEditorLocale(ref("zh-CN"));
        provideSessionBlobRegistry((u) => registeredBlobs.push(u));
        return () => h(WordButton, { editor });
      },
    }),
    { attachTo: document.body },
  );
  return { editor, wrapper, portal, registeredBlobs };
}

async function triggerUpload(w: VueWrapper) {
  const vm = w.findComponent(WordButton).vm as unknown as {
    handleImport: (file: File) => Promise<void>;
  };
  const file = new File(["x"], "a.docx");
  const promise = vm.handleImport(file);
  await flushPromises();
  return { file, promise };
}

function getVmState(w: VueWrapper) {
  return w.findComponent(WordButton).vm as unknown as {
    importMode: "insert" | "replace";
    replaceConfirmOpen: boolean;
    conflictConfirmOpen: boolean;
    importModalOpen: boolean;
    openImportModal: () => void;
    confirmReplaceImport: () => void;
    cancelReplaceImport: () => void;
    confirmConflictImport: () => void;
    cancelConflictImport: () => void;
  };
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  while (editors.length) editors.pop()?.destroy();
  document.body.innerHTML = "";
  convertWordToHtml.mockReset();
  convertWordToHtml.mockResolvedValue({
    html: "<p>导入的内容</p>",
    messages: [],
    warnings: [],
    createdBlobUrls: [],
  });
  commitImportedWordHtml.mockReset();
  commitImportedWordHtml.mockReturnValue(true);
  revokeWordImportBlobUrls.mockReset();
});

describe("Word 导入的覆盖确认与并发编辑冲突二次确认", () => {
  it("文档非空时先弹确认，不立即导入", async () => {
    const { wrapper: w } = mountButton("<p>我辛苦写的内容</p>");
    await triggerUpload(w);

    expect(getVmState(w).replaceConfirmOpen).toBe(true);
    expect(convertWordToHtml).not.toHaveBeenCalled();
  });

  it("确认后才真正转换并原子提交，关闭确认弹窗", async () => {
    const { editor, wrapper: w } = mountButton("<p>我辛苦写的内容</p>");
    const { file } = await triggerUpload(w);

    getVmState(w).confirmReplaceImport();
    await flushPromises();

    expect(convertWordToHtml).toHaveBeenCalledTimes(1);
    expect(convertWordToHtml.mock.calls[0][0]).toBe(file);
    expect(commitImportedWordHtml).toHaveBeenCalledTimes(1);
    expect(commitImportedWordHtml.mock.calls[0][0]).toBe(editor);
    expect(getVmState(w).replaceConfirmOpen).toBe(false);
  });

  it("取消则不导入且清空挂起文件，后续误点确认亦不会触发导入", async () => {
    const { wrapper: w } = mountButton("<p>我辛苦写的内容</p>");
    await triggerUpload(w);

    const vm = getVmState(w);
    vm.cancelReplaceImport();
    await flushPromises();

    expect(convertWordToHtml).not.toHaveBeenCalled();
    expect(vm.replaceConfirmOpen).toBe(false);

    vm.confirmReplaceImport();
    await flushPromises();
    expect(convertWordToHtml).not.toHaveBeenCalled();
  });

  it("空文档与纯空白文档直接导入，不弹覆盖确认", async () => {
    const { wrapper: w1 } = mountButton("<p></p>");
    await triggerUpload(w1);
    expect(getVmState(w1).replaceConfirmOpen).toBe(false);
    expect(convertWordToHtml).toHaveBeenCalledTimes(1);
    w1.unmount();

    const { wrapper: w2 } = mountButton("<p>   </p>");
    await triggerUpload(w2);
    expect(convertWordToHtml).toHaveBeenCalledTimes(2);
  });

  it("异步转换期间用户继续编辑文档：禁止静默覆盖，弹冲突二次确认，取消则回收 blob、确认才提交", async () => {
    let resolveConvert!: (res: WordImportResult) => void;
    convertWordToHtml.mockImplementationOnce(
      () =>
        new Promise<WordImportResult>((resolve) => {
          resolveConvert = resolve;
        }),
    );

    const { editor, wrapper: w } = mountButton("<p></p>");
    const vm = getVmState(w);
    vm.importModalOpen = true;

    const uploadPromise = (
      w.findComponent(WordButton).vm as unknown as { handleImport: (f: File) => Promise<void> }
    ).handleImport(new File(["x"], "slow.docx"));
    await flushPromises();

    // 异步转换挂起期间，用户在编辑器输入新内容
    editor.commands.insertContent("我在导入期间新写的段落");
    resolveConvert({
      html: "<p>迟到的 Word 内容</p>",
      messages: [],
      warnings: [],
      createdBlobUrls: ["blob:https://app.example.com/temp-1"],
    });
    await uploadPromise;
    await flushPromises();

    // 绝不静默提交，而是弹出冲突确认框
    expect(commitImportedWordHtml).not.toHaveBeenCalled();
    expect(vm.conflictConfirmOpen).toBe(true);

    // 点取消：回收临时 blob URL 且不覆盖用户新写的内容
    vm.cancelConflictImport();
    await flushPromises();
    expect(vm.conflictConfirmOpen).toBe(false);
    expect(revokeWordImportBlobUrls).toHaveBeenCalledWith(["blob:https://app.example.com/temp-1"]);
    expect(commitImportedWordHtml).not.toHaveBeenCalled();

    // 再测一次点击「覆盖写入」确认后才提交并关闭弹窗
    let resolveConvert2!: (res: WordImportResult) => void;
    convertWordToHtml.mockImplementationOnce(
      () =>
        new Promise<WordImportResult>((resolve) => {
          resolveConvert2 = resolve;
        }),
    );
    const { editor: ed2, wrapper: w2 } = mountButton("<p></p>");
    const vm2 = getVmState(w2);
    vm2.importModalOpen = true;
    const p2 = (
      w2.findComponent(WordButton).vm as unknown as { handleImport: (f: File) => Promise<void> }
    ).handleImport(new File(["x"], "slow2.docx"));
    await flushPromises();
    ed2.commands.insertContent("二次编辑");
    resolveConvert2({
      html: "<p>确认覆盖内容</p>",
      messages: [],
      warnings: [],
      createdBlobUrls: ["blob:https://app.example.com/temp-2"],
    });
    await p2;
    await flushPromises();
    expect(vm2.conflictConfirmOpen).toBe(true);

    vm2.confirmConflictImport();
    await flushPromises();
    expect(commitImportedWordHtml).toHaveBeenCalledTimes(1);
    expect(vm2.importModalOpen).toBe(false);
  });

  it("提交被拒写（committed=false）或安全预扫描拦截时保持弹窗打开并给出错误反馈", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    commitImportedWordHtml.mockReturnValueOnce(false);
    const { wrapper: w, portal } = mountButton("<p></p>");
    const vm = getVmState(w);
    vm.importModalOpen = true;

    await triggerUpload(w);
    expect(vm.importModalOpen).toBe(true);
    expect(portal.textContent).toContain("Word 文件导入失败");

    convertWordToHtml.mockRejectedValueOnce(
      new DocxSecurityGuardError("DOCX_IMAGE_PIXEL_LIMIT_EXCEEDED", "too many pixels"),
    );
    await triggerUpload(w);
    expect(vm.importModalOpen).toBe(true);
    expect(portal.textContent).toContain("安全结构或图片像素校验");
    errSpy.mockRestore();
  });

  it("仅含单个原子节点（<hr>）的文档判定为非空并弹覆盖确认；空 DOCX 不误报成功；并发新导入不被旧任务 finally 解锁", async () => {
    const { wrapper: wHr } = mountButton("<hr />");
    await triggerUpload(wHr);
    expect(getVmState(wHr).replaceConfirmOpen).toBe(true);
    wHr.unmount();

    // 空 DOCX 返回空 HTML 不误报成功，保持弹窗打开
    convertWordToHtml.mockResolvedValueOnce({
      html: "   ",
      messages: [],
      warnings: [],
      createdBlobUrls: [],
    });
    const { wrapper: wEmpty, portal: emptyPortal } = mountButton("<p></p>");
    const vmEmpty = getVmState(wEmpty);
    vmEmpty.importModalOpen = true;
    await triggerUpload(wEmpty);
    expect(vmEmpty.importModalOpen).toBe(true);
    expect(emptyPortal.textContent).toContain("Word 文件导入失败");
    wEmpty.unmount();

    // 竞态验证：旧导入被新导入 abort 后，旧导入 finally 绝不提前把 importing 置 false
    let resolveFirst!: (res: WordImportResult) => void;
    let resolveSecond!: (res: WordImportResult) => void;
    convertWordToHtml
      .mockImplementationOnce(
        () =>
          new Promise<WordImportResult>((r) => {
            resolveFirst = r;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<WordImportResult>((r) => {
            resolveSecond = r;
          }),
      );

    const { wrapper: wRace } = mountButton("<p></p>");
    const vmRace = wRace.findComponent(WordButton).vm as unknown as {
      importing: boolean;
      handleImport: (f: File) => Promise<void>;
    };
    const p1 = vmRace.handleImport(new File(["1"], "1.docx"));
    await flushPromises();
    expect(vmRace.importing).toBe(true);

    const p2 = vmRace.handleImport(new File(["2"], "2.docx"));
    await flushPromises();
    resolveFirst({ html: "<p>旧</p>", messages: [], warnings: [], createdBlobUrls: [] });
    await p1;
    await flushPromises();
    // 新导入仍在运行，importing 必须仍为 true
    expect(vmRace.importing).toBe(true);

    resolveSecond({ html: "<p>新</p>", messages: [], warnings: [], createdBlobUrls: [] });
    await p2;
    await flushPromises();
    expect(vmRace.importing).toBe(false);
  });
});

describe("Word 双模式导入（在光标处插入 / 替换整个文档）", () => {
  it("openImportModal 智能默认模式：非空文档默认 insert，空文档默认 replace", async () => {
    const { wrapper: wNonEmpty, portal: portalNonEmpty } = mountButton("<p>已有正文</p>");
    const vmNonEmpty = getVmState(wNonEmpty);
    vmNonEmpty.openImportModal();
    await flushPromises();

    expect(vmNonEmpty.importModalOpen).toBe(true);
    expect(vmNonEmpty.importMode).toBe("insert");
    const buttonsNonEmpty = Array.from(portalNonEmpty.querySelectorAll("button[aria-pressed]"));
    expect(buttonsNonEmpty).toHaveLength(2);
    expect(buttonsNonEmpty[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(buttonsNonEmpty[1]?.getAttribute("aria-pressed")).toBe("false");
    wNonEmpty.unmount();

    const { wrapper: wEmpty, portal: portalEmpty } = mountButton("<p></p>");
    const vmEmpty = getVmState(wEmpty);
    vmEmpty.openImportModal();
    await flushPromises();

    expect(vmEmpty.importMode).toBe("replace");
    const buttonsEmpty = Array.from(portalEmpty.querySelectorAll("button[aria-pressed]"));
    expect(buttonsEmpty[0]?.getAttribute("aria-pressed")).toBe("false");
    expect(buttonsEmpty[1]?.getAttribute("aria-pressed")).toBe("true");
  });

  it("非空文档默认 insert 模式直接按快照选区插入，不弹覆盖确认；切换至 replace 后才弹覆盖确认", async () => {
    const { editor, wrapper: w } = mountButton("<p>你好世界</p>");
    editor.commands.setTextSelection({ from: 2, to: 4 });
    const vm = getVmState(w);
    vm.openImportModal();
    await flushPromises();

    await triggerUpload(w);
    expect(vm.replaceConfirmOpen).toBe(false);
    expect(commitImportedWordHtml).toHaveBeenCalledTimes(1);
    expect(commitImportedWordHtml.mock.calls[0][2]).toMatchObject({
      mode: "insert",
      selection: { from: 2, to: 4 },
    });

    // 再次打开弹窗并切换为 replace 模式
    vm.openImportModal();
    vm.importMode = "replace";
    await flushPromises();
    await triggerUpload(w);

    expect(vm.replaceConfirmOpen).toBe(true);
    expect(commitImportedWordHtml).toHaveBeenCalledTimes(1);

    vm.confirmReplaceImport();
    await flushPromises();
    expect(commitImportedWordHtml).toHaveBeenCalledTimes(2);
    expect(commitImportedWordHtml.mock.calls[1][2]).toMatchObject({
      mode: "replace",
      selection: undefined,
    });
  });

  it("insert 模式下异步解析期间文档发生编辑：通过 transaction.mapping 映射选区并弹出插入冲突确认", async () => {
    let resolveConvert!: (res: WordImportResult) => void;
    convertWordToHtml.mockImplementationOnce(
      () =>
        new Promise<WordImportResult>((resolve) => {
          resolveConvert = resolve;
        }),
    );

    const { editor, wrapper: w, portal } = mountButton("<p>你好世界</p>");
    // 光标停在 "你好|世界"（pos = 3）
    editor.commands.setTextSelection(3);
    const vm = getVmState(w);
    vm.openImportModal();
    await flushPromises();

    const uploadPromise = (
      w.findComponent(WordButton).vm as unknown as { handleImport: (f: File) => Promise<void> }
    ).handleImport(new File(["x"], "insert-conflict.docx"));
    await flushPromises();

    // 在开头（pos = 1）插入 2 个字符“前置”，原 pos=3 应被精确映射到 pos=5
    editor.view.dispatch(editor.state.tr.insertText("前置", 1));

    resolveConvert({
      html: "<p>插入段落</p>",
      messages: [],
      warnings: [],
      createdBlobUrls: [],
    });
    await uploadPromise;
    await flushPromises();

    expect(vm.conflictConfirmOpen).toBe(true);
    expect(portal.textContent).toContain("继续插入");
    expect(commitImportedWordHtml).not.toHaveBeenCalled();

    vm.confirmConflictImport();
    await flushPromises();
    expect(commitImportedWordHtml).toHaveBeenCalledTimes(1);
    expect(commitImportedWordHtml.mock.calls[0][2]).toMatchObject({
      mode: "insert",
      selection: { from: 5, to: 5 },
    });
  });

  it("打开弹窗后、选文件前文档被外部修改：丢弃过期 savedSelection，改用当前最新选区", async () => {
    const { editor, wrapper: w } = mountButton("<p>旧文档</p>");
    editor.commands.setTextSelection(2);
    const vm = getVmState(w);
    vm.openImportModal();
    await flushPromises();

    // 选文件前文档内容已被外部更新且光标移动到新位置
    editor.commands.setContent("<p>全新的长一段正文内容</p>");
    editor.commands.setTextSelection(8);

    await triggerUpload(w);
    expect(commitImportedWordHtml).toHaveBeenCalledTimes(1);
    expect(commitImportedWordHtml.mock.calls[0][2]).toMatchObject({
      mode: "insert",
      selection: { from: 8, to: 8 },
    });
  });
});
