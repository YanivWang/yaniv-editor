/**
 * 视口视觉坐标 ↔ 定位容器局部坐标 ↔ 文档布局增量 统一逆变换工具（闭环 G2）。
 *
 * 背景：工作区 `.document-pages` 使用 `transform: scale(zoomLevel / 100)` 实现 50%–200% 缩放，
 * 且宿主外层也可能存在 `transform: scale()` 或 CSS `zoom`。
 * `getBoundingClientRect()` 与鼠标/指针 `clientX/Y` 处于视口视觉坐标系（已乘复合缩放系数），
 * 而缩放子树内部的 `style.left/top/width/height` 与 `getComputedStyle().paddingLeft` 处于未缩放的局部布局坐标系。
 */

export interface VisualScale {
  scaleX: number;
  scaleY: number;
}

const MIN_VALID_SCALE = 0.01;

function sanitizeScaleFactor(value: number): number {
  return Number.isFinite(value) && value >= MIN_VALID_SCALE ? value : 1;
}

/**
 * 从 CSS `transform` 计算样式字符串（`matrix(...)` / `matrix3d(...)` / `scale(...)`）解析二维缩放分量。
 * 作为元素自身 `offsetWidth === 0`（如零尺寸锚点或无布局引擎单测环境）时的精确矩阵回退。
 */
export function parseTransformScale(transformValue: string | null | undefined): VisualScale | null {
  if (!transformValue || transformValue === "none") return null;
  const trimmed = transformValue.trim();

  const matrix2d = /^matrix\(\s*([^)]+)\)$/i.exec(trimmed);
  if (matrix2d) {
    const nums = matrix2d[1].split(",").map((part) => Number.parseFloat(part.trim()));
    if (nums.length >= 4 && nums.slice(0, 4).every(Number.isFinite)) {
      return {
        scaleX: sanitizeScaleFactor(Math.hypot(nums[0], nums[1])),
        scaleY: sanitizeScaleFactor(Math.hypot(nums[2], nums[3])),
      };
    }
  }

  const matrix3d = /^matrix3d\(\s*([^)]+)\)$/i.exec(trimmed);
  if (matrix3d) {
    const nums = matrix3d[1].split(",").map((part) => Number.parseFloat(part.trim()));
    if (nums.length >= 16 && nums.slice(0, 8).every(Number.isFinite)) {
      return {
        scaleX: sanitizeScaleFactor(Math.hypot(nums[0], nums[1], nums[2])),
        scaleY: sanitizeScaleFactor(Math.hypot(nums[4], nums[5], nums[6])),
      };
    }
  }

  const scaleFn = /^scale\(\s*([+-]?\d*\.?\d+)(?:\s*,\s*([+-]?\d*\.?\d+))?\s*\)$/i.exec(trimmed);
  if (scaleFn) {
    const sx = Number.parseFloat(scaleFn[1]);
    const sy = scaleFn[2] !== undefined ? Number.parseFloat(scaleFn[2]) : sx;
    return {
      scaleX: sanitizeScaleFactor(Math.abs(sx)),
      scaleY: sanitizeScaleFactor(Math.abs(sy)),
    };
  }

  return null;
}

function accumulateAncestorTransformScale(el: HTMLElement): VisualScale {
  let scaleX = 1;
  let scaleY = 1;
  let current: HTMLElement | null = el;

  while (current) {
    const inlineOrComputed =
      (typeof window !== "undefined" ? window.getComputedStyle(current).transform : "") ||
      current.style.transform;
    const parsed = parseTransformScale(inlineOrComputed);
    if (parsed) {
      scaleX *= parsed.scaleX;
      scaleY *= parsed.scaleY;
    }
    const zoomStr =
      (typeof window !== "undefined"
        ? window.getComputedStyle(current).getPropertyValue("zoom")
        : "") || current.style.getPropertyValue("zoom");
    if (zoomStr && zoomStr !== "normal") {
      const z = zoomStr.endsWith("%")
        ? Number.parseFloat(zoomStr) / 100
        : Number.parseFloat(zoomStr);
      if (Number.isFinite(z) && z >= MIN_VALID_SCALE) {
        scaleX *= z;
        scaleY *= z;
      }
    }
    current = current.parentElement;
  }

  return {
    scaleX: sanitizeScaleFactor(scaleX),
    scaleY: sanitizeScaleFactor(scaleY),
  };
}

/**
 * 测量元素在视口中的复合视觉缩放比例（涵盖任意多层祖先 `transform: scale()` 与 CSS `zoom`）。
 */
export function getElementVisualScale(el: HTMLElement): VisualScale {
  let probe: HTMLElement | null = el;
  while (probe) {
    const offsetW = probe.offsetWidth;
    const offsetH = probe.offsetHeight;
    if (offsetW > 0 && offsetH > 0) {
      const rect = probe.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return {
          scaleX: sanitizeScaleFactor(rect.width / offsetW),
          scaleY: sanitizeScaleFactor(rect.height / offsetH),
        };
      }
    }
    probe = probe.parentElement;
  }

  return accumulateAncestorTransformScale(el);
}

/**
 * 将视口视觉坐标 `(viewportX, viewportY)` 精确逆变换为定位容器 `container`（`position: relative`）
 * 内部的局部 CSS `left / top` 坐标（自动扣除容器边框 `clientLeft/clientTop` 并叠加滚动偏移 `scrollLeft/scrollTop`）。
 */
export function viewportToContainerLocal(
  container: HTMLElement,
  viewportX: number,
  viewportY: number,
  scale: VisualScale = getElementVisualScale(container),
): { x: number; y: number } {
  const containerRect = container.getBoundingClientRect();
  const sx = sanitizeScaleFactor(scale.scaleX);
  const sy = sanitizeScaleFactor(scale.scaleY);

  return {
    x: (viewportX - containerRect.left) / sx - container.clientLeft + container.scrollLeft,
    y: (viewportY - containerRect.top) / sy - container.clientTop + container.scrollTop,
  };
}

/**
 * 将指针在视口中的视觉位移 `(deltaClientX, deltaClientY)` 逆换算为元素局部布局空间的像素增量。
 */
export function viewportDeltaToLocal(
  el: HTMLElement,
  deltaClientX: number,
  deltaClientY: number,
  scale: VisualScale = getElementVisualScale(el),
): { dx: number; dy: number } {
  const sx = sanitizeScaleFactor(scale.scaleX);
  const sy = sanitizeScaleFactor(scale.scaleY);
  return {
    dx: deltaClientX / sx,
    dy: deltaClientY / sy,
  };
}
