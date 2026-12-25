/**
 * 同构 HAST 阶段 B：全内置节点静态结构补齐流水线。
 *
 * 输入：经阶段 A (`sanitizeHtmlToHast`) 严格清洗后的干净 HAST `Root`。
 * 职责（对齐 PLAN-v0.4.0 模块 2 第 2 条 / 闭环 H5）：
 * 1. 标题锚点按实例安全前缀生成唯一 `id`，并同步重写同文档内 `#anchor` 页内链接（防 DOM clobbering）；
 * 2. Callout 自动补齐独立 `.callout-block__icon` 与纵向 `.callout-block__body`（修复多段落 flex 横排挤压）；
 * 3. Toggle 转换为原生无 JS 可折叠的 `<details class="toggle-block"><summary class="toggle-block__summary">`；
 * 4. Embed 默认渲染安全书签卡片，仅显式开启且命中受控白名单时渲染受限 `sandbox` `<iframe>`；
 * 5. 新旧 `span/div[data-type="math"]` 统一规范化并填充安全可读源码回退（供阶段 C KaTeX 按 `data-latex` 隔离替换）；
 * 6. 表格补齐 `.tableWrapper` 与 `<colgroup>`、任务列表强制只读 `disabled` checkbox、Mention 安全胶囊/链接、未知节点可读降级。
 */
import { normalizeSafeUrlForSink } from "./security/safeUrl";
import {
  normalizeSafeColwidthAttribute,
  normalizeSafeCssColor,
  normalizeSafeMediaAlign,
  normalizeSafeTextAlign,
  normalizeSafeVerticalAlign,
  sanitizeInlineStyleAttribute,
} from "./security/stylePolicy";

import type { Element, ElementContent, Properties, Root, RootContent, Text } from "hast";

export type CalloutColorKey =
  "default" | "gray" | "brown" | "orange" | "yellow" | "green" | "blue" | "purple" | "pink" | "red";

const CALLOUT_DEFAULT_ICONS: Record<CalloutColorKey, string> = {
  default: "💡",
  gray: "💬",
  brown: "📦",
  orange: "⚠️",
  yellow: "⭐",
  green: "✅",
  blue: "ℹ️",
  purple: "🔮",
  pink: "🌸",
  red: "🚨",
};

