/**
 * 编辑器全通路样式属性与 Embed / Mention 节点属性安全策略（G5 & B4 共享基线）。
 *
 * 与 `mediaSrcPolicy.ts` / `linkHrefPolicy.ts` 保持同一套三道防线契约（ARCHITECTURE 不变量 #17 & #61）：
 * 1. 节点 / Mark 的 `parseHTML` 与 `renderHTML`（含 `safeStyleExtensions.ts` 对官方样式扩展的封装）；
 * 2. JSON 唯一漏斗 `adaptJsonToSchema`（`sanitizeNodeStyleAndEmbedAttrs` / `sanitizeStyleMarks`）；
 * 3. 事务级兜底 `appendTransaction`（`createStyleAndAttrGuardPlugin`），拦截命令或裸 `tr` 写入的非法属性。
 */
import { Extension, type JSONContent } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";

import {
  normalizeSafeColwidthArray,
  normalizeSafeColwidthAttribute,
  normalizeSafeCssColor,
  normalizeSafeCssDimension,
  normalizeSafeFontFamily,
  normalizeSafeFontSize,
  normalizeSafeLineHeight,
  normalizeSafeMediaAlign,
  normalizeSafePixelDimension,
  normalizeSafeTextAlign,
  sanitizeInlineStyleAttribute,
} from "@/content/security/stylePolicy";
import { normalizeSafeMediaUrl, normalizeSafeUrl } from "@/utils/safeUrl";

export {
  normalizeSafeColwidthArray,
  normalizeSafeColwidthAttribute,
  normalizeSafeCssColor,
  normalizeSafeCssDimension,
  normalizeSafeFontFamily,
  normalizeSafeFontSize,
  normalizeSafeLineHeight,
  normalizeSafeMediaAlign,
  normalizeSafePixelDimension,
  normalizeSafeTextAlign,
  sanitizeInlineStyleAttribute,
};

export type { SafeMediaAlign, SafeTextAlign } from "@/content/security/stylePolicy";

type AttrSanitizer = (value: unknown) => unknown;

const MAX_EMBED_TEXT_LENGTH = 1000;

function sanitizeEmbedText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.length > MAX_EMBED_TEXT_LENGTH ? value.slice(0, MAX_EMBED_TEXT_LENGTH) : value;
}

function sanitizeEmbedProvider(value: unknown): "bookmark" | "iframe" {
  return value === "iframe" ? "iframe" : "bookmark";
}

function sanitizeSafeLinkAttr(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string") return null;
  return normalizeSafeUrl(value);
}

function sanitizeEmbedImageAttr(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string") return null;
  return normalizeSafeMediaUrl(value, "image");
}

function sanitizeOptionalAttr<T>(value: unknown, validator: (raw: unknown) => T | null): T | null {
  if (value == null || value === "") return null;
  return validator(value);
}

function areArraysEqual(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function areValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  return areArraysEqual(a, b);
}

const TABLE_CELL_SANITIZERS: Record<string, AttrSanitizer> = {
  backgroundColor: (v) => sanitizeOptionalAttr(v, normalizeSafeCssColor),
  textAlign: (v) => sanitizeOptionalAttr(v, normalizeSafeTextAlign),
  align: (v) => sanitizeOptionalAttr(v, normalizeSafeTextAlign),
  colwidth: (v) => (v == null ? null : normalizeSafeColwidthArray(v, 4096)),
};

