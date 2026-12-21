// @vitest-environment jsdom
/**
 * 页码统计只算页数，**不得触碰页面尺寸 token**；
 * 且必须通过 `.ProseMirror` 实例级 `ResizeObserver` + 单帧 `rAF` 合并测量（闭环 H2、M1 & G10）。
 */
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref, shallowRef } from "vue";

import { useEditorPagination } from "./useEditorPagination";

interface MockProseMirrorOptions {
  scrollHeight: number;
  clientHeight?: number;
  paddingTop?: string;
  paddingBottom?: string;
  hidden?: boolean;
}

const makeContainer = (
  opts: number | MockProseMirrorOptions,
): {
  container: HTMLElement;
  pm: HTMLElement;
  setMetrics: (patch: Partial<MockProseMirrorOptions>) => void;
} => {
  const normalized: MockProseMirrorOptions =
    typeof opts === "number" ? { scrollHeight: opts } : opts;

  const container = document.createElement("div");
  const pm = document.createElement("div");
  pm.className = "ProseMirror";

  let current = {
    scrollHeight: normalized.scrollHeight,
    clientHeight: normalized.clientHeight ?? Math.max(100, normalized.scrollHeight),
    paddingTop: normalized.paddingTop ?? "64px",
    paddingBottom: normalized.paddingBottom ?? "64px",
    hidden: normalized.hidden ?? false,
  };

  const syncDomProps = () => {
    pm.style.paddingTop = current.paddingTop;
    pm.style.paddingBottom = current.paddingBottom;
    Object.defineProperty(pm, "scrollHeight", {
      get: () => (current.hidden ? 0 : current.scrollHeight),
      configurable: true,
    });
    Object.defineProperty(pm, "clientHeight", {
      get: () => (current.hidden ? 0 : current.clientHeight),
      configurable: true,
    });
    Object.defineProperty(pm, "offsetParent", {
      get: () => (current.hidden ? null : container),
      configurable: true,
    });
  };

  syncDomProps();
  container.append(pm);
  document.body.append(container);

  return {
    container,
    pm,
    setMetrics: (patch) => {
      current = { ...current, ...patch };
      syncDomProps();
    },
  };
};

function flushAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("useEditorPagination（ResizeObserver + rAF 合并模型）", () => {
  it("不向容器写入任何 --ye-doc-* 内联变量", async () => {
    const { container } = makeContainer(2000);
    const scope = effectScope();
    const api = scope.run(() => useEditorPagination(ref(container)))!;
    api.calculatePages();
    await nextTick();
    await flushAnimationFrame();

    expect(container.getAttribute("style")).toBeNull();
    for (const token of [
      "--ye-doc-page-width",
      "--ye-doc-padding-top",
      "--ye-doc-padding-bottom",
      "--ye-doc-page-min-height",
    ]) {
      expect(container.style.getPropertyValue(token), token).toBe("");
    }
    scope.stop();
  });

  it("返回值里不再有 initPageCssVariables", () => {
    const { container } = makeContainer(100);
    const scope = effectScope();
    const api = scope.run(() => useEditorPagination(ref(container)))!;
    expect(Object.keys(api).sort()).toEqual(["calculatePages", "totalPages", "zoomLevel"]);
    scope.stop();
  });

  it("页数至少为 1，内容变高则由 ResizeObserver 自动归并单帧 rAF 更新页数", async () => {
    const resizeObserverHolder: { cb: ResizeObserverCallback | null } = { cb: null };
    const disconnectSpy = vi.fn();
    const origRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        resizeObserverHolder.cb = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {
        disconnectSpy();
      }
    };

    const rafSpy = vi.spyOn(globalThis, "requestAnimationFrame");

    try {
      const { container, setMetrics } = makeContainer({
        scrollHeight: 400,
        paddingTop: "64px",
        paddingBottom: "64px",
      });
      const scope = effectScope();
      const api = scope.run(() => useEditorPagination(ref(container)))!;
      await nextTick();
      await flushAnimationFrame();
      expect(api.totalPages.value).toBe(1);

      // 同一帧内连续触发 5 次 ResizeObserver 回调，必须合并为单次 requestAnimationFrame
      const beforeRafCount = rafSpy.mock.calls.length;
      setMetrics({ scrollHeight: 128 + 995 * 3 });
      for (let i = 0; i < 5; i += 1) {
        resizeObserverHolder.cb?.([], {} as ResizeObserver);
      }
      expect(rafSpy.mock.calls.length - beforeRafCount).toBe(1);

      await flushAnimationFrame();
      expect(api.totalPages.value).toBe(3);

      scope.stop();
      expect(disconnectSpy).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.ResizeObserver = origRO;
    }
  });

  it("v-show 隐藏态（offsetParent === null 或 clientHeight === 0）跳过更新并保留上次有效页数", async () => {
    const { container, setMetrics } = makeContainer({
      scrollHeight: 128 + 995 * 4,
      paddingTop: "64px",
      paddingBottom: "64px",
    });
    const scope = effectScope();
    const api = scope.run(() => useEditorPagination(ref(container)))!;
    await nextTick();
    await flushAnimationFrame();
    expect(api.totalPages.value).toBe(4);

    // 模拟 Session loading 期间 Chrome 容器被 v-show 置为 display: none
    setMetrics({ hidden: true });
    api.calculatePages();
    await flushAnimationFrame();
    expect(api.totalPages.value).toBe(4);

    scope.stop();
  });

  it("精确适配各外观上下 padding 切换，并对极端超大 padding 执行 Math.max(1, ...) 分母守卫", async () => {
    const appearance = ref<string>("default");
    // scrollHeight = 2060px：
    // - default 外观 padding 64+64=128 -> contentHeight=1932, pageContentHeight=995 -> ceil(1932/995) = 2 页
    // - word 外观 padding 96+96=192 -> contentHeight=1868, pageContentHeight=931 -> ceil(1868/931) = 3 页
    const { container, setMetrics } = makeContainer({
      scrollHeight: 2060,
      paddingTop: "64px",
      paddingBottom: "64px",
    });
    const scope = effectScope();
    const api = scope.run(() => useEditorPagination(ref(container), { appearance }))!;
    await nextTick();
    await flushAnimationFrame();
    expect(api.totalPages.value).toBe(2);

    setMetrics({ paddingTop: "96px", paddingBottom: "96px" });
    appearance.value = "word";
    await nextTick();
    await flushAnimationFrame();
    expect(api.totalPages.value).toBe(3);

    // 极端自定义外观：paddingTop + paddingBottom >= A4_HEIGHT_PX 时分母被守卫在 >= 1，绝不产生 NaN / Infinity / 负数
    setMetrics({ scrollHeight: 2500, paddingTop: "800px", paddingBottom: "800px" });
    appearance.value = "custom";
    await nextTick();
    await flushAnimationFrame();
    expect(Number.isFinite(api.totalPages.value)).toBe(true);
    expect(api.totalPages.value).toBeGreaterThanOrEqual(1);

    scope.stop();
  });

  it("容器里没有 .ProseMirror 或会话 generation 已过期时不抛错、不污染页数", async () => {
    const empty = document.createElement("div");
    let gen = 1;
    const { container, setMetrics } = makeContainer(400);
    const containerRef = ref<HTMLElement | null>(empty);
    const scope = effectScope();
    const api = scope.run(() =>
      useEditorPagination(containerRef, {
        getGeneration: () => gen,
      }),
    )!;
    api.calculatePages();
    await nextTick();
    await flushAnimationFrame();
    expect(api.totalPages.value).toBe(1);

    containerRef.value = container;
    await nextTick();
    await flushAnimationFrame();
    expect(api.totalPages.value).toBe(1);

    // 排队 rAF 后立刻推进会话 generation -> 该帧测量应被安全丢弃
    setMetrics({ scrollHeight: 5000 });
    api.calculatePages();
    gen = 2;
    await flushAnimationFrame();
    expect(api.totalPages.value).toBe(1);

    scope.stop();
  });
});

