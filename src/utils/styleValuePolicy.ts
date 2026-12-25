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
  normalizeSafeVerticalAlign,
  sanitizeInlineStyleAttribute,
} from "@/content/security/stylePolicy";
import { forEachChangedNode } from "@/utils/changedRanges";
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
  normalizeSafeVerticalAlign,
  sanitizeInlineStyleAttribute,
};

export type {
  SafeMediaAlign,
  SafeTextAlign,
  SafeVerticalAlign,
} from "@/content/security/stylePolicy";

type AttrSanitizer = (value: unknown) => unknown;

const MAX_EMBED_TEXT_LENGTH = 1000;

const opt =
  <T>(fn: (raw: unknown) => T | null): AttrSanitizer =>
  (v) =>
    v == null || v === "" ? null : fn(v);

const safeLink = (v: unknown): string | null =>
  typeof v === "string" && v ? normalizeSafeUrl(v) : null;

const safeEmbedImg = (v: unknown): string | null =>
  typeof v === "string" && v ? normalizeSafeMediaUrl(v, "image") : null;

const safeEmbedText = (v: unknown): string =>
  typeof v !== "string"
    ? ""
    : v.length > MAX_EMBED_TEXT_LENGTH
      ? v.slice(0, MAX_EMBED_TEXT_LENGTH)
      : v;

function eqVal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

const TEXT_BLOCK_RULES: Record<string, AttrSanitizer> = {
  lineHeight: opt(normalizeSafeLineHeight),
  textAlign: opt(normalizeSafeTextAlign),
};

const TABLE_CELL_RULES: Record<string, AttrSanitizer> = {
  backgroundColor: opt(normalizeSafeCssColor),
  textAlign: opt(normalizeSafeTextAlign),
  align: opt(normalizeSafeTextAlign),
  verticalAlign: opt(normalizeSafeVerticalAlign),
  colwidth: (v) => (v == null ? null : normalizeSafeColwidthArray(v, 4096)),
};

const MEDIA_RULES: Record<string, AttrSanitizer> = {
  width: opt(normalizeSafePixelDimension),
  height: opt(normalizeSafePixelDimension),
  align: opt(normalizeSafeMediaAlign),
};

const NODE_ATTR_SANITIZERS: Record<string, Record<string, AttrSanitizer>> = {
  paragraph: TEXT_BLOCK_RULES,
  heading: TEXT_BLOCK_RULES,
  tableCell: TABLE_CELL_RULES,
  tableHeader: TABLE_CELL_RULES,
  image: MEDIA_RULES,
  video: MEDIA_RULES,
  embed: {
    url: safeLink,
    image: safeEmbedImg,
    provider: (v) => (v === "iframe" ? "iframe" : "bookmark"),
    title: (v) => (v === undefined ? undefined : safeEmbedText(v)),
    description: (v) => (v === undefined ? undefined : safeEmbedText(v)),
  },
  mention: {
    href: safeLink,
    mentionType: (v) => (v === "user" ? "user" : "page"),
  },
};

const MARK_ATTR_SANITIZERS: Record<string, Record<string, AttrSanitizer>> = {
  textStyle: {
    fontSize: opt(normalizeSafeFontSize),
    color: opt(normalizeSafeCssColor),
    backgroundColor: opt(normalizeSafeCssColor),
    fontFamily: opt(normalizeSafeFontFamily),
    lineHeight: opt(normalizeSafeLineHeight),
  },
  highlight: {
    color: opt(normalizeSafeCssColor),
  },
};

function patchAttrs(
  attrs: Record<string, unknown>,
  rules: Record<string, AttrSanitizer>,
): Record<string, unknown> | null {
  let next: Record<string, unknown> | null = null;
  for (const [k, fn] of Object.entries(rules)) {
    if (!Object.hasOwn(attrs, k)) continue;
    const cur = attrs[k];
    if (cur == null) continue;
    const safe = fn(cur);
    if (!eqVal(safe, cur)) {
      next ??= { ...attrs };
      next[k] = safe;
    }
  }
  return next;
}

const hasTextStyleValue = (attrs: Record<string, unknown>): boolean =>
  Object.values(attrs).some((v) => v != null && v !== "");

/** 清洗 JSON 节点的样式与 Embed / Mention 属性。若全部属性原本合法，返回原引用。 */
export function sanitizeNodeStyleAndEmbedAttrs(
  type: string | undefined,
  attrs: JSONContent["attrs"],
): JSONContent["attrs"] {
  if (!type || !attrs || !Object.hasOwn(NODE_ATTR_SANITIZERS, type)) return attrs;
  return patchAttrs(attrs, NODE_ATTR_SANITIZERS[type]) ?? attrs;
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
    if (
      typeof mark === "string" ||
      !Object.hasOwn(MARK_ATTR_SANITIZERS, mark.type) ||
      !mark.attrs
    ) {
      nextMarks.push(mark);
      continue;
    }

    const nextAttrs = patchAttrs(mark.attrs, MARK_ATTR_SANITIZERS[mark.type]);
    const effective = nextAttrs ?? mark.attrs;
    if (mark.type === "textStyle" && !hasTextStyleValue(effective)) {
      changed = true;
      continue;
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
      if (!transactions.some((t) => t.docChanged)) return null;

      let tr = null;

      forEachChangedNode(transactions, newState.doc, (node, pos) => {
        if (
          checkNodes &&
          (!allowedNodes || allowedNodes.has(node.type.name)) &&
          Object.hasOwn(NODE_ATTR_SANITIZERS, node.type.name)
        ) {
          const patched = patchAttrs(node.attrs, NODE_ATTR_SANITIZERS[node.type.name]);
          if (patched) {
            tr ??= newState.tr.setMeta("addToHistory", false);
            for (const [k, v] of Object.entries(patched)) {
              if (!eqVal(v, node.attrs[k])) tr.setNodeAttribute(pos, k, v);
            }
          }
        }

        if (checkMarks && node.marks.length > 0) {
          for (const mark of node.marks) {
            if (allowedMarks && !allowedMarks.has(mark.type.name)) continue;
            if (!Object.hasOwn(MARK_ATTR_SANITIZERS, mark.type.name)) continue;
            const patched = patchAttrs(mark.attrs, MARK_ATTR_SANITIZERS[mark.type.name]);
            if (!patched) continue;

            tr ??= newState.tr.setMeta("addToHistory", false);
            const to = pos + node.nodeSize;
            tr.removeMark(pos, to, mark.type);
            if (mark.type.name !== "textStyle" || hasTextStyleValue(patched)) {
              tr.addMark(pos, to, mark.type.create(patched));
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
