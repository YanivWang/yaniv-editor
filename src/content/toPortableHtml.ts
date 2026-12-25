/**
 * `toPortableHtml` — 带平台 Profile 与有损降级诊断的跨端便携 HTML 转换器（闭环 H7）。
 *
 * 设计约束（对齐 PLAN-v0.4.0 模块 2 第 4 条）：
 * 1. 全程基于阶段 A（UGC 清洗）+ 阶段 B（全节点静态结构补齐）后的干净 HAST 树做结构化变换，严禁正则拼 HTML；
 * 2. 内联 `style` 采用结构化键值解析与合并：严格保留图片/文本既有合法 `width`/`height`/`color`/`text-align`；
 * 3. 表格结合 `<colgroup>`、`colwidth`、`colSpan` 与 `rowSpan` 二维网格游标精确计算合并单元格安全宽度；
 * 4. 支持 `target: "web-portable" | "wechat-mp"`，并以 `{ html, warnings }` 明确汇报每一类有损降级项与发生次数；
 * 5. 便携输出仅供跨端展示（邮件/CMS 摘录/公众号富文本粘贴预览），严禁回写覆盖规范编辑源。
 */
import { serializeHastToHtml } from "./hastParser";
import { sanitizeHtmlToHast } from "./sanitize";
import {
  normalizeSafeColwidthAttribute,
  normalizeSafeCssColor,
  normalizeSafeMediaAlign,
  normalizeSafePixelDimension,
  normalizeSafeVerticalAlign,
} from "./security/stylePolicy";
import { extractHastText, transformStaticHast, type CalloutColorKey } from "./transformStaticHast";

import type { Element, ElementContent, Properties, Root, RootContent } from "hast";

export type PortableHtmlTarget = "web-portable" | "wechat-mp";

export type PortableHtmlWarningCode =
  | "toggle-flattened"
  | "embed-downgraded-to-card"
  | "video-downgraded-to-card"
  | "math-fallback-text"
  | "checkbox-replaced-with-glyph"
  | "column-layout-converted-to-flex"
  | "external-link-href-stripped";

export interface PortableHtmlWarning {
  code: PortableHtmlWarningCode;
  message: string;
  count: number;
}

export interface ToPortableHtmlOptions {
  /** 目标跨端平台 Profile（默认 `"web-portable"`） */
  target?: PortableHtmlTarget;
  /** 标题锚点前缀（`"web-portable"` 默认 `"ye-p-"`，`"wechat-mp"` 默认禁用 `id`） */
  headingIdPrefix?: string | false;
}

export interface ToPortableHtmlResult {
  html: string;
  warnings: PortableHtmlWarning[];
}

const WARNING_MESSAGES: Record<PortableHtmlWarningCode, string> = {
  "toggle-flattened": "折叠块（Toggle）在目标平台不支持原生 <details> 交互，已展开为静态分组卡片。",
  "embed-downgraded-to-card":
    "嵌入块（Embed）在目标平台不支持 iframe 或外链卡片跳转，已降级为含明文链接的静态卡片。",
  "video-downgraded-to-card":
    "外链视频（<video>）在目标平台受限，已降级为含视频源地址的静态提示卡片。",
  "math-fallback-text":
    "数学公式在无外部 KaTeX 样式表的便携环境中已降级为等宽可读 LaTeX 公式文本。",
  "checkbox-replaced-with-glyph":
    "任务列表复选框（<input type='checkbox'>）在目标平台已替换为静态勾选符号（☑/☐）。",
  "column-layout-converted-to-flex": "多列 Grid 布局已转换为跨端兼容性更高的 Flex 并排容器。",
  "external-link-href-stripped":
    "目标平台限制任意外部超链接跳转，已保留链接文本样式并剥离外部 href 属性。",
};

const CALLOUT_PORTABLE_BG: Record<CalloutColorKey, string> = {
  default: "#f4f4f3",
  gray: "#f4f4f3",
  brown: "#f6f0f0",
  orange: "#fcf0e3",
  yellow: "#fcf6e3",
  green: "#eff5ef",
  blue: "#eaf4f8",
  purple: "#f5f2f8",
  pink: "#faf0f4",
  red: "#fdeeed",
};

function getClasses(el: Element): string[] {
  const raw: unknown = el.properties?.className;
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (typeof raw === "string") return raw.split(/\s+/).filter(Boolean);
  return [];
}

