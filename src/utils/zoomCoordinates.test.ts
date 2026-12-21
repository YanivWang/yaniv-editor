// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import {
  getElementVisualScale,
  parseTransformScale,
  viewportDeltaToLocal,
  viewportToContainerLocal,
} from "./zoomCoordinates";

describe("zoomCoordinates 缩放坐标系逆变换工具（闭环 G2）", () => {
  it("parseTransformScale 支持 matrix / matrix3d / scale 并对非法值安全兜底", () => {
    expect(parseTransformScale("none")).toBeNull();
    expect(parseTransformScale("")).toBeNull();
    expect(parseTransformScale("matrix(1.5, 0, 0, 1.5, 0, 0)")).toEqual({
      scaleX: 1.5,
      scaleY: 1.5,
    });
    expect(parseTransformScale("scale(0.5)")).toEqual({
      scaleX: 0.5,
      scaleY: 0.5,
    });
    expect(parseTransformScale("scale(2, 0.75)")).toEqual({
      scaleX: 2,
      scaleY: 0.75,
    });
    expect(
      parseTransformScale("matrix3d(1.25, 0, 0, 0, 0, 1.25, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)"),
    ).toEqual({
      scaleX: 1.25,
      scaleY: 1.25,
    });
    expect(parseTransformScale("scale(0)")).toEqual({
      scaleX: 1,
      scaleY: 1,
    });
  });

  it("getElementVisualScale 优先按视觉包围盒与布局盒比率计算，零尺寸时回退祖先 transform/zoom 累积", () => {
    const el = document.createElement("div");
    Object.defineProperty(el, "offsetWidth", { value: 400, configurable: true });
    Object.defineProperty(el, "offsetHeight", { value: 200, configurable: true });
    el.getBoundingClientRect = () => new DOMRect(0, 0, 600, 300);

    expect(getElementVisualScale(el)).toEqual({ scaleX: 1.5, scaleY: 1.5 });

    // 零布局盒场景（如 jsdom 默认）：沿祖先链累积 transform: scale() 与 zoom
    const outer = document.createElement("div");
    outer.style.transform = "scale(1.5)";
    const inner = document.createElement("div");
    inner.style.setProperty("zoom", "2");
    const leaf = document.createElement("span");
    inner.appendChild(leaf);
    outer.appendChild(inner);
    document.body.appendChild(outer);

    try {
      expect(getElementVisualScale(leaf)).toEqual({ scaleX: 3, scaleY: 3 });
    } finally {
      outer.remove();
    }
  });

  it("viewportToContainerLocal 在 50%–200% 缩放、边框与滚动复合场景下精确逆算局部坐标", () => {
    const container = document.createElement("div");
    Object.defineProperty(container, "offsetWidth", { value: 800, configurable: true });
    Object.defineProperty(container, "offsetHeight", { value: 1000, configurable: true });
    Object.defineProperty(container, "clientLeft", { value: 2, configurable: true });
    Object.defineProperty(container, "clientTop", { value: 4, configurable: true });
    Object.defineProperty(container, "scrollLeft", { value: 10, configurable: true });
    Object.defineProperty(container, "scrollTop", { value: 50, configurable: true });
    // 150% 缩放下：布局宽 800 -> 视觉宽 1200，布局高 1000 -> 视觉高 1500
    container.getBoundingClientRect = () => new DOMRect(100, 200, 1200, 1500);

    // 视口点 (250, 500) 距容器左上角视觉差 (150, 300)，除以 1.5 得局部 (100, 200)，
    // 减边框 (2, 4) 加滚动 (10, 50) -> (108, 246)
    const local = viewportToContainerLocal(container, 250, 500);
    expect(local).toEqual({ x: 108, y: 246 });
  });

  it("viewportDeltaToLocal 按逆比例换算指针拖拽增量", () => {
    const el = document.createElement("div");
    Object.defineProperty(el, "offsetWidth", { value: 200, configurable: true });
    Object.defineProperty(el, "offsetHeight", { value: 100, configurable: true });
    // 50% 缩放：视觉宽 100
    el.getBoundingClientRect = () => new DOMRect(0, 0, 100, 50);

    // 视口拖动 +60px -> 局部布局宽度应增加 +120px
    expect(viewportDeltaToLocal(el, 60, -20)).toEqual({ dx: 120, dy: -40 });
  });
});
