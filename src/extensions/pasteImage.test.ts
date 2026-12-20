// @vitest-environment jsdom

/**
 * 粘贴与拖拽图片（闭环 H10）：
 * 1. 让路的判断在同步阶段完成（Office HTML / skipInlineImagePasteFromOffice / 无图片 / 只读态绝不误吞剪贴板）；
 * 2. 接管后统一走 `executeImageUploadWorkflow`：
 *    - 传入 `uploadImage` 时调用宿主上传回调并经 `normalizeSafeMediaUrl` 白名单校验；
 *    - 未传 `uploadImage` 时生成 `blob:` 会话预览地址（严禁直塞 Base64 DataURL）；
 *    - 拒绝 `image/svg+xml` 与超出 `maxImageBytes` 的超大文件；
 *    - 异步上传期间用户继续打字时实时映射插入锚点，切换只读态或销毁后自动取消不越权改写。
 */
import ImageExtension from "@tiptap/extension-image";
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { EDITOR_ROOT_CLASS, OVERLAY_PORTAL_CLASS } from "@/core/overlayPortal";
import { installBrowserStubs, installLayoutStubs } from "@/testing/mountEditor";

import { PasteImage, type PasteImageOptions } from "./pasteImage";

import type { Plugin } from "@tiptap/pm/state";

beforeAll(() => {
  installBrowserStubs();
  installLayoutStubs();
});

let editor: Editor | null = null;
let portalEl: HTMLElement | null = null;

function createEditor(pasteOptions?: PasteImageOptions): Editor {
  const root = document.createElement("div");
  root.className = EDITOR_ROOT_CLASS;
  const portal = document.createElement("div");
  portal.className = OVERLAY_PORTAL_CLASS;
  const el = document.createElement("div");
  root.append(portal, el);
  document.body.append(root);
  portalEl = portal;

  editor = new Editor({
    element: el,
    extensions: [
      StarterKit,
      ImageExtension.configure({ inline: true, allowBase64: true }),
      pasteOptions ? PasteImage.configure(pasteOptions) : PasteImage,
    ],
    content: "<p>原有内容</p>",
  });
  return editor;
}

function pastePlugin(target: Editor): Plugin {
  const found = target.state.plugins.find((plugin) =>
    String((plugin as unknown as { key: string }).key).startsWith("pasteImage"),
  );
  if (!found) throw new Error("没有找到 pasteImage 插件");
  return found;
}

function handlePaste(target: Editor, event: ClipboardEvent): boolean {
  const handler = pastePlugin(target).props.handlePaste;
  return Boolean(handler?.call(pastePlugin(target), target.view, event, undefined as never));
}

function handleDrop(target: Editor, event: DragEvent, moved = false): boolean {
  const handler = pastePlugin(target).props.handleDrop;
  return Boolean(handler?.call(pastePlugin(target), target.view, event, undefined as never, moved));
}

interface FakeItem {
  type: string;
  file: File | null;
}

function pasteEvent(options: {
  items?: FakeItem[];
  html?: string;
  skipInlineImage?: boolean;
  noClipboardData?: boolean;
}): ClipboardEvent {
  const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
  const clipboardData = options.noClipboardData
    ? null
    : {
        getData: (format: string) => (format === "text/html" ? (options.html ?? "") : ""),
        items: (options.items ?? []).map((item) => ({
          type: item.type,
          getAsFile: () => item.file,
        })),
      };

  Object.defineProperty(event, "clipboardData", { value: clipboardData });
  if (options.skipInlineImage) {
    (
      event as ClipboardEvent & { skipInlineImagePasteFromOffice?: boolean }
    ).skipInlineImagePasteFromOffice = true;
  }
  return event;
}

