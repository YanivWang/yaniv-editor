import { getSchema, type Extensions, type JSONContent } from "@tiptap/core";
import { DOMParser, Mark, type Node as ProseMirrorNode, type Schema } from "@tiptap/pm/model";
import { EditorState, Selection, type Plugin, type Transaction } from "@tiptap/pm/state";

import { BYPASS_GUARD_META } from "@/capabilities/transactionGuard";
import { sanitizeLinkHrefMarks } from "@/utils/linkHrefPolicy";
import { sanitizeMediaSrcAttrs } from "@/utils/mediaSrcPolicy";
import { sanitizeNodeStyleAndEmbedAttrs, sanitizeStyleMarks } from "@/utils/styleValuePolicy";

import { EXTERNAL_CONTENT_META, type ExternalContentMetaPayload } from "./externalContentMeta";

import type { ContentFormat, ContentSyncDiagnostic } from "./types";
import type { Editor } from "@tiptap/vue-3";

export interface SetContentOptions {
  addToHistory?: boolean;
  source?: "external" | "phase" | "session-rebuild";
  /**
   * 是否连同撤销历史一起清空，默认 `true`（不变量 #47）。
   */
  resetHistory?: boolean;
  /** 外部受控同步元数据（携带单调递增 `revision` 与 `generation`，用于回声抑制与追踪） */
  externalMeta?: ExternalContentMetaPayload;
}

const EMPTY_DOC_HTML = "<p></p>";

const HISTORY_PLUGIN_KEY_PREFIX = "history$";

function findHistoryPlugin(state: EditorState): Plugin | null {
  return (
    state.plugins.find((plugin) => {
      const key = (plugin.spec.key as { key?: string } | undefined)?.key;
      return typeof key === "string" && key.startsWith(HISTORY_PLUGIN_KEY_PREFIX);
    }) ?? null
  );
}

function attachHistoryReset(state: EditorState, tr: Transaction): void {
  const plugin = findHistoryPlugin(state);
  const key = plugin?.spec.key;
  if (!plugin || !key) return;
  const fresh = EditorState.create({ schema: state.schema, plugins: [plugin] });
  tr.setMeta(key, { historyState: plugin.getState(fresh) });
}

/**
 * 用惰性文档（inert document）解析 HTML 字符串，防止 `innerHTML` 在活动文档中触发存储型 XSS；
 * 同时静默无损解包历史遗留的临时 `span.ai-highlight` 节点与建议元数据属性（闭环 B3 历史落库数据净化）。
 */
function htmlToElement(html: string): HTMLElement {
  const body = new window.DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body;
  const legacyHighlights = body.querySelectorAll(
    "span.ai-highlight, span[data-original-text], span[data-suggested-text], span[data-is-streaming]",
  );
  legacyHighlights.forEach((span) => {
    span.classList.remove("ai-highlight");
    span.removeAttribute("data-original-text");
    span.removeAttribute("data-suggested-text");
    span.removeAttribute("data-is-streaming");
    if (span.classList.length === 0) {
      span.removeAttribute("class");
    }
    if (span.attributes.length === 0 && span.parentNode) {
      const parent = span.parentNode;
      while (span.firstChild) {
        parent.insertBefore(span.firstChild, span);
      }
      parent.removeChild(span);
    }
  });
  return body;
}

export function emptyDocNode(schema: Schema): ProseMirrorNode {
  return schema.nodes.doc.create(null, [schema.nodes.paragraph.create()]);
}

function stripUnknownMarks(
  marks: JSONContent["marks"] | undefined,
  validMarks: Set<string>,
): JSONContent["marks"] | undefined {
  if (!marks?.length) return marks;
  const next = marks.filter((mark) => {
    const name = typeof mark === "string" ? mark : mark.type;
    return validMarks.has(name);
  });
  return next.length ? next : undefined;
}

function isInlineish(node: JSONContent, schema: Schema): boolean {
  if (node.type === "text") return true;
  if (!node.type) return true;
  const nodeType = schema.nodes[node.type];
  return !!nodeType?.isInline;
}

