/**
 * Notion 风格块菜单（`/`、`+`、六点拖拽菜单）与动态浮层共用虚拟锚点翻转/避让定位服务（闭环 G3）。
 *
 * 同时处理：
 * 1. 移动端缩放 / 软键盘抬起时的 `window.visualViewport` 可见视口边界（含 `offsetLeft/offsetTop`）；
 * 2. 视口下方空间不足且上方更充裕时的垂直翻转，以及四边安全边距钳制；
 * 3. 外层宿主祖先设置了 `transform` / `filter` / `perspective` / `contain: paint` 时，
 *    `position: fixed` 包含块从视口退化为该祖先导致的坐标偏移与缩放逆变换；
 * 4. 二级子菜单（如「转换为」）靠近视口右侧边界时的向左翻转判定。
 */
import { viewportToContainerLocal } from "./zoomCoordinates";

export const FLOATING_MENU_VIEWPORT_MARGIN = 8;
export const FLOATING_MENU_ANCHOR_OFFSET_X = 10;
/** 向上翻转时，菜单底边与锚点起始 Y 的间距 */
export const FLOATING_MENU_FLIP_GAP = 24;

export interface ViewportBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface FloatingMenuPositionInput {
  x: number;
  y: number;
  menuWidth: number;
  menuHeight: number;
  viewportWidth?: number;
  viewportHeight?: number;
  viewportLeft?: number;
  viewportTop?: number;
  margin?: number;
  flipGap?: number;
  /** 可选：挂载后的 `position: fixed` 浮层元素，用于自动补偿 transformed 外层祖先造成的 fixed 包含块偏移 */
  floatingEl?: HTMLElement | null;
}

export interface FloatingMenuPosition {
  x: number;
  y: number;
}