function dropEvent(files: File[]): DragEvent {
  const event = new Event("drop", { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperty(event, "dataTransfer", {
    value: { files },
  });
  Object.defineProperty(event, "clientX", { value: 10 });
  Object.defineProperty(event, "clientY", { value: 10 });
  return event;
}

function pngFile(bytes = 3): File {
  return new File([new Uint8Array(bytes)], "a.png", { type: "image/png" });
}

async function flushAsync(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

afterEach(() => {
  editor?.destroy();
  editor = null;
  portalEl = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("什么时候让路", () => {
  it("没有 clipboardData 就不接管", () => {
    const target = createEditor();
    expect(handlePaste(target, pasteEvent({ noClipboardData: true }))).toBe(false);
  });

  it("剪贴板里没有图片就不接管", () => {
    const target = createEditor();
    const handled = handlePaste(
      target,
      pasteEvent({ items: [{ type: "text/plain", file: null }] }),
    );
    expect(handled).toBe(false);
  });

  it("item 声称是图片却拿不到文件时不接管（返回 true 会把内容吞掉）", () => {
    const target = createEditor();
    const handled = handlePaste(target, pasteEvent({ items: [{ type: "image/png", file: null }] }));
    expect(handled).toBe(false);
  });

  it("Office 结构化 HTML 让给 OfficePaste 流水线", () => {
    const target = createEditor();
    const handled = handlePaste(
      target,
      pasteEvent({
        items: [{ type: "image/png", file: pngFile() }],
        html: '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><p class="MsoNormal">x</p></body></html>',
      }),
    );
    expect(handled).toBe(false);
  });

  it("上游打了 skipInlineImagePasteFromOffice 标记时让路", () => {
    const target = createEditor();
    const handled = handlePaste(
      target,
      pasteEvent({ items: [{ type: "image/png", file: pngFile() }], skipInlineImage: true }),
    );
    expect(handled).toBe(false);
  });

  it("只读 preview 态不接管粘贴与拖拽", () => {
    const target = createEditor({ getIsEditable: () => false });
    expect(
      handlePaste(target, pasteEvent({ items: [{ type: "image/png", file: pngFile() }] })),
    ).toBe(false);
    expect(handleDrop(target, dropEvent([pngFile()]))).toBe(false);
  });

  it("普通网页 HTML 不算 Office，图片照常接管", () => {
    const target = createEditor();
    const handled = handlePaste(
      target,
      pasteEvent({
        items: [{ type: "image/png", file: pngFile() }],
        html: "<p>来自网页的一段话</p>",
      }),
    );
    expect(handled).toBe(true);
  });
});

describe("统一受控上传管线（H10）", () => {
  it("配置了 uploadImage 时调用宿主上传回调插入安全 URL，绝不塞 Base64 DataURL", async () => {
    const uploadSpy = vi.fn(async () => "https://cdn.example.com/pasted.png");
    const target = createEditor({ getUploadImage: () => uploadSpy });

    expect(
      handlePaste(target, pasteEvent({ items: [{ type: "image/png", file: pngFile() }] })),
    ).toBe(true);
    await flushAsync();

    expect(uploadSpy).toHaveBeenCalledTimes(1);
    const html = target.getHTML();
    expect(html).toContain('src="https://cdn.example.com/pasted.png"');
    expect(html).not.toContain("data:image");
    expect(html).toContain("原有内容");
  });

  it("未配置 uploadImage 时回退为 blob: 本地会话预览并发出警告，绝不直塞 Base64 DataURL", async () => {
    const createObjectUrlSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:https://example.com/local-preview-1");
    const target = createEditor({
      getLocaleText: (key) => (key === "messages.imageUploadNotConfigured" ? "未配置上传器" : key),
    });

    expect(
      handlePaste(target, pasteEvent({ items: [{ type: "image/png", file: pngFile() }] })),
    ).toBe(true);
    await flushAsync();

    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    const html = target.getHTML();
    expect(html).toContain('src="blob:https://example.com/local-preview-1"');
    expect(html).not.toContain("data:image");
    expect(portalEl?.textContent).toContain("未配置上传器");
  });

  it("异步上传期间用户继续打字时，实时映射锚点位置且不覆盖用户新输入的文本", async () => {
    let resolveUpload!: (url: string) => void;
    const target = createEditor({
      getUploadImage: () => () =>
        new Promise<string>((resolve) => {
          resolveUpload = resolve;
        }),
    });

    // 选中「原有内」（1..4）并粘贴图片
    target.commands.setTextSelection({ from: 1, to: 4 });
    handlePaste(target, pasteEvent({ items: [{ type: "image/png", file: pngFile() }] }));

    // 上传尚未返回时，用户在文档开头插入新前缀文本
    target.chain().insertContentAt(1, "前缀").run();

    resolveUpload("https://cdn.example.com/mapped.png");
    await flushAsync();

    const html = target.getHTML();
    expect(html).toContain('src="https://cdn.example.com/mapped.png"');
    expect(target.state.doc.textContent).toContain("前缀");
    expect(target.state.doc.textContent).toContain("容");
    expect(target.state.doc.textContent).not.toContain("原有内");
  });

  it("异步上传途中切换为只读态时自动取消，严禁越权改写文档", async () => {
    let editable = true;
    let resolveUpload!: (url: string) => void;
    const target = createEditor({
      getIsEditable: () => editable,
      getUploadImage: () => () =>
        new Promise<string>((resolve) => {
          resolveUpload = resolve;
        }),
    });

    handlePaste(target, pasteEvent({ items: [{ type: "image/png", file: pngFile() }] }));
    editable = false;
    resolveUpload("https://cdn.example.com/late.png");
    await flushAsync();

    expect(target.getHTML()).not.toContain("<img");
  });

  it("拦截 SVG 图片与超限大图并弹出错误提示，不调用 uploadImage", async () => {
    const uploadSpy = vi.fn(async () => "https://cdn.example.com/never.png");
    const target = createEditor({
      getUploadImage: () => uploadSpy,
      getMaxImageBytes: () => 1024,
      getLocaleText: (key) => key,
    });

    const svgFile = new File(["<svg onload=alert(1)>"], "evil.svg", { type: "image/svg+xml" });
    handlePaste(target, pasteEvent({ items: [{ type: "image/svg+xml", file: svgFile }] }));
    await flushAsync();
    expect(uploadSpy).not.toHaveBeenCalled();
    expect(portalEl?.textContent).toContain("messages.invalidImageFormat");

    const hugeFile = pngFile(2048);
    handleDrop(target, dropEvent([hugeFile]));
    await flushAsync();
    expect(uploadSpy).not.toHaveBeenCalled();
    expect(portalEl?.textContent).toContain("messages.imageTooLarge");
    expect(target.getHTML()).not.toContain("<img");
  });

  it("外部文件拖拽（handleDrop）走同一上传管线落盘，内部节点移动（moved=true）让路", async () => {
    const uploadSpy = vi.fn(async () => "https://cdn.example.com/dropped.png");
    const target = createEditor({ getUploadImage: () => uploadSpy });

    expect(handleDrop(target, dropEvent([pngFile()]), true)).toBe(false);
    expect(handleDrop(target, dropEvent([pngFile()]), false)).toBe(true);
    await flushAsync();

    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(target.getHTML()).toContain('src="https://cdn.example.com/dropped.png"');
  });

  it("High-3 & Low-2 回归：批量拖入或批量粘贴多张图片严格保持 [1, 2, 3] 原始正序且跟随并发输入锚点，本地 blob: 自动登记会话回收", async () => {
    let idx = 0;
    const resolvers: Array<(url: string) => void> = [];
    const target = createEditor({
      getUploadImage: () => (_file) =>
        new Promise<string>((resolve) => {
          resolvers.push(resolve);
        }),
    });

    // 光标定位至段尾（pos = 5，「原有内容」之后），一次性拖入 3 张图片
    target.commands.setTextSelection(5);
    const f1 = new File([new Uint8Array(3)], "1.png", { type: "image/png" });
    const f2 = new File([new Uint8Array(3)], "2.png", { type: "image/png" });
    const f3 = new File([new Uint8Array(3)], "3.png", { type: "image/png" });

    expect(handleDrop(target, dropEvent([f1, f2, f3]))).toBe(true);

    // 第 1 张图正在上传时，用户在段首并发插入「开头」两个字
    target.chain().insertContentAt(1, "开头").run();

    // 依次释放 3 张图片的上传结果
    while (idx < 3) {
      await flushAsync();
      const nextResolve = resolvers.shift();
      if (nextResolve) {
        idx += 1;
        nextResolve(`https://cdn.example.com/order-${idx}.png`);
      }
    }
    await flushAsync();

    const html = target.getHTML();
    // 1) 用户并发打字绝不被劈开
    expect(target.state.doc.textContent).toBe("开头原有内容");
    // 2) 3 张图片严格按 [order-1, order-2, order-3] 正序紧跟在「开头原有内容」之后（绝不倒置为 3, 2, 1）
    const i1 = html.indexOf("order-1.png");
    const i2 = html.indexOf("order-2.png");
    const i3 = html.indexOf("order-3.png");
    expect(i1).toBeGreaterThan(0);
    expect(i2).toBeGreaterThan(i1);
    expect(i3).toBeGreaterThan(i2);

    // 3) 批量剪贴板粘贴 2 张图片（未配 uploadImage）全部上传并登记会话 blob: 供卸载回收
    const registeredBlobs: string[] = [];
    let blobSeq = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(
      () => `blob:https://example.com/batch-${++blobSeq}`,
    );
    const blobEditor = createEditor({
      registerSessionBlobUrl: (u) => registeredBlobs.push(u),
    });
    expect(
      handlePaste(
        blobEditor,
        pasteEvent({
          items: [
            { type: "image/png", file: f1 },
            { type: "image/png", file: f2 },
          ],
        }),
      ),
    ).toBe(true);
    await flushAsync();

    expect(registeredBlobs).toEqual([
      "blob:https://example.com/batch-1",
      "blob:https://example.com/batch-2",
    ]);
    const blobHtml = blobEditor.getHTML();
    expect(blobHtml.indexOf("batch-1")).toBeLessThan(blobHtml.indexOf("batch-2"));
    blobEditor.destroy();
  });
});