const KNOWN_DATA_TYPES = new Set([
  "taskList",
  "taskItem",
  "callout",
  "toggle",
  "column-layout",
  "column",
  "embed",
  "mention",
  "math",
  "resizable-image-wrapper",
]);

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const SAFE_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,23}$/;
const YOUTUBE_URL_RE =
  /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{6,20})(?:[?&#/]|$)/i;
const VIMEO_URL_RE =
  /^https?:\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d{4,20})(?:[?&#/]|$)/i;

export interface StaticTransformOptions {
  /**
   * 标题锚点 ID 安全前缀（默认 `"ye-h-"`；设为空字符串或 `false` 则不生成标题 `id`）。
   * 前缀强制校验以 ASCII 字母开头，杜绝与 `window`/`document` 全局属性发生 DOM clobbering。
   */
  headingIdPrefix?: string | false;
  /**
   * 是否允许受控白名单源的 Embed 节点渲染受限 `sandbox` `<iframe>`（默认 `false`，一律渲染安全书签卡）。
   */
  allowEmbedIframe?: boolean;
  /**
   * 额外允许渲染不透明源沙箱 `<iframe>`（无 `allow-same-origin`）的 HTTPS 主机名精确白名单。
   */
  allowedIframeHosts?: ReadonlyArray<string>;
}

function getClasses(el: Element): string[] {
  const raw: unknown = el.properties?.className;
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (typeof raw === "string") return raw.split(/\s+/).filter(Boolean);
  return [];
}

function addClass(props: Properties, ...names: string[]): void {
  const raw: unknown = props.className;
  const existing = Array.isArray(raw)
    ? raw.map(String)
    : typeof raw === "string"
      ? raw.split(/\s+/)
      : [];
  const merged = [...existing];
  for (const name of names) {
    if (name && !merged.includes(name)) {
      merged.push(name);
    }
  }
  if (merged.length > 0) {
    props.className = merged;
  }
}

export function extractHastText(node: Root | RootContent | ElementContent): string {
  if (node.type === "text") return node.value;
  if ("children" in node && Array.isArray(node.children)) {
    return node.children.map((c) => extractHastText(c)).join("");
  }
  return "";
}

function slugifyHeadingText(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[\u0000-\u001f\u007f]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}_-]+/gu, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || "section";
}

function resolveHeadingPrefix(raw: string | false | undefined): string | null {
  if (raw === false || raw === "") return null;
  if (typeof raw === "string" && SAFE_PREFIX_RE.test(raw)) {
    return raw.endsWith("-") || raw.endsWith("_") ? raw : `${raw}-`;
  }
  return "ye-h-";
}

function sanitizeCalloutColor(raw: unknown): CalloutColorKey {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return Object.hasOwn(CALLOUT_DEFAULT_ICONS, s) ? (s as CalloutColorKey) : "default";
}

function sanitizeCalloutIcon(raw: unknown, color: CalloutColorKey): string {
  if (typeof raw === "string") {
    const cleaned = raw.replace(/[\u0000-\u001f\u007f]+/g, "").trim();
    if (cleaned.length > 0) {
      return [...cleaned].slice(0, 6).join("");
    }
  }
  return CALLOUT_DEFAULT_ICONS[color];
}

interface TrustedIframeTarget {
  src: string;
  sandbox: string[];
}

function resolveTrustedIframeTarget(
  safeUrl: string,
  allowedHosts: Set<string>,
): TrustedIframeTarget | null {
  const yt = YOUTUBE_URL_RE.exec(safeUrl);
  if (yt) {
    return {
      src: `https://www.youtube.com/embed/${yt[1]}`,
      sandbox: [
        "allow-scripts",
        "allow-presentation",
        "allow-popups-to-escape-sandbox",
        "allow-same-origin",
      ],
    };
  }

  const vimeo = VIMEO_URL_RE.exec(safeUrl);
  if (vimeo) {
    return {
      src: `https://player.vimeo.com/video/${vimeo[1]}`,
      sandbox: [
        "allow-scripts",
        "allow-presentation",
        "allow-popups-to-escape-sandbox",
        "allow-same-origin",
      ],
    };
  }

  if (allowedHosts.size === 0) return null;

  try {
    const parsed = new URL(safeUrl);
    if (parsed.protocol !== "https:") return null;
    if (!allowedHosts.has(parsed.hostname.toLowerCase())) return null;
    // 自定义白名单域名绝不授予 allow-same-origin，防止与宿主同源时逃逸沙箱
    return {
      src: parsed.toString(),
      sandbox: ["allow-scripts", "allow-presentation", "allow-popups-to-escape-sandbox"],
    };
  } catch {
    return null;
  }
}

function mergeSafeStyle(existing: unknown, additions: string[]): string | undefined {
  const parts: string[] = [];
  if (typeof existing === "string" && existing.trim()) {
    parts.push(existing.trim().replace(/;+\s*$/, ""));
  }
  for (const item of additions) {
    if (item) parts.push(item.replace(/;+\s*$/, ""));
  }
  if (parts.length === 0) return undefined;
  return sanitizeInlineStyleAttribute(parts.join("; ")) ?? undefined;
}

function collectAllTableRows(tableEl: Element): Element[] {
  const rows: Element[] = [];
  for (const child of tableEl.children) {
    if (child.type !== "element") continue;
    const t = child.tagName.toLowerCase();
    if (t === "tr") {
      rows.push(child);
    } else if (t === "thead" || t === "tbody" || t === "tfoot") {
      for (const sub of child.children) {
        if (sub.type === "element" && sub.tagName.toLowerCase() === "tr") {
          rows.push(sub);
        }
      }
    }
  }
  return rows;
}

function ensureTableColgroup(tableEl: Element): void {
  const existingColgroup = tableEl.children.find(
    (c): c is Element => c.type === "element" && c.tagName.toLowerCase() === "colgroup",
  );

  const colWidths: Array<number | null> = [];
  let hasAnyExplicitWidth = false;

  if (existingColgroup) {
    for (const col of existingColgroup.children) {
      if (col.type !== "element" || col.tagName.toLowerCase() !== "col") continue;
      const span = Math.min(100, Math.max(1, Number(col.properties?.span ?? 1) || 1));
      const rawStyle = typeof col.properties?.style === "string" ? col.properties.style : "";
      const widthMatch = /(?:^|;\s*)width\s*:\s*(\d+(?:\.\d+)?)px/i.exec(rawStyle);
      const explicitW = widthMatch
        ? Math.round(Number(widthMatch[1]))
        : col.properties?.width !== undefined
          ? Number.parseInt(String(col.properties.width), 10)
          : NaN;
      const validW = Number.isFinite(explicitW) && explicitW > 0 ? explicitW : null;
      if (validW) hasAnyExplicitWidth = true;
      for (let i = 0; i < span; i += 1) {
        colWidths.push(validW);
      }
    }
  }

  // 扫描全部行并结合 rowSpan / colSpan 二维网格补全缺失列宽（覆盖首行合并表头或 <col style="min-width: 25px"> 场景）
  const rows = collectAllTableRows(tableEl);
  const occupied = new Map<number, Set<number>>();
  const isOccupied = (r: number, c: number) => occupied.get(r)?.has(c) ?? false;
  const markOccupied = (r: number, c: number) => {
    let set = occupied.get(r);
    if (!set) {
      set = new Set<number>();
      occupied.set(r, set);
    }
    set.add(c);
  };

  rows.forEach((row, rowIdx) => {
    let colCursor = 0;
    for (const cell of row.children) {
      if (cell.type !== "element") continue;
      const cellTag = cell.tagName.toLowerCase();
      if (cellTag !== "td" && cellTag !== "th") continue;

      while (isOccupied(rowIdx, colCursor)) {
        colCursor += 1;
      }

      const colSpan = Math.min(100, Math.max(1, Number(cell.properties?.colSpan ?? 1) || 1));
      const rowSpan = Math.min(1000, Math.max(1, Number(cell.properties?.rowSpan ?? 1) || 1));
      const rawColw = cell.properties?.colwidth ?? cell.properties?.dataColwidth;
      const normalized = rawColw !== undefined ? normalizeSafeColwidthAttribute(rawColw) : null;
      const parsedWidths = normalized ? normalized.split(",").map((n) => Number(n)) : [];

      for (let dc = 0; dc < colSpan; dc += 1) {
        const targetCol = colCursor + dc;
        while (colWidths.length <= targetCol) {
          colWidths.push(null);
        }
        const w = parsedWidths[dc];
        if (colWidths[targetCol] == null && Number.isFinite(w) && w > 0) {
          colWidths[targetCol] = w;
          hasAnyExplicitWidth = true;
        }
        for (let dr = 0; dr < rowSpan; dr += 1) {
          markOccupied(rowIdx + dr, targetCol);
        }
      }
      colCursor += colSpan;
    }
  });

  if (!hasAnyExplicitWidth) return;

  const cols: ElementContent[] = colWidths.map((w) => ({
    type: "element",
    tagName: "col",
    properties: w ? { style: `width: ${w}px` } : {},
    children: [],
  }));

  if (existingColgroup) {
    existingColgroup.children = cols;
  } else {
    tableEl.children.unshift({
      type: "element",
      tagName: "colgroup",
      properties: {},
      children: cols,
    });
  }
}

function normalizeTaskListItem(li: Element): Element {
  const props: Properties = { ...(li.properties ?? {}) };
  const labelChild = li.children.find(
    (c): c is Element => c.type === "element" && c.tagName.toLowerCase() === "label",
  );

  let checked = String(props.dataChecked) === "true";
  if (labelChild) {
    const inputChild = labelChild.children.find(
      (c): c is Element => c.type === "element" && c.tagName.toLowerCase() === "input",
    );
    if (inputChild?.properties?.checked) {
      checked = true;
    }
  }
  props.dataChecked = checked ? "true" : "false";
  addClass(props, "task-item");

  const checkboxEl: Element = {
    type: "element",
    tagName: "input",
    properties: {
      type: "checkbox",
      disabled: true,
      ...(checked ? { checked: true } : {}),
    },
    children: [],
  };

  if (labelChild) {
    const nextChildren = li.children.map((child): ElementContent => {
      if (child === labelChild) {
        return {
          type: "element",
          tagName: "label",
          properties: {},
          children: [checkboxEl],
        };
      }
      return child;
    });
    return {
      type: "element",
      tagName: "li",
      properties: props,
      children: nextChildren,
    };
  }

  // 无 <label> 的简化 <li data-checked="..."> 自动补齐只读复选框与正文包裹容器
  return {
    type: "element",
    tagName: "li",
    properties: props,
    children: [
      {
        type: "element",
        tagName: "label",
        properties: {},
        children: [checkboxEl],
      },
      {
        type: "element",
        tagName: "div",
        properties: {},
        children: li.children,
      },
    ],
  };
}

function transformCalloutElement(el: Element, children: ElementContent[]): Element {
  const props: Properties = { ...(el.properties ?? {}) };
  const color = sanitizeCalloutColor(props.dataColor);
  const iconText = sanitizeCalloutIcon(props.dataIcon ?? props.dataEmoji, color);
  delete props.dataEmoji;
  props.dataType = "callout";
  props.dataColor = color;
  props.dataIcon = iconText;
  addClass(props, "callout-block");

  const alreadyStructured = children.some(
    (c) =>
      c.type === "element" &&
      (getClasses(c).includes("callout-block__body") ||
        getClasses(c).includes("callout-block__content")),
  );

  if (alreadyStructured) {
    const hasIcon = children.some(
      (c) => c.type === "element" && getClasses(c).includes("callout-block__icon"),
    );
    const nextChildren = hasIcon
      ? children
      : ([
          {
            type: "element",
            tagName: "span",
            properties: { className: ["callout-block__icon"], ariaHidden: "true" },
            children: [{ type: "text", value: iconText }],
          },
          ...children,
        ] satisfies ElementContent[]);
    return {
      type: "element",
      tagName: "div",
      properties: props,
      children: nextChildren,
    };
  }

  return {
    type: "element",
    tagName: "div",
    properties: props,
    children: [
      {
        type: "element",
        tagName: "span",
        properties: { className: ["callout-block__icon"], ariaHidden: "true" },
        children: [{ type: "text", value: iconText }],
      },
      {
        type: "element",
        tagName: "div",
        properties: { className: ["callout-block__body"] },
        children,
      },
    ],
  };
}

function transformToggleElement(el: Element, children: ElementContent[]): Element {
  const props: Properties = { ...(el.properties ?? {}) };
  const tag = el.tagName.toLowerCase();

  if (tag === "details") {
    props.dataType = "toggle";
    addClass(props, "toggle-block");
    const summaryIdx = children.findIndex(
      (c) => c.type === "element" && c.tagName.toLowerCase() === "summary",
    );
    if (summaryIdx >= 0) {
      const summaryEl = children[summaryIdx] as Element;
      const summaryProps: Properties = { ...(summaryEl.properties ?? {}) };
      addClass(summaryProps, "toggle-block__summary");
      const rest = children.filter((_, idx) => idx !== summaryIdx);
      const alreadyHasBody =
        rest.length === 1 &&
        rest[0].type === "element" &&
        getClasses(rest[0]).includes("toggle-block__body");
      return {
        type: "element",
        tagName: "details",
        properties: props,
        children: [
          { ...summaryEl, properties: summaryProps },
          ...(alreadyHasBody
            ? rest
            : rest.length > 0
              ? [
                  {
                    type: "element" as const,
                    tagName: "div",
                    properties: { className: ["toggle-block__body"] },
                    children: rest,
                  },
                ]
              : []),
        ],
      };
    }
  }

  const isOpen = String(props.dataOpen ?? "true") !== "false";
  const explicitSummary = typeof props.dataSummary === "string" ? props.dataSummary.trim() : "";
  delete props.dataOpen;
  delete props.dataSummary;

  const detailsProps: Properties = {
    dataType: "toggle",
    className: ["toggle-block"],
    ...(isOpen ? { open: true } : {}),
  };

  let summaryChildren: ElementContent[] = [];
  let bodyChildren: ElementContent[] = [];

  if (explicitSummary) {
    summaryChildren = [{ type: "text", value: explicitSummary }];
    bodyChildren = children;
  } else {
    const meaningfulIdx = children.findIndex(
      (c) => !(c.type === "text" && c.value.trim().length === 0),
    );
    if (meaningfulIdx >= 0) {
      const first = children[meaningfulIdx];
      if (
        first.type === "element" &&
        (first.tagName.toLowerCase() === "p" || HEADING_TAGS.has(first.tagName.toLowerCase()))
      ) {
        summaryChildren = first.children;
        bodyChildren = children.slice(meaningfulIdx + 1);
      } else if (first.type === "text") {
        summaryChildren = [first];
        bodyChildren = children.slice(meaningfulIdx + 1);
      } else {
        bodyChildren = children.slice(meaningfulIdx);
      }
    }
  }

  const nextChildren: ElementContent[] = [
    {
      type: "element",
      tagName: "summary",
      properties: { className: ["toggle-block__summary"] },
      children: summaryChildren,
    },
  ];

  if (bodyChildren.length > 0) {
    nextChildren.push({
      type: "element",
      tagName: "div",
      properties: { className: ["toggle-block__body"] },
      children: bodyChildren,
    });
  }

  return {
    type: "element",
    tagName: "details",
    properties: detailsProps,
    children: nextChildren,
  };
}

function transformEmbedElement(
  el: Element,
  children: ElementContent[],
  allowEmbedIframe: boolean,
  allowedIframeHosts: Set<string>,
): Element | null {
  const props: Properties = { ...(el.properties ?? {}) };
  const rawUrl = typeof props.dataUrl === "string" ? props.dataUrl : "";
  const safeUrl = rawUrl ? normalizeSafeUrlForSink(rawUrl, "a:href", { surface: "static" }) : null;

  const titleText =
    (typeof props.dataTitle === "string" && props.dataTitle.trim()) || safeUrl || "";
  const descText = typeof props.dataDescription === "string" ? props.dataDescription.trim() : "";
  const rawImg = typeof props.dataImage === "string" ? props.dataImage : "";
  const safeImg = rawImg ? normalizeSafeUrlForSink(rawImg, "img:src", { surface: "static" }) : null;
  const provider = props.dataProvider === "iframe" ? "iframe" : "bookmark";

  // 已含书签子树（如二次传入已转换 HTML）保持幂等
  const hasBookmarkChild = children.some(
    (c) => c.type === "element" && getClasses(c).includes("embed-block__bookmark"),
  );
  if (hasBookmarkChild) {
    return {
      type: "element",
      tagName: "div",
      properties: { dataType: "embed", className: ["embed-block"] },
      children,
    };
  }

  if (!safeUrl) {
    if (!titleText && children.length === 0) return null;
    return {
      type: "element",
      tagName: "div",
      properties: { dataType: "embed", className: ["embed-block"] },
      children:
        children.length > 0
          ? children
          : [
              {
                type: "element",
                tagName: "div",
                properties: { className: ["embed-block__body"] },
                children: [
                  {
                    type: "element",
                    tagName: "div",
                    properties: { className: ["embed-block__title"] },
                    children: [{ type: "text", value: titleText }],
                  },
                ],
              },
            ],
    };
  }

  if (allowEmbedIframe && provider === "iframe") {
    const iframeTarget = resolveTrustedIframeTarget(safeUrl, allowedIframeHosts);
    if (iframeTarget) {
      return {
        type: "element",
        tagName: "div",
        properties: {
          dataType: "embed",
          dataUrl: safeUrl,
          dataProvider: "iframe",
          className: ["embed-block"],
        },
        children: [
          {
            type: "element",
            tagName: "iframe",
            properties: {
              className: ["embed-block__iframe"],
              src: iframeTarget.src,
              title: titleText || "Embedded content",
              loading: "lazy",
              referrerPolicy: "no-referrer",
              sandbox: iframeTarget.sandbox,
            },
            children: [],
          },
        ],
      };
    }
  }

  const bodyChildren: ElementContent[] = [
    {
      type: "element",
      tagName: "div",
      properties: { className: ["embed-block__title"] },
      children: [{ type: "text", value: titleText }],
    },
  ];

  if (descText) {
    bodyChildren.push({
      type: "element",
      tagName: "div",
      properties: { className: ["embed-block__description"] },
      children: [{ type: "text", value: descText }],
    });
  }

  const cardChildren: ElementContent[] = [];
  if (safeImg) {
    cardChildren.push({
      type: "element",
      tagName: "img",
      properties: {
        className: ["embed-block__image"],
        src: safeImg,
        alt: "",
        loading: "lazy",
      },
      children: [],
    });
  }
  cardChildren.push({
    type: "element",
    tagName: "div",
    properties: { className: ["embed-block__body"] },
    children: bodyChildren,
  });

  const isHashAnchor = safeUrl.startsWith("#");

  return {
    type: "element",
    tagName: "div",
    properties: {
      dataType: "embed",
      dataUrl: safeUrl,
      dataProvider: provider,
      ...(titleText ? { dataTitle: titleText } : {}),
      ...(descText ? { dataDescription: descText } : {}),
      ...(safeImg ? { dataImage: safeImg } : {}),
      className: ["embed-block"],
    },
    children: [
      {
        type: "element",
        tagName: "a",
        properties: {
          className: ["embed-block__bookmark"],
          href: safeUrl,
          ...(!isHashAnchor
            ? { target: "_blank", rel: ["noopener", "noreferrer", "nofollow"] }
            : {}),
        },
        children: cardChildren,
      },
    ],
  };
}

function transformMathElement(el: Element): Element {
  const props: Properties = { ...(el.properties ?? {}) };
  const classes = getClasses(el);
  const tag = el.tagName.toLowerCase();
  const isBlock =
    String(props.dataBlock) === "true" || tag === "div" || classes.includes("math-block");
  const rawLatex =
    typeof props.dataLatex === "string" && props.dataLatex.trim().length > 0
      ? props.dataLatex.trim()
      : extractHastText(el).trim();

  const fallbackChildren: ElementContent[] = rawLatex
    ? [
        {
          type: "element",
          tagName: "code",
          properties: { className: ["math-fallback"] },
          children: [{ type: "text", value: rawLatex }],
        },
      ]
    : [];

  return {
    type: "element",
    tagName: "span",
    properties: {
      dataType: "math",
      dataBlock: isBlock ? "true" : "false",
      dataLatex: rawLatex,
      className: ["math-node", isBlock ? "math-block" : "math-inline"],
      ...(rawLatex ? { role: "math", ariaLabel: rawLatex } : {}),
    },
    children: fallbackChildren,
  };
}

function transformMentionElement(el: Element, children: ElementContent[]): Element {
  const props: Properties = { ...(el.properties ?? {}) };
  const label = typeof props.dataLabel === "string" ? props.dataLabel.trim() : "";
  const currentText = extractHastText({ ...el, children }).trim();
  const displayChildren: ElementContent[] =
    currentText.length > 0
      ? children
      : [{ type: "text", value: label ? `@${label}` : "@" } satisfies Text];

  const rawHref = typeof props.dataHref === "string" ? props.dataHref : "";
  const safeHref = rawHref
    ? normalizeSafeUrlForSink(rawHref, "a:href", { surface: "static" })
    : null;

  const baseProps: Properties = {
    dataType: "mention",
    ...(props.dataId !== undefined ? { dataId: props.dataId } : {}),
    ...(label ? { dataLabel: label } : {}),
    ...(props.dataMentionType !== undefined ? { dataMentionType: props.dataMentionType } : {}),
    className: ["mention-pill"],
  };

  if (safeHref) {
    const isHash = safeHref.startsWith("#");
    return {
      type: "element",
      tagName: "a",
      properties: {
        ...baseProps,
        href: safeHref,
        ...(!isHash ? { target: "_blank", rel: ["noopener", "noreferrer", "nofollow"] } : {}),
      },
      children: displayChildren,
    };
  }

  return {
    type: "element",
    tagName: "span",
    properties: baseProps,
    children: displayChildren,
  };
}

interface TransformWalkCtx {
  headingPrefix: string | null;
  usedHeadingIds: Set<string>;
  anchorRewriteMap: Map<string, string>;
  allowEmbedIframe: boolean;
  allowedIframeHosts: Set<string>;
}

function transformChildren(
  nodes: RootContent[] | ElementContent[],
  ctx: TransformWalkCtx,
  parentIsTableWrapper = false,
): ElementContent[] {
  const out: ElementContent[] = [];

  for (const node of nodes) {
    if (node.type === "text") {
      out.push(node);
      continue;
    }
    if (node.type !== "element") continue;

    const tag = node.tagName.toLowerCase();
    const classes = getClasses(node);
    const props: Properties = { ...(node.properties ?? {}) };
    const dataType = typeof props.dataType === "string" ? props.dataType : "";

    // 1. 新旧 Math 节点（先处理，内部不递归保留任何伪造子结构，严格只读 data-latex 或纯文本）
    if (
      dataType === "math" ||
      classes.includes("math-node") ||
      classes.includes("math-inline") ||
      classes.includes("math-block")
    ) {
      out.push(transformMathElement(node));
      continue;
    }

    // 2. 编辑态图片包裹层 div.resizable-image-wrapper：将安全 data-align 透传给内部 <img>
    if (dataType === "resizable-image-wrapper" || classes.includes("resizable-image-wrapper")) {
      const wrapperAlign = normalizeSafeMediaAlign(props.dataAlign);
      const inner = transformChildren(node.children, ctx, false).map((child) => {
        if (
          wrapperAlign &&
          child.type === "element" &&
          child.tagName.toLowerCase() === "img" &&
          !child.properties?.dataAlign
        ) {
          return {
            ...child,
            properties: { ...(child.properties ?? {}), dataAlign: wrapperAlign },
          };
        }
        return child;
      });
      out.push(...inner);
      continue;
    }

    const isTableWrapper = tag === "div" && classes.includes("tableWrapper");
    const transformedChildren = transformChildren(node.children, ctx, isTableWrapper);

    // 3. 标题安全前缀锚点映射（兼容 TableOfContents 的 data-toc-id / id 与 UniqueID 的 data-id 多锚点）
    if (HEADING_TAGS.has(tag)) {
      const rawAnchorList =
        typeof props.dataHeadingAnchor === "string"
          ? props.dataHeadingAnchor
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
      delete props.dataHeadingAnchor;

      if (ctx.headingPrefix) {
        const primaryAnchor = rawAnchorList[0] ?? "";
        const baseSlug = slugifyHeadingText(
          primaryAnchor || extractHastText({ ...node, children: transformedChildren }),
        );
        let candidate = `${ctx.headingPrefix}${baseSlug}`;
        let suffix = 2;
        while (ctx.usedHeadingIds.has(candidate)) {
          candidate = `${ctx.headingPrefix}${baseSlug}-${suffix}`;
          suffix += 1;
        }
        ctx.usedHeadingIds.add(candidate);
        props.id = candidate;
        for (const alias of rawAnchorList) {
          // 重复锚点遵循 HTML 规范优先指向文档中首个匹配标题
          if (!ctx.anchorRewriteMap.has(alias)) {
            ctx.anchorRewriteMap.set(alias, candidate);
          }
        }
      }

      out.push({
        type: "element",
        tagName: tag,
        properties: props,
        children: transformedChildren,
      });
      continue;
    }

    // 3b. 高亮 <mark data-color="..."> 自动补齐安全 background-color 内联样式
    if (tag === "mark" && props.dataColor !== undefined) {
      const safeMarkBg = normalizeSafeCssColor(props.dataColor);
      if (safeMarkBg) {
        props.dataColor = safeMarkBg;
        const currentStyle = typeof props.style === "string" ? props.style : "";
        if (!/background-color\s*:/i.test(currentStyle)) {
          const merged = mergeSafeStyle(props.style, [`background-color: ${safeMarkBg}`]);
          if (merged) props.style = merged;
        }
      } else {
        delete props.dataColor;
      }
      out.push({
        type: "element",
        tagName: tag,
        properties: props,
        children: transformedChildren,
      });
      continue;
    }

    // 4. 任务列表 ul[data-type="taskList"]
    if (tag === "ul" && (dataType === "taskList" || classes.includes("task-list"))) {
      props.dataType = "taskList";
      addClass(props, "task-list");
      const items = transformedChildren.map((child) =>
        child.type === "element" && child.tagName.toLowerCase() === "li"
          ? normalizeTaskListItem(child)
          : child,
      );
      out.push({
        type: "element",
        tagName: "ul",
        properties: props,
        children: items,
      });
      continue;
    }

    // 5. 表格自动补齐 colgroup、单元格样式同步与 .tableWrapper 包裹
    if (tag === "td" || tag === "th") {
      const stylePatches: string[] = [];
      const currentStyle = typeof props.style === "string" ? props.style : "";
      if (props.dataBackgroundColor && !/background-color\s*:/i.test(currentStyle)) {
        const safeBg = normalizeSafeCssColor(props.dataBackgroundColor);
        if (safeBg) stylePatches.push(`background-color: ${safeBg}`);
      }
      if (props.dataTextAlign && !/text-align\s*:/i.test(currentStyle)) {
        const safeAlign = normalizeSafeTextAlign(props.dataTextAlign);
        if (safeAlign) stylePatches.push(`text-align: ${safeAlign}`);
      }
      if (props.dataVerticalAlign && !/vertical-align\s*:/i.test(currentStyle)) {
        const safeVAlign = normalizeSafeVerticalAlign(props.dataVerticalAlign);
        if (safeVAlign) stylePatches.push(`vertical-align: ${safeVAlign}`);
      }
      const merged = mergeSafeStyle(props.style, stylePatches);
      if (merged) props.style = merged;
      out.push({
        type: "element",
        tagName: tag,
        properties: props,
        children: transformedChildren,
      });
      continue;
    }

    if (tag === "table") {
      const tableEl: Element = {
        type: "element",
        tagName: "table",
        properties: props,
        children: transformedChildren,
      };
      ensureTableColgroup(tableEl);

      if (parentIsTableWrapper) {
        out.push(tableEl);
      } else {
        out.push({
          type: "element",
          tagName: "div",
          properties: { className: ["tableWrapper"] },
          children: [tableEl],
        });
      }
      continue;
    }

    // 6. 图片 / 视频 data-align 规范化
    if (tag === "img" || tag === "video") {
      if (props.dataAlign !== undefined) {
        const safeAlign = normalizeSafeMediaAlign(props.dataAlign);
        if (safeAlign) props.dataAlign = safeAlign;
        else delete props.dataAlign;
      }
      out.push({
        type: "element",
        tagName: tag,
        properties: props,
        children: tag === "img" ? [] : transformedChildren,
      });
      continue;
    }

    // 7. Callout
    if (dataType === "callout" || classes.includes("callout-block")) {
      out.push(transformCalloutElement(node, transformedChildren));
      continue;
    }

    // 8. Toggle
    if (dataType === "toggle" || classes.includes("toggle-block") || tag === "details") {
      out.push(transformToggleElement(node, transformedChildren));
      continue;
    }

    // 9. 多列布局
    if (dataType === "column-layout" || classes.includes("column-layout")) {
      props.dataType = "column-layout";
      addClass(props, "column-layout");
      const columnChildren = transformedChildren.filter(
        (c) => !(c.type === "text" && c.value.trim().length === 0),
      );
      out.push({
        type: "element",
        tagName: "div",
        properties: props,
        children: columnChildren,
      });
      continue;
    }

    if (dataType === "column" || classes.includes("column-block")) {
      props.dataType = "column";
      addClass(props, "column-block");
      out.push({
        type: "element",
        tagName: "div",
        properties: props,
        children: transformedChildren,
      });
      continue;
    }

    // 10. Embed
    if (dataType === "embed" || classes.includes("embed-block")) {
      const embedEl = transformEmbedElement(
        node,
        transformedChildren,
        ctx.allowEmbedIframe,
        ctx.allowedIframeHosts,
      );
      if (embedEl) out.push(embedEl);
      continue;
    }

    // 11. Mention
    if (
      dataType === "mention" ||
      classes.includes("mention-pill") ||
      classes.includes("mention") ||
      classes.includes("mention-chip")
    ) {
      out.push(transformMentionElement(node, transformedChildren));
      continue;
    }

    // 12. 未知第三方扩展节点的可读降级
    if (dataType && !KNOWN_DATA_TYPES.has(dataType)) {
      delete props.dataType;
      if (transformedChildren.length === 0) {
        const fallbackLabel =
          (typeof props.dataLabel === "string" && props.dataLabel.trim()) ||
          (typeof props.dataTitle === "string" && props.dataTitle.trim()) ||
          (typeof props.title === "string" && props.title.trim()) ||
          "";
        if (!fallbackLabel) {
          continue;
        }
        out.push({
          type: "element",
          tagName: tag === "span" ? "span" : "div",
          properties: props,
          children: [{ type: "text", value: fallbackLabel }],
        });
        continue;
      }
    }

    out.push({
      type: "element",
      tagName: tag,
      properties: props,
      children: transformedChildren,
    });
  }

  return out;
}

function rewriteInternalHeadingAnchors(
  nodes: RootContent[] | ElementContent[],
  anchorMap: Map<string, string>,
): void {
  if (anchorMap.size === 0) return;

  for (const node of nodes) {
    if (node.type !== "element") continue;
    const tag = node.tagName.toLowerCase();
    if (tag === "a" && typeof node.properties?.href === "string") {
      const href = node.properties.href;
      if (href.startsWith("#") && href.length > 1) {
        const rawTarget = href.slice(1);
        const mapped = anchorMap.get(rawTarget);
        if (mapped) {
          node.properties.href = `#${mapped}`;
        }
      }
    }
    rewriteInternalHeadingAnchors(node.children, anchorMap);
  }
}

/**
 * 在阶段 A 清洗后的干净 HAST 树上执行全内置节点静态结构补齐（阶段 B）。
 */
export function transformStaticHast(cleanRoot: Root, options?: StaticTransformOptions): Root {
  const allowedHosts = new Set<string>(
    (options?.allowedIframeHosts ?? [])
      .map((h) => (typeof h === "string" ? h.trim().toLowerCase() : ""))
      .filter(Boolean),
  );

  const ctx: TransformWalkCtx = {
    headingPrefix: resolveHeadingPrefix(options?.headingIdPrefix),
    usedHeadingIds: new Set<string>(),
    anchorRewriteMap: new Map<string, string>(),
    allowEmbedIframe: Boolean(options?.allowEmbedIframe),
    allowedIframeHosts: allowedHosts,
  };

  const children = transformChildren(cleanRoot.children, ctx, false);
  rewriteInternalHeadingAnchors(children, ctx.anchorRewriteMap);

  return {
    type: "root",
    children,
  };
}
