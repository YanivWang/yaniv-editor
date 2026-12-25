/**
 * ResizableImage Extension - 可调整大小的图片扩展（支持拖拽移动与缩放容器逆比例调整）
 * @description 扩展标准 Image 扩展，支持 width、height、align 属性与 Pointer Events + setPointerCapture 缩放手柄
 */

import Image from "@tiptap/extension-image";

import {
  createBlockMediaKeyboardShortcuts,
  insertBlockMediaAndSelect,
} from "@/utils/blockMediaSelection";
import { parseSize } from "@/utils/mediaSize";
import { applyMediaSrc, createMediaSrcGuardPlugin } from "@/utils/mediaSrcPolicy";
import { normalizeSafeMediaUrl } from "@/utils/safeUrl";
import {
  createStyleAndAttrGuardPlugin,
  normalizeSafeMediaAlign,
  normalizeSafePixelDimension,
} from "@/utils/styleValuePolicy";
import {
  getElementVisualScale,
  viewportDeltaToLocal,
  type VisualScale,
} from "@/utils/zoomCoordinates";

export interface ResizableImageOptions {
  HTMLAttributes?: Record<string, unknown>;
  inline?: boolean;
  allowBase64?: boolean;
  /** 是否启用图片增强功能（拖拽大小调整），默认 true */
  enableResize?: boolean;
}

