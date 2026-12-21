import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { defineComponent, effectScope, h, nextTick, ref } from "vue";

import CodeBlockLanguageBadge from "@/components/editor/code-block/CodeBlockLanguageBadge.vue";
import { provideOverlayPortal } from "@/core/editorContext";
import { provideEditorLocale } from "@/core/infra/useEditorLocale";
import { EDITOR_ROOT_CLASS, OVERLAY_PORTAL_CLASS } from "@/core/overlayPortal";
import { useEditorPagination } from "@/core/useEditorPagination";
import { DragHandleExtension } from "@/extensions/dragHandle/DragHandleExtension";
import { ResizableImage } from "@/extensions/resizableImage";
import { SearchReplace } from "@/extensions/search-replace/searchReplace";

/**
 * 异步句柄显式归属与卸载零泄漏守卫测试（闭环 G10 & 不变量 #52 / #56）。
 *
 * 严格遵循不变量 #56：按具体句柄 ID / 实例引用登记与销账，
 * 禁止仅用简单计数差掩盖「错销其他句柄、漏销在途句柄」的伪绿场景。
 */
function installAsyncHandleTracker() {
  const origRaf = globalThis.requestAnimationFrame;
  const origCaf = globalThis.cancelAnimationFrame;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const OrigResizeObserver = globalThis.ResizeObserver;

  let nextRafId = 10_000;
  const pendingRafCallbacks = new Map<number, FrameRequestCallback>();
  const scheduledRafIds: number[] = [];
  const cancelledRafIds: number[] = [];

  globalThis.requestAnimationFrame = (cb: FrameRequestCallback): number => {
    const id = ++nextRafId;
    pendingRafCallbacks.set(id, cb);
    scheduledRafIds.push(id);
    return id;
  };

  globalThis.cancelAnimationFrame = (id: number): void => {
    if (pendingRafCallbacks.delete(id)) {
      cancelledRafIds.push(id);
    }
  };

  const pendingTimeoutHandles = new Set<unknown>();
  const scheduledTimeouts: unknown[] = [];
  const clearedTimeouts: unknown[] = [];

  globalThis.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    const holder: { handle?: unknown } = {};
    const wrapped = (...cbArgs: unknown[]) => {
      pendingTimeoutHandles.delete(holder.handle);
      if (typeof handler === "function") {
        (handler as (...a: unknown[]) => void)(...cbArgs);
      }
    };
    const handle = origSetTimeout(wrapped, timeout, ...args);
    holder.handle = handle;
    pendingTimeoutHandles.add(handle);
    scheduledTimeouts.push(handle);
    return handle;
  }) as unknown as typeof globalThis.setTimeout;

  globalThis.clearTimeout = ((handle?: ReturnType<typeof origSetTimeout>) => {
    if (handle !== undefined && pendingTimeoutHandles.delete(handle)) {
      clearedTimeouts.push(handle);
    }
    origClearTimeout(handle);
  }) as unknown as typeof globalThis.clearTimeout;

  interface TrackedResizeObserverRecord {
    callback: ResizeObserverCallback;
    observed: Set<Element>;
    disconnected: boolean;
  }

  const resizeObservers = new Set<TrackedResizeObserverRecord>();

  class TrackedResizeObserver implements ResizeObserver {
    private readonly record: TrackedResizeObserverRecord;

    constructor(callback: ResizeObserverCallback) {
      this.record = {
        callback,
        observed: new Set<Element>(),
        disconnected: false,
      };
      resizeObservers.add(this.record);
    }

    observe(target: Element): void {
      this.record.disconnected = false;
      this.record.observed.add(target);
    }

    unobserve(target: Element): void {
      this.record.observed.delete(target);
    }

    disconnect(): void {
      this.record.observed.clear();
      this.record.disconnected = true;
    }
  }

  globalThis.ResizeObserver = TrackedResizeObserver;

  return {
    pendingRafCallbacks,
    scheduledRafIds,
    cancelledRafIds,
    pendingTimeoutHandles,
    scheduledTimeouts,
    clearedTimeouts,
    resizeObservers,
    flushOneRafFrame(timestamp = 16) {
      const snapshot = [...pendingRafCallbacks.entries()];
      for (const [id, cb] of snapshot) {
        if (pendingRafCallbacks.delete(id)) {
          cb(timestamp);
        }
      }
    },
    triggerResizeObservers() {
      for (const rec of resizeObservers) {
        if (!rec.disconnected && rec.observed.size > 0) {
          rec.callback([], {} as ResizeObserver);
        }
      }
    },
    activeObserverCount() {
      let count = 0;
      for (const rec of resizeObservers) {
        if (!rec.disconnected && rec.observed.size > 0) {
          count += 1;
        }
      }
      return count;
    },
    restore() {
      for (const handle of pendingTimeoutHandles) {
        origClearTimeout(handle as ReturnType<typeof origSetTimeout>);
      }
      pendingTimeoutHandles.clear();
      pendingRafCallbacks.clear();
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCaf;
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
      globalThis.ResizeObserver = OrigResizeObserver;
    },
  };
}

