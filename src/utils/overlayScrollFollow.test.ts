import { NodeSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isRectOutsideEditorClip, resolveFloatingMenuPosition } from "./floatingMenuPosition";
import {
  collectEditorClippingBoundaries,
  createBubbleScrollTarget,
  createEditorSelectionVirtualElement,
  isScrollEventRelevantToRoot,
  resolveEditorClipContainer,
  subscribeEditorScroll,
} from "./overlayScrollFollow";

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON() {
      return { left, top, width, height };
    },
  };
}

describe("overlayScrollFollow", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  describe("isScrollEventRelevantToRoot（多实例与非正文区域物理隔离）", () => {
    it("编辑器正文滚动容器与外层祖先相关，兄弟实例、overlay portal 与大纲栏严格隔离", () => {
      const hostScroll = document.createElement("div");
      const rootA = document.createElement("div");
      const docContainerA = document.createElement("div");
      docContainerA.className = "document-container";
      const proseA = document.createElement("div");
      proseA.className = "ProseMirror";
      const codeScrollA = document.createElement("pre");
      proseA.appendChild(codeScrollA);
      docContainerA.appendChild(proseA);

      const overlayPortalA = document.createElement("div");
      overlayPortalA.className = "yaniv-editor__overlay-portal";
      const pickerListA = document.createElement("div");
      overlayPortalA.appendChild(pickerListA);

      const outlineRailA = document.createElement("aside");
      outlineRailA.className = "document-body__outline-rail";
      const outlineListA = document.createElement("div");
      outlineRailA.appendChild(outlineListA);

      rootA.append(docContainerA, overlayPortalA, outlineRailA);
      hostScroll.appendChild(rootA);

      const rootB = document.createElement("div");
      const docContainerB = document.createElement("div");
      docContainerB.className = "document-container";
      rootB.appendChild(docContainerB);

      document.body.append(hostScroll, rootB);

      expect(isScrollEventRelevantToRoot(window, rootA)).toBe(true);
      expect(isScrollEventRelevantToRoot(document, rootA)).toBe(true);
      expect(isScrollEventRelevantToRoot(docContainerA, rootA)).toBe(true);
      expect(isScrollEventRelevantToRoot(codeScrollA, rootA)).toBe(true);
      expect(isScrollEventRelevantToRoot(hostScroll, rootA)).toBe(true);

      // 自身浮层列表（斜杠/提及/子菜单）与大纲面板滚动绝不误判为正文滚动
      expect(isScrollEventRelevantToRoot(overlayPortalA, rootA)).toBe(false);
      expect(isScrollEventRelevantToRoot(pickerListA, rootA)).toBe(false);
      expect(isScrollEventRelevantToRoot(outlineRailA, rootA)).toBe(false);
      expect(isScrollEventRelevantToRoot(outlineListA, rootA)).toBe(false);

      // 兄弟编辑器 B 的滚动绝不干扰 A
      expect(isScrollEventRelevantToRoot(docContainerB, rootA)).toBe(false);
      expect(isScrollEventRelevantToRoot(rootB, rootA)).toBe(false);
      expect(isScrollEventRelevantToRoot(null, rootA)).toBe(false);
    });
  });

  describe("subscribeEditorScroll 与 createBubbleScrollTarget（捕获级滚动 + rAF 合帧 + 零泄漏）", () => {
    it("内部 .document-container 滚动经捕获阶段触发，同一帧合帧，visualViewport 与 stop() 对称解绑", () => {
      const root = document.createElement("div");
      const docContainer = document.createElement("div");
      docContainer.className = "document-container";
      root.appendChild(docContainer);
      document.body.appendChild(root);

      const vvAdd = vi.fn();
      const vvRemove = vi.fn();
      const origVV = Object.getOwnPropertyDescriptor(window, "visualViewport");
      Object.defineProperty(window, "visualViewport", {
        configurable: true,
        value: { addEventListener: vvAdd, removeEventListener: vvRemove },
      });

      try {
        const rafQueue: FrameRequestCallback[] = [];
        let nextRafId = 0;
        vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
          rafQueue.push(cb);
          nextRafId += 1;
          return nextRafId;
        });
        const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

        const onUpdate = vi.fn();
        const stop = subscribeEditorScroll(() => root, onUpdate);

        expect(vvAdd).toHaveBeenCalledWith("scroll", expect.any(Function), { passive: true });
        expect(vvAdd).toHaveBeenCalledWith("resize", expect.any(Function), { passive: true });

        docContainer.dispatchEvent(new Event("scroll", { bubbles: false }));
        docContainer.dispatchEvent(new Event("scroll", { bubbles: false }));
        docContainer.dispatchEvent(new Event("scroll", { bubbles: false }));

        expect(onUpdate).not.toHaveBeenCalled();
        expect(rafQueue).toHaveLength(1);

        rafQueue.shift()!(16);
        expect(onUpdate).toHaveBeenCalledTimes(1);

        docContainer.dispatchEvent(new Event("scroll", { bubbles: false }));
        expect(rafQueue).toHaveLength(1);
        stop();
        expect(cancelSpy).toHaveBeenCalledWith(2);
        expect(vvRemove).toHaveBeenCalledWith("scroll", expect.any(Function));
        expect(vvRemove).toHaveBeenCalledWith("resize", expect.any(Function));

        docContainer.dispatchEvent(new Event("scroll", { bubbles: false }));
        expect(onUpdate).toHaveBeenCalledTimes(1);
      } finally {
        if (origVV) {
          Object.defineProperty(window, "visualViewport", origVV);
        } else {
          delete (window as unknown as { visualViewport?: unknown }).visualViewport;
        }
      }
    });

    it("无 requestAnimationFrame 或 visualViewport === null 时优雅同步退化不抛错", () => {
      const root = document.createElement("div");
      const docContainer = document.createElement("div");
      docContainer.className = "document-container";
      root.appendChild(docContainer);
      document.body.appendChild(root);

      const origRaf = globalThis.requestAnimationFrame;
      const origVV = Object.getOwnPropertyDescriptor(window, "visualViewport");
      Object.defineProperty(window, "visualViewport", { configurable: true, value: null });
      (globalThis as unknown as { requestAnimationFrame?: unknown }).requestAnimationFrame =
        undefined;

      try {
        const onUpdate = vi.fn();
        const stop = subscribeEditorScroll(() => root, onUpdate);
        docContainer.dispatchEvent(new Event("scroll", { bubbles: false }));
        expect(onUpdate).toHaveBeenCalledTimes(1);
        stop();
      } finally {
        (globalThis as unknown as { requestAnimationFrame?: unknown }).requestAnimationFrame =
          origRaf;
        if (origVV) {
          Object.defineProperty(window, "visualViewport", origVV);
        } else {
          delete (window as unknown as { visualViewport?: unknown }).visualViewport;
        }
      }
    });

    it("createBubbleScrollTarget 支持函数/handleEvent 监听器，且 dispose() 彻底阻断竞态注册与泄漏", () => {
      const rootA = document.createElement("div");
      const docContainerA = document.createElement("div");
      rootA.appendChild(docContainerA);

      const rootB = document.createElement("div");
      const docContainerB = document.createElement("div");
      rootB.appendChild(docContainerB);
      document.body.append(rootA, rootB);

      vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
        cb(16);
        return 1;
      });

      const { target, dispose } = createBubbleScrollTarget(() => rootA);
      const fnListener = vi.fn();
      const objListener = { handleEvent: vi.fn() };

      target.addEventListener("scroll", fnListener);
      target.addEventListener("scroll", objListener);

      docContainerB.dispatchEvent(new Event("scroll", { bubbles: false }));
      expect(fnListener).not.toHaveBeenCalled();
      expect(objListener.handleEvent).not.toHaveBeenCalled();

      docContainerA.dispatchEvent(new Event("scroll", { bubbles: false }));
      expect(fnListener).toHaveBeenCalledTimes(1);
      expect(objListener.handleEvent).toHaveBeenCalledTimes(1);

      target.removeEventListener("scroll", fnListener);
      docContainerA.dispatchEvent(new Event("scroll", { bubbles: false }));
      expect(fnListener).toHaveBeenCalledTimes(1);
      expect(objListener.handleEvent).toHaveBeenCalledTimes(2);

      // dispose 释放全部残留监听器并拒收后续竞态注册（如异步 BubbleMenu 卸载后 nextTick registerPlugin）
      dispose();
      const lateListener = vi.fn();
      target.addEventListener("scroll", lateListener);
      docContainerA.dispatchEvent(new Event("scroll", { bubbles: false }));
      expect(objListener.handleEvent).toHaveBeenCalledTimes(2);
      expect(lateListener).not.toHaveBeenCalled();
    });
  });

  describe("裁剪边界收集、Inline 隔离、overflow-x 豁免与极高块钳制", () => {
    it("收集 .document-container 与外层纵向裁剪祖先，忽略纯 overflow-x: clip 布局壳与 .yaniv-inline-editor 装饰圆角根", () => {
      const xClipShell = document.createElement("div");
      xClipShell.style.overflowX = "clip";
      xClipShell.style.overflowY = "visible";

      const outerModal = document.createElement("div");
      outerModal.style.overflowY = "auto";
      const root = document.createElement("div");
      root.className = "yaniv-editor";
      const docContainer = document.createElement("div");
      docContainer.className = "document-container";
      docContainer.style.overflowY = "auto";
      root.appendChild(docContainer);
      outerModal.appendChild(root);
      xClipShell.appendChild(outerModal);
      document.body.appendChild(xClipShell);

      vi.spyOn(outerModal, "getBoundingClientRect").mockReturnValue(makeRect(0, 60, 1000, 700));
      vi.spyOn(docContainer, "getBoundingClientRect").mockReturnValue(makeRect(20, 120, 900, 500));

      expect(resolveEditorClipContainer(root)).toBe(docContainer);
      const boundaries = collectEditorClippingBoundaries(root);
      expect(Array.isArray(boundaries)).toBe(true);
      expect(boundaries).toContain(docContainer);
      expect(boundaries).toContain(outerModal);
      expect(boundaries).not.toContain(xClipShell);

      // 可视区纵坐标 [120, 620]，横坐标 [20, 920]
      expect(isRectOutsideEditorClip(makeRect(100, 200, 300, 100), root)).toBe(false);
      expect(isRectOutsideEditorClip(makeRect(100, 50, 300, 120), root)).toBe(false);
      expect(isRectOutsideEditorClip(makeRect(100, 10, 300, 110), root)).toBe(true);
      expect(isRectOutsideEditorClip(makeRect(100, 620, 300, 100), root)).toBe(true);

      // 零宽折叠光标紧贴左边界 left === 20 不应误判出界
      expect(isRectOutsideEditorClip(makeRect(20, 200, 0, 20), root)).toBe(false);
      expect(isRectOutsideEditorClip(makeRect(19, 200, 0, 20), root)).toBe(true);

      // 极高块顶边已滚到顶栏上方（y = 40 < clipTop 120），传入 clipRoot 后菜单绝不盖住顶栏
      const clamped = resolveFloatingMenuPosition({
        x: 100,
        y: 40,
        menuWidth: 200,
        menuHeight: 160,
        clipRoot: root,
      });
      expect(clamped.y).toBeGreaterThanOrEqual(120 + 8);

      // YanivInlineEditor 自身 overflow: hidden 不应被收进裁剪边界；内部 __body 可滚动时才收录
      const inlineRoot = document.createElement("div");
      inlineRoot.className = "yaniv-inline-editor";
      inlineRoot.style.overflow = "hidden";
      const inlineBody = document.createElement("div");
      inlineBody.className = "yaniv-inline-editor__body";
      inlineBody.style.overflowY = "visible";
      inlineRoot.appendChild(inlineBody);
      document.body.appendChild(inlineRoot);

      expect(resolveEditorClipContainer(inlineRoot)).toBeNull();
      expect(collectEditorClippingBoundaries(inlineRoot)).toBe("clippingAncestors");

      inlineBody.style.overflowY = "auto";
      expect(resolveEditorClipContainer(inlineRoot)).toBe(inlineBody);
      expect(collectEditorClippingBoundaries(inlineRoot)).toEqual([inlineBody]);
    });
  });

  describe("createEditorSelectionVirtualElement", () => {
    it("NodeSelection 选中含公式的容器块时，仅匹配自身或直接子 wrapper，不误绑深层公式子节点", () => {
      const callout = document.createElement("div");
      callout.className = "callout-block";
      const nestedP = document.createElement("p");
      const nestedMath = document.createElement("span");
      nestedMath.setAttribute("data-node-view-wrapper", "");
      nestedP.appendChild(nestedMath);
      callout.appendChild(nestedP);
      vi.spyOn(callout, "getBoundingClientRect").mockReturnValue(makeRect(20, 40, 500, 180));
      vi.spyOn(nestedMath, "getBoundingClientRect").mockReturnValue(makeRect(80, 100, 40, 20));

      const selection = Object.create(NodeSelection.prototype);
      Object.defineProperties(selection, {
        from: { value: 3, enumerable: true },
        to: { value: 4, enumerable: true },
      });

      const viewDom = document.createElement("div");
      document.body.appendChild(viewDom);
      const fakeEditor = {
        isDestroyed: false,
        state: { selection },
        view: {
          dom: viewDom,
          nodeDOM: (pos: number) => (pos === 3 ? callout : null),
        },
      };

      const getter = createEditorSelectionVirtualElement(() => fakeEditor as never);
      const ve = getter();
      expect(ve?.contextElement).toBe(callout);
      expect(ve?.getBoundingClientRect().width).toBe(500);
    });

    it("NodeSelection 命中外层空属性 data-node-view-wrapper='' 时优先绑定外层容器而非内部子节点", () => {
      const outerWrapper = document.createElement("div");
      outerWrapper.setAttribute("data-node-view-wrapper", "");
      const innerWrapper = document.createElement("div");
      innerWrapper.setAttribute("data-node-view-wrapper", "");
      outerWrapper.appendChild(innerWrapper);
      vi.spyOn(outerWrapper, "getBoundingClientRect").mockReturnValue(makeRect(20, 40, 400, 240));
      vi.spyOn(innerWrapper, "getBoundingClientRect").mockReturnValue(makeRect(60, 80, 100, 50));

      const selection = Object.create(NodeSelection.prototype);
      Object.defineProperties(selection, {
        from: { value: 3, enumerable: true },
        to: { value: 4, enumerable: true },
      });

      const viewDom = document.createElement("div");
      document.body.appendChild(viewDom);
      const fakeEditor = {
        isDestroyed: false,
        state: { selection },
        view: {
          dom: viewDom,
          nodeDOM: (pos: number) => (pos === 3 ? outerWrapper : null),
        },
      };

      const getter = createEditorSelectionVirtualElement(() => fakeEditor as never);
      const ve = getter();
      expect(ve?.contextElement).toBe(outerWrapper);
      expect(ve?.getBoundingClientRect().width).toBe(400);
    });

    it("为 CellSelection 合并单元格矩形并挂上 contextElement", () => {
      const cellA = document.createElement("td");
      const cellB = document.createElement("td");
      vi.spyOn(cellA, "getBoundingClientRect").mockReturnValue(makeRect(100, 200, 80, 40));
      vi.spyOn(cellB, "getBoundingClientRect").mockReturnValue(makeRect(180, 240, 90, 40));

      const viewDom = document.createElement("div");
      document.body.appendChild(viewDom);
      const fakeEditor = {
        isDestroyed: false,
        state: {
          selection: {
            from: 5,
            to: 12,
            $anchorCell: { pos: 5 },
            $headCell: { pos: 12 },
          },
        },
        view: {
          dom: viewDom,
          nodeDOM: (pos: number) => (pos === 5 ? cellA : cellB),
        },
      };

      const getter = createEditorSelectionVirtualElement(() => fakeEditor as never);
      const ve = getter();
      expect(ve?.contextElement).toBe(cellA);
      const rect = ve!.getBoundingClientRect();
      expect(rect.left).toBe(100);
      expect(rect.top).toBe(200);
      expect(rect.right).toBe(270);
      expect(rect.bottom).toBe(280);
    });

    it("编辑器销毁、view.dom 未挂载或访问 view 抛错时安全返回 null", () => {
      expect(
        createEditorSelectionVirtualElement(() => ({ isDestroyed: true }) as never)(),
      ).toBeNull();

      const detachedDom = document.createElement("div");
      expect(
        createEditorSelectionVirtualElement(
          () =>
            ({
              isDestroyed: false,
              state: { selection: { from: 1, to: 2 } },
              view: { dom: detachedDom },
            }) as never,
        )(),
      ).toBeNull();

      const throwingEditor = {
        isDestroyed: false,
        get view() {
          throw new Error("view unavailable");
        },
      };
      expect(createEditorSelectionVirtualElement(() => throwingEditor as never)()).toBeNull();
    });
  });
});
