/**
 * 纯数据同构 HTML5 → HAST 解析与序列化内核。
 *
 * - 解析使用 WHATWG HTML5 规范级 `parse5.parseFragment`（零 `DOMParser`、零 `window`/`document`、
 *   零 `vfile` `node:*` 依赖），确保 Node 22 SSR、Edge Workers 与浏览器输出逐字节一致；
 * - 序列化使用零外部依赖的确定性 HTML5 序列化器 `serializeHastToHtml`（100% 强制转义文本与属性值，
 *   自包含封禁 rawtext/script/style/template 标签，物理杜绝手写拼接与 mXSS 重组逃逸）；
 * - 内置最大嵌套深度与最大节点数限额（遵循不变量 #34），防止畸形超深 HTML 导致递归爆栈。
 */
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";

import type { Element, ElementContent, Properties, Root, RootContent } from "hast";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";
const TRUSTED_SVG_TAGS = new Set(["svg", "path", "line"]);
const SVG_CAMEL_ATTRS: Record<string, string> = {
  viewbox: "viewBox",
  preserveaspectratio: "preserveAspectRatio",
};

/** 最大允许 DOM 树深度（防止恶意嵌套 5000 层触发序列化栈溢出） */
export const MAX_HAST_DEPTH = 64;
/** 单次解析最大节点数上限 */
export const MAX_HAST_NODES = 50_000;

export interface ParseHtmlToHastResult {
  tree: Root;
  truncated: boolean;
  error: string | null;
}

function isParse5Element(
  node: DefaultTreeAdapterTypes.ChildNode,
): node is DefaultTreeAdapterTypes.Element {
  return "tagName" in node && "attrs" in node;
}

function isParse5TextNode(
  node: DefaultTreeAdapterTypes.ChildNode,
): node is DefaultTreeAdapterTypes.TextNode {
  return node.nodeName === "#text" && "value" in node;
}

const HTML_BOOLEAN_ATTRIBUTES = new Set([
  "open",
  "checked",
  "disabled",
  "controls",
  "readonly",
  "multiple",
]);

/**
 * 将 `parse5` 属性名转换为 HAST 标准 `Properties` 键：
 * - `class` → `className` (string[])，与 `hast-util-sanitize` 规范对齐；
 * - HTML5 布尔属性（如 `<details open>`）从空字符串 `""` 归一为布尔 `true`；
 * - 剥离带命名空间前缀的属性（如 `xlink:href`、`xmlns:*`）。
 */
function convertAttributes(attrs: DefaultTreeAdapterTypes.Element["attrs"]): Properties {
  const props: Properties = {};

  for (const attr of attrs) {
    if (attr.prefix || attr.namespace) continue;
    const name = attr.name.toLowerCase();
    if (name.includes(":")) continue;

    if (name === "class") {
      const classes = attr.value.split(/\s+/).filter(Boolean);
      if (classes.length > 0) {
        props.className = classes;
      }
      continue;
    }

    if (HTML_BOOLEAN_ATTRIBUTES.has(name)) {
      const lowerVal = attr.value.trim().toLowerCase();
      if (lowerVal === "" || lowerVal === name || lowerVal === "true") {
        props[name] = true;
      }
      continue;
    }

    const propKey = Object.hasOwn(SVG_CAMEL_ATTRS, name) ? SVG_CAMEL_ATTRS[name] : name;
    props[propKey] = attr.value;
  }

  return props;
}

interface ConvertState {
  nodeCount: number;
  truncated: boolean;
  allowTrustedGeometricSvg: boolean;
}

function convertChildren(
  nodes: DefaultTreeAdapterTypes.ChildNode[],
  depth: number,
  state: ConvertState,
): ElementContent[] {
  if (depth > MAX_HAST_DEPTH) {
    state.truncated = true;
    return [];
  }

  const children: ElementContent[] = [];

  for (const child of nodes) {
    if (state.nodeCount >= MAX_HAST_NODES) {
      state.truncated = true;
      break;
    }

    if (isParse5TextNode(child)) {
      state.nodeCount += 1;
      children.push({
        type: "text",
        value: child.value,
      });
      continue;
    }

    if (!isParse5Element(child)) {
      // 注释节点 (#comment)、处理指令等一律不进入 HAST
      continue;
    }

    // 默认（UGC 阶段 A）100% 严格剥离非 HTML 命名空间（SVG / MathML foreign content）以封堵 mXSS；
    // 仅阶段 C 隔离解析可信 KaTeX `trust: false` 输出时允许保留纯几何 <svg>/<path>/<line>。
    if (child.namespaceURI !== HTML_NS) {
      const lowerTag = child.tagName.toLowerCase();
      if (
        !state.allowTrustedGeometricSvg ||
        child.namespaceURI !== SVG_NS ||
        !TRUSTED_SVG_TAGS.has(lowerTag)
      ) {
        continue;
      }
    }

    const tagName = child.tagName.toLowerCase();

    // `<template>` 的真实内容挂在 `child.content` 上，UGC 中直接整棵丢弃防止隐藏载荷逃逸
    if (tagName === "template") {
      continue;
    }

    state.nodeCount += 1;
    const element: Element = {
      type: "element",
      tagName,
      properties: convertAttributes(child.attrs),
      children: convertChildren(child.childNodes ?? [], depth + 1, state),
    };
    children.push(element);
  }

  return children;
}

