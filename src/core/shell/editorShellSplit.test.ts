// @vitest-environment jsdom
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { mount } from "@vue/test-utils";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { defineComponent, h, nextTick } from "vue";

import {
  useFindReplacePanel,
  type FindReplacePanelContext,
} from "@/components/editor/find-replace/useFindReplacePanel";
import {
  useOutlinePanel,
  type OutlinePanelContext,
} from "@/components/editor/outline/useOutlinePanel";
import { OVERLAY_PORTAL_CLASS } from "@/core/overlayPortal";
import FullEditorShell from "@/core/shell/FullEditorShell.vue";
import InlineEditorShell from "@/core/shell/InlineEditorShell.vue";
import { useBlockMenuHost, type BlockMenuHost } from "@/core/shell/useBlockMenuHost";
import YanivEditor from "@/core/YanivEditor.vue";
import YanivInlineEditor from "@/core/YanivInlineEditor.vue";
import { installBrowserStubs, mountEditor, unmountAll } from "@/testing/mountEditor";

beforeAll(installBrowserStubs);
afterEach(unmountAll);

describe("Full / Inline 壳层物理拆分契约（改进域一 · 阶段 1A）", () => {
  it("旧单体 EditorShell.vue 已彻底物理移除，零半新半旧兼容薄壳", () => {
    const legacyPath = resolve(process.cwd(), "src/core/shell/EditorShell.vue");
    expect(existsSync(legacyPath)).toBe(false);
  });

  it("双壳层模板静态契约：Overlay Portal 先于 Chrome 声明，且 Chrome 严守 v-show=\"sessionStatus !== 'loading'\"", () => {
    for (const relPath of [
      "src/core/shell/FullEditorShell.vue",
      "src/core/shell/InlineEditorShell.vue",
    ]) {
      const source = readFileSync(resolve(process.cwd(), relPath), "utf8");
      const portalIdx = source.indexOf("OVERLAY_PORTAL_CLASS");
      const chromeIdx = source.indexOf('class="yaniv-editor__chrome"');
      const skeletonIdx = source.indexOf('class="yaniv-editor__skeleton"');
      const errorIdx = source.indexOf('class="yaniv-editor__error"');

      expect(portalIdx, `${relPath} 缺少 Overlay Portal`).toBeGreaterThan(-1);
      expect(chromeIdx, `${relPath} Portal 必须先于 Chrome`).toBeGreaterThan(portalIdx);
      expect(skeletonIdx, `${relPath} Chrome 必须先于 Skeleton`).toBeGreaterThan(chromeIdx);
      expect(errorIdx, `${relPath} Skeleton 必须先于 Error`).toBeGreaterThan(skeletonIdx);

      // 锁死 Chrome 容器使用 v-show 而非 v-if
      expect(source).toMatch(
        /<div\s+v-show="sessionStatus !== 'loading'"\s+class="yaniv-editor__chrome"\s*>/,
      );
    }
  });

  it("运行时真实进入 sessionStatus === 'loading' 期间：Portal 第 1，Chrome 第 2 且保留 DOM (display: none)，Skeleton 第 3", async () => {
    // 先挂载就绪（语言包已落入缓存），随后切换 preset 触发真实异步 rebuild 进入 loading 态
    const readyFull = await mountEditor(YanivEditor, {
      mode: "edit",
      preset: "basic",
      zIndexBase: 2400,
    });

    // 切换 preset -> sessionKey 变化 -> rebuild() 同步置 status.value = 'loading'，并在 await nextTick / buildExtensions 处挂起
    void readyFull.setProps({ preset: "notion" });
    await nextTick();

    const fullRoot = readyFull.find(".yaniv-editor").element as HTMLElement;
    expect(fullRoot.classList.contains("document-layout")).toBe(true);
    expect(fullRoot.style.getPropertyValue("--ye-z-base")).toBe("2400");

    // 无条件断言真实处于 loading 态：骨架屏已挂载，且 Chrome 容器未被 v-if 卸载而是 display: none
    expect(readyFull.find(".yaniv-editor__skeleton").exists()).toBe(true);
    expect(readyFull.find(".yaniv-editor__chrome").exists()).toBe(true);

    const fullChildren = Array.from(fullRoot.children) as HTMLElement[];
    expect(fullChildren[0]?.className).toContain(OVERLAY_PORTAL_CLASS);
    expect(fullChildren[1]?.className).toContain("yaniv-editor__chrome");
    expect(fullChildren[1]?.style.display).toBe("none");
    expect(fullChildren[2]?.className).toContain("yaniv-editor__skeleton");

    // Inline 同样在运行期切换异步门控 toolbar（开启 image）进入真实 loading 态时保留 Chrome DOM
    const readyInline = await mountEditor(YanivInlineEditor, {
      mode: "edit",
      zIndexBase: 1800,
      toolbar: { textFormat: true },
    });

    void readyInline.setProps({ toolbar: { textFormat: true, image: true } });
    await nextTick();

    const inlineRoot = readyInline.find(".yaniv-editor").element as HTMLElement;
    expect(inlineRoot.classList.contains("yaniv-inline-editor")).toBe(true);
    expect(inlineRoot.style.getPropertyValue("--ye-z-base")).toBe("1800");
    expect(readyInline.find(".yaniv-editor__skeleton").exists()).toBe(true);
    expect(readyInline.find(".yaniv-editor__chrome").exists()).toBe(true);

    const inlineChildren = Array.from(inlineRoot.children) as HTMLElement[];
    expect(inlineChildren[0]?.className).toContain(OVERLAY_PORTAL_CLASS);
    expect(inlineChildren[1]?.className).toContain("yaniv-editor__chrome");
    expect(inlineChildren[1]?.style.display).toBe("none");
    expect(inlineChildren[2]?.className).toContain("yaniv-editor__skeleton");
  });

  it("FullEditorShell 根级同步注入 Outline / FindReplace / BlockMenuHost，且跨 edit↔preview 往返状态持久存活", async () => {
    let capturedOutline: OutlinePanelContext | undefined;
    let capturedFind: FindReplacePanelContext | undefined;
    let capturedBlockHost: BlockMenuHost | undefined;

    const ProbeChild = defineComponent({
      setup() {
        capturedOutline = useOutlinePanel();
        capturedFind = useFindReplacePanel();
        capturedBlockHost = useBlockMenuHost();
        return () => h("div", { class: "probe-child" });
      },
    });

    const wrapper = mount(FullEditorShell, {
      props: {
        fullProps: {
          mode: "edit",
          preset: "full",
          defaultOutlineExpanded: true,
        },
      },
      slots: {
        workspace: () => h(ProbeChild),
      },
    });

    // 子组件 setup 期即同步可读
    expect(capturedOutline).toBeDefined();
    expect(capturedOutline?.expanded.value).toBe(true);
    expect(capturedFind).toBeDefined();
    expect(capturedBlockHost).toBeDefined();

    capturedFind!.open();
    expect(capturedFind?.visible.value).toBe(true);

    // 切换至 preview 再切回 edit，根级 provide 引用与状态不因编辑 Chrome 卸载而丢失
    await wrapper.setProps({
      fullProps: {
        mode: "preview",
        preset: "full",
        defaultOutlineExpanded: true,
      },
    });
    await nextTick();
    await wrapper.setProps({
      fullProps: {
        mode: "edit",
        preset: "full",
        defaultOutlineExpanded: true,
      },
    });
    await nextTick();

    expect(capturedOutline?.expanded.value).toBe(true);
    expect(capturedFind?.visible.value).toBe(true);
    wrapper.unmount();
  });

  it("InlineEditorShell 零挂载 Full 专属面板上下文，且完整保留工具栏与受控 HTML 编辑能力", async () => {
    let outlineError = "";
    let findError = "";
    let blockHostError = "";

    const InlineProbe = defineComponent({
      setup() {
        try {
          useOutlinePanel();
        } catch (err) {
          outlineError = String(err);
        }
        try {
          useFindReplacePanel();
        } catch (err) {
          findError = String(err);
        }
        try {
          useBlockMenuHost();
        } catch (err) {
          blockHostError = String(err);
        }
        return () => h("span", { class: "inline-probe" });
      },
    });

    const probeWrapper = mount(InlineEditorShell, {
      props: {
        inlineProps: { mode: "edit" },
      },
      slots: {
        toolbar: () => h(InlineProbe),
      },
    });

    expect(outlineError).toContain("must be used within EditorShell");
    expect(findError).toContain("must be used within EditorShell");
    expect(blockHostError).toContain("must be used within EditorShell");
    probeWrapper.unmount();

    const fullMounted = await mountEditor(YanivEditor, {
      preset: "basic",
      initialContent: "<p>full split ok</p>",
    });
    expect(fullMounted.find(".ProseMirror").text()).toContain("full split ok");

    const inlineMounted = await mountEditor(YanivInlineEditor, {
      content: "<p>inline split ok</p>",
    });
    expect(inlineMounted.find(".ProseMirror").text()).toContain("inline split ok");
  });
});
