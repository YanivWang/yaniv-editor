/**
 * 安全宿主 `editorProps` 深合并与后置动态委托桥接（闭环 H12）。
 *
 * 设计要点：
 * 1. 采用 `@tiptap/pm/view` 官方 `EditorProps` 的安全子集 `SafeHostEditorProps`
 *    （排除 `transformPastedHTML` / `clipboardParser` / `domParser` / `nodeViews` / `editable`
 *    等可绕过内置安全清洗或篡改只读契约的底层钩子）；
 * 2. 核心布局 `attributes`（如 `"document-editor-content"` / `"inline-prose"` 及核心 `data-*`）深合并保留，
 *    绝不允许宿主 `attributes` 冲掉编辑器根排版类名；
 * 3. ProseMirror 顶层 `view.props.handle*` 会先于插件执行；因此我们将宿主的事件钩子统一封装进追加在
 *    `buildExtensions` 队尾的 `HostEditorPropsBridge` 插件中：
 *    - 确保内置安全守卫、Mention 键盘所有权、OfficePaste 与统一图片上传管线始终**先于**宿主钩子执行；
 *    - 通过 `getHostEditorProps()` 动态现取，宿主更新 `editorProps` 回调或属性零 Session 重建。
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";

import type { EditorShellHost } from "@/core/runtime/types";

import type { EditorProps as ProseMirrorEditorProps, EditorView } from "@tiptap/pm/view";
import type { Ref } from "vue";

export type SafeHostEditorProps = Pick<
  ProseMirrorEditorProps,
  | "attributes"
  | "handleDOMEvents"
  | "handleClick"
  | "handleClickOn"
  | "handleDoubleClick"
  | "handleDoubleClickOn"
  | "handleTripleClick"
  | "handleTripleClickOn"
  | "handleKeyDown"
  | "handleKeyPress"
  | "handleTextInput"
  | "handlePaste"
  | "handleDrop"
  | "scrollThreshold"
  | "scrollMargin"
  | "transformPastedText"
>;

/** 禁止宿主覆盖的核心编辑器 DOM 属性 */
const PROTECTED_ATTRIBUTE_KEYS = new Set(["contenteditable"]);

export function resolveCoreEditorClass(host: EditorShellHost): string {
  return host === "inline" ? "inline-prose" : "document-editor-content";
}

function evalAttributes(
  attrs: ProseMirrorEditorProps["attributes"],
  state: EditorState,
): Record<string, string> {
  if (!attrs) return {};
  const raw = typeof attrs === "function" ? attrs(state) : attrs;
  if (!raw || typeof raw !== "object") return {};
  return raw;
}

/**
 * 合并内置核心 attributes 与宿主动态 attributes，确保核心类名始终在列且禁覆盖受保护属性。
 */
export function buildMergedViewEditorProps(
  host: EditorShellHost,
  getHostProps: () => SafeHostEditorProps | Record<string, unknown> | undefined,
): ProseMirrorEditorProps {
  const coreClass = resolveCoreEditorClass(host);

  return {
    attributes: (state: EditorState): Record<string, string> => {
      const hostProps = getHostProps() as SafeHostEditorProps | undefined;
      const hostAttrs = evalAttributes(hostProps?.attributes, state);
      const merged: Record<string, string> = {};

      for (const [key, val] of Object.entries(hostAttrs)) {
        const lower = key.toLowerCase();
        if (PROTECTED_ATTRIBUTE_KEYS.has(lower)) continue;
        if (lower.startsWith("on")) continue;
        if (typeof val === "string") {
          merged[key] = val;
        }
      }

      const hostClass = (merged.class ?? "").trim();
      const classTokens = new Set([coreClass, ...(hostClass ? hostClass.split(/\s+/) : [])]);
      merged.class = [...classTokens].filter(Boolean).join(" ");
      merged["data-yaniv-host"] = host;
      return merged;
    },
    // 每次调用返回全新空对象引用，使 `view.setProps(buildMergedViewEditorProps(...))` 命中
    // `prosemirror-view` 的 `prevProps.handleDOMEvents != this._props.handleDOMEvents`，驱动
    // `ensureListeners(view)` 为运行期动态新增的 `HostEditorPropsBridge` DOM 事件（如 mouseenter/wheel/focusin）补绑监听器
    handleDOMEvents: {},
    get scrollThreshold() {
      return (getHostProps() as SafeHostEditorProps | undefined)?.scrollThreshold;
    },
    get scrollMargin() {
      return (getHostProps() as SafeHostEditorProps | undefined)?.scrollMargin;
    },
  };
}

