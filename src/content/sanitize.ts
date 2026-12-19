/**
 * 版本化同构 HAST UGC 安全清洗流水线（阶段 A 核心策略）。
 *
 * 设计铁律（对齐 PLAN-v0.4.0 B3 / B4 / H6）：
 * 1. 不提供任何 `sanitize: false` 后门；
 * 2. 先经 `hast-util-sanitize` 执行标准元素/属性白名单剥离，再做深度遍历强制后置策略；
 * 3. 剥离任意 `id` / `name`（防 DOM clobbering）、剥离 `srcdoc`/`srcset`/`formaction`/`xlink:href`、
 *    剥离一切用户伪造的 `.katex*` / `.hljs*` 生成树结构；
 * 4. URL 按元素+属性 Sink 分级走 `normalizeSafeUrlForSink(..., { surface: "static" })`；
 * 5. 内联 `style` 走 `sanitizeInlineStyleAttribute`（单属性文法 + 数值上限，禁 `position`/`url`/`var`）。
 */
import { sanitize, type Schema as SanitizeSchema } from "hast-util-sanitize";

import { parseHtmlFragmentToHast, serializeHastToHtml } from "./hastParser";
import { normalizeSafeUrlForSink } from "./security/safeUrl";
import {
  normalizeSafeColwidthAttribute,
  normalizeSafeCssColor,
  normalizeSafeTextAlign,
  sanitizeInlineStyleAttribute,
} from "./security/stylePolicy";

import type { Element, Properties, Root, RootContent } from "hast";

export const YANIV_SANITIZE_POLICY_VERSION = "0.4.0-p1";

/**
 * 编辑器输出允许的已知语义 class 精确白名单与受控语言前缀。
 * 显式排除 `.katex*` 与 `.hljs*`（这两类仅允许在可信阶段 C 由渲染器隔离生成，UGC 输入一律剥离）。
 */
const ALLOWED_SEMANTIC_CLASSES = new Set([
  "callout-block",
  "callout-block__icon",
  "callout-block__body",
  "callout-block__content",
  "toggle-block",
  "toggle-block__summary",
  "toggle-block__body",
  "toggle-block__content",
  "column-layout",
  "column-block",
  "embed-block",
  "embed-block__bookmark",
  "embed-block__body",
  "embed-block__title",
  "embed-block__description",
  "embed-block__image",
  "embed-block__iframe",
  "mention",
  "mention-pill",
  "mention-chip",
  "math-node",
  "math-inline",
  "math-block",
  "tableWrapper",
  "task-list",
  "task-item",
  "video-wrapper",
  "resizable-image-wrapper",
]);

const ALLOWED_LANGUAGE_CLASS_RE = /^language-[a-z0-9_+-]{1,32}$/i;

/**
 * 传给 `hast-util-sanitize` 的严格基础 Schema。
 * 注意：`clobberPrefix: ""` 并非保留 id，我们在 schema 中直接不放行 `id` 与 `name`。
 */
const YANIV_BASE_SANITIZE_SCHEMA: SanitizeSchema = {
  strip: [
    "script",
    "style",
    "textarea",
    "title",
    "noscript",
    "template",
    "iframe",
    "object",
    "embed",
    "form",
  ],
  clobber: [],
  ancestors: {
    tbody: ["table"],
    thead: ["table"],
    tfoot: ["table"],
    tr: ["table", "thead", "tbody", "tfoot"],
    td: ["tr"],
    th: ["tr"],
    col: ["colgroup", "table"],
    colgroup: ["table"],
    li: ["ul", "ol"],
    summary: ["details"],
  },
  tagNames: [
    "p",
    "br",
    "hr",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "blockquote",
    "pre",
    "code",
    "ul",
    "ol",
    "li",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "del",
    "strike",
    "sub",
    "sup",
    "mark",
    "span",
    "div",
    "a",
    "img",
    "video",
    "table",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "th",
    "td",
    "colgroup",
    "col",
    "details",
    "summary",
    "label",
    "input",
  ],
  attributes: {
    "*": ["className", "style", "dataType", "dataAlign", "dir"],
    a: ["href", "title", "target", "rel"],
    img: ["src", "alt", "title", "width", "height", "loading"],
    video: ["src", "poster", "width", "height", "controls", "preload"],
    th: [
      "colSpan",
      "rowSpan",
      "colspan",
      "rowspan",
      "colwidth",
      "dataColwidth",
      "dataBackgroundColor",
      "dataTextAlign",
    ],
    td: [
      "colSpan",
      "rowSpan",
      "colspan",
      "rowspan",
      "colwidth",
      "dataColwidth",
      "dataBackgroundColor",
      "dataTextAlign",
    ],
    col: ["span", "width"],
    ol: ["start"],
    li: ["dataChecked"],
    details: ["open"],
    input: ["type", "checked", "disabled"],
    div: [
      "dataLatex",
      "dataBlock",
      "dataIcon",
      "dataEmoji",
      "dataColor",
      "dataOpen",
      "dataSummary",
      "dataColumns",
      "url",
      "title",
      "description",
      "image",
      "provider",
      "dataUrl",
      "dataTitle",
      "dataDescription",
      "dataImage",
      "dataProvider",
    ],
    span: [
      "dataLatex",
      "dataBlock",
      "dataId",
      "dataLabel",
      "dataMentionType",
      "dataHref",
      "href",
      "dataColor",
    ],
    mark: ["dataColor"],
    code: ["className"],
  },
  // 协议层面不做宽松放行，全部 URL 在后置 Sink 遍历中由 normalizeSafeUrlForSink 精确把关
};