function coalesceInlines(nodes: JSONContent[], schema: Schema): JSONContent[] {
  const result: JSONContent[] = [];
  let inlineBuf: JSONContent[] = [];

  const flush = () => {
    if (!inlineBuf.length) return;
    result.push({ type: "paragraph", content: inlineBuf });
    inlineBuf = [];
  };

  for (const node of nodes) {
    if (isInlineish(node, schema)) {
      inlineBuf.push(node);
    } else {
      flush();
      result.push(node);
    }
  }
  flush();
  return result;
}

function adaptNode(
  node: JSONContent,
  schema: Schema,
  validNodes: Set<string>,
  validMarks: Set<string>,
): JSONContent[] {
  const adaptedChildren = (node.content ?? []).flatMap((child) =>
    adaptNode(child, schema, validNodes, validMarks),
  );

  const type = node.type;
  if (!type || !validNodes.has(type)) {
    return coalesceInlines(adaptedChildren, schema);
  }

  const adapted: JSONContent = { type };
  if (node.attrs !== undefined) {
    adapted.attrs = sanitizeNodeStyleAndEmbedAttrs(type, sanitizeMediaSrcAttrs(type, node.attrs));
  }
  if (node.text !== undefined) adapted.text = node.text;

  const marks = sanitizeStyleMarks(
    sanitizeLinkHrefMarks(stripUnknownMarks(node.marks, validMarks)),
  );
  if (marks) adapted.marks = marks;

  if (type !== "text") {
    const nodeType = schema.nodes[type];
    if (nodeType?.inlineContent) {
      const hasBlockChild = adaptedChildren.some((child) => !isInlineish(child, schema));
      if (hasBlockChild) {
        if (type === "paragraph") {
          const parentAlign =
            adapted.attrs?.textAlign === "left" ||
            adapted.attrs?.textAlign === "center" ||
            adapted.attrs?.textAlign === "right"
              ? adapted.attrs.textAlign
              : null;
          const split: JSONContent[] = [];
          let inlineBuf: JSONContent[] = [];
          const flushParagraph = () => {
            if (!inlineBuf.length) return;
            const p: JSONContent = { type: "paragraph", content: inlineBuf };
            if (adapted.attrs !== undefined) p.attrs = { ...adapted.attrs };
            split.push(p);
            inlineBuf = [];
          };
          for (const child of adaptedChildren) {
            if (isInlineish(child, schema)) {
              inlineBuf.push(child);
            } else {
              flushParagraph();
              if (child.type === "image" && parentAlign && !child.attrs?.align) {
                split.push({
                  ...child,
                  attrs: { ...(child.attrs ?? {}), align: parentAlign },
                });
              } else {
                split.push(child);
              }
            }
          }
          flushParagraph();
          return split;
        }

        const inlineChildren = adaptedChildren.filter((child) => isInlineish(child, schema));
        const hoistedBlocks = adaptedChildren.filter((child) => !isInlineish(child, schema));
        if (inlineChildren.length) adapted.content = inlineChildren;
        return [adapted, ...hoistedBlocks];
      }
      if (adaptedChildren.length) adapted.content = adaptedChildren;
    } else {
      const children = coalesceInlines(adaptedChildren, schema);
      if (children.length) adapted.content = children;
    }
  }

  return [adapted];
}

export function adaptJsonToSchema(content: JSONContent, schema: Schema): JSONContent {
  const validNodes = new Set(Object.keys(schema.nodes));
  const validMarks = new Set(Object.keys(schema.marks));
  const cloned = JSON.parse(JSON.stringify(content)) as JSONContent;

  if (cloned.type === "doc") {
    const children = coalesceInlines(
      (cloned.content ?? []).flatMap((child) => adaptNode(child, schema, validNodes, validMarks)),
      schema,
    );
    return {
      type: "doc",
      content: children.length ? children : [{ type: "paragraph" }],
    };
  }

  const lifted = coalesceInlines(adaptNode(cloned, schema, validNodes, validMarks), schema);
  return {
    type: "doc",
    content: lifted.length ? lifted : [{ type: "paragraph" }],
  };
}