export interface ParseHtmlToHastOptions {
  /** 仅供阶段 C 内部解析可信 KaTeX 输出的纯几何 SVG（默认 false，UGC 输入严禁开启） */
  allowTrustedGeometricSvg?: boolean;
}

/**
 * 将 HTML 片段解析为纯数据 HAST `Root`。
 * 任何异常均显式捕获并返回空文档树 + `error`，绝不向上抛未捕获异常或回退原始 HTML。
 */
export function parseHtmlFragmentToHast(
  html: unknown,
  options?: ParseHtmlToHastOptions,
): ParseHtmlToHastResult {
  if (typeof html !== "string" || !html) {
    return {
      tree: { type: "root", children: [] },
      truncated: false,
      error: html == null || html === "" ? null : "Invalid non-string HTML input",
    };
  }

  try {
    const fragment = parseFragment(html);
    const state: ConvertState = {
      nodeCount: 0,
      truncated: false,
      allowTrustedGeometricSvg: Boolean(options?.allowTrustedGeometricSvg),
    };
    const children = convertChildren(fragment.childNodes ?? [], 0, state) as RootContent[];
    return {
      tree: { type: "root", children },
      truncated: state.truncated,
      error: null,
    };
  } catch (err) {
    return {
      tree: { type: "root", children: [] },
      truncated: false,
      error: err instanceof Error ? err.message : "Failed to parse HTML fragment",
    };
  }
}

const HTML_VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

const HAST_EXACT_PROP_TO_ATTR: Record<string, string> = {
  className: "class",
  htmlFor: "for",
  viewBox: "viewBox",
  preserveAspectRatio: "preserveAspectRatio",
  colSpan: "colspan",
  rowSpan: "rowspan",
  referrerPolicy: "referrerpolicy",
  tabIndex: "tabindex",
};

const SAFE_ATTR_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_-]*$/;

function hastPropToHtmlAttr(prop: string): string | null {
  if (Object.hasOwn(HAST_EXACT_PROP_TO_ATTR, prop)) {
    return HAST_EXACT_PROP_TO_ATTR[prop];
  }
  if (/^data[A-Z]/.test(prop)) {
    const kebab = prop.slice(4).replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
    const attr = `data-${kebab.startsWith("-") ? kebab.slice(1) : kebab}`;
    return SAFE_ATTR_NAME_RE.test(attr) ? attr : null;
  }
  if (/^aria[A-Z]/.test(prop)) {
    const attr = `aria-${prop.slice(4).toLowerCase()}`;
    return SAFE_ATTR_NAME_RE.test(attr) ? attr : null;
  }
  const lower = prop.toLowerCase();
  return SAFE_ATTR_NAME_RE.test(lower) ? lower : null;
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** 序列化层自包含物理封禁的 HTML5 rawtext / RCDATA / 脚本与隐藏模板标签 */
const FORBIDDEN_SERIALIZE_TAGS = new Set([
  "script",
  "style",
  "xmp",
  "plaintext",
  "noembed",
  "noframes",
  "noscript",
  "template",
  "textarea",
  "title",
]);

function serializeHastNodes(
  nodes: ReadonlyArray<RootContent | ElementContent>,
  depth: number,
): string {
  if (depth > MAX_HAST_DEPTH + 8) return "";
  let out = "";

  for (const node of nodes) {
    if (node.type === "text") {
      out += escapeHtmlText(node.value);
      continue;
    }
    if (node.type !== "element") continue;

    const tag = node.tagName.toLowerCase();
    if (!SAFE_ATTR_NAME_RE.test(tag) || FORBIDDEN_SERIALIZE_TAGS.has(tag)) continue;

    let attrStr = "";
    const props = node.properties;
    if (props) {
      for (const [rawKey, rawVal] of Object.entries(props)) {
        if (rawVal === undefined || rawVal === null || rawVal === false) continue;
        const attrName = hastPropToHtmlAttr(rawKey);
        if (!attrName) continue;

        if (HTML_BOOLEAN_ATTRIBUTES.has(attrName)) {
          if (rawVal === true || rawVal === "" || rawVal === attrName) {
            attrStr += ` ${attrName}`;
          }
          continue;
        }

        if (Array.isArray(rawVal)) {
          const joined = rawVal.map(String).filter(Boolean).join(" ");
          if (joined.length > 0) {
            attrStr += ` ${attrName}="${escapeHtmlAttr(joined)}"`;
          }
          continue;
        }

        attrStr += ` ${attrName}="${escapeHtmlAttr(String(rawVal))}"`;
      }
    }

    if (HTML_VOID_TAGS.has(tag)) {
      out += `<${tag}${attrStr}>`;
    } else if (tag === "iframe") {
      out += `<iframe${attrStr}></iframe>`;
    } else {
      out += `<${tag}${attrStr}>${serializeHastNodes(node.children, depth + 1)}</${tag}>`;
    }
  }

  return out;
}

/**
 * 将干净 HAST `Root` 确定性序列化为标准 HTML5 字符串（100% 强制转义文本与属性值，物理封死 raw HTML 逃逸）。
 */
export function serializeHastToHtml(tree: Root): string {
  return serializeHastNodes(tree.children, 0);
}