const NODE_ATTR_SANITIZERS: Record<string, Record<string, AttrSanitizer>> = {
  paragraph: {
    lineHeight: (v) => sanitizeOptionalAttr(v, normalizeSafeLineHeight),
    textAlign: (v) => sanitizeOptionalAttr(v, normalizeSafeTextAlign),
  },
  heading: {
    lineHeight: (v) => sanitizeOptionalAttr(v, normalizeSafeLineHeight),
    textAlign: (v) => sanitizeOptionalAttr(v, normalizeSafeTextAlign),
  },
  tableCell: TABLE_CELL_SANITIZERS,
  tableHeader: TABLE_CELL_SANITIZERS,
  image: {
    width: (v) => sanitizeOptionalAttr(v, normalizeSafePixelDimension),
    height: (v) => sanitizeOptionalAttr(v, normalizeSafePixelDimension),
    align: (v) => sanitizeOptionalAttr(v, normalizeSafeMediaAlign),
  },
  video: {
    width: (v) => sanitizeOptionalAttr(v, normalizeSafePixelDimension),
    height: (v) => sanitizeOptionalAttr(v, normalizeSafePixelDimension),
    align: (v) => sanitizeOptionalAttr(v, normalizeSafeMediaAlign),
  },
  embed: {
    url: sanitizeSafeLinkAttr,
    image: sanitizeEmbedImageAttr,
    provider: sanitizeEmbedProvider,
    title: (v) => (v === undefined ? undefined : sanitizeEmbedText(v)),
    description: (v) => (v === undefined ? undefined : sanitizeEmbedText(v)),
  },
  mention: {
    href: sanitizeSafeLinkAttr,
    mentionType: (v) => (v === "user" ? "user" : "page"),
  },
};

const MARK_ATTR_SANITIZERS: Record<string, Record<string, AttrSanitizer>> = {
  textStyle: {
    fontSize: (v) => sanitizeOptionalAttr(v, normalizeSafeFontSize),
    color: (v) => sanitizeOptionalAttr(v, normalizeSafeCssColor),
    backgroundColor: (v) => sanitizeOptionalAttr(v, normalizeSafeCssColor),
    fontFamily: (v) => sanitizeOptionalAttr(v, normalizeSafeFontFamily),
    lineHeight: (v) => sanitizeOptionalAttr(v, normalizeSafeLineHeight),
  },
  highlight: {
    color: (v) => sanitizeOptionalAttr(v, normalizeSafeCssColor),
  },
};

/**
 * 清洗 JSON 节点的样式与 Embed / Mention 属性。若全部属性原本合法，返回原引用。
 */
export function sanitizeNodeStyleAndEmbedAttrs(
  type: string | undefined,
  attrs: JSONContent["attrs"],
): JSONContent["attrs"] {
  if (!type || !attrs || !Object.hasOwn(NODE_ATTR_SANITIZERS, type)) return attrs;
  const rules = NODE_ATTR_SANITIZERS[type];

  let next: Record<string, unknown> | null = null;
  for (const [attrName, sanitizeFn] of Object.entries(rules)) {
    if (!Object.hasOwn(attrs, attrName)) continue;
    const currentVal = attrs[attrName];
    if (currentVal === null || currentVal === undefined) continue;
    const safeVal = sanitizeFn(currentVal);
    if (!areValuesEqual(safeVal, currentVal)) {
      next ??= { ...attrs };
      next[attrName] = safeVal;
    }
  }

  return next ?? attrs;
}

/**
 * 清洗 JSON 文本节点上的样式 Marks（`textStyle` / `highlight`）。
 * 若 `textStyle` 的所有属性均被洗成空值则移除该空 mark；若无任何变化返回原数组引用。
 */
export function sanitizeStyleMarks(
  marks: JSONContent["marks"] | undefined,
): JSONContent["marks"] | undefined {
  if (!marks?.length) return marks;

  let changed = false;
  const nextMarks: NonNullable<JSONContent["marks"]> = [];

  for (const mark of marks) {
    if (typeof mark === "string") {
      nextMarks.push(mark);
      continue;
    }

    if (!Object.hasOwn(MARK_ATTR_SANITIZERS, mark.type) || !mark.attrs) {
      nextMarks.push(mark);
      continue;
    }

    const rules = MARK_ATTR_SANITIZERS[mark.type];
    let nextAttrs: Record<string, unknown> | null = null;
    for (const [attrName, sanitizeFn] of Object.entries(rules)) {
      if (!Object.hasOwn(mark.attrs, attrName)) continue;
      const currentVal = mark.attrs[attrName];
      if (currentVal === null || currentVal === undefined) continue;
      const safeVal = sanitizeFn(currentVal);
      if (!areValuesEqual(safeVal, currentVal)) {
        nextAttrs ??= { ...mark.attrs };
        nextAttrs[attrName] = safeVal;
      }
    }

    const effectiveAttrs = nextAttrs ?? mark.attrs;
    if (mark.type === "textStyle") {
      const hasAnyValue = Object.values(effectiveAttrs).some((v) => v != null && v !== "");
      if (!hasAnyValue) {
        changed = true;
        continue;
      }
    }

    if (nextAttrs) {
      changed = true;
      nextMarks.push({ ...mark, attrs: nextAttrs });
    } else {
      nextMarks.push(mark);
    }
  }

  if (!changed) return marks;
  return nextMarks.length > 0 ? nextMarks : undefined;
}