export function parseContentToDoc(content: JSONContent | string, schema: Schema): ProseMirrorNode {
  try {
    if (typeof content === "string") {
      return DOMParser.fromSchema(schema).parse(htmlToElement(content || EMPTY_DOC_HTML));
    }
    return schema.nodeFromJSON(adaptJsonToSchema(content, schema));
  } catch {
    console.warn("[ContentAdapter] Failed to parse content, using empty doc");
    return emptyDocNode(schema);
  }
}

/**
 * 严格按实例固定的 `contentFormat` 解析受控输入（闭环 B5）：
 * - 明确支持 `content === ""` 清空为空段落文档；
 * - 禁止每帧靠 `typeof` 猜格式：当格式不匹配或 JSON 结构非法时返回 `{ ok: false, diagnostic }`，
 *   绝不静默存空覆盖用户已有文档。
 */
export function parseStrictControlledContent(
  content: unknown,
  format: ContentFormat,
  schema: Schema,
  options?: { preserveWhitespace?: boolean },
): { ok: true; doc: ProseMirrorNode } | { ok: false; diagnostic: ContentSyncDiagnostic } {
  if (format === "html") {
    if (typeof content !== "string") {
      return {
        ok: false,
        diagnostic: {
          reason: "invalid-content",
          expectedFormat: "html",
          message: `Expected HTML string for contentFormat="html", received ${typeof content}`,
        },
      };
    }
    if (content === "") {
      return { ok: true, doc: emptyDocNode(schema) };
    }
    try {
      const parsed = DOMParser.fromSchema(schema).parse(
        htmlToElement(content),
        options?.preserveWhitespace ? { preserveWhitespace: true } : undefined,
      );
      return { ok: true, doc: parsed };
    } catch (err) {
      return {
        ok: false,
        diagnostic: {
          reason: "parse-error",
          expectedFormat: "html",
          message: err instanceof Error ? err.message : "Failed to parse HTML content",
        },
      };
    }
  }

  // format === "json"
  if (content === "") {
    return { ok: true, doc: emptyDocNode(schema) };
  }
  if (!content || typeof content !== "object" || Array.isArray(content)) {
    return {
      ok: false,
      diagnostic: {
        reason: "invalid-content",
        expectedFormat: "json",
        message: `Expected ProseMirror JSONContent object (or "" to clear) for contentFormat="json", received ${
          content === null ? "null" : Array.isArray(content) ? "array" : typeof content
        }`,
      },
    };
  }

  const candidate = content as JSONContent;
  if (typeof candidate.type !== "string" || !candidate.type.trim()) {
    return {
      ok: false,
      diagnostic: {
        reason: "invalid-content",
        expectedFormat: "json",
        message: 'Invalid JSONContent: missing string property "type"',
      },
    };
  }

  if (candidate.type !== "doc" && !schema.nodes[candidate.type]) {
    return {
      ok: false,
      diagnostic: {
        reason: "invalid-content",
        expectedFormat: "json",
        message: `Unknown root node type "${candidate.type}" for current editor schema`,
      },
    };
  }

  try {
    const adapted = adaptJsonToSchema(candidate, schema);
    const doc = schema.nodeFromJSON(adapted);
    return { ok: true, doc };
  } catch (err) {
    return {
      ok: false,
      diagnostic: {
        reason: "parse-error",
        expectedFormat: "json",
        message:
          err instanceof Error ? err.message : "Failed to construct ProseMirror node from JSON",
      },
    };
  }
}

function areAttrValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a !== null && b !== null && typeof a === "object" && typeof b === "object") {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}