describe("异步句柄归属与销毁零泄漏守卫（G10 & 不变量 #52 / #56）", () => {
  let cleanupTracker: (() => void) | null = null;

  afterEach(() => {
    cleanupTracker?.();
    cleanupTracker = null;
    document.body.replaceChildren();
  });

  it("DragHandleExtension 连续挂载→打开块菜单调度定位 rAF→立即销毁循环零句柄残留", () => {
    const tracker = installAsyncHandleTracker();
    cleanupTracker = () => tracker.restore();

    for (let round = 0; round < 5; round += 1) {
      const root = document.createElement("div");
      root.className = EDITOR_ROOT_CLASS;
      const portal = document.createElement("div");
      portal.className = OVERLAY_PORTAL_CLASS;
      const host = document.createElement("div");
      root.append(portal, host);
      document.body.appendChild(root);

      const editor = new Editor({
        element: host,
        extensions: [StarterKit, DragHandleExtension],
        content: "<p>测试段落 A</p><p>测试段落 B</p>",
      });

      const firstParagraph = host.querySelector(".ProseMirror p") as HTMLElement;
      expect(firstParagraph).toBeTruthy();
      firstParagraph.getBoundingClientRect = () => ({
        left: 100,
        top: 80,
        right: 500,
        bottom: 110,
        width: 400,
        height: 30,
        x: 100,
        y: 80,
        toJSON: () => ({}),
      });

      editor.view.posAtCoords = () => ({ pos: 1, inside: 0 });

      firstParagraph.dispatchEvent(
        new MouseEvent("mousemove", {
          bubbles: true,
          clientX: 110,
          clientY: 95,
        }),
      );

      const handle = host.querySelector(".drag-handle") as HTMLButtonElement;
      expect(handle).toBeTruthy();
      handle.click();

      // 打开菜单（连同未刷新的首轮 portal 挂载 rAF）必须真实调度在途 rAF，销毁后全部按 ID 精确销账
      expect(tracker.pendingRafCallbacks.size).toBeGreaterThanOrEqual(1);
      const inFlightRafIds = [...tracker.pendingRafCallbacks.keys()];

      // 不等下一帧执行，直接销毁编辑器实例
      editor.destroy();
      root.remove();

      for (const id of inFlightRafIds) {
        expect(tracker.cancelledRafIds).toContain(id);
      }
      expect(tracker.pendingRafCallbacks.size).toBe(0);
    }
  });

  it("ResizableImage 连续挂载→触发 dragstart 克隆影像与 0ms setTimeout→立即销毁循环零定时器与孤儿 DOM 残留", () => {
    const tracker = installAsyncHandleTracker();
    cleanupTracker = () => tracker.restore();

    const samplePng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

    for (let round = 0; round < 5; round += 1) {
      const host = document.createElement("div");
      document.body.appendChild(host);

      const editor = new Editor({
        element: host,
        extensions: [StarterKit, ResizableImage.configure({ enableResize: true })],
        content: `<p><img src="${samplePng}" alt="sample" /></p>`,
      });

      const img = host.querySelector(".ProseMirror img") as HTMLImageElement;
      expect(img).toBeTruthy();

      const beforeTimeoutCount = tracker.scheduledTimeouts.length;
      const dragStartEvent = new Event("dragstart", { bubbles: true, cancelable: true });
      Object.defineProperty(dragStartEvent, "dataTransfer", {
        value: {
          effectAllowed: "none",
          files: [],
          clearData: () => {},
          setData: () => {},
          setDragImage: () => {},
        },
      });
      img.dispatchEvent(dragStartEvent);

      // 确认真实挂载了克隆影像并调度了 0ms 清理定时器（ProseMirror 自身 dragstart 不调度 0ms 影像定时器）
      expect(tracker.scheduledTimeouts.length).toBeGreaterThan(beforeTimeoutCount);
      const newHandles = tracker.scheduledTimeouts.slice(beforeTimeoutCount);
      const previewHandle = newHandles[0];
      expect(tracker.pendingTimeoutHandles.has(previewHandle)).toBe(true);
      expect(document.body.querySelectorAll(":scope > img").length).toBe(1);

      // 定时器触发前立即销毁实例
      editor.destroy();
      host.remove();

      expect(tracker.clearedTimeouts).toContain(previewHandle);
      expect(tracker.pendingTimeoutHandles.has(previewHandle)).toBe(false);
      expect(document.body.querySelectorAll(":scope > img").length).toBe(0);
    }
  });

  it("SearchReplace 调度焦点 rAF 后切 preview 或直接销毁均精确销账 pendingFocusRafId", () => {
    const tracker = installAsyncHandleTracker();
    cleanupTracker = () => tracker.restore();

    for (let round = 0; round < 4; round += 1) {
      const host = document.createElement("div");
      document.body.appendChild(host);

      const editor = new Editor({
        element: host,
        extensions: [StarterKit, SearchReplace],
        content: "<p>alpha beta alpha gamma</p>",
      });

      editor.commands.setSearchReplaceTerm("alpha");
      editor.commands.searchReplaceFindNext();

      expect(tracker.pendingRafCallbacks.size).toBe(1);
      const focusRafId = [...tracker.pendingRafCallbacks.keys()][0];

      if (round % 2 === 0) {
        // 偶数轮验证：退出编辑态（edit -> preview）时自动取消在途焦点 rAF
        editor.setEditable(false);
        expect(tracker.cancelledRafIds).toContain(focusRafId);
        expect(tracker.pendingRafCallbacks.size).toBe(0);
        editor.destroy();
      } else {
        // 奇数轮验证：直接销毁编辑器时 onDestroy 取消在途焦点 rAF
        editor.destroy();
        expect(tracker.cancelledRafIds).toContain(focusRafId);
        expect(tracker.pendingRafCallbacks.size).toBe(0);
      }

      host.remove();
    }
  });

  it("useEditorPagination 连续作用域挂载→ResizeObserver 调度 rAF→停止作用域零观察器与 rAF 残留", async () => {
    const tracker = installAsyncHandleTracker();
    cleanupTracker = () => tracker.restore();

    for (let round = 0; round < 5; round += 1) {
      const container = document.createElement("div");
      const pm = document.createElement("div");
      pm.className = "ProseMirror";
      container.appendChild(pm);
      document.body.appendChild(container);

      const containerRef = ref<HTMLElement | null>(container);
      const scope = effectScope();

      scope.run(() => {
        useEditorPagination(containerRef);
      });
      await nextTick();

      expect(tracker.activeObserverCount()).toBe(1);
      // 首轮 watch 已调度一笔 rAF，先刷掉它，再模拟 ResizeObserver 触发新的在途 rAF
      tracker.flushOneRafFrame();
      expect(tracker.pendingRafCallbacks.size).toBe(0);

      tracker.triggerResizeObservers();
      expect(tracker.pendingRafCallbacks.size).toBe(1);
      const resizeRafId = [...tracker.pendingRafCallbacks.keys()][0];

      scope.stop();
      container.remove();

      expect(tracker.activeObserverCount()).toBe(0);
      expect(tracker.cancelledRafIds).toContain(resizeRafId);
      expect(tracker.pendingRafCallbacks.size).toBe(0);
    }
  });

  it("CodeBlockLanguageBadge 激活观测与缩放过渡帧循环后卸载 100% 释放 ResizeObserver 与双路 rAF", async () => {
    const tracker = installAsyncHandleTracker();
    cleanupTracker = () => tracker.restore();

    for (let round = 0; round < 3; round += 1) {
      const workspace = document.createElement("div");
      workspace.className = "editor-container";
      const pages = document.createElement("div");
      pages.className = "document-pages";
      const editorMount = document.createElement("div");
      const portalEl = document.createElement("div");
      pages.appendChild(editorMount);
      workspace.appendChild(pages);
      workspace.appendChild(portalEl);
      document.body.appendChild(workspace);

      const editor = new Editor({
        element: editorMount,
        extensions: [StarterKit],
        content: "<pre><code>const x = 1;</code></pre>",
      });

      // 将光标置入代码块内，使角标可见并激活 ResizeObserver
      editor.commands.setTextSelection(2);

      const HostWrapper = defineComponent({
        setup() {
          provideEditorLocale(ref("zh-CN"));
          provideOverlayPortal(ref(portalEl));
          return () =>
            h(CodeBlockLanguageBadge, {
              editor,
              container: workspace,
              zoomLevel: 100,
            });
        },
      });

      const wrapper = mount(HostWrapper, { attachTo: pages });
      await nextTick();
      tracker.flushOneRafFrame();

      expect(tracker.activeObserverCount()).toBe(1);

      // 同时触发缩放 CSS transition 跟踪帧 + 常规 transaction 定位帧
      const transitionStart = new Event("transitionstart");
      Object.defineProperty(transitionStart, "propertyName", { value: "transform" });
      pages.dispatchEvent(transitionStart);
      editor.view.dispatch(editor.state.tr.setMeta("probe", round));

      expect(tracker.pendingRafCallbacks.size).toBeGreaterThanOrEqual(2);
      const inFlightIds = [...tracker.pendingRafCallbacks.keys()];

      wrapper.unmount();
      editor.destroy();
      workspace.remove();

      for (const id of inFlightIds) {
        expect(tracker.cancelledRafIds).toContain(id);
      }
      expect(tracker.pendingRafCallbacks.size).toBe(0);
      expect(tracker.activeObserverCount()).toBe(0);
    }
  });
});
