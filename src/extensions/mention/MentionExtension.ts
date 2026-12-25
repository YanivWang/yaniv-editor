import { Node, mergeAttributes } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";

import { normalizeSafeUrl } from "@/utils/safeUrl";
import { createStyleAndAttrGuardPlugin } from "@/utils/styleValuePolicy";

import type { Editor } from "@tiptap/core";

export type MentionType = "page" | "user";

export interface MentionItem {
  id: string;
  label: string;
  href?: string;
  type?: MentionType;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    mention: {
      insertMention: (item: {
        id: string;
        label: string;
        href?: string;
        type?: "page" | "user";
      }) => ReturnType;
    };
  }
}

export const mentionPluginKey = new PluginKey<MentionPluginState>("mention");

export interface MentionOptions {
  /**
   * 候选项数据源（getter 模式，宿主运行期更换数组无需重建 Session）。
   * 未传入或返回空数组时即视为当前无候选项（菜单展示本地化「无匹配结果」），
   * **严禁回退至任何硬编码业务假数据**（闭环 H9）。
   */
  getSuggestionItems?: () => MentionItem[] | undefined;
  /** 候选状态变化回调（查询词 / 是否激活），供外部自建菜单驱动显隐 */
  onSuggestionChange?: (query: string, active: boolean) => void;
}

export interface MentionPluginMeta {
  deactivate?: boolean;
  setIndex?: number;
}

export interface MentionPluginState {
  active: boolean;
  query: string;
  range: { from: number; to: number } | null;
  selectedIndex: number;
  /** 用户按 Escape 主动关闭当前 `@` token 的起始锚点；光标移出该 `@token` 或删改 `@` 后自动重置 */
  dismissedAtPos: number | null;
}

const INACTIVE_STATE: MentionPluginState = {
  active: false,
  query: "",
  range: null,
  selectedIndex: 0,
  dismissedAtPos: null,
};

function isValidMentionTriggerRange(
  state: EditorState,
  range: { from: number; to: number } | null | undefined,
): range is { from: number; to: number } {
  if (!range) return false;
  const maxPos = state.doc.content.size;
  if (range.from < 0 || range.to > maxPos || range.from >= range.to) {
    return false;
  }
  return state.doc.textBetween(range.from, Math.min(range.from + 1, maxPos)) === "@";
}

