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
  normalizeSafeMediaAlign,
  normalizeSafeTextAlign,
  normalizeSafeVerticalAlign,
  sanitizeInlineStyleAttribute,
} from "./security/stylePolicy";

import type { Element, Properties, Root, RootContent } from "hast";

export const YANIV_SANITIZE_POLICY_VERSION = "0.4.0-p3";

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
    h1: ["dataHeadingAnchor"],
    h2: ["dataHeadingAnchor"],
    h3: ["dataHeadingAnchor"],
    h4: ["dataHeadingAnchor"],
    h5: ["dataHeadingAnchor"],
    h6: ["dataHeadingAnchor"],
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
      "dataVerticalAlign",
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
      "dataVerticalAlign",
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
      "dataLabel",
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
      "dataAiUnwrap",
    ],
    mark: ["dataColor"],
    code: ["className"],
  },
  // 显式对齐底层协议初筛与后置 normalizeSafeUrlForSink（防止 hast-util-sanitize 默认协议表误删合法的 tel: 链接与光栅 data:image/png;base64，同时继续在后置 Sink 严格拦截 data:image/svg+xml 与 blob:）
  protocols: {
    href: ["http", "https", "mailto", "tel"],
    src: ["http", "https", "data"],
    poster: ["http", "https", "data"],
  },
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
  "data-toc-id": "dataTocId",
  "data-label": "dataLabel",
  "data-mention-type": "dataMentionType",
  "data-href": "dataHref",
  "data-colwidth": "dataColwidth",
  "data-background-color": "dataBackgroundColor",
  "data-text-align": "dataTextAlign",
  "data-vertical-align": "dataVerticalAlign",
  "data-url": "dataUrl",
  "data-title": "dataTitle",
  "data-description": "dataDescription",
  "data-image": "dataImage",
  "data-provider": "dataProvider",
  colspan: "colSpan",
  rowspan: "rowSpan",
};

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const SAFE_RAW_ANCHOR_RE = /^[a-zA-Z0-9_-]{1,80}$/;