/**
 * `parseHtmlFragmentToHast` 产出的属性键是小写 HTML 名（除 `className` 外），
 * 而 `hast-util-sanitize` 内部按 HAST camelCase property 名比对（如 `data-type` → `dataType`）。
 * 因此在送入 `hast-util-sanitize` 前将已知安全 `data-*` / `colspan` / `rowspan` 归一为 HAST 标准键。
 */
const HTML_TO_HAST_PROP_MAP: Record<string, string> = {
  "data-type": "dataType",
  "data-align": "dataAlign",
  "data-checked": "dataChecked",
  "data-latex": "dataLatex",
  "data-block": "dataBlock",
  "data-icon": "dataIcon",
  "data-emoji": "dataEmoji",
  "data-color": "dataColor",
  "data-open": "dataOpen",
  "data-summary": "dataSummary",
  "data-columns": "dataColumns",
  "data-id": "dataId",
  "data-label": "dataLabel",
  "data-mention-type": "dataMentionType",
  "data-href": "dataHref",
  "data-colwidth": "dataColwidth",
  "data-background-color": "dataBackgroundColor",
  "data-text-align": "dataTextAlign",
  "data-url": "dataUrl",
  "data-title": "dataTitle",
  "data-description": "dataDescription",
  "data-image": "dataImage",
  "data-provider": "dataProvider",
  colspan: "colSpan",
  rowspan: "rowSpan",
};

function normalizeHastPropKeys(node: Root | Element): void {
  if (node.type === "element" && node.properties) {
    const nextProps: Properties = {};
    for (const [rawKey, val] of Object.entries(node.properties)) {
      const mappedKey = Object.hasOwn(HTML_TO_HAST_PROP_MAP, rawKey)
        ? HTML_TO_HAST_PROP_MAP[rawKey]
        : rawKey;
      nextProps[mappedKey] = val;
    }
    node.properties = nextProps;
  }

  for (const child of node.children) {
    if (child.type === "element") {
      normalizeHastPropKeys(child);
    }
  }
}

function filterAllowedClasses(tagName: string, rawClasses: unknown): string[] {
  const list = Array.isArray(rawClasses)
    ? rawClasses.map(String)
    : typeof rawClasses === "string"
      ? rawClasses.split(/\s+/)
      : [];

  return list.filter((cls) => {
    if (!cls) return false;
    // 严禁任何用户伪造的 KaTeX 或 highlight.js 类名穿透阶段 A
    if (cls === "katex" || cls.startsWith("katex-") || cls === "hljs" || cls.startsWith("hljs-")) {
      return false;
    }
    if (ALLOWED_SEMANTIC_CLASSES.has(cls)) return true;
    if ((tagName === "code" || tagName === "pre") && ALLOWED_LANGUAGE_CLASS_RE.test(cls)) {
      return true;
    }
    return false;
  });
}

function isForgedGeneratedSubtree(el: Element): boolean {
  const rawClasses = el.properties?.className;
  const classes = Array.isArray(rawClasses) ? rawClasses.map(String) : [];
  // 用户直接手写伪造 `.katex-html` / `.katex-mathml` 子树时整棵剔除，防止视觉欺骗
  return classes.some((cls) => cls === "katex-html" || cls === "katex-mathml");
}