function areNodesSemanticallyEqual(curr: ProseMirrorNode, target: ProseMirrorNode): boolean {
  if (curr === target) return true;
  if (curr.type !== target.type) return false;
  if (!Mark.sameSet(curr.marks, target.marks)) return false;

  if (curr.isText || target.isText) {
    return curr.text === target.text;
  }

  const currAttrs = curr.attrs ?? {};
  const targetAttrs = target.attrs ?? {};
  const keys = new Set([...Object.keys(currAttrs), ...Object.keys(targetAttrs)]);
  for (const key of keys) {
    const cv = currAttrs[key];
    const tv = targetAttrs[key];
    if (areAttrValuesEqual(cv, tv)) continue;
    // `UniqueID` 与 `TableOfContents` 扩展会在 `heading` 节点 `id == null` 时通过 `appendTransaction` 自动派生 `id` 与 `data-toc-id`；
    // 当宿主受控源未显式携带这些派生锚点属性（为 null/undefined）而当前节点持有自动派生的字符串值时，视为语义等价。
    if (
      curr.type.name === "heading" &&
      (key === "id" || key === "data-toc-id") &&
      (tv === null || tv === undefined) &&
      typeof cv === "string"
    ) {
      continue;
    }
    return false;
  }

  if (curr.childCount !== target.childCount) return false;
  for (let i = 0; i < curr.childCount; i += 1) {
    if (!areNodesSemanticallyEqual(curr.child(i), target.child(i))) {
      return false;
    }
  }
  return true;
}

/**
 * 判断当前编辑器文档与受控目标文档是否语义等价（闭环 B5 & UniqueID 派生锚点对齐）。
 * 快路径直接走 ProseMirror 原生 `doc.eq`，慢路径仅豁免 `UniqueID` 为无 `id` 的 `heading` 自动生成的锚点属性。
 */
export function areDocsSemanticallyEqual(
  currentDoc: ProseMirrorNode,
  targetDoc: ProseMirrorNode,
): boolean {
  if (currentDoc.eq(targetDoc)) return true;
  return areNodesSemanticallyEqual(currentDoc, targetDoc);
}

export function prepareEditorContent(
  content: JSONContent | string,
  extensions: Extensions,
): JSONContent | string {
  if (typeof content === "string") return content || EMPTY_DOC_HTML;
  return adaptJsonToSchema(content, getSchema(extensions));
}

export function setParsedDoc(
  editor: Editor,
  doc: ProseMirrorNode,
  options: SetContentOptions = {},
): void {
  const view = editor.view;
  const prevHead = view.state.selection.head;

  const tr = view.state.tr
    .setMeta(BYPASS_GUARD_META, true)
    .setMeta("addToHistory", options.addToHistory ?? false)
    .setMeta("yaniv:source", options.source ?? "external")
    .replaceWith(0, view.state.doc.content.size, doc.content);

  if (options.externalMeta) {
    tr.setMeta(EXTERNAL_CONTENT_META, options.externalMeta);
  }

  // 将选区安全归位至新文档合法边界，防止长文档替换为短文档/空文档后选区越界
  const clampedPos = Math.max(0, Math.min(prevHead, tr.doc.content.size));
  tr.setSelection(Selection.near(tr.doc.resolve(clampedPos)));

  if (options.resetHistory ?? true) {
    attachHistoryReset(view.state, tr);
  }

  view.dispatch(tr);

  // 若 `UniqueID` 等扩展的 `appendTransaction` 在 `rootTr` 重置历史后追加了派生属性修复事务，
  // 立即补派一条零文档变更、不触发 `update` 的纯 meta 事务清空残余 Undo 栈（严守不变量 #47）
  if ((options.resetHistory ?? true) && view.state.doc !== tr.doc) {
    const cleanupTr = view.state.tr
      .setMeta(BYPASS_GUARD_META, true)
      .setMeta("addToHistory", false)
      .setMeta("yaniv:source", options.source ?? "external");
    if (options.externalMeta) {
      cleanupTr.setMeta(EXTERNAL_CONTENT_META, options.externalMeta);
    }
    attachHistoryReset(view.state, cleanupTr);
    view.dispatch(cleanupTr);
  }
}

export const ContentAdapter = {
  adaptJsonToSchema,
  areDocsSemanticallyEqual,
  parseContentToDoc,
  parseStrictControlledContent,
  prepareEditorContent,
  setParsedDoc,

  setContent(editor: Editor, content: JSONContent | string, options: SetContentOptions = {}): void {
    const view = editor.view;
    const doc = parseContentToDoc(content, view.state.schema);
    setParsedDoc(editor, doc, options);
  },

  setHtml(editor: Editor, html: string, options?: SetContentOptions): void {
    ContentAdapter.setContent(editor, html || EMPTY_DOC_HTML, options);
  },
};
