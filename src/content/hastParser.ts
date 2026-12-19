/**
 * 纯数据同构 HTML5 → HAST 解析与序列化内核。
 *
 * - 解析使用 WHATWG HTML5 规范级 `parse5.parseFragment`（零 `DOMParser`、零 `window`/`document`、
 *   零 `vfile` `node:*` 依赖），确保 Node 22 SSR、Edge Workers 与浏览器输出逐字节一致；
 * - 序列化使用 `hast-util-to-html`（`allowDangerousHtml: false`），杜绝手写拼接与 mXSS 重组逃逸；
 * - 内置最大嵌套深度与最大节点数限额（遵循不变量 #34），防止畸形超深 HTML 导致递归爆栈。
 */
import { toHtml } from "hast-util-to-html";
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";

import type { Element, ElementContent, Properties, Root, RootContent } from "hast";

const HTML_NS = "http://www.w3.org/1999/xhtml";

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
 * - `class` → `className` (string[])，与 `hast-util-sanitize` / `hast-util-to-html` 规范对齐；
 * - HTML5 布尔属性（如 `<details open>`）从空字符串 `""` 归一为布尔 `true`（否则 `hast-util-to-html` 按 `Boolean("") === false` 丢弃）；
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

    props[name] = attr.value;
  }

  return props;
}

interface ConvertState {
  nodeCount: number;
  truncated: boolean;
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

    // 严格剥离非 HTML 命名空间（SVG / MathML foreign content）以封堵命名空间混淆 mXSS
    if (child.namespaceURI !== HTML_NS) {
      continue;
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

/**
 * 将 HTML 片段解析为纯数据 HAST `Root`。
 * 任何异常均显式捕获并返回空文档树 + `error`，绝不向上抛未捕获异常或回退原始 HTML。
 */
export function parseHtmlFragmentToHast(html: unknown): ParseHtmlToHastResult {
  if (typeof html !== "string" || !html) {
    return {
      tree: { type: "root", children: [] },
      truncated: false,
      error: html == null || html === "" ? null : "Invalid non-string HTML input",
    };
  }

  try {
    const fragment = parseFragment(html);
    const state: ConvertState = { nodeCount: 0, truncated: false };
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

/**
 * 将干净 HAST `Root` 确定性序列化为标准 HTML5 字符串。
 */
export function serializeHastToHtml(tree: Root): string {
  return toHtml(tree, {
    allowDangerousHtml: false,
    allowDangerousCharacters: false,
    closeSelfClosing: false,
    quoteSmart: false,
  });
}