describe("分页口径与零击键同步监听护栏", () => {
  it("固定用 A4 高度，不去读外观的 --ye-doc-* token，且 FullEditorShell 不再绑定每次击键 update 算页", () => {
    const source = readFileSync("src/core/useEditorPagination.ts", "utf8");
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "");

    expect(code).toContain("A4_HEIGHT_PX");
    expect(code).toContain("ResizeObserver");
    expect(code).not.toMatch(/getPropertyValue\(\s*["'`]--ye-doc-/);
    expect(code).not.toContain("--ye-doc-page-min-height");

    const fullShellSource = readFileSync("src/core/shell/FullEditorShell.vue", "utf8");
    expect(fullShellSource).not.toContain("calculatePages");
    expect(fullShellSource).not.toMatch(/\.on\(\s*["']update["']/);
  });

  it("内置外观都没有画分页线的规则（页数因此是连续滚动下的 A4 打印页数估算）", () => {
    const appearances = ["default", "notion", "word", "shadcn"];
    for (const name of appearances) {
      const css = readFileSync(`src/appearance/styles/${name}.css`, "utf8");
      expect(css, `${name} 外观出现了分页线规则，页数口径需要重新讨论`).not.toMatch(
        /repeating-linear-gradient|page-break-after|break-after\s*:\s*page/,
      );
    }
  });

  it("editor.view.dom 晚于 watch 首拍挂入容器（模拟 Tiptap EditorContent 时序）时仍正确绑定 ResizeObserver 并计算页数", async () => {
    const detachedPm = document.createElement("div");
    detachedPm.className = "ProseMirror";
    Object.defineProperty(detachedPm, "scrollHeight", {
      configurable: true,
      get: () => 128 + 995 * 4,
    });
    Object.defineProperty(detachedPm, "clientHeight", {
      configurable: true,
      get: () => 1123,
    });
    Object.defineProperty(detachedPm, "offsetParent", {
      configurable: true,
      get: () => (detachedPm.isConnected ? document.body : null),
    });
    detachedPm.style.paddingTop = "64px";
    detachedPm.style.paddingBottom = "64px";

    const container = document.createElement("div");
    document.body.appendChild(container);

    const fakeEditor = {
      isDestroyed: false,
      view: { dom: detachedPm },
    } as unknown as import("@tiptap/vue-3").Editor;

    const editorRef = shallowRef<import("@tiptap/vue-3").Editor | null>(fakeEditor);
    const scope = effectScope();
    const api = scope.run(() => useEditorPagination(ref(container), { editor: editorRef }))!;

    try {
      await nextTick();
      // 此刻 detachedPm 尚未 appendChild 到 container，模拟下一拍 EditorContent 完成挂载
      container.appendChild(detachedPm);
      await new Promise((resolve) => setTimeout(resolve, 10));
      await flushAnimationFrame();

      expect(api.totalPages.value).toBe(4);
    } finally {
      scope.stop();
      container.remove();
    }
  });
});