function normalizeHastPropKeys(node: Root | Element, keepHeadingAnchors: boolean): void {
  if (node.type === "element" && node.properties) {
    const tag = node.tagName.toLowerCase();
    const nextProps: Properties = {};
    for (const [rawKey, val] of Object.entries(node.properties)) {
      const mappedKey = Object.hasOwn(HTML_TO_HAST_PROP_MAP, rawKey)
        ? HTML_TO_HAST_PROP_MAP[rawKey]
        : rawKey;
      nextProps[mappedKey] = val;
    }

    // 标题原始 data-toc-id / id / data-id 提取为受控内部锚点候选列表（原始 id 属性随后由 sanitizer 彻底剥离防 DOM clobbering）
    if (HEADING_TAGS.has(tag)) {
      if (keepHeadingAnchors) {
        const candidates: string[] = [];
        for (const rawCandidate of [nextProps.dataTocId, nextProps.id, nextProps.dataId]) {
          const trimmed = String(rawCandidate ?? "").trim();
          if (SAFE_RAW_ANCHOR_RE.test(trimmed) && !candidates.includes(trimmed)) {
            candidates.push(trimmed);
          }
        }
        if (candidates.length > 0) {
          nextProps.dataHeadingAnchor = candidates.join(",");
        } else {
          delete nextProps.dataHeadingAnchor;
        }
      } else {
        delete nextProps.dataHeadingAnchor;
      }
      delete nextProps.dataTocId;
      delete nextProps.dataId;
      delete nextProps.id;
    }

    // 识别编辑态临时 AI 高亮标记 span.ai-highlight 或用户伪造的纯 hljs 壳，便于后置遍历无损解包保留文本
    if (tag === "span") {
      const rawClassVal: unknown = nextProps.className;
      const rawCls: string[] = Array.isArray(rawClassVal)
        ? rawClassVal.map(String)
        : typeof rawClassVal === "string"
          ? rawClassVal.split(/\s+/)
          : [];
      const hasLegacyAiAttr =
        nextProps["data-original-text"] !== undefined ||
        nextProps["data-suggested-text"] !== undefined ||
        nextProps["data-is-streaming"] !== undefined;
      if (
        hasLegacyAiAttr ||
        (rawCls.length > 0 &&
          rawCls.every(
            (c: string) =>
              c === "ai-highlight" ||
              c === "hljs" ||
              c.startsWith("hljs-") ||
              c.startsWith("katex"),
          ))
      ) {
        nextProps.dataAiUnwrap = "true";
      }
    }

    node.properties = nextProps;
  }

  for (const child of node.children) {
    if (child.type === "element") {
      normalizeHastPropKeys(child, keepHeadingAnchors);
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
  // 用户直接手写伪造 `.katex` / `.katex-html` / `.katex-mathml` / `.katex-display` 子树时整棵剔除，防止视觉欺骗
  return classes.some(
    (cls) =>
      cls === "katex" || cls === "katex-display" || cls === "katex-html" || cls === "katex-mathml",
  );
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

    // 2. 过滤语义 class 白名单与 data-type 安全标识符格式
    const safeClasses = filterAllowedClasses(tag, props.className);
    if (safeClasses.length > 0) {
      props.className = safeClasses;
    } else {
      delete props.className;
    }

    if (props.dataType !== undefined) {
      const rawType = String(props.dataType).trim();
      if (/^[a-zA-Z0-9_-]{1,40}$/.test(rawType)) {
        props.dataType = rawType;
      } else {
        delete props.dataType;
      }
    }

    // 3. 清洗内联 style（单属性文法 + 数值上限）及全局属性 dir / dataAlign / dataColor
    if (props.style !== undefined) {
      const safeStyle = sanitizeInlineStyleAttribute(props.style);
      if (safeStyle) {
        props.style = safeStyle;
      } else {
        delete props.style;
      }
    }

    if (props.dir !== undefined) {
      const lowerDir = String(props.dir).trim().toLowerCase();
      if (lowerDir === "ltr" || lowerDir === "rtl" || lowerDir === "auto") {
        props.dir = lowerDir;
      } else {
        delete props.dir;
      }
    }

    if (props.dataAlign !== undefined) {
      const safeMediaAlign = normalizeSafeMediaAlign(props.dataAlign);
      if (safeMediaAlign) {
        props.dataAlign = safeMediaAlign;
      } else {
        delete props.dataAlign;
      }
    }

    if (props.dataColor !== undefined) {
      const isCallout =
        tag === "div" &&
        (props.dataType === "callout" ||
          (Array.isArray(props.className) && props.className.includes("callout-block")));
      if (isCallout) {
        const CALLOUT_COLORS = new Set([
          "default",
          "gray",
          "brown",
          "orange",
          "yellow",
          "green",
          "blue",
          "purple",
          "pink",
          "red",
        ]);
        const lowerColor = String(props.dataColor).trim().toLowerCase();
        props.dataColor = CALLOUT_COLORS.has(lowerColor) ? lowerColor : "default";
      } else {
        const safeCssColor = normalizeSafeCssColor(props.dataColor);
        if (safeCssColor) {
          props.dataColor = safeCssColor;
        } else {
          delete props.dataColor;
        }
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
      if (props.dataVerticalAlign !== undefined) {
        const safeVAlign = normalizeSafeVerticalAlign(props.dataVerticalAlign);
        if (safeVAlign) props.dataVerticalAlign = safeVAlign;
        else delete props.dataVerticalAlign;
      }
    }

    if (tag === "col") {
      const colSpan = clampPositiveIntAttr(props.span, 100);
      if (colSpan && colSpan > 1) props.span = colSpan;
      else delete props.span;
      const colWidth = clampPositiveIntAttr(props.width, 4096);
      if (colWidth) props.width = colWidth;
      else delete props.width;
    }

    if (tag === "ol" && props.start !== undefined) {
      const rawStart = String(props.start).trim();
      const parsedStart = /^-?\d+$/.test(rawStart) ? Number.parseInt(rawStart, 10) : NaN;
      if (Number.isInteger(parsedStart) && parsedStart >= -100000 && parsedStart <= 100000) {
        props.start = parsedStart;
      } else {
        delete props.start;
      }
    }

    // Embed 静态存储属性中的 URL 清洗；非 Embed 容器无条件剥离 url / data-url / image / data-image / provider / description
    const isEmbedDiv =
      tag === "div" && (props.dataType === "embed" || safeClasses.includes("embed-block"));
    if (isEmbedDiv) {
      props.dataType = "embed";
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
    } else {
      delete props.url;
      delete props.image;
      delete props.dataUrl;
      delete props.dataImage;
      delete props.provider;
      delete props.description;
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

    const shouldUnwrapSpan = tag === "span" && props.dataAiUnwrap === "true";
    delete props.dataAiUnwrap;

    // 对编辑态遗留的 `span.ai-highlight` 或被剥离伪造 hljs 类名后的纯空壳 `<span>`，无损解包保留内部文本与子标记
    if (shouldUnwrapSpan && Object.keys(props).length === 0) {
      result.push(...cleanedChildren);
      continue;
    }

    result.push({
      type: "element",
      tagName: tag,
      properties: props,
      children: cleanedChildren,
    });
  }

  return result;
}

export interface SanitizeHtmlToHastOptions {
  /** 是否保留受控标题锚点提示供阶段 B 映射安全前缀 id（默认 false） */
  keepHeadingAnchors?: boolean;
}

/**
 * 将任意 UGC / 编辑器持久化 HTML 解析并清洗为干净的 HAST `Root`。
 */
export function sanitizeHtmlToHast(html: unknown, options?: SanitizeHtmlToHastOptions): Root {
  const parsed = parseHtmlFragmentToHast(html);
  if (parsed.error || parsed.tree.children.length === 0) {
    return { type: "root", children: [] };
  }

  normalizeHastPropKeys(parsed.tree, Boolean(options?.keepHeadingAnchors));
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
