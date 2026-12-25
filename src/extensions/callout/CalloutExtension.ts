import { Node, mergeAttributes } from "@tiptap/core";

import { createNodeDecorationApplier } from "@/extensions/shared/nodeViewDecorations";

export type CalloutColor =
  "default" | "gray" | "brown" | "orange" | "yellow" | "green" | "blue" | "purple" | "pink" | "red";

export interface CalloutOptions {
  getLocaleText?: (key: string) => string;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    callout: {
      setCallout: (attrs?: {
        icon?: string;
        color?:
          | "default"
          | "gray"
          | "brown"
          | "orange"
          | "yellow"
          | "green"
          | "blue"
          | "purple"
          | "pink"
          | "red";
      }) => ReturnType;
      toggleCallout: (attrs?: {
        icon?: string;
        color?:
          | "default"
          | "gray"
          | "brown"
          | "orange"
          | "yellow"
          | "green"
          | "blue"
          | "purple"
          | "pink"
          | "red";
      }) => ReturnType;
    };
  }
}

export const CALLOUT_ICONS: Record<CalloutColor, string> = {
  default: "💡",
  gray: "💬",
  brown: "📦",
  orange: "⚠️",
  yellow: "⭐",
  green: "✅",
  blue: "ℹ️",
  purple: "🔮",
  pink: "🌸",
  red: "🚨",
};

const PALETTE_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13.5" cy="6.5" r=".75" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".75" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".75" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".75" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>';

export const Callout = Node.create<CalloutOptions>({
  name: "callout",

  group: "block",

  content: "block+",

  defining: true,

  addOptions() {
    return {
      getLocaleText: undefined,
    };
  },

  addAttributes() {
    return {
      icon: {
        default: "💡",
        parseHTML: (element) => element.getAttribute("data-icon") || "💡",
        renderHTML: (attributes) => ({
          "data-icon": attributes.icon,
        }),
      },
      color: {
        default: "default" as CalloutColor,
        parseHTML: (element) => (element.getAttribute("data-color") as CalloutColor) || "default",
        renderHTML: (attributes) => ({
          "data-color": attributes.color,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-type": "callout",
        class: "callout-block",
      }),
      0,
    ];
  },

  addCommands() {
    return {
      setCallout:
        (attrs) =>
        ({ chain }) =>
          chain()
            .insertContent({
              type: this.name,
              attrs: {
                icon: attrs?.icon ?? CALLOUT_ICONS[attrs?.color ?? "default"],
                color: attrs?.color ?? "default",
              },
              content: [{ type: "paragraph" }],
            })
            .run(),
      toggleCallout:
        (attrs) =>
        ({ commands }) =>
          commands.toggleWrap(this.name, {
            icon: attrs?.icon ?? CALLOUT_ICONS[attrs?.color ?? "default"],
            color: attrs?.color ?? "default",
          }),
    };
  },

  addNodeView() {
    const getLocaleText = this.options.getLocaleText;

    return ({ node, HTMLAttributes, decorations, editor, getPos }) => {
      let currentNode = node;

      const dom = document.createElement("div");
      dom.className = "callout-block";
      dom.dataset.type = "callout";
      dom.dataset.color = node.attrs.color;
      dom.dataset.icon = node.attrs.icon;

      const isEnglish = getLocaleText?.("editor.close") === "Close";
      const appearanceLabel = isEnglish ? "Callout icon & color" : "标注图标与主题色";

      const icon = document.createElement("button");
      icon.type = "button";
      icon.className = "callout-block__icon";
      icon.textContent = node.attrs.icon;
      icon.contentEditable = "false";
      icon.setAttribute("aria-label", appearanceLabel);
      icon.title = appearanceLabel;

      const contentDOM = document.createElement("div");
      contentDOM.className = "callout-block__content";

      const paletteBtn = document.createElement("button");
      paletteBtn.type = "button";
      paletteBtn.className = "callout-block__palette-btn";
      paletteBtn.contentEditable = "false";
      paletteBtn.innerHTML = PALETTE_ICON_SVG;
      paletteBtn.setAttribute("aria-label", appearanceLabel);
      paletteBtn.title = appearanceLabel;

      let closeActivePicker: ((restoreFocus?: boolean) => void) | null = null;
      let activePickerTrigger: HTMLElement | null = null;

      const openPicker = (triggerEl: HTMLElement, focusSection: "icon" | "color") => {
        if (!editor.isEditable) return;
        if (closeActivePicker && activePickerTrigger === triggerEl) {
          closeActivePicker(false);
          return;
        }
        closeActivePicker?.(false);
        const color = (currentNode.attrs.color as CalloutColor) || "default";
        const currentIcon = String(currentNode.attrs.icon || CALLOUT_ICONS[color]);
        void import("./calloutPicker").then(({ openCalloutPicker }) => {
          if (!dom.isConnected || !editor.isEditable) return;
          activePickerTrigger = triggerEl;
          closeActivePicker = openCalloutPicker({
            calloutDom: dom,
            triggerEl,
            currentIcon,
            currentColor: color,
            defaultIcon: CALLOUT_ICONS[color] ?? CALLOUT_ICONS.default,
            focusSection,
            getLocaleText,
            onClose: () => {
              closeActivePicker = null;
              activePickerTrigger = null;
            },
            onUpdate: (patch) => {
              if (editor.isDestroyed || !editor.isEditable) return;
              const pos = typeof getPos === "function" ? getPos() : undefined;
              if (typeof pos !== "number") return;
              const live = editor.state.doc.nodeAt(pos);
              if (!live || live.type.name !== "callout") return;
              const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
                ...live.attrs,
                ...patch,
              });
              editor.view.dispatch(tr);
            },
          });
        });
      };

      const onIconMouseDown = (event: MouseEvent) => {
        event.preventDefault();
      };
      const onIconClick = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        openPicker(icon, "icon");
      };
      const onPaletteMouseDown = (event: MouseEvent) => {
        event.preventDefault();
      };
      const onPaletteClick = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        openPicker(paletteBtn, "color");
      };

      icon.addEventListener("mousedown", onIconMouseDown);
      icon.addEventListener("click", onIconClick);
      paletteBtn.addEventListener("mousedown", onPaletteMouseDown);
      paletteBtn.addEventListener("click", onPaletteClick);

      const applyDecorations = createNodeDecorationApplier(dom);

      dom.appendChild(icon);
      dom.appendChild(contentDOM);
      dom.appendChild(paletteBtn);

      Object.entries(HTMLAttributes).forEach(([key, value]) => {
        if (key === "class" || value == null) return;
        dom.setAttribute(key, String(value));
      });
      applyDecorations(decorations);

      return {
        dom,
        contentDOM,
        ignoreMutation: (mutation) => {
          if (
            mutation.type === "attributes" &&
            (mutation.attributeName === "class" || mutation.attributeName === "data-placeholder")
          ) {
            return true;
          }
          return !contentDOM.contains(mutation.target);
        },
        update(updatedNode, updatedDecorations) {
          if (updatedNode.type.name !== "callout") return false;
          currentNode = updatedNode;
          dom.dataset.color = updatedNode.attrs.color;
          dom.dataset.icon = updatedNode.attrs.icon;
          icon.textContent = updatedNode.attrs.icon;
          applyDecorations(updatedDecorations);
          return true;
        },
        destroy() {
          icon.removeEventListener("mousedown", onIconMouseDown);
          icon.removeEventListener("click", onIconClick);
          paletteBtn.removeEventListener("mousedown", onPaletteMouseDown);
          paletteBtn.removeEventListener("click", onPaletteClick);
          closeActivePicker?.(false);
        },
      };
    };
  },
});