export const ResizableImage = Image.extend<ResizableImageOptions>({
  name: "image",
  priority: 120,

  addOptions() {
    return {
      ...this.parent?.(),
      HTMLAttributes: {},
      inline: false,
      allowBase64: true,
      enableResize: true,
    };
  },

  addCommands() {
    return {
      ...this.parent?.(),
      setImage:
        (options) =>
        ({ tr, commands }) =>
          insertBlockMediaAndSelect(
            { tr, commands },
            {
              type: this.name,
              attrs: options,
            },
            undefined,
            this.name,
          ),
    };
  },

  addKeyboardShortcuts() {
    return createBlockMediaKeyboardShortcuts(this.name);
  },

  addAttributes() {
    /**
     * 尺寸属性：`renderHTML` 把尺寸写成内联 `style`（`width: 200px`）而非 `width` 属性，
     * 若解析只读属性 → **每次 HTML 往返都会丢尺寸**（Inline Editor 的 `v-model:content`
     * 就是 HTML 往返，图片尺寸会在每次同步后归零）。所以属性与 style 两条都要读。
     */
    const createSizeAttribute = (name: "width" | "height") => ({
      default: null,
      parseHTML: (element: HTMLElement) =>
        parseSize(element.getAttribute(name)) ?? parseSize(element.style[name]),
      renderHTML: (attributes: Record<string, unknown>) => {
        const safe = normalizeSafePixelDimension(attributes[name]);
        return safe ? { [name]: safe } : {};
      },
    });

    return {
      ...this.parent?.(),
      src: {
        default: null,
        parseHTML: (element: HTMLElement) =>
          normalizeSafeMediaUrl(element.getAttribute("src") ?? "", "image"),
        renderHTML: (attributes: Record<string, unknown>) => {
          const safe = normalizeSafeMediaUrl(
            typeof attributes.src === "string" ? attributes.src : "",
            "image",
          );
          return safe ? { src: safe } : {};
        },
      },
      width: createSizeAttribute("width"),
      height: createSizeAttribute("height"),
      align: {
        default: null,
        parseHTML: (element) =>
          normalizeSafeMediaAlign(
            element.getAttribute("data-align") ||
              element.style.textAlign ||
              element.parentElement?.style.textAlign,
          ),
        renderHTML: (attributes) => {
          const safe = normalizeSafeMediaAlign(attributes.align);
          return safe ? { "data-align": safe } : {};
        },
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      createMediaSrcGuardPlugin("image"),
      createStyleAndAttrGuardPlugin({ nodes: ["image"] }),
    ];
  },

  addNodeView() {
    return ({ node, HTMLAttributes, getPos, editor }) => {
      const options = this.options;
      const enableResize = options.enableResize !== false;

      const dom = document.createElement("div");
      dom.className = "resizable-image-wrapper";
      dom.setAttribute("data-type", "resizable-image-wrapper");
      dom.setAttribute("contenteditable", "false");

      if (node.attrs.align) {
        dom.style.textAlign = node.attrs.align;
        dom.setAttribute("data-align", node.attrs.align);
      }

      const img = document.createElement("img");
      applyMediaSrc(img, node.attrs.src);
      img.alt = node.attrs.alt || "";
      img.title = node.attrs.title || "";

      const canInteract = () => enableResize && editor.isEditable;

      let resizeHandle: HTMLDivElement | null = null;

      const syncInteractionState = () => {
        const interactive = canInteract();
        img.draggable = interactive;
        if (interactive) {
          img.style.cursor = "move";
        } else {
          img.style.removeProperty("cursor");
        }
        if (resizeHandle) {
          resizeHandle.hidden = !interactive;
        }
      };

      const updateImageSize = () => {
        if (node.attrs.width) {
          img.style.width = `${node.attrs.width}px`;
          img.style.height = "auto";
        } else if (node.attrs.height) {
          img.style.height = `${node.attrs.height}px`;
          img.style.width = "auto";
        } else {
          img.style.width = "";
          img.style.height = "";
          img.style.maxWidth = "100%";
          img.style.height = "auto";
        }
      };
      updateImageSize();

      img.onload = () => {
        if (!node.attrs.width && !node.attrs.height && img.naturalWidth > 0) {
          img.style.width = `${img.naturalWidth}px`;
          img.style.height = "auto";
        }
      };

      Object.entries(HTMLAttributes).forEach(([key, value]) => {
        if (
          value != null &&
          key !== "width" &&
          key !== "height" &&
          key !== "src" &&
          key !== "alt" &&
          key !== "title" &&
          key !== "align" &&
          key !== "data-align"
        ) {
          img.setAttribute(key, typeof value === "string" ? value : JSON.stringify(value));
        }
      });

      if (enableResize) {
        resizeHandle = document.createElement("div");
        resizeHandle.className = "resize-handle";
        resizeHandle.setAttribute("contenteditable", "false");
        resizeHandle.draggable = false;
        resizeHandle.style.touchAction = "none";
        dom.appendChild(resizeHandle);
      }

      dom.appendChild(img);
      syncInteractionState();

      let abortActiveResize: (() => void) | null = null;

      const onEditorStateSync = () => {
        if (!canInteract()) {
          abortActiveResize?.();
        }
        syncInteractionState();
      };
      editor.on("update", onEditorStateSync);

      const handleDomClick = (e: MouseEvent) => {
        if (!canInteract()) return;
        if (
          resizeHandle &&
          (e.target === resizeHandle || resizeHandle.contains(e.target as HTMLElement))
        ) {
          return;
        }
        e.stopPropagation();
        const pos = typeof getPos === "function" ? getPos() : null;
        if (pos !== null && pos !== undefined) {
          editor.commands.setNodeSelection(pos);
        }
      };
      dom.addEventListener("click", handleDomClick);

      // 显式归属并收口 HTML5 拖拽预览影像与 0ms 定时器句柄（闭环 G10 & 不变量 #52/#56）
      let dragPreviewEl: HTMLImageElement | null = null;
      let dragPreviewTimer: ReturnType<typeof setTimeout> | null = null;

      const cleanupDragPreview = () => {
        if (dragPreviewTimer !== null) {
          clearTimeout(dragPreviewTimer);
          dragPreviewTimer = null;
        }
        if (dragPreviewEl) {
          dragPreviewEl.remove();
          dragPreviewEl = null;
        }
      };

      const handleImgDragStart = (e: DragEvent) => {
        if (!canInteract()) {
          e.preventDefault();
          return;
        }
        const pos = typeof getPos === "function" ? getPos() : null;
        if (pos !== null && pos !== undefined) {
          const { state } = editor;
          const nodeAtPos = state.doc.nodeAt(pos);
          if (nodeAtPos && nodeAtPos.type.name === "image" && e.dataTransfer) {
            cleanupDragPreview();
            e.dataTransfer.effectAllowed = "move";
            const dragImage = img.cloneNode(true) as HTMLImageElement;
            dragImage.style.width = `${img.offsetWidth}px`;
            dragImage.style.height = `${img.offsetHeight}px`;
            dragImage.style.opacity = "0.5";
            document.body.appendChild(dragImage);
            dragPreviewEl = dragImage;
            e.dataTransfer.setDragImage(dragImage, img.offsetWidth / 2, img.offsetHeight / 2);
            dragPreviewTimer = setTimeout(() => {
              dragPreviewTimer = null;
              if (dragPreviewEl === dragImage) {
                dragImage.remove();
                dragPreviewEl = null;
              }
            }, 0);
          }
        }
      };

      const handleImgDragEnd = () => {
        cleanupDragPreview();
      };

      if (enableResize) {
        img.addEventListener("dragstart", handleImgDragStart);
        img.addEventListener("dragend", handleImgDragEnd);
      }

      // Pointer Events + setPointerCapture + 缩放比例逆换算（闭环 G2）
      let cleanupResize: (() => void) | null = null;
      let handleResizePointerDown: ((e: PointerEvent) => void) | null = null;
      const stopMouseDownProp = (e: MouseEvent) => {
        e.stopPropagation();
      };

      if (enableResize && resizeHandle) {
        const handleEl = resizeHandle;
        let isResizing = false;
        let hasMoved = false;
        let activePointerId: number | null = null;
        let startX = 0;
        let startY = 0;
        let startWidth = 0;
        let startHeight = 0;
        let aspectRatio = 1;
        let activeScale: VisualScale = { scaleX: 1, scaleY: 1 };

        const releaseActiveCapture = () => {
          if (activePointerId !== null) {
            try {
              if (handleEl.hasPointerCapture?.(activePointerId)) {
                handleEl.releasePointerCapture(activePointerId);
              }
            } catch {
              // synthetic pointer events in tests may not hold an OS pointer capture
            }
            activePointerId = null;
          }
        };

        const onPointerMove = (e: PointerEvent) => {
          if (!isResizing) return;
          if (activePointerId !== null && e.pointerId !== activePointerId) return;

          if (!editor.isEditable) {
            isResizing = false;
            hasMoved = false;
            updateImageSize();
            cleanupResize?.();
            return;
          }

          const rawDx = e.clientX - startX;
          const rawDy = e.clientY - startY;
          if (rawDx === 0 && rawDy === 0 && !hasMoved) return;
          hasMoved = true;

          // 按当前缩放容器比例逆变换为局部 CSS 布局像素增量
          const { dx: localDx, dy: localDy } = viewportDeltaToLocal(dom, rawDx, rawDy, activeScale);
          const delta = Math.abs(localDx) >= Math.abs(localDy) ? localDx : localDy;

          const newWidth = Math.round(Math.max(50, Math.min(2000, startWidth + delta)));
          const newHeight = Math.round(Math.max(1, newWidth * aspectRatio));

          img.style.width = `${newWidth}px`;
          img.style.height = `${newHeight}px`;
        };

        cleanupResize = () => {
          releaseActiveCapture();
          document.removeEventListener("pointermove", onPointerMove);
          document.removeEventListener("pointerup", onPointerUp);
          document.removeEventListener("pointercancel", onPointerCancel);
          handleEl.removeEventListener("lostpointercapture", onLostPointerCapture);
          dom.classList.remove("resizing");
          syncInteractionState();
        };

        const finishResize = (commit: boolean) => {
          if (!isResizing) return;
          isResizing = false;
          const didMove = hasMoved;
          hasMoved = false;

          if (!commit || !didMove || !editor.isEditable) {
            if (!commit || !editor.isEditable) {
              updateImageSize();
            }
            cleanupResize?.();
            return;
          }

          const finalWidth = parseSize(img.style.width);
          const finalHeight = parseSize(img.style.height);
          const pos = typeof getPos === "function" ? getPos() : null;

          if (finalWidth === null || finalHeight === null) {
            cleanupResize?.();
            return;
          }

          if (pos !== null && pos !== undefined) {
            const { state, view } = editor;
            const { tr } = state;
            const nodeAtPos = tr.doc.nodeAt(pos);

            if (nodeAtPos && nodeAtPos.type.name === "image") {
              if (nodeAtPos.attrs.width === finalWidth && nodeAtPos.attrs.height === finalHeight) {
                updateImageSize();
              } else {
                tr.setNodeMarkup(pos, undefined, {
                  ...nodeAtPos.attrs,
                  width: finalWidth,
                  height: finalHeight,
                });
                view.dispatch(tr);
              }
            }
          }

          cleanupResize?.();
        };

        abortActiveResize = () => {
          if (isResizing) {
            finishResize(false);
          }
        };

        const onPointerUp = (e: PointerEvent) => {
          if (activePointerId !== null && e.pointerId !== activePointerId) return;
          finishResize(true);
        };

        const onPointerCancel = (e: PointerEvent) => {
          if (activePointerId !== null && e.pointerId !== activePointerId) return;
          finishResize(false);
        };

        const onLostPointerCapture = () => {
          // 若仍在拖拽途中被动丢失捕获（例如窗口切焦），按当前状态安全收尾
          if (isResizing) {
            finishResize(true);
          }
        };

        const onPointerDown = (e: PointerEvent) => {
          if (!canInteract()) return;
          if (e.pointerType === "mouse" && e.button !== 0) return;

          e.preventDefault();
          e.stopPropagation();

          img.draggable = false;
          isResizing = true;
          hasMoved = false;
          activePointerId = e.pointerId;
          startX = e.clientX;
          startY = e.clientY;
          activeScale = getElementVisualScale(dom);

          // 测量局部布局基准尺寸（offsetWidth 不受祖先 transform: scale 影响；若为 0 则由视觉尺寸逆推）
          const fallbackVisualW =
            activeScale.scaleX > 0
              ? Math.round(img.getBoundingClientRect().width / activeScale.scaleX)
              : 0;
          const fallbackVisualH =
            activeScale.scaleY > 0
              ? Math.round(img.getBoundingClientRect().height / activeScale.scaleY)
              : 0;

          startWidth =
            Number(node.attrs.width) || img.offsetWidth || fallbackVisualW || img.naturalWidth;
          startHeight =
            Number(node.attrs.height) || img.offsetHeight || fallbackVisualH || img.naturalHeight;

          if (img.naturalWidth && img.naturalHeight) {
            aspectRatio = img.naturalHeight / img.naturalWidth;
          } else if (startWidth && startHeight) {
            aspectRatio = startHeight / startWidth;
          } else {
            aspectRatio = 1;
          }

          try {
            handleEl.setPointerCapture?.(e.pointerId);
          } catch {
            // synthetic pointer events in tests may not hold an active pointerId
          }

          document.addEventListener("pointermove", onPointerMove);
          document.addEventListener("pointerup", onPointerUp);
          document.addEventListener("pointercancel", onPointerCancel);
          handleEl.addEventListener("lostpointercapture", onLostPointerCapture);
          dom.classList.add("resizing");
        };

        handleResizePointerDown = onPointerDown;
        handleEl.addEventListener("mousedown", stopMouseDownProp);
        handleEl.addEventListener("pointerdown", onPointerDown);
      }

      return {
        dom,
        contentDOM: null,
        update: (updatedNode) => {
          if (updatedNode.attrs.src !== node.attrs.src) {
            applyMediaSrc(img, updatedNode.attrs.src);
          }

          if (
            updatedNode.attrs.width !== node.attrs.width ||
            updatedNode.attrs.height !== node.attrs.height
          ) {
            if (updatedNode.attrs.width) {
              img.style.width = `${updatedNode.attrs.width}px`;
              img.style.height = "auto";
            } else if (updatedNode.attrs.height) {
              img.style.height = `${updatedNode.attrs.height}px`;
              img.style.width = "auto";
            } else {
              img.style.width = "";
              img.style.height = "";
              img.style.maxWidth = "100%";
            }
          }

          if (updatedNode.attrs.align !== node.attrs.align) {
            if (updatedNode.attrs.align) {
              dom.style.textAlign = updatedNode.attrs.align;
              dom.setAttribute("data-align", updatedNode.attrs.align);
            } else {
              dom.style.textAlign = "";
              dom.removeAttribute("data-align");
            }
          }

          node = updatedNode;
          return true;
        },
        destroy: () => {
          editor.off("update", onEditorStateSync);
          dom.removeEventListener("click", handleDomClick);
          img.removeEventListener("dragstart", handleImgDragStart);
          img.removeEventListener("dragend", handleImgDragEnd);
          img.onload = null;
          cleanupDragPreview();
          cleanupResize?.();
          if (resizeHandle) {
            resizeHandle.removeEventListener("mousedown", stopMouseDownProp);
            if (handleResizePointerDown) {
              resizeHandle.removeEventListener("pointerdown", handleResizePointerDown);
            }
          }
        },
      };
    };
  },

  renderHTML({ HTMLAttributes }) {
    const { width, height, ...rest } = HTMLAttributes;
    const safeWidth = normalizeSafePixelDimension(width);
    const safeHeight = normalizeSafePixelDimension(height);
    const safeAlign = normalizeSafeMediaAlign(rest["data-align"]);
    const style: string[] = [];

    if (safeWidth) {
      style.push(`width: ${safeWidth}px`);
    }
    if (safeHeight) {
      style.push(`height: ${safeHeight}px`);
    }

    const nextRest = { ...rest };
    if (safeAlign) {
      nextRest["data-align"] = safeAlign;
    } else {
      delete nextRest["data-align"];
    }

    return [
      "img",
      {
        ...nextRest,
        ...(style.length > 0 ? { style: style.join("; ") } : {}),
      },
    ];
  },
});
