/**
 * Shared Link extension factory — used by Full and Inline extension builders
 */
import { Link } from "@tiptap/extension-link";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { registerCustomProtocol } from "linkifyjs";

import { createLinkHrefGuardPlugin } from "@/utils/linkHrefPolicy";
import { normalizeSafeUrl } from "@/utils/safeUrl";

// tel 非 linkify 内置 scheme，须在首次 linkify 使用前注册（模块加载即执行一次）。
// TipTap Link 会在 onCreate 里对 options.protocols 逐个 registerCustomProtocol；
// 第二个编辑器实例重复注册会触发 “already initialized” 警告，
// 因此这里提前注册，并把 configure 的 protocols 传成空数组。
registerCustomProtocol("tel");

const linkModClickKey = new PluginKey("linkModClick");

const SafeLink = Link.extend({
  inclusive: () => false,
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      createLinkHrefGuardPlugin(this.type),
      new Plugin({
        key: linkModClickKey,
        props: {
          handleClick(view, _pos, event) {
            if (!view.editable || event.button !== 0 || !(event.metaKey || event.ctrlKey)) {
              return false;
            }
            const link = event.target instanceof Element ? event.target.closest("a") : null;
            if (!link || !view.dom.contains(link)) return false;
            const href = normalizeSafeUrl(link.getAttribute("href") ?? "");
            if (!href) return false;
            event.preventDefault();
            window.open(href, "_blank", "noopener,noreferrer");
            return true;
          },
        },
      }),
    ];
  },
});

export function createLinkExtension() {
  return SafeLink.configure({
    openOnClick: false,
    protocols: [],
    isAllowedUri: (url) => normalizeSafeUrl(url) !== null,
    HTMLAttributes: {
      target: "_blank",
      rel: "noopener noreferrer",
    },
  });
}