function parseStyleMap(rawStyle: unknown): Map<string, string> {
  const map = new Map<string, string>();
  if (typeof rawStyle !== "string" || !rawStyle.trim()) return map;

  for (const part of rawStyle.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(":");
    if (colon <= 0) continue;
    const key = trimmed.slice(0, colon).trim().toLowerCase();
    const val = trimmed.slice(colon + 1).trim();
    if (key && val) {
      map.set(key, val);
    }
  }
  return map;
}

function serializeStyleMap(map: Map<string, string>): string | undefined {
  if (map.size === 0) return undefined;
  const parts: string[] = [];
  for (const [k, v] of map.entries()) {
    parts.push(`${k}: ${v}`);
  }
  return parts.join("; ");
}

const FORBIDDEN_PORTABLE_STYLE_VAL_RE =
  /[\u0000-\u001F\u007F;{}\\]|\/\*|\*\/|--|!|\b(?:url|var|expression|image-set|attr)\s*\(|@/i;
const SAFE_STYLE_PROP_KEY_RE = /^[a-z][a-z0-9-]{0,39}$/;

function setSafeStyleEntry(map: Map<string, string>, rawKey: string, rawVal: string): void {
  const key = rawKey.trim().toLowerCase();
  const val = rawVal.trim();
  if (!SAFE_STYLE_PROP_KEY_RE.test(key) || !val || FORBIDDEN_PORTABLE_STYLE_VAL_RE.test(val)) {
    return;
  }
  map.set(key, val);
}

/**
 * 结构化合并内联 style：
 * - `defaults` 仅在原元素未声明对应属性时补齐（保护既有 width / height / color / text-align 等）；
 * - `overrides` 显式写入结构布局属性；
 * - 所有键值统一经 `setSafeStyleEntry` 单属性文法守卫过滤，物理封死多重声明拼接逃逸。
 */
function applyPortableStyle(
  props: Properties,
  defaults: Record<string, string>,
  overrides?: Record<string, string>,
): void {
  const map = parseStyleMap(props.style);
  const next = new Map<string, string>();

  for (const [k, v] of Object.entries(defaults)) {
    const key = k.toLowerCase();
    setSafeStyleEntry(next, key, map.get(key) ?? v);
  }
  for (const [k, v] of map.entries()) {
    if (!next.has(k)) {
      setSafeStyleEntry(next, k, v);
    }
  }
  if (overrides) {
    for (const [k, v] of Object.entries(overrides)) {
      setSafeStyleEntry(next, k, v);
    }
  }

  const serialized = serializeStyleMap(next);
  if (serialized) {
    props.style = serialized;
  } else {
    delete props.style;
  }
}

function collectTableRows(tableEl: Element): Element[] {
  const rows: Element[] = [];
  for (const child of tableEl.children) {
    if (child.type !== "element") continue;
    const tag = child.tagName.toLowerCase();
    if (tag === "tr") {
      rows.push(child);
    } else if (tag === "thead" || tag === "tbody" || tag === "tfoot") {
      for (const sub of child.children) {
        if (sub.type === "element" && sub.tagName.toLowerCase() === "tr") {
          rows.push(sub);
        }
      }
    }
  }
  return rows;
}

function parseWidthFromColElement(col: Element): number | null {
  if (col.properties?.width !== undefined) {
    const px = normalizeSafePixelDimension(col.properties.width, 4096);
    if (px) return px;
  }
  const styleMap = parseStyleMap(col.properties?.style);
  const styleWidth = styleMap.get("width");
  if (styleWidth) {
    const m = /^(\d+(?:\.\d+)?)px$/i.exec(styleWidth);
    if (m) return normalizeSafePixelDimension(Math.round(Number(m[1])), 4096);
  }
  return null;
}

/**
 * 结合 `<colgroup>`、`colwidth`、`colSpan` 与 `rowSpan` 二维网格精确计算每个单元格宽度并写入内联样式。
 */
function inlineTableWidthsAndStyles(tableEl: Element): void {
  const colWidths: Array<number | null> = [];

  const colgroup = tableEl.children.find(
    (c): c is Element => c.type === "element" && c.tagName.toLowerCase() === "colgroup",
  );
  if (colgroup) {
    for (const col of colgroup.children) {
      if (col.type !== "element" || col.tagName.toLowerCase() !== "col") continue;
      const span = Math.min(100, Math.max(1, Number(col.properties?.span ?? 1) || 1));
      const w = parseWidthFromColElement(col);
      for (let i = 0; i < span; i += 1) {
        colWidths.push(w);
      }
    }
  }

  const rows = collectTableRows(tableEl);
  // 记录被上方 rowSpan 占用的网格单元：rowIdx -> Set<colIdx>
  const occupied = new Map<number, Set<number>>();
  const cellGridPlacement = new Map<Element, { colStart: number; colSpan: number }>();

  const isOccupied = (r: number, c: number): boolean => occupied.get(r)?.has(c) ?? false;
  const markOccupied = (r: number, c: number): void => {
    let set = occupied.get(r);
    if (!set) {
      set = new Set<number>();
      occupied.set(r, set);
    }
    set.add(c);
  };

  // 第一遍：定位所有单元格在二维网格中的真实起始列，并用 colwidth 补全未知列宽
  rows.forEach((row, rowIdx) => {
    let colCursor = 0;
    for (const child of row.children) {
      if (child.type !== "element") continue;
      const tag = child.tagName.toLowerCase();
      if (tag !== "td" && tag !== "th") continue;

      while (isOccupied(rowIdx, colCursor)) {
        colCursor += 1;
      }

      const colSpan = Math.min(100, Math.max(1, Number(child.properties?.colSpan ?? 1) || 1));
      const rowSpan = Math.min(1000, Math.max(1, Number(child.properties?.rowSpan ?? 1) || 1));

      cellGridPlacement.set(child, { colStart: colCursor, colSpan });

      const rawColw = child.properties?.colwidth ?? child.properties?.dataColwidth;
      const safeColw = rawColw !== undefined ? normalizeSafeColwidthAttribute(rawColw) : null;
      const parsedWidths = safeColw ? safeColw.split(",").map((n) => Number(n)) : [];

      for (let dc = 0; dc < colSpan; dc += 1) {
        const targetCol = colCursor + dc;
        while (colWidths.length <= targetCol) {
          colWidths.push(null);
        }
        const cw = parsedWidths[dc];
        if (colWidths[targetCol] == null && Number.isFinite(cw) && cw > 0) {
          colWidths[targetCol] = cw;
        }
        for (let dr = 0; dr < rowSpan; dr += 1) {
          markOccupied(rowIdx + dr, targetCol);
        }
      }

      colCursor += colSpan;
    }
  });

  // 第二遍：为每个单元格注入便携边框、内边距与精确跨列宽度
  for (const [cell, { colStart, colSpan }] of cellGridPlacement.entries()) {
    const isHeader = cell.tagName.toLowerCase() === "th";
    const props: Properties = { ...(cell.properties ?? {}) };
    const fallbackVerticalAlign = normalizeSafeVerticalAlign(props.dataVerticalAlign) ?? "top";
    delete props.colwidth;
    delete props.dataColwidth;
    delete props.dataBackgroundColor;
    delete props.dataTextAlign;
    delete props.dataVerticalAlign;
    delete props.className;

    let totalSpanPx: number | null = 0;
    for (let dc = 0; dc < colSpan; dc += 1) {
      const w = colWidths[colStart + dc];
      if (w == null || w <= 0) {
        totalSpanPx = null;
        break;
      }
      totalSpanPx += w;
    }

    const defaults: Record<string, string> = {
      border: "1px solid #d9d9d9",
      padding: "8px 12px",
      "vertical-align": fallbackVerticalAlign,
      "box-sizing": "border-box",
      ...(isHeader
        ? { "background-color": "#f5f6f7", "font-weight": "600", "text-align": "left" }
        : {}),
      ...(totalSpanPx ? { width: `${totalSpanPx}px` } : {}),
    };

    applyPortableStyle(props, defaults);
    cell.properties = props;
  }

  // 同步更新 colgroup 内联宽度
  if (colgroup) {
    let colIdx = 0;
    for (const col of colgroup.children) {
      if (col.type !== "element" || col.tagName.toLowerCase() !== "col") continue;
      const span = Math.min(100, Math.max(1, Number(col.properties?.span ?? 1) || 1));
      if (span === 1 && colWidths[colIdx]) {
        col.properties = {
          ...(col.properties ?? {}),
          style: `width: ${colWidths[colIdx]}px`,
        };
      }
      colIdx += span;
    }
  }

  const tableProps: Properties = { ...(tableEl.properties ?? {}) };
  delete tableProps.className;
  // 不对 <table> 强加 max-width: 100%：显式宽表（如 width: 1200px）须允许超出以触发外层包裹容器的 overflow-x: auto 横向滚动
  applyPortableStyle(tableProps, {
    width: "100%",
    "border-collapse": "collapse",
    margin: "0",
  });
  tableEl.properties = tableProps;
}

interface PortableWalkCtx {
  target: PortableHtmlTarget;
  warningCounts: Map<PortableHtmlWarningCode, number>;
}

function recordWarning(ctx: PortableWalkCtx, code: PortableHtmlWarningCode): void {
  ctx.warningCounts.set(code, (ctx.warningCounts.get(code) ?? 0) + 1);
}

const HEADING_FONT_SIZES: Record<string, string> = {
  h1: "1.75em",
  h2: "1.4em",
  h3: "1.2em",
  h4: "1.05em",
  h5: "1em",
  h6: "0.95em",
};

function convertNodesToPortable(
  nodes: RootContent[] | ElementContent[],
  ctx: PortableWalkCtx,
): ElementContent[] {
  const out: ElementContent[] = [];
  const isWechat = ctx.target === "wechat-mp";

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

    // 1. Math 节点便携化：统一输出可读等宽公式代码标签并记录诊断
    if (dataType === "math" || classes.includes("math-node")) {
      const latex =
        typeof props.dataLatex === "string" && props.dataLatex.trim()
          ? props.dataLatex.trim()
          : extractHastText(node).trim();
      const isBlock = String(props.dataBlock) === "true" || classes.includes("math-block");
      recordWarning(ctx, "math-fallback-text");

      const codeEl: Element = {
        type: "element",
        tagName: "code",
        properties: {
          style: isBlock
            ? "display: block; padding: 10px 12px; margin: 10px 0; font-family: monospace; text-align: center; background-color: #f5f5f5; border-radius: 4px; overflow-x: auto"
            : "padding: 2px 6px; font-family: monospace; background-color: #f5f5f5; border-radius: 4px",
        },
        children: [{ type: "text", value: latex }],
      };
      out.push(codeEl);
      continue;
    }

    // 2. Toggle 折叠块
    if (tag === "details" || dataType === "toggle" || classes.includes("toggle-block")) {
      const summaryNode = node.children.find(
        (c): c is Element => c.type === "element" && c.tagName.toLowerCase() === "summary",
      );
      const bodyNodes = node.children.filter((c) => c !== summaryNode);
      const portableSummaryChildren = summaryNode
        ? convertNodesToPortable(summaryNode.children, ctx)
        : [];
      const portableBodyChildren = convertNodesToPortable(bodyNodes, ctx);

      if (isWechat) {
        recordWarning(ctx, "toggle-flattened");
        out.push({
          type: "element",
          tagName: "section",
          properties: {
            style:
              "margin: 10px 0; padding: 10px 12px; border: 1px solid #e5e7eb; border-radius: 6px; background-color: #fafafa",
          },
          children: [
            {
              type: "element",
              tagName: "p",
              properties: { style: "margin: 0 0 6px; font-weight: 600; color: #1f2329" },
              children: [{ type: "text", value: "▾ " }, ...portableSummaryChildren],
            },
            {
              type: "element",
              tagName: "section",
              properties: { style: "padding-left: 14px" },
              children: portableBodyChildren,
            },
          ],
        });
      } else {
        const isOpen = Boolean(props.open);
        out.push({
          type: "element",
          tagName: "details",
          properties: {
            ...(isOpen ? { open: true } : {}),
            style:
              "margin: 8px 0; padding: 8px 12px; border: 1px solid #e5e7eb; border-radius: 6px",
          },
          children: [
            {
              type: "element",
              tagName: "summary",
              properties: { style: "font-weight: 600; cursor: pointer" },
              children: portableSummaryChildren,
            },
            {
              type: "element",
              tagName: "div",
              properties: { style: "margin-top: 8px; padding-left: 12px" },
              children: portableBodyChildren,
            },
          ],
        });
      }
      continue;
    }

    // 3. Callout 提示块
    if (dataType === "callout" || classes.includes("callout-block")) {
      const colorKey = (
        typeof props.dataColor === "string" && Object.hasOwn(CALLOUT_PORTABLE_BG, props.dataColor)
          ? props.dataColor
          : "default"
      ) as CalloutColorKey;
      const bg = CALLOUT_PORTABLE_BG[colorKey];
      const iconEl = node.children.find(
        (c): c is Element => c.type === "element" && getClasses(c).includes("callout-block__icon"),
      );
      const bodyEl = node.children.find(
        (c): c is Element =>
          c.type === "element" &&
          (getClasses(c).includes("callout-block__body") ||
            getClasses(c).includes("callout-block__content")),
      );
      const iconText =
        (iconEl ? extractHastText(iconEl).trim() : "") ||
        (typeof props.dataIcon === "string" ? props.dataIcon : "💡");
      const bodyPortable = convertNodesToPortable(bodyEl ? bodyEl.children : node.children, ctx);

      out.push({
        type: "element",
        tagName: isWechat ? "section" : "div",
        properties: {
          style: `display: flex; gap: 12px; align-items: flex-start; padding: 14px 16px; margin: 10px 0; background-color: ${bg}; border-radius: 6px`,
        },
        children: [
          {
            type: "element",
            tagName: "span",
            properties: { style: "flex-shrink: 0; font-size: 18px; line-height: 1.4" },
            children: [{ type: "text", value: iconText }],
          },
          {
            type: "element",
            tagName: isWechat ? "section" : "div",
            properties: { style: "flex: 1; min-width: 0" },
            children: bodyPortable,
          },
        ],
      });
      continue;
    }

    // 4. Embed 书签块
    if (dataType === "embed" || classes.includes("embed-block")) {
      const url = typeof props.dataUrl === "string" ? props.dataUrl : "";
      const provider = props.dataProvider === "iframe" ? "iframe" : "bookmark";
      const coverImg = typeof props.dataImage === "string" ? props.dataImage : "";
      const title =
        (typeof props.dataTitle === "string" && props.dataTitle.trim()) ||
        extractHastText(node).trim() ||
        url;
      const desc = typeof props.dataDescription === "string" ? props.dataDescription.trim() : "";

      if (isWechat) {
        recordWarning(ctx, "embed-downgraded-to-card");
        const cardChildren: ElementContent[] = [];
        if (coverImg) {
          cardChildren.push({
            type: "element",
            tagName: "img",
            properties: {
              src: coverImg,
              alt: "",
              style:
                "display: block; width: 100%; max-height: 180px; object-fit: cover; margin: 0 0 8px; border-radius: 4px",
            },
            children: [],
          });
        }
        cardChildren.push({
          type: "element",
          tagName: "p",
          properties: { style: "margin: 0; font-size: 14px; font-weight: 600; color: #1f2329" },
          children: [{ type: "text", value: title }],
        });
        if (desc) {
          cardChildren.push({
            type: "element",
            tagName: "p",
            properties: { style: "margin: 4px 0 0; font-size: 12px; color: #666666" },
            children: [{ type: "text", value: desc }],
          });
        }
        if (url) {
          cardChildren.push({
            type: "element",
            tagName: "p",
            properties: {
              style: "margin: 6px 0 0; font-size: 12px; color: #3370ff; word-break: break-all",
            },
            children: [{ type: "text", value: url }],
          });
        }
        out.push({
          type: "element",
          tagName: "section",
          properties: {
            style:
              "margin: 10px 0; padding: 12px 14px; border: 1px solid #e5e7eb; border-radius: 6px; background-color: #ffffff",
          },
          children: cardChildren,
        });
      } else {
        if (provider === "iframe") {
          recordWarning(ctx, "embed-downgraded-to-card");
        }
        const textBody: ElementContent[] = [
          {
            type: "element",
            tagName: "div",
            properties: { style: "font-size: 14px; font-weight: 600; color: #1f2329" },
            children: [{ type: "text", value: title }],
          },
        ];
        if (desc) {
          textBody.push({
            type: "element",
            tagName: "div",
            properties: { style: "margin-top: 4px; font-size: 12px; color: #666666" },
            children: [{ type: "text", value: desc }],
          });
        }
        const cardInner: ElementContent[] = [];
        if (coverImg) {
          cardInner.push({
            type: "element",
            tagName: "img",
            properties: {
              src: coverImg,
              alt: "",
              style: "flex-shrink: 0; width: 160px; max-width: 38%; object-fit: cover; margin: 0",
            },
            children: [],
          });
        }
        cardInner.push({
          type: "element",
          tagName: "div",
          properties: { style: "flex: 1; min-width: 0; padding: 12px 14px" },
          children: textBody,
        });

        const isHashAnchor = url.startsWith("#");
        out.push({
          type: "element",
          tagName: "div",
          properties: { style: "margin: 10px 0" },
          children: [
            url
              ? {
                  type: "element",
                  tagName: "a",
                  properties: {
                    href: url,
                    ...(!isHashAnchor
                      ? { target: "_blank", rel: ["noopener", "noreferrer", "nofollow"] }
                      : {}),
                    style:
                      "display: flex; overflow: hidden; color: inherit; text-decoration: none; border: 1px solid #e5e7eb; border-radius: 6px",
                  },
                  children: cardInner,
                }
              : {
                  type: "element",
                  tagName: "div",
                  properties: {
                    style:
                      "display: flex; overflow: hidden; border: 1px solid #e5e7eb; border-radius: 6px",
                  },
                  children: cardInner,
                },
          ],
        });
      }
      continue;
    }

    // 5. 多列布局 .column-layout
    if (dataType === "column-layout" || classes.includes("column-layout")) {
      recordWarning(ctx, "column-layout-converted-to-flex");
      const cols = node.children
        .filter((c): c is Element => c.type === "element")
        .map((col): Element => ({
          type: "element",
          tagName: isWechat ? "section" : "div",
          properties: { style: "flex: 1; min-width: 0" },
          children: convertNodesToPortable(col.children, ctx),
        }));
      out.push({
        type: "element",
        tagName: isWechat ? "section" : "div",
        properties: { style: "display: flex; gap: 16px; margin: 10px 0" },
        children: cols,
      });
      continue;
    }

    // 6. 任务列表 ul[data-type="taskList"]
    if (tag === "ul" && (dataType === "taskList" || classes.includes("task-list"))) {
      const items: ElementContent[] = [];
      for (const child of node.children) {
        if (child.type !== "element" || child.tagName.toLowerCase() !== "li") continue;
        const checked = String(child.properties?.dataChecked) === "true";
        const contentContainer = child.children.find(
          (c): c is Element => c.type === "element" && c.tagName.toLowerCase() === "div",
        );
        // 回退遍历 child.children 时必须剔除前置 <label><input></label>，防止渲染双复选框或在 wechat-mp 中泄漏 <input>
        const rawBodyNodes = contentContainer
          ? contentContainer.children
          : child.children.filter(
              (c) => !(c.type === "element" && c.tagName.toLowerCase() === "label"),
            );
        const bodyChildren = convertNodesToPortable(rawBodyNodes, ctx);

        if (isWechat) {
          recordWarning(ctx, "checkbox-replaced-with-glyph");
          items.push({
            type: "element",
            tagName: "li",
            properties: {
              style: `display: flex; gap: 8px; align-items: flex-start; margin: 4px 0; list-style: none${
                checked ? "; color: #8c8c8c; text-decoration: line-through" : ""
              }`,
            },
            children: [
              {
                type: "element",
                tagName: "span",
                properties: { style: "flex-shrink: 0" },
                children: [{ type: "text", value: checked ? "☑" : "☐" }],
              },
              {
                type: "element",
                tagName: "section",
                properties: { style: "flex: 1; min-width: 0" },
                children: bodyChildren,
              },
            ],
          });
        } else {
          items.push({
            type: "element",
            tagName: "li",
            properties: {
              style: `display: flex; gap: 8px; align-items: flex-start; margin: 4px 0; list-style: none${
                checked ? "; color: #8c8c8c; text-decoration: line-through" : ""
              }`,
            },
            children: [
              {
                type: "element",
                tagName: "input",
                properties: {
                  type: "checkbox",
                  disabled: true,
                  ...(checked ? { checked: true } : {}),
                  style: "margin-top: 4px",
                },
                children: [],
              },
              {
                type: "element",
                tagName: "div",
                properties: { style: "flex: 1; min-width: 0" },
                children: bodyChildren,
              },
            ],
          });
        }
      }

      out.push({
        type: "element",
        tagName: "ul",
        properties: { style: "padding-left: 0; margin: 0 0 12px; list-style: none" },
        children: items,
      });
      continue;
    }

    // 7. 视频 <video>
    if (tag === "video") {
      const src = typeof props.src === "string" ? props.src : "";
      if (isWechat) {
        recordWarning(ctx, "video-downgraded-to-card");
        out.push({
          type: "element",
          tagName: "section",
          properties: {
            style:
              "margin: 10px 0; padding: 12px 14px; border: 1px solid #e5e7eb; border-radius: 6px; background-color: #fafafa",
          },
          children: [
            {
              type: "element",
              tagName: "p",
              properties: { style: "margin: 0; font-size: 13px; font-weight: 600" },
              children: [{ type: "text", value: "▶ 视频内容（请点击或复制下方链接观看）" }],
            },
            {
              type: "element",
              tagName: "p",
              properties: {
                style: "margin: 4px 0 0; font-size: 12px; color: #3370ff; word-break: break-all",
              },
              children: [{ type: "text", value: src }],
            },
          ],
        });
        continue;
      }

      const align = normalizeSafeMediaAlign(props.dataAlign);
      delete props.dataAlign;
      delete props.className;
      const alignOverrides: Record<string, string> | undefined = align
        ? {
            display: "block",
            "margin-left": align === "center" || align === "right" ? "auto" : "0",
            "margin-right": align === "center" || align === "left" ? "auto" : "0",
          }
        : undefined;
      applyPortableStyle(props, { "max-width": "100%", margin: "10px 0" }, alignOverrides);
      out.push({
        type: "element",
        tagName: "video",
        properties: props,
        children: [],
      });
      continue;
    }

    // 8. 图片 <img>：保留既有 width / height 属性与 style，结构化合并对齐样式
    if (tag === "img") {
      const align = normalizeSafeMediaAlign(props.dataAlign);
      delete props.dataAlign;
      delete props.className;

      const existingMap = parseStyleMap(props.style);
      const hasExplicitWidthAttr = props.width !== undefined && !existingMap.has("width");
      const hasExplicitHeightAttr = props.height !== undefined && !existingMap.has("height");

      const defaults: Record<string, string> = {
        display: "block",
        "max-width": "100%",
        margin: "10px 0",
        ...(hasExplicitWidthAttr ? { width: `${props.width}px` } : {}),
        ...(hasExplicitHeightAttr
          ? { height: `${props.height}px` }
          : !existingMap.has("height")
            ? { height: "auto" }
            : {}),
      };

      const alignOverrides: Record<string, string> | undefined = align
        ? {
            display: "block",
            "margin-left": align === "center" || align === "right" ? "auto" : "0",
            "margin-right": align === "center" || align === "left" ? "auto" : "0",
          }
        : undefined;

      applyPortableStyle(props, defaults, alignOverrides);
      out.push({
        type: "element",
        tagName: "img",
        properties: props,
        children: [],
      });
      continue;
    }

    // 9. 表格包裹容器与 <table>
    if (tag === "div" && classes.includes("tableWrapper")) {
      const inner = convertNodesToPortable(node.children, ctx);
      out.push({
        type: "element",
        tagName: isWechat ? "section" : "div",
        properties: { style: "max-width: 100%; overflow-x: auto; margin: 12px 0" },
        children: inner,
      });
      continue;
    }

    if (tag === "table") {
      const clonedTable: Element = {
        type: "element",
        tagName: "table",
        properties: { ...props },
        children: convertNodesToPortable(node.children, ctx),
      };
      inlineTableWidthsAndStyles(clonedTable);
      out.push(clonedTable);
      continue;
    }

    // 10. Mention 胶囊与普通超链接 <a>
    if (dataType === "mention" || classes.includes("mention-pill")) {
      const children = convertNodesToPortable(node.children, ctx);
      if (
        tag === "a" &&
        isWechat &&
        typeof props.href === "string" &&
        !props.href.startsWith("#")
      ) {
        recordWarning(ctx, "external-link-href-stripped");
        out.push({
          type: "element",
          tagName: "span",
          properties: {
            style:
              "display: inline; padding: 0 6px 1px; font-weight: 500; color: #3370ff; background-color: rgba(51, 112, 255, 0.1); border-radius: 4px",
          },
          children,
        });
        continue;
      }
      delete props.className;
      delete props.dataType;
      delete props.dataId;
      delete props.dataLabel;
      delete props.dataMentionType;
      applyPortableStyle(props, {
        display: "inline",
        padding: "0 6px 1px",
        "font-weight": "500",
        color: "#3370ff",
        "text-decoration": "none",
        "background-color": "rgba(51, 112, 255, 0.1)",
        "border-radius": "4px",
      });
      out.push({
        type: "element",
        tagName: tag,
        properties: props,
        children,
      });
      continue;
    }

    if (tag === "a") {
      const children = convertNodesToPortable(node.children, ctx);
      if (isWechat && typeof props.href === "string" && !props.href.startsWith("#")) {
        recordWarning(ctx, "external-link-href-stripped");
        out.push({
          type: "element",
          tagName: "span",
          properties: {
            style: "color: #3370ff; text-decoration: underline; word-break: break-word",
          },
          children,
        });
        continue;
      }
      delete props.className;
      applyPortableStyle(props, {
        color: "#3370ff",
        "text-decoration": "underline",
        "word-break": "break-word",
      });
      out.push({
        type: "element",
        tagName: "a",
        properties: props,
        children,
      });
      continue;
    }

    // 11. 常规排版元素内联样式补齐
    const convertedChildren = convertNodesToPortable(node.children, ctx);
    delete props.className;
    delete props.dataType;

    if (Object.hasOwn(HEADING_FONT_SIZES, tag)) {
      if (isWechat) delete props.id;
      applyPortableStyle(props, {
        margin: "18px 0 8px",
        "font-size": HEADING_FONT_SIZES[tag],
        "font-weight": "600",
        "line-height": "1.35",
      });
    } else if (tag === "p") {
      applyPortableStyle(props, { margin: "0 0 10px", "line-height": "1.7" });
    } else if (tag === "blockquote") {
      applyPortableStyle(props, {
        margin: "12px 0",
        "padding-left": "12px",
        color: "#666666",
        "background-color": "#f9fafb",
        "border-left": "3px solid #3370ff",
      });
    } else if (tag === "pre") {
      applyPortableStyle(props, {
        margin: "12px 0",
        padding: "14px 16px",
        "overflow-x": "auto",
        "font-family": "monospace",
        "font-size": "13px",
        "line-height": "1.5",
        color: "#d4d4d4",
        "background-color": "#1e1e1e",
        "border-radius": "6px",
      });
    } else if (tag === "code") {
      const parentIsPre = node.properties?.className
        ? getClasses(node).some((c) => c.startsWith("language-"))
        : false;
      if (!parentIsPre) {
        applyPortableStyle(props, {
          padding: "2px 5px",
          "font-family": "monospace",
          "font-size": "0.9em",
          "background-color": "#f5f5f5",
          "border-radius": "3px",
        });
      }
    } else if (tag === "mark") {
      const customMarkBg = normalizeSafeCssColor(props.dataColor) ?? undefined;
      delete props.dataColor;
      applyPortableStyle(props, {
        padding: "0 2px",
        "background-color": customMarkBg ?? "#fff3ca",
        "border-radius": "2px",
      });
    } else if (tag === "hr") {
      applyPortableStyle(props, {
        margin: "16px 0",
        border: "none",
        "border-top": "1px solid #e5e7eb",
      });
    } else if (tag === "ul" || tag === "ol") {
      applyPortableStyle(props, {
        margin: "0 0 12px",
        "padding-left": "22px",
      });
    } else if (tag === "li") {
      applyPortableStyle(props, { margin: "4px 0" });
    }

    // 修正 <pre><code> 子元素不应带行内浅灰背景
    if (tag === "pre") {
      for (const child of convertedChildren) {
        if (child.type === "element" && child.tagName.toLowerCase() === "code") {
          child.properties = {
            style: "font-family: inherit; background: transparent; padding: 0",
          };
        }
      }
    }

    out.push({
      type: "element",
      tagName: tag,
      properties: props,
      children: convertedChildren,
    });
  }

  return out;
}