export function getEffectiveViewportBounds(): ViewportBounds {
  if (typeof window === "undefined") {
    return { left: 0, top: 0, width: 1024, height: 768 };
  }
  const vv = window.visualViewport;
  if (vv && vv.width > 0 && vv.height > 0) {
    return {
      left: Number.isFinite(vv.offsetLeft) ? vv.offsetLeft : 0,
      top: Number.isFinite(vv.offsetTop) ? vv.offsetTop : 0,
      width: vv.width,
      height: vv.height,
    };
  }
  return {
    left: 0,
    top: 0,
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

export function getBlockMenuAnchorPosition(
  anchorRect: Pick<DOMRect, "right">,
  blockTop: number,
): FloatingMenuPosition {
  return {
    x: anchorRect.right + FLOATING_MENU_ANCHOR_OFFSET_X,
    y: blockTop,
  };
}

/**
 * 查找会劫持 `position: fixed` 包含块（Fixed Containing Block）的最近祖先。
 * 按 CSS Transforms Level 2 / Filter / Containment 规范：非 `none` 的 `transform`、
 * 独立变换属性（`translate` / `rotate` / `scale`）、`perspective`、`filter`、`backdrop-filter`、
 * 相关 `will-change` 或包含 `paint`/`layout`/`strict`/`content` 的 `contain` 均会建立新包含块。
 */
export function findFixedContainingBlock(floatingEl: HTMLElement): HTMLElement | null {
  if (typeof window === "undefined") return null;
  let current = floatingEl.parentElement;
  while (current) {
    const style = window.getComputedStyle(current);
    const hasTransform = Boolean(style.transform && style.transform !== "none");
    const translateVal = style.getPropertyValue("translate").trim();
    const rotateVal = style.getPropertyValue("rotate").trim();
    const scaleVal = style.getPropertyValue("scale").trim();
    const hasIndividualTransform =
      Boolean(translateVal && translateVal !== "none") ||
      Boolean(rotateVal && rotateVal !== "none") ||
      Boolean(scaleVal && scaleVal !== "none");
    const hasPerspective = Boolean(style.perspective && style.perspective !== "none");
    const hasFilter = Boolean(style.filter && style.filter !== "none");
    const backdropVal =
      style.getPropertyValue("backdrop-filter").trim() ||
      style.getPropertyValue("-webkit-backdrop-filter").trim();
    const hasBackdropFilter = Boolean(backdropVal && backdropVal !== "none");
    const willChange = style.willChange || "";
    const hasWillChange =
      /\b(?:transform|translate|rotate|scale|perspective|filter|backdrop-filter)\b/.test(
        willChange,
      );
    const contain = style.contain || "";
    const hasPaintContain = /\b(?:paint|layout|strict|content)\b/.test(contain);

    if (
      hasTransform ||
      hasIndividualTransform ||
      hasPerspective ||
      hasFilter ||
      hasBackdropFilter ||
      hasWillChange ||
      hasPaintContain
    ) {
      return current;
    }
    if (current === document.documentElement) break;
    current = current.parentElement;
  }
  return null;
}

/**
 * 将期望的视口坐标 `(viewportX, viewportY)` 转换为 `position: fixed` 元素应写入的 `style.left / top` 值。
 * 若不存在劫持包含块的祖先，原样返回 `(viewportX, viewportY)`；若存在，委托 `viewportToContainerLocal` 同步扣除边框与缩放并计入滚动偏移。
 */
export function viewportToFixedStylePosition(
  floatingEl: HTMLElement | null | undefined,
  viewportX: number,
  viewportY: number,
): FloatingMenuPosition {
  if (!floatingEl) {
    return { x: viewportX, y: viewportY };
  }
  const cb = findFixedContainingBlock(floatingEl);
  if (!cb) {
    return { x: viewportX, y: viewportY };
  }
  return viewportToContainerLocal(cb, viewportX, viewportY);
}

/** 默认向下展开；仅当视口下方空间不足且上方可用空间更充裕时向上翻转，并在有效视口安全边距内钳制 */
export function resolveFloatingMenuPosition(
  input: FloatingMenuPositionInput,
): FloatingMenuPosition {
  const margin = input.margin ?? FLOATING_MENU_VIEWPORT_MARGIN;
  const flipGap = input.flipGap ?? FLOATING_MENU_FLIP_GAP;
  const bounds = getEffectiveViewportBounds();
  const vpLeft = input.viewportLeft ?? bounds.left;
  const vpTop = input.viewportTop ?? bounds.top;
  const vpWidth = input.viewportWidth ?? bounds.width;
  const vpHeight = input.viewportHeight ?? bounds.height;

  const minX = vpLeft + margin;
  const maxX = Math.max(minX, vpLeft + vpWidth - input.menuWidth - margin);
  const minY = vpTop + margin;
  const maxY = Math.max(minY, vpTop + vpHeight - input.menuHeight - margin);

  let { x, y } = input;
  const { menuWidth, menuHeight } = input;

  if (x + menuWidth + margin > vpLeft + vpWidth) {
    x = vpLeft + vpWidth - menuWidth - margin;
  }

  const belowAvailable = vpTop + vpHeight - margin - y;
  const aboveAvailable = y - flipGap - (vpTop + margin);
  if (menuHeight > belowAvailable && aboveAvailable > belowAvailable) {
    y = y - menuHeight - flipGap;
  }

  const clampedViewportX = Math.min(maxX, Math.max(minX, x));
  const clampedViewportY = Math.min(maxY, Math.max(minY, y));

  return viewportToFixedStylePosition(input.floatingEl, clampedViewportX, clampedViewportY);
}

/**
 * 判断二级子菜单是否应翻转至一级菜单左侧展开（右侧剩余空间不足且左侧可用空间更大时翻转）。
 */
export function shouldFlipSubmenuLeft(
  parentMenuRect: Pick<DOMRect, "left" | "right">,
  submenuWidth: number,
  gap = 8,
  margin = FLOATING_MENU_VIEWPORT_MARGIN,
): boolean {
  const bounds = getEffectiveViewportBounds();
  const rightAvailable = bounds.left + bounds.width - parentMenuRect.right - gap - margin;
  if (rightAvailable >= submenuWidth) return false;
  const leftAvailable = parentMenuRect.left - bounds.left - gap - margin;
  return leftAvailable > rightAvailable;
}