export interface HostEditorPropsBridgeOptions {
  getHostProps: () => SafeHostEditorProps | Record<string, unknown> | undefined;
  isEditable: Readonly<Ref<boolean>>;
}

export const hostEditorPropsBridgeKey = new PluginKey("yanivHostEditorPropsBridge");

export const HostEditorPropsBridge = Extension.create<HostEditorPropsBridgeOptions>({
  name: "hostEditorPropsBridge",

  addOptions() {
    return {
      getHostProps: () => undefined,
      isEditable: { value: true } as Readonly<Ref<boolean>>,
    };
  },

  addProseMirrorPlugins() {
    const { getHostProps, isEditable } = this.options;
    const readSafe = (): SafeHostEditorProps | undefined => getHostProps();

    const bridgePlugin = new Plugin({
      key: hostEditorPropsBridgeKey,
      props: {
        handleKeyDown(view, event) {
          return readSafe()?.handleKeyDown?.(view, event) ?? false;
        },
        handleKeyPress(view, event) {
          if (!isEditable.value) return false;
          return readSafe()?.handleKeyPress?.(view, event) ?? false;
        },
        handleTextInput(view, from, to, text, deflt) {
          if (!isEditable.value) return false;
          return readSafe()?.handleTextInput?.(view, from, to, text, deflt) ?? false;
        },
        handleClick(view, pos, event) {
          return readSafe()?.handleClick?.(view, pos, event) ?? false;
        },
        handleClickOn(view, pos, node, nodePos, event, direct) {
          return readSafe()?.handleClickOn?.(view, pos, node, nodePos, event, direct) ?? false;
        },
        handleDoubleClick(view, pos, event) {
          return readSafe()?.handleDoubleClick?.(view, pos, event) ?? false;
        },
        handleDoubleClickOn(view, pos, node, nodePos, event, direct) {
          return (
            readSafe()?.handleDoubleClickOn?.(view, pos, node, nodePos, event, direct) ?? false
          );
        },
        handleTripleClick(view, pos, event) {
          return readSafe()?.handleTripleClick?.(view, pos, event) ?? false;
        },
        handleTripleClickOn(view, pos, node, nodePos, event, direct) {
          return (
            readSafe()?.handleTripleClickOn?.(view, pos, node, nodePos, event, direct) ?? false
          );
        },
        handlePaste(view, event, slice) {
          if (!isEditable.value) return false;
          return readSafe()?.handlePaste?.(view, event, slice) ?? false;
        },
        handleDrop(view, event, slice, moved) {
          if (!isEditable.value) return false;
          return readSafe()?.handleDrop?.(view, event, slice, moved) ?? false;
        },
        transformPastedText(text, plain, view) {
          const fn = readSafe()?.transformPastedText;
          return fn ? fn(text, plain, view) : text;
        },
      },
    });

    // 注意：`prosemirror-state` 的 `new Plugin(spec)` 构造器会对 `spec.props.handleDOMEvents` 执行静态 `for..in` 浅拷贝，
    // 若把 Proxy 传在 `spec.props` 内会被构造期摊平成死空对象 `{}`！必须在 `new Plugin()` 构造完成后直接挂载活 Proxy 到 `bridgePlugin.props.handleDOMEvents`。
    bridgePlugin.props.handleDOMEvents = new Proxy(
      {},
      {
        get(_target, prop: string) {
          const map = readSafe()?.handleDOMEvents;
          const handler = map?.[prop as keyof typeof map];
          if (typeof handler !== "function") return undefined;
          return (view: EditorView, event: Event) => {
            if (
              !isEditable.value &&
              (prop === "drop" || prop === "paste" || prop === "beforeinput")
            ) {
              return false;
            }
            return (handler as (v: EditorView, e: Event) => boolean | void)(view, event);
          };
        },
        has(_target, prop: string) {
          const map = readSafe()?.handleDOMEvents;
          return Boolean(map && prop in map);
        },
        ownKeys() {
          const map = readSafe()?.handleDOMEvents;
          return map ? Reflect.ownKeys(map) : [];
        },
        getOwnPropertyDescriptor(_target, prop: string) {
          const map = readSafe()?.handleDOMEvents;
          if (!map || !(prop in map)) return undefined;
          return { configurable: true, enumerable: true };
        },
      },
    );

    return [bridgePlugin];
  },
});