/**
 * 将编辑器产出的 HTML 安全转换为脱离编辑器样式表亦可跨端展示的自包含便携 HTML，
 * 并返回明确的有损降级 `warnings` 诊断清单。
 */
export function toPortableHtml(
  html: string | null | undefined,
  options?: ToPortableHtmlOptions,
): ToPortableHtmlResult {
  if (typeof html !== "string" || html.length === 0) {
    return { html: "", warnings: [] };
  }

  const target: PortableHtmlTarget = options?.target ?? "web-portable";
  const headingIdPrefix =
    options?.headingIdPrefix !== undefined
      ? options.headingIdPrefix
      : target === "wechat-mp"
        ? false
        : "ye-p-";

  const cleanTree = sanitizeHtmlToHast(html, { keepHeadingAnchors: Boolean(headingIdPrefix) });
  const structuredTree = transformStaticHast(cleanTree, {
    headingIdPrefix,
    allowEmbedIframe: false,
  });

  const walkCtx: PortableWalkCtx = {
    target,
    warningCounts: new Map<PortableHtmlWarningCode, number>(),
  };

  const portableTree: Root = {
    type: "root",
    children: convertNodesToPortable(structuredTree.children, walkCtx),
  };

  const warnings: PortableHtmlWarning[] = [];
  for (const [code, count] of walkCtx.warningCounts.entries()) {
    warnings.push({
      code,
      message: WARNING_MESSAGES[code],
      count,
    });
  }

  return {
    html: serializeHastToHtml(portableTree),
    warnings,
  };
}
