/**
 * Video Extension - 视频节点扩展
 * @description 支持在编辑器中插入和播放视频
 */

import { Node, mergeAttributes } from "@tiptap/core";
import { Plugin, NodeSelection, TextSelection } from "@tiptap/pm/state";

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

export interface VideoOptions {
  HTMLAttributes: Record<string, any>;
  inline: boolean;
  allowBase64: boolean;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    video: {
      /**
       * 插入视频
       */
      setVideo: (options: { src: string; width?: number; height?: number }) => ReturnType;
    };
  }
}

export const Video = Node.create<VideoOptions>({
  name: "video",
  priority: 120,

  addOptions() {
    return {
      HTMLAttributes: {},
      inline: false,
      allowBase64: true,
    };
  },

  group() {
    return this.options.inline ? "inline" : "block";
  },

  inline() {
    return this.options.inline;
  },

  draggable: true,

  addAttributes() {
    return {
      src: {
        default: null,
        /**
         * 节点层强制走媒体 URL 白名单。
         *
         * UI 上传路径（`VideoUpload.vue` / `mediaUpload.ts`）已经校验过，但内容还可能来自
         * `initialContent` 的 JSON/HTML、粘贴，或宿主直接调 `setVideo()`——那些路径绕开 UI。
         * schema 是渲染前的最后一道关，与 ARCHITECTURE.md 不变量 17「URL 白名单单一入口」对齐。
         */
        parseHTML: (element) => normalizeSafeMediaUrl(element.getAttribute("src") ?? "", "video"),
        renderHTML: (attributes) => {
          const safe = normalizeSafeMediaUrl(String(attributes.src ?? ""), "video");
          return safe ? { src: safe } : {};
        },
      },
      width: {
        default: null,
        parseHTML: (element) =>
          parseSize(element.getAttribute("width")) ?? parseSize(element.style.width),
        renderHTML: (attributes) => {
          const safe = normalizeSafePixelDimension(attributes.width);
          return safe ? { width: safe } : {};
        },
      },
      height: {
        default: null,
        parseHTML: (element) =>
          parseSize(element.getAttribute("height")) ?? parseSize(element.style.height),
        renderHTML: (attributes) => {
          const safe = normalizeSafePixelDimension(attributes.height);
          return safe ? { height: safe } : {};
        },
      },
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

  parseHTML() {
    return [
      {
        tag: "video[src]",
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const safeAlign = normalizeSafeMediaAlign(HTMLAttributes["data-align"]);
    const safeWidth = normalizeSafePixelDimension(HTMLAttributes.width);
    const safeHeight = normalizeSafePixelDimension(HTMLAttributes.height);
    const style = ["max-width: 100%;"];

    if (safeWidth) {
      style.push(`width: ${safeWidth}px;`);
    }
    if (safeHeight) {
      style.push(`height: ${safeHeight}px;`);
    }
    if (safeAlign) {
      style.push("display: block;");
      style.push(`margin-left: ${safeAlign === "right" || safeAlign === "center" ? "auto" : "0"};`);
      style.push(`margin-right: ${safeAlign === "left" || safeAlign === "center" ? "auto" : "0"};`);
    }

    const nextAttributes = { ...HTMLAttributes };
    if (safeAlign) {
      nextAttributes["data-align"] = safeAlign;
    } else {
      delete nextAttributes["data-align"];
    }
    if (safeWidth) {
      nextAttributes.width = safeWidth;
    } else {
      delete nextAttributes.width;
    }
    if (safeHeight) {
      nextAttributes.height = safeHeight;
    } else {
      delete nextAttributes.height;
    }

    return [
      "video",
      mergeAttributes(this.options.HTMLAttributes, nextAttributes, {
        controls: "true",
        style: style.join(" "),
      }),
    ];
  },

  addNodeView() {
    return ({ node, HTMLAttributes, getPos, editor }) => {
      const dom = document.createElement("div");
      dom.className = "video-wrapper";
      dom.setAttribute("data-type", "video-wrapper");
      dom.setAttribute("contenteditable", "false");

      const video = document.createElement("video");
      applyMediaSrc(video, node.attrs.src);
      video.controls = true;
      video.style.maxWidth = "100%";

      const updateVideoSize = (attrs = node.attrs) => {
        if (attrs.width) {
          video.style.width = `${attrs.width}px`;
        } else {
          video.style.width = "";
        }

        if (attrs.height) {
          video.style.height = `${attrs.height}px`;
        } else {
          video.style.height = "";
        }
      };

      const updateAlign = (attrs = node.attrs) => {
        if (attrs.align) {
          dom.setAttribute("data-align", attrs.align);
        } else {
          dom.removeAttribute("data-align");
        }
      };

      updateVideoSize();
      updateAlign();

      Object.entries(HTMLAttributes).forEach(([key, value]) => {
        if (
          value != null &&
          key !== "src" &&
          key !== "width" &&
          key !== "height" &&
          key !== "align" &&
          key !== "data-align"
        ) {
          video.setAttribute(key, String(value));
        }
      });

      const stopVideoPlayback = () => {
        video.pause();
        video.removeAttribute("src");
        video.load();
      };

      const selectVideo = () => {
        const pos = typeof getPos === "function" ? getPos() : null;
        if (pos !== null && pos !== undefined) {
          editor.commands.setNodeSelection(pos);
        }
      };

      dom.addEventListener("mousedown", selectVideo, true);
      dom.addEventListener("click", selectVideo, true);
      dom.appendChild(video);

      return {
        dom,
        contentDOM: null,
        selectNode: () => {
          dom.classList.add("ProseMirror-selectednode");
          video.setAttribute("data-selected", "true");
        },
        deselectNode: () => {
          dom.classList.remove("ProseMirror-selectednode");
          video.removeAttribute("data-selected");
        },
        update: (updatedNode) => {
          if (updatedNode.type.name !== "video") return false;

          if (updatedNode.attrs.src !== node.attrs.src) {
            video.pause();
            applyMediaSrc(video, updatedNode.attrs.src);
            // src 被移除后仍需 load() 才会真正中断已在进行的缓冲
            if (!updatedNode.attrs.src) video.load();
          }

          if (
            updatedNode.attrs.width !== node.attrs.width ||
            updatedNode.attrs.height !== node.attrs.height
          ) {
            updateVideoSize(updatedNode.attrs);
          }

          if (updatedNode.attrs.align !== node.attrs.align) {
            updateAlign(updatedNode.attrs);
          }

          node = updatedNode;
          return true;
        },
        ignoreMutation: () => true,
        destroy: () => {
          dom.removeEventListener("mousedown", selectVideo, true);
          dom.removeEventListener("click", selectVideo, true);
          stopVideoPlayback();
        },
      };
    };
  },

  addProseMirrorPlugins() {
    return [
      // 事务级兜底：命令 / insertContent 不经过 parseHTML，见 mediaSrcPolicy 与 styleValuePolicy
      createMediaSrcGuardPlugin("video"),
      createStyleAndAttrGuardPlugin({ nodes: ["video"] }),
      new Plugin({
        props: {
          handleDOMEvents: {
            mousedown(view, mouseEvent) {
              if (mouseEvent.button !== 0) return false;

              const { selection } = view.state;
              if (!(selection instanceof NodeSelection) || selection.node.type.name !== "video") {
                return false;
              }

              const target = mouseEvent.target as HTMLElement | null;
              if (!target || target.closest(".video-wrapper")) {
                return false;
              }

              const posAtCoords = view.posAtCoords({
                left: mouseEvent.clientX,
                top: mouseEvent.clientY,
              });
              if (!posAtCoords) return false;

              const $pos = view.state.doc.resolve(posAtCoords.pos);
              const nextSelection = TextSelection.near($pos);

              mouseEvent.preventDefault();
              view.dispatch(view.state.tr.setSelection(nextSelection));
              view.focus();

              return true;
            },
          },
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    return createBlockMediaKeyboardShortcuts(this.name);
  },

  addCommands() {
    return {
      setVideo:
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
});