export const Mention = Node.create<MentionOptions>({
  name: "mention",

  group: "inline",

  inline: true,

  atom: true,

  selectable: false,

  addOptions() {
    return {
      getSuggestionItems: undefined,
      onSuggestionChange: undefined,
    };
  },

  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-id"),
        renderHTML: (attributes) =>
          attributes.id == null ? {} : { "data-id": String(attributes.id) },
      },
      label: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-label"),
        renderHTML: (attributes) =>
          attributes.label == null ? {} : { "data-label": String(attributes.label) },
      },
      href: {
        default: null,
        parseHTML: (element) =>
          normalizeSafeUrl(element.getAttribute("data-href") ?? element.getAttribute("href") ?? ""),
        renderHTML: (attributes) => {
          const safe = attributes.href ? normalizeSafeUrl(String(attributes.href)) : null;
          return safe ? { "data-href": safe } : {};
        },
      },
      mentionType: {
        default: "page" as MentionType,
        parseHTML: (element) => {
          const raw = element.getAttribute("data-mention-type");
          return raw === "user" ? "user" : "page";
        },
        renderHTML: (attributes) => ({
          "data-mention-type": attributes.mentionType === "user" ? "user" : "page",
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="mention"]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-type": "mention",
        class: "mention-pill",
      }),
      `@${node.attrs.label ?? ""}`,
    ];
  },

  addCommands() {
    return {
      insertMention:
        (item) =>
        ({ chain, state }) => {
          const pluginState = mentionPluginKey.getState(state);
          const range = pluginState?.range;
          const nodePayload = {
            type: this.name,
            attrs: {
              id: item.id,
              label: item.label,
              href: item.href ?? null,
              mentionType: item.type ?? "page",
            },
          };

          const contentWithSpace = [nodePayload, { type: "text", text: " " }];

          if (!isValidMentionTriggerRange(state, range)) {
            return chain()
              .command(({ tr }) => {
                tr.setMeta(mentionPluginKey, { deactivate: true } satisfies MentionPluginMeta);
                return true;
              })
              .insertContent(contentWithSpace)
              .run();
          }

          return chain()
            .command(({ tr }) => {
              tr.setMeta(mentionPluginKey, { deactivate: true } satisfies MentionPluginMeta);
              return true;
            })
            .deleteRange(range)
            .insertContent(contentWithSpace)
            .run();
        },
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const extensionOptions = this.options;

    return [
      createStyleAndAttrGuardPlugin({ nodes: ["mention"] }),
      new Plugin<MentionPluginState>({
        key: mentionPluginKey,
        state: {
          init(): MentionPluginState {
            return INACTIVE_STATE;
          },
          apply(tr, prev, _oldState, newState): MentionPluginState {
            const meta = tr.getMeta(mentionPluginKey) as MentionPluginMeta | undefined;
            if (meta?.deactivate) {
              return {
                active: false,
                query: "",
                range: null,
                selectedIndex: 0,
                dismissedAtPos: prev.range ? tr.mapping.map(prev.range.from, 1) : null,
              };
            }

            if (!newState.selection.empty) {
              return prev.active || prev.dismissedAtPos !== null ? INACTIVE_STATE : prev;
            }

            if (!tr.docChanged && !tr.selectionSet) {
              if (typeof meta?.setIndex === "number" && prev.active) {
                return {
                  ...prev,
                  selectedIndex: Math.max(0, Math.floor(meta.setIndex)),
                };
              }
              return prev;
            }

            const { $from } = newState.selection;
            const windowStart = Math.max(0, $from.parentOffset - 64);
            const textBefore = $from.parent.textBetween(
              windowStart,
              $from.parentOffset,
              undefined,
              "\ufffc",
            );
            const match = textBefore.match(/(?:^|\s)@(\S*)$/);

            if (match) {
              const query = match[1];
              const atParentOffset = $from.parentOffset - query.length - 1;
              // 防止滑动窗口左边界把紧邻非空白字符的邮箱/URL（如 `user@verylongdomain...`）伪装成段落行首 `^`
              const hasValidBoundary =
                atParentOffset === 0 ||
                (atParentOffset > 0 &&
                  /\s/.test(
                    $from.parent.textBetween(
                      atParentOffset - 1,
                      atParentOffset,
                      undefined,
                      "\ufffc",
                    ),
                  ));

              if (hasValidBoundary) {
                const from = $from.pos - query.length - 1;
                const to = $from.pos;

                let mappedDismissed = prev.dismissedAtPos;
                if (mappedDismissed !== null && tr.docChanged) {
                  mappedDismissed = tr.mapping.map(mappedDismissed, 1);
                }
                // 若用户此前在该 `@` 锚点主动按了 Escape 且尚未离开该 `@token`，保持静默不死灰复燃
                if (mappedDismissed !== null && mappedDismissed === from) {
                  return {
                    active: false,
                    query: "",
                    range: null,
                    selectedIndex: 0,
                    dismissedAtPos: mappedDismissed,
                  };
                }

                const nextIndex = prev.active && prev.query === query ? prev.selectedIndex : 0;
                return {
                  active: true,
                  query,
                  range: { from, to },
                  selectedIndex: nextIndex,
                  dismissedAtPos: null,
                };
              }
            }

            if (prev.active || prev.dismissedAtPos !== null) {
              return INACTIVE_STATE;
            }
            return prev;
          },
        },
        props: {
          handleKeyDown(view, event) {
            if (!view.editable || !editor.isEditable) return false;
            if (event.isComposing || event.keyCode === 229) return false;

            const pluginState = mentionPluginKey.getState(view.state);
            if (!pluginState?.active) return false;

            const items = extensionOptions.getSuggestionItems?.() ?? [];
            const suggestions = getMentionSuggestions(pluginState.query, items);
            const count = suggestions.length;
            const clampedIndex = count > 0 ? Math.min(pluginState.selectedIndex, count - 1) : 0;

            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (count > 0) {
                const nextIndex = (clampedIndex + 1) % count;
                view.dispatch(
                  view.state.tr.setMeta(mentionPluginKey, {
                    setIndex: nextIndex,
                  } satisfies MentionPluginMeta),
                );
              }
              return true;
            }

            if (event.key === "ArrowUp") {
              event.preventDefault();
              if (count > 0) {
                const nextIndex = (clampedIndex - 1 + count) % count;
                view.dispatch(
                  view.state.tr.setMeta(mentionPluginKey, {
                    setIndex: nextIndex,
                  } satisfies MentionPluginMeta),
                );
              }
              return true;
            }

            if (event.key === "Enter") {
              if (count === 0) {
                // 无匹配候选项时不拦截回车换行，同时关闭候选浮层
                view.dispatch(
                  view.state.tr.setMeta(mentionPluginKey, {
                    deactivate: true,
                  } satisfies MentionPluginMeta),
                );
                return false;
              }
              event.preventDefault();
              const chosen = suggestions[clampedIndex];
              if (chosen) {
                editor.chain().focus().insertMention(chosen).run();
              }
              return true;
            }

            if (event.key === "Escape") {
              event.preventDefault();
              view.dispatch(
                view.state.tr.setMeta(mentionPluginKey, {
                  deactivate: true,
                } satisfies MentionPluginMeta),
              );
              return true;
            }

            return false;
          },
          handleDOMEvents: {
            blur(view, event) {
              // 当触屏点击或辅助技术将焦点移入当前编辑器实例自身的提及候选菜单时，保留 active 与替换 range 不提前卸载
              // （采用鸭子类型 nodeType 判定替代 instanceof Node，免疫 iframe / 跨 realm 原型不一致）
              const related = (event as FocusEvent | undefined)
                ?.relatedTarget as globalThis.Node | null;
              if (related && typeof related.nodeType === "number") {
                const editorRoot = view.dom.closest(".yaniv-editor");
                const ownMenu = editorRoot?.querySelector('[data-yaniv-mention-menu="true"]');
                if (ownMenu?.contains(related)) {
                  return false;
                }
              }

              const pluginState = mentionPluginKey.getState(view.state);
              if (pluginState?.active) {
                view.dispatch(
                  view.state.tr.setMeta(mentionPluginKey, {
                    deactivate: true,
                  } satisfies MentionPluginMeta),
                );
              }
              return false;
            },
          },
        },
        view() {
          return {
            update(view) {
              const state = mentionPluginKey.getState(view.state);
              extensionOptions.onSuggestionChange?.(state?.query ?? "", state?.active ?? false);
            },
          };
        },
      }),
    ];
  },
});

/**
 * 读取当前编辑器实例实际生效的 `@` 提及候选项。
 * 未配置或已销毁时严格返回空数组 `[]`（绝不回退任何硬编码假数据）。
 */
export function resolveMentionItems(editor: Editor | null | undefined): MentionItem[] {
  if (!editor || editor.isDestroyed) return [];
  const extension = editor.extensionManager.extensions.find((item) => item.name === "mention");
  const items = (extension?.options as MentionOptions | undefined)?.getSuggestionItems?.();
  return Array.isArray(items) ? items : [];
}

export function getMentionSuggestions(query: string, items: MentionItem[] = []): MentionItem[] {
  if (!items.length) return [];
  const normalized = query.trim().replace(/^#/, "").toLowerCase();
  if (!normalized) return items;
  return items.filter((item) => item.label.toLowerCase().includes(normalized));
}