export interface StyleGuardScope {
  nodes?: ReadonlyArray<string>;
  marks?: ReadonlyArray<string>;
}

/**
 * 事务级样式与 Embed / Mention 属性补偿守卫插件：
 * 拦截一切通过命令、`insertContent` 或裸 `tr.setNodeMarkup` / `addMark` 注入的非法 CSS 值与危险 URL。
 */
export function createStyleAndAttrGuardPlugin(scope?: StyleGuardScope): Plugin {
  const allowedNodes = scope?.nodes ? new Set(scope.nodes) : null;
  const allowedMarks = scope?.marks ? new Set(scope.marks) : null;
  const checkNodes = !scope || Boolean(scope.nodes?.length);
  const checkMarks = !scope || Boolean(scope.marks?.length);

  return new Plugin({
    appendTransaction(transactions, _oldState, newState) {
      if (!transactions.some((transaction) => transaction.docChanged)) return null;

      let tr = null;

      newState.doc.descendants((node, pos) => {
        if (
          checkNodes &&
          (!allowedNodes || allowedNodes.has(node.type.name)) &&
          Object.hasOwn(NODE_ATTR_SANITIZERS, node.type.name)
        ) {
          const nodeRules = NODE_ATTR_SANITIZERS[node.type.name];
          for (const [attrName, sanitizeFn] of Object.entries(nodeRules)) {
            if (!Object.hasOwn(node.attrs, attrName)) continue;
            const currentVal = node.attrs[attrName];
            if (currentVal === null || currentVal === undefined) continue;
            const safeVal = sanitizeFn(currentVal);
            if (!areValuesEqual(safeVal, currentVal)) {
              tr ??= newState.tr.setMeta("addToHistory", false);
              tr.setNodeAttribute(pos, attrName, safeVal);
            }
          }
        }

        if (checkMarks && node.marks.length > 0) {
          for (const mark of node.marks) {
            if (allowedMarks && !allowedMarks.has(mark.type.name)) continue;
            if (!Object.hasOwn(MARK_ATTR_SANITIZERS, mark.type.name)) continue;
            const markRules = MARK_ATTR_SANITIZERS[mark.type.name];

            let patchedAttrs: Record<string, unknown> | null = null;
            for (const [attrName, sanitizeFn] of Object.entries(markRules)) {
              if (!Object.hasOwn(mark.attrs, attrName)) continue;
              const currentVal = mark.attrs[attrName];
              if (currentVal === null || currentVal === undefined) continue;
              const safeVal = sanitizeFn(currentVal);
              if (!areValuesEqual(safeVal, currentVal)) {
                patchedAttrs ??= { ...mark.attrs };
                patchedAttrs[attrName] = safeVal;
              }
            }

            if (patchedAttrs) {
              tr ??= newState.tr.setMeta("addToHistory", false);
              const from = pos;
              const to = pos + node.nodeSize;
              tr.removeMark(from, to, mark.type);

              const hasRemainingAttr =
                mark.type.name !== "textStyle" ||
                Object.values(patchedAttrs).some((v) => v != null && v !== "");
              if (hasRemainingAttr) {
                tr.addMark(from, to, mark.type.create(patchedAttrs));
              }
            }
          }
        }
      });

      return tr;
    },
  });
}

export const AttributeStyleGuard = Extension.create({
  name: "attributeStyleGuard",

  addProseMirrorPlugins() {
    return [createStyleAndAttrGuardPlugin()];
  },
});