function clampPositiveIntAttr(raw: unknown, max: number): number | undefined {
  if (typeof raw !== "string" && typeof raw !== "number") return undefined;
  if (raw === "") return undefined;
  const n = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(n) || n < 1) return undefined;
  return Math.min(n, max);
}

function postProcessSanitizedChildren(nodes: RootContent[]): RootContent[] {
  const result: RootContent[] = [];

  for (const node of nodes) {
    if (node.type === "text") {
      result.push(node);
      continue;
    }
    if (node.type !== "element") {
      continue;
    }

    if (isForgedGeneratedSubtree(node)) {
      continue;
    }

    const tag = node.tagName.toLowerCase();
    const props: Properties = { ...(node.properties ?? {}) };

    // `<input>` 仅允许只读复选框（供 taskList 静态展示使用），其他 input 类型整节点剥离
    if (tag === "input") {
      const inputType = String(props.type ?? "").toLowerCase();
      if (inputType !== "checkbox") {
        continue;
      }
      const checked = Boolean(
        props.checked !== undefined && props.checked !== false && props.checked !== "false",
      );
      result.push({
        type: "element",
        tagName: "input",
        properties: {
          type: "checkbox",
          disabled: true,
          ...(checked ? { checked: true } : {}),
        },
        children: [],
      });
      continue;
    }

    // 1. 剥离一切 id / name 与潜在危险多媒体属性
    delete props.id;
    delete props.name;
    delete props.srcdoc;
    delete props.srcDoc;
    delete props.srcset;
    delete props.srcSet;
    delete props.formaction;
    delete props.formAction;

    // 2. 过滤语义 class 白名单
    const safeClasses = filterAllowedClasses(tag, props.className);
    if (safeClasses.length > 0) {
      props.className = safeClasses;
    } else {
      delete props.className;
    }

    // 3. 清洗内联 style（单属性文法 + 数值上限）
    if (props.style !== undefined) {
      const safeStyle = sanitizeInlineStyleAttribute(props.style);
      if (safeStyle) {
        props.style = safeStyle;
      } else {
        delete props.style;
      }
    }

    // 4. 按元素 + 属性 Sink 执行静态面 URL 校验
    if (tag === "a") {
      if (props.href !== undefined) {
        const safeHref = normalizeSafeUrlForSink(String(props.href), "a:href", {
          surface: "static",
        });
        if (safeHref) {
          props.href = safeHref;
          // 外链强制加安全 rel；页内锚点 (#...) 不强开新窗口
          if (!safeHref.startsWith("#")) {
            props.target = "_blank";
            props.rel = ["noopener", "noreferrer", "nofollow"];
          } else {
            delete props.target;
            delete props.rel;
          }
        } else {
          delete props.href;
          delete props.target;
          delete props.rel;
        }
      } else {
        delete props.target;
        delete props.rel;
      }
    }

    if (tag === "img") {
      const safeSrc =
        props.src !== undefined
          ? normalizeSafeUrlForSink(String(props.src), "img:src", { surface: "static" })
          : null;
      if (!safeSrc) {
        // 无合法 src 的图片直接剔除，防止空 src 触发对当前页的意外 GET 请求
        continue;
      }
      props.src = safeSrc;
      const w = clampPositiveIntAttr(props.width, 4096);
      const h = clampPositiveIntAttr(props.height, 4096);
      if (w) props.width = w;
      else delete props.width;
      if (h) props.height = h;
      else delete props.height;
      props.loading = "lazy";
    }

    if (tag === "video") {
      const safeSrc =
        props.src !== undefined
          ? normalizeSafeUrlForSink(String(props.src), "video:src", { surface: "static" })
          : null;
      if (!safeSrc) {
        continue;
      }
      props.src = safeSrc;
      if (props.poster !== undefined) {
        const safePoster = normalizeSafeUrlForSink(String(props.poster), "video:poster", {
          surface: "static",
        });
        if (safePoster) props.poster = safePoster;
        else delete props.poster;
      }
      const w = clampPositiveIntAttr(props.width, 4096);
      const h = clampPositiveIntAttr(props.height, 4096);
      if (w) props.width = w;
      else delete props.width;
      if (h) props.height = h;
      else delete props.height;
      props.controls = true;
      props.preload = "metadata";
    }

    if (tag === "td" || tag === "th") {
      const colSpan = clampPositiveIntAttr(props.colSpan, 100);
      const rowSpan = clampPositiveIntAttr(props.rowSpan, 1000);
      if (colSpan && colSpan > 1) props.colSpan = colSpan;
      else delete props.colSpan;
      if (rowSpan && rowSpan > 1) props.rowSpan = rowSpan;
      else delete props.rowSpan;

      if (props.colwidth !== undefined) {
        const safeColw = normalizeSafeColwidthAttribute(props.colwidth);
        if (safeColw) props.colwidth = safeColw;
        else delete props.colwidth;
      }
      if (props.dataColwidth !== undefined) {
        const safeDataColw = normalizeSafeColwidthAttribute(props.dataColwidth);
        if (safeDataColw) props.dataColwidth = safeDataColw;
        else delete props.dataColwidth;
      }
      if (props.dataBackgroundColor !== undefined) {
        const safeBg = normalizeSafeCssColor(props.dataBackgroundColor);
        if (safeBg) props.dataBackgroundColor = safeBg;
        else delete props.dataBackgroundColor;
      }
      if (props.dataTextAlign !== undefined) {
        const safeAlign = normalizeSafeTextAlign(props.dataTextAlign);
        if (safeAlign) props.dataTextAlign = safeAlign;
        else delete props.dataTextAlign;
      }
    }

    // Embed 静态存储属性中的 URL 清洗
    if (props.dataType === "embed") {
      const rawUrl = props.dataUrl ?? props.url;
      delete props.url;
      if (rawUrl !== undefined) {
        const safeEmbedUrl = normalizeSafeUrlForSink(String(rawUrl), "a:href", {
          surface: "static",
        });
        if (safeEmbedUrl) props.dataUrl = safeEmbedUrl;
        else delete props.dataUrl;
      }
      const rawImage = props.dataImage ?? props.image;
      delete props.image;
      if (rawImage !== undefined) {
        const safeEmbedImg = normalizeSafeUrlForSink(String(rawImage), "img:src", {
          surface: "static",
        });
        if (safeEmbedImg) props.dataImage = safeEmbedImg;
        else delete props.dataImage;
      }
    }

    // Mention 的可选跳转链接清洗（兼容旧版 span[href] 与新版 span[data-href]，统一输出 data-href）
    if (tag === "span") {
      const rawMentionHref = props.dataHref ?? props.href;
      delete props.href;
      if (rawMentionHref !== undefined) {
        const safeMentionHref = normalizeSafeUrlForSink(String(rawMentionHref), "a:href", {
          surface: "static",
        });
        if (safeMentionHref) props.dataHref = safeMentionHref;
        else delete props.dataHref;
      }
    } else if (props.dataHref !== undefined) {
      const safeDataHref = normalizeSafeUrlForSink(String(props.dataHref), "a:href", {
        surface: "static",
      });
      if (safeDataHref) props.dataHref = safeDataHref;
      else delete props.dataHref;
    }

    const cleanedChildren = postProcessSanitizedChildren(node.children) as Element["children"];

    result.push({
      type: "element",
      tagName: tag,
      properties: props,
      children: cleanedChildren,
    });
  }

  return result;
}

/**
 * 将任意 UGC / 编辑器持久化 HTML 解析并清洗为干净的 HAST `Root`。
 */
export function sanitizeHtmlToHast(html: unknown): Root {
  const parsed = parseHtmlFragmentToHast(html);
  if (parsed.error || parsed.tree.children.length === 0) {
    return { type: "root", children: [] };
  }

  normalizeHastPropKeys(parsed.tree);
  const baseSanitized = sanitize(parsed.tree, YANIV_BASE_SANITIZE_SCHEMA) as Root;

  return {
    type: "root",
    children: postProcessSanitizedChildren(baseSanitized.children),
  };
}

/**
 * 同构零 DOM 依赖的 HTML 安全清洗纯函数。
 * Node 22 SSR（无 `DOMParser`）与浏览器客户端输出逐字节一致。
 */
export function sanitizeYanivHtml(html: string): string {
  const cleanTree = sanitizeHtmlToHast(html);
  return serializeHastToHtml(cleanTree);
}
