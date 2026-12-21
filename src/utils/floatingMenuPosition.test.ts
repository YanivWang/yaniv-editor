// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  resolveFloatingMenuPosition,
  shouldFlipSubmenuLeft,
  viewportToFixedStylePosition,
} from "./floatingMenuPosition";

describe("floatingMenuPosition 统一虚拟锚点翻转与包含块补偿服务（闭环 G3）", () => {
  const originalVisualViewport = window.visualViewport;

  afterEach(() => {
    Object.defineProperty(window, "visualViewport", {
      value: originalVisualViewport,
      configurable: true,
      writable: true,
    });
    document.body.innerHTML = "";
  });

  it("视口右下空间不足时自动左移并向上翻转，且不越过顶部/左侧安全边距", () => {
    const pos = resolveFloatingMenuPosition({
      x: 720,
      y: 540,
      menuWidth: 200,
      menuHeight: 160,
      viewportWidth: 800,
      viewportHeight: 600,
      margin: 8,
      flipGap: 24,
    });

    expect(pos).toEqual({
      x: 800 - 200 - 8,
      y: 540 - 160 - 24,
    });
  });

  it("优先适配移动端 visualViewport（含 offsetLeft/offsetTop 视口平移与软键盘高度压缩）", () => {
    Object.defineProperty(window, "visualViewport", {
      value: {
        offsetLeft: 40,
        offsetTop: 60,
        width: 360,
        height: 400,
      },
      configurable: true,
      writable: true,
    });

    const pos = resolveFloatingMenuPosition({
      x: 10,
      y: 430,
      menuWidth: 180,
      menuHeight: 120,
    });

    // x < offsetLeft + margin (48) -> 钳制到 48；y + 120 + 8 > 60 + 400 -> 向上翻转到 430 - 120 - 24 = 286
    expect(pos).toEqual({ x: 48, y: 286 });
  });

  it("外层宿主祖先存在 CSS transform 时，自动补偿 position: fixed 包含块原点偏移与缩放", () => {
    const transformedHost = document.createElement("div");
    transformedHost.style.transform = "translate(100px, 80px) scale(2)";
    Object.defineProperty(transformedHost, "offsetWidth", { value: 500, configurable: true });
    Object.defineProperty(transformedHost, "offsetHeight", { value: 400, configurable: true });
    transformedHost.getBoundingClientRect = () => new DOMRect(100, 80, 1000, 800);

    const floating = document.createElement("div");
    transformedHost.appendChild(floating);
    document.body.appendChild(transformedHost);

    // 期望落在视口 (300, 280)，相对于 (100, 80) 且 scale=2 的包含块，style.left/top 应为 ((300-100)/2, (280-80)/2) = (100, 100)
    expect(viewportToFixedStylePosition(floating, 300, 280)).toEqual({ x: 100, y: 100 });
  });

  it("shouldFlipSubmenuLeft 在一级菜单贴近右边界且左侧空间更大时翻转至左侧", () => {
    Object.defineProperty(window, "visualViewport", {
      value: { offsetLeft: 0, offsetTop: 0, width: 500, height: 600 },
      configurable: true,
      writable: true,
    });

    expect(shouldFlipSubmenuLeft({ left: 40, right: 236 }, 196)).toBe(false);
    expect(shouldFlipSubmenuLeft({ left: 260, right: 456 }, 196)).toBe(true);
  });

  it("识别 backdrop-filter / 独立 translate 包含块并计入包含块自身 scrollTop 偏移", () => {
    const glassModal = document.createElement("div");
    glassModal.style.setProperty("backdrop-filter", "blur(12px)");
    glassModal.style.setProperty("translate", "40px 50px");
    Object.defineProperty(glassModal, "offsetWidth", { value: 600, configurable: true });
    Object.defineProperty(glassModal, "offsetHeight", { value: 500, configurable: true });
    Object.defineProperty(glassModal, "scrollTop", { value: 120, configurable: true });
    glassModal.getBoundingClientRect = () => new DOMRect(40, 50, 600, 500);

    const floating = document.createElement("div");
    glassModal.appendChild(floating);
    document.body.appendChild(glassModal);

    expect(viewportToFixedStylePosition(floating, 140, 200)).toEqual({
      x: 100,
      y: 200 - 50 + 120,
    });
  });

  it("下方空间略微不足但上方空间更窄时，不盲目上翻遮挡当前编辑行", () => {
    // 600px 高视口，锚点在 y=260，菜单高 340：下方可用 600-8-260=332px，上方可用 260-24-8=228px < 332px -> 保持下方钳制而不翻到顶部 8px 盖住 y=260
    const pos = resolveFloatingMenuPosition({
      x: 100,
      y: 260,
      menuWidth: 220,
      menuHeight: 340,
      viewportWidth: 800,
      viewportHeight: 600,
      margin: 8,
      flipGap: 24,
    });

    expect(pos.y).toBe(600 - 340 - 8);
  });
});
