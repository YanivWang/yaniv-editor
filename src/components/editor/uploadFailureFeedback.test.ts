// @vitest-environment jsdom

/**
 * 本地上传失败必须给用户反馈。
 *
 * 当宿主的 `uploadImage` / `uploadVideo` 抛错、或返回了不合媒体白名单的地址时，
 * 必须在 overlay portal 内弹出 `messages.imageUploadFailed` / `videoUploadFailed` 提示，
 * 且不得向文档插入损坏或危险的媒体节点。
 */
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { defineComponent, h, nextTick, ref } from "vue";

import { provideEditorRoot, provideOverlayPortal } from "@/core/editorContext";
import { provideEditorLocale } from "@/core/infra/useEditorLocale";
import { EDITOR_ROOT_CLASS, OVERLAY_PORTAL_CLASS } from "@/core/overlayPortal";
import {
  installBrowserStubs,
  installLayoutStubs,
  waitForLocaleMessages,
} from "@/testing/mountEditor";

import ImageUpload from "./image/ImageUpload.vue";
import VideoUpload from "./video/VideoUpload.vue";

import type { VueWrapper } from "@vue/test-utils";
import type { Component } from "vue";

beforeAll(() => {
  installBrowserStubs();
  installLayoutStubs();
});

let editor: Editor | null = null;
let wrapper: VueWrapper | null = null;
let root: HTMLElement;
let portal: HTMLElement;
let localeCtx: { messages: { value: unknown } } | null = null;

async function mountUploader(
  component: Component,
  props: Record<string, unknown>,
  kind: "image" | "video",
): Promise<void> {
  const el = document.createElement("div");
  document.body.append(el);
  editor = new Editor({ element: el, extensions: [StarterKit], content: "<p>甲</p>" });

  const currentEditor = editor;
  wrapper = mount(
    defineComponent({
      setup() {
        root = document.createElement("div");
        root.className = EDITOR_ROOT_CLASS;
        portal = document.createElement("div");
        portal.className = OVERLAY_PORTAL_CLASS;
        root.append(portal);
        document.body.append(root);

        provideEditorRoot(ref(root));
        provideOverlayPortal(ref(portal));
        localeCtx = provideEditorLocale(ref<string | undefined>("zh-CN"));
        return () => h(component, { editor: currentEditor, ...props });
      },
    }),
    {
      attachTo: document.body,
    },
  );

  await waitForLocaleMessages(localeCtx!);
  await nextTick();

  // 打开真实的本地上传模态框（不打任何组件桩）
  if (kind === "image") {
    const dropdownBtn = (wrapper.element as HTMLElement).querySelector<HTMLElement>(
      ".ye-dropdown-btn",
    )!;
    dropdownBtn.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    dropdownBtn.click();
    await flushPromises();
    await nextTick();
    const localUploadItem = portal.querySelector<HTMLElement>('[role="menuitem"]');
    if (localUploadItem) {
      localUploadItem.click();
    }
  } else {
    (wrapper.element as HTMLElement).querySelector<HTMLElement>(".ye-toolbar-button")!.click();
  }
  await flushPromises();
  await nextTick();
}

async function runUpload(file: File): Promise<void> {
  const input = portal.querySelector<HTMLInputElement>(".ye-upload-dropzone__input");
  if (!input) {
    throw new Error("上传拖拽区 input 未在 overlay portal 内挂载");
  }
  Object.defineProperty(input, "files", {
    value: [file],
    configurable: true,
  });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await flushPromises();
  await nextTick();
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
});

describe("本地上传失败的反馈", () => {
  it("图片：宿主的上传回调抛错时弹提示且不插入图片", async () => {
    await mountUploader(
      ImageUpload,
      {
        uploadImage: async () => {
          throw new Error("网络错误");
        },
      },
      "image",
    );

    await runUpload(new File(["x"], "a.png", { type: "image/png" }));

    expect(portal.textContent).toContain("图片上传失败");
    expect(editor!.getHTML(), "失败时不该插入任何图片").toBe("<p>甲</p>");
  });

  it("图片：宿主返回不安全地址也算失败", async () => {
    await mountUploader(ImageUpload, { uploadImage: async () => "javascript:alert(1)" }, "image");

    await runUpload(new File(["x"], "a.png", { type: "image/png" }));

    expect(portal.textContent).toContain("图片上传失败");
    expect(editor!.getHTML()).toBe("<p>甲</p>");
  });

  it("视频：同样要提示，文案取视频那条", async () => {
    await mountUploader(
      VideoUpload,
      {
        uploadVideo: async () => {
          throw new Error("网络错误");
        },
      },
      "video",
    );

    await runUpload(new File(["x"], "a.mp4", { type: "video/mp4" }));

    expect(portal.textContent).toContain("视频上传失败");
  });

  it("上传成功时不弹失败提示", async () => {
    await mountUploader(
      ImageUpload,
      {
        uploadImage: async () => "https://cdn.example.com/a.png",
      },
      "image",
    );

    await runUpload(new File(["x"], "a.png", { type: "image/png" }));

    expect(portal.textContent).not.toContain("图片上传失败");
  });
});
