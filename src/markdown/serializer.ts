import { normalizeSafeMediaUrl, normalizeSafeUrl } from "@/content/security/safeUrl";

import type { CalloutAlertKind } from "./mdast";
import type {
  MarkdownProfile,
  MarkdownTransformWarning,
  MarkdownWarningCode,
  SerializeMarkdownOptions,
  SerializeMarkdownResult,
} from "./types";
import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

const COLOR_TO_ALERT_KIND: Record<string, [CalloutAlertKind, string, boolean]> = {
  blue: ["NOTE", "ℹ️", true],
  default: ["NOTE", "💡", false],
  gray: ["NOTE", "💬", false],
  green: ["TIP", "✅", true],
  purple: ["IMPORTANT", "🔮", true],
  orange: ["WARNING", "⚠️", true],
  yellow: ["WARNING", "⭐", false],
  brown: ["NOTE", "📦", false],
  red: ["CAUTION", "🚨", true],
  pink: ["IMPORTANT", "🌸", false],
};

interface SerializerContext {
  profile: MarkdownProfile;
  warnings: MarkdownTransformWarning[];
  inTableCell: boolean;
}

function addWarning(
  ctx: SerializerContext,
  code: MarkdownWarningCode,
  path: string,
  nodeOrMark: string,
  message = `${code}: ${nodeOrMark}`,
): void {
  ctx.warnings.push({ code, path, nodeOrMark, message });
}

function isProseMirrorNode(input: ProseMirrorNode | JSONContent): input is ProseMirrorNode {
  return (
    typeof (input as ProseMirrorNode).toJSON === "function" &&
    "type" in input &&
    typeof (input as ProseMirrorNode).type === "object"
  );
}

function toNormalizedJson(input: ProseMirrorNode | JSONContent): JSONContent {
  return isProseMirrorNode(input) ? (input.toJSON() as JSONContent) : input;
}

const MAX_TABLE_SPAN = 128;

function formatMarkdownDestination(url: string): string {
  const safe = url.replace(/</g, "%3C").replace(/>/g, "%3E");
  return /[\s()]/.test(safe) ? `<${safe}>` : safe;
}

function sanitizeInlineBracketText(raw: string, inTableCell: boolean): string {
  const out = raw.replace(/\r?\n/g, " ").replace(/([[\]\\<])/g, "\\$1");
  return inTableCell ? out.replace(/\|/g, "\\|") : out;
}

function sanitizeMarkdownTitle(raw: string): string {
  return raw.replace(/\r?\n/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function escapeMarkdownText(raw: string, inTableCell: boolean): string {
  let out = raw
    .replace(/([\\<`*~[\]$])/g, "\\$1")
    .replace(/(^|[\s([\-])_/g, "$1\\_")
    .replace(/_($|[\s).,!?:;\-])/g, "\\_$1")
    .replace(/^(\s*)(#{1,6}\s|>|\d+[.)]\s|[-+]\s)/gm, "$1\\$2")
    .replace(/^( {0,3})((?:-[ \t]*){2,}|=+)(?=[ \t]*$)/gm, "$1\\$2");

  if (inTableCell) out = out.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  return out;
}

function wrapInlineCodeSpan(codeText: string, inTableCell: boolean): string {
  const clean = inTableCell ? codeText.replace(/\r?\n/g, " ") : codeText;
  let maxTicks = 0;
  for (const m of clean.matchAll(/`+/g)) {
    if (m[0].length > maxTicks) maxTicks = m[0].length;
  }
  const fence = "`".repeat(maxTicks + 1);
  const needsPadding =
    clean.startsWith("`") ||
    clean.endsWith("`") ||
    (clean.startsWith(" ") && clean.endsWith(" ") && clean.trim().length > 0);
  return needsPadding ? `${fence} ${clean} ${fence}` : `${fence}${clean}${fence}`;
}

function computeCodeBlockFence(code: string): string {
  let maxTicks = 2;
  for (const m of code.matchAll(/`{3,}/g)) {
    if (m[0].length > maxTicks) maxTicks = m[0].length;
  }
  return "`".repeat(maxTicks + 1);
}

interface NormalizedMark {
  type: string;
  attrs?: Record<string, unknown>;
}

function normalizeMarks(rawMarks: JSONContent["marks"]): NormalizedMark[] {
  if (!rawMarks || rawMarks.length === 0) return [];
  return rawMarks.map((m) =>
    typeof m === "string"
      ? { type: m }
      : { type: m.type, attrs: (m.attrs as Record<string, unknown> | undefined) ?? undefined },
  );
}

function serializeInlineNode(ctx: SerializerContext, node: JSONContent, path: string): string {
  const type = node.type ?? "text";

  if (type === "hardBreak") {
    return ctx.inTableCell ? " " : "  \n";
  }

  if (type === "math") {
    const latex = String(node.attrs?.latex ?? "").trim();
    const isBlock = Boolean(node.attrs?.block);
    if (!latex) return "";
    if (ctx.inTableCell) {
      const compact = latex.replace(/\r?\n/g, " ");
      return isBlock ? `$$${compact}$$` : `$${compact}$`;
    }
    return isBlock ? `$$${latex}$$` : `$${latex}$`;
  }

  if (type === "image") {
    const rawSrc = String(node.attrs?.src ?? "");
    const alt = sanitizeInlineBracketText(String(node.attrs?.alt ?? ""), ctx.inTableCell);
    const title = node.attrs?.title ? sanitizeMarkdownTitle(String(node.attrs.title)) : "";

    if (ctx.profile === "ai-strict") {
      addWarning(ctx, "STRICT_MEDIA_STRIPPED", path, "image");
      return alt ? `[${alt}]` : "";
    }
    const safeSrc = normalizeSafeMediaUrl(rawSrc, "image", { surface: "static" });
    if (!safeSrc) {
      addWarning(ctx, "UNSAFE_MEDIA_URL_REJECTED", path, "image");
      return alt ? `[${alt}]` : "";
    }
    if (node.attrs?.width || node.attrs?.height || node.attrs?.align) {
      addWarning(ctx, "LOSSY_IMAGE_ATTRS", path, "image");
    }
    const formattedDest = formatMarkdownDestination(safeSrc);
    return title ? `![${alt}](${formattedDest} "${title}")` : `![${alt}](${formattedDest})`;
  }

  if (type === "mention") {
    const rawLabel = String(node.attrs?.label ?? node.attrs?.id ?? "").replace(/\r?\n/g, " ");
    const label = sanitizeInlineBracketText(rawLabel, ctx.inTableCell);
    addWarning(ctx, "LOSSY_MENTION_METADATA", path, "mention");
    return `@${label}`;
  }

  if (type !== "text") {
    return node.content?.length
      ? serializeInlineSequence(ctx, node.content, `${path}.content`)
      : "";
  }

  const rawText = node.text ?? "";
  if (!rawText) return "";

  const effective = extractEffectiveInlineMarks(ctx, node.marks, path);
  return formatTextWithEffectiveMarks(rawText, effective, ctx.inTableCell);
}

interface EffectiveGfmMarks {
  hasCode: boolean;
  hasBold: boolean;
  hasItalic: boolean;
  hasStrike: boolean;
  linkHref: string | null;
}

function sameEffectiveGfmMarks(a: EffectiveGfmMarks, b: EffectiveGfmMarks): boolean {
  if (a.hasCode !== b.hasCode || a.linkHref !== b.linkHref) return false;
  if (a.hasCode) return true;
  return a.hasBold === b.hasBold && a.hasItalic === b.hasItalic && a.hasStrike === b.hasStrike;
}

function extractEffectiveInlineMarks(
  ctx: SerializerContext,
  rawMarks: JSONContent["marks"],
  path: string,
): EffectiveGfmMarks {
  const effective: EffectiveGfmMarks = {
    hasCode: false,
    hasBold: false,
    hasItalic: false,
    hasStrike: false,
    linkHref: null,
  };

  for (const mark of normalizeMarks(rawMarks)) {
    const t = mark.type;
    if (t === "code") effective.hasCode = true;
    else if (t === "bold") effective.hasBold = true;
    else if (t === "italic") effective.hasItalic = true;
    else if (t === "strike") effective.hasStrike = true;
    else if (t === "link") {
      const href = typeof mark.attrs?.href === "string" ? mark.attrs.href : "";
      const safe = normalizeSafeUrl(href);
      if (safe) effective.linkHref = safe;
      else addWarning(ctx, "UNSAFE_LINK_URL_STRIPPED", path, "link");
    } else if (
      t === "underline" ||
      t === "subscript" ||
      t === "superscript" ||
      t === "highlight" ||
      (t === "textStyle" && (mark.attrs?.color || mark.attrs?.fontSize || mark.attrs?.fontFamily))
    ) {
      addWarning(ctx, "LOSSY_VISUAL_MARK", path, t);
    }
  }
  return effective;
}

function formatTextWithEffectiveMarks(
  rawText: string,
  effective: EffectiveGfmMarks,
  inTableCell: boolean,
): string {
  if (!rawText) return "";

  if (effective.hasCode) {
    const codeSpan = wrapInlineCodeSpan(rawText, inTableCell);
    if (effective.linkHref) {
      return `[${codeSpan}](${formatMarkdownDestination(effective.linkHref)})`;
    }
    return codeSpan;
  }

  const leadingSpace = /^\s+/.exec(rawText)?.[0] ?? "";
  const trailingSpace = rawText.trim().length > 0 ? (/\s+$/.exec(rawText)?.[0] ?? "") : "";
  const coreRaw =
    rawText.trim().length > 0
      ? rawText.slice(leadingSpace.length, rawText.length - trailingSpace.length)
      : "";

  if (!coreRaw) {
    return inTableCell ? rawText.replace(/\r?\n/g, " ") : rawText;
  }

  let formatted = escapeMarkdownText(coreRaw, inTableCell);
  if (effective.hasStrike) formatted = `~~${formatted}~~`;
  if (effective.hasBold && effective.hasItalic) formatted = `***${formatted}***`;
  else if (effective.hasBold) formatted = `**${formatted}**`;
  else if (effective.hasItalic) formatted = `*${formatted}*`;

  if (effective.linkHref) {
    return `${leadingSpace}[${formatted}](${formatMarkdownDestination(effective.linkHref)})${trailingSpace}`;
  }

  return `${leadingSpace}${formatted}${trailingSpace}`;
}

function serializeInlineSequence(
  ctx: SerializerContext,
  content: JSONContent[] | undefined,
  basePath: string,
): string {
  if (!content || content.length === 0) return "";
  const out: string[] = [];
  let pendingText = "";
  let pendingMarks: EffectiveGfmMarks | null = null;

  const flushPendingText = () => {
    if (pendingMarks && pendingText) {
      out.push(formatTextWithEffectiveMarks(pendingText, pendingMarks, ctx.inTableCell));
    }
    pendingText = "";
    pendingMarks = null;
  };

  for (let idx = 0; idx < content.length; idx += 1) {
    const child = content[idx];
    const childPath = `${basePath}[${idx}]`;
    const type = child.type ?? "text";

    if (type === "text") {
      const rawText = child.text ?? "";
      if (!rawText) continue;
      const eff = extractEffectiveInlineMarks(ctx, child.marks, childPath);
      if (pendingMarks && sameEffectiveGfmMarks(pendingMarks, eff)) {
        pendingText += rawText;
      } else {
        flushPendingText();
        pendingText = rawText;
        pendingMarks = eff;
      }
      continue;
    }

    flushPendingText();
    out.push(serializeInlineNode(ctx, child, childPath));
  }

  flushPendingText();
  return out.join("");
}

function checkBlockVisualStyleLoss(
  ctx: SerializerContext,
  node: JSONContent,
  path: string,
  allowTextAlign = false,
): void {
  const attrs = node.attrs ?? {};
  if (attrs.lineHeight) addWarning(ctx, "LOSSY_BLOCK_STYLE", path, node.type ?? "block");
  if (!allowTextAlign && attrs.textAlign && attrs.textAlign !== "left") {
    addWarning(ctx, "LOSSY_BLOCK_STYLE", path, node.type ?? "block");
  }
}

function prefixLines(text: string, firstPrefix: string, restPrefix: string): string {
  return text
    .split("\n")
    .map((line, idx) => {
      const p = idx === 0 ? firstPrefix : restPrefix;
      return line ? `${p}${line}` : p.trimEnd();
    })
    .join("\n");
}

function flattenCellBlocksToInlineText(
  ctx: SerializerContext,
  cell: JSONContent,
  cellPath: string,
): string {
  const blocks = cell.content ?? [];
  if (blocks.length > 1) {
    addWarning(ctx, "LOSSY_TABLE_STRUCTURE", cellPath, cell.type ?? "tableCell");
  }
  const cellCtx: SerializerContext = { ...ctx, inTableCell: true };
  return blocks
    .map((b, idx) => {
      const bPath = `${cellPath}.content[${idx}]`;
      if (b.type === "paragraph" || b.type === "heading") {
        return serializeInlineSequence(cellCtx, b.content, `${bPath}.content`).trim();
      }
      if (b.type === "image") {
        return serializeInlineNode(cellCtx, b, bPath);
      }
      addWarning(ctx, "LOSSY_TABLE_STRUCTURE", bPath, b.type ?? "block");
      if (b.type === "codeBlock") {
        return wrapInlineCodeSpan((b.content ?? []).map((t) => t.text ?? "").join(""), true);
      }
      return serializeBlockNode(cellCtx, b, bPath)
        .replace(/\r?\n+/g, " ")
        .replace(/\|/g, "\\|")
        .trim();
    })
    .filter(Boolean)
    .join(" ");
}

function serializeTableNode(ctx: SerializerContext, table: JSONContent, path: string): string {
  const rawRows = (table.content ?? []).filter((r) => r.type === "tableRow");
  if (rawRows.length === 0) return "";
  type Align = "left" | "center" | "right" | null;
  const grid: Array<Array<{ text: string; align: Align } | null>> = [];
  let maxCols = 0;

  rawRows.forEach((row, rIdx) => {
    grid[rIdx] ??= [];
    let colCursor = 0;
    (row.content ?? []).forEach((cell, cIdx) => {
      while (grid[rIdx][colCursor]) colCursor += 1;
      const cellPath = `${path}.rows[${rIdx}].cells[${cIdx}]`;
      const cellName = cell.type ?? "tableCell";
      const attrs = cell.attrs ?? {};
      const colspan = Math.min(MAX_TABLE_SPAN, Math.max(1, Math.trunc(Number(attrs.colspan) || 1)));
      const rowspan = Math.min(MAX_TABLE_SPAN, Math.max(1, Math.trunc(Number(attrs.rowspan) || 1)));
      if (colspan > 1 || rowspan > 1) addWarning(ctx, "LOSSY_TABLE_STRUCTURE", cellPath, cellName);
      if (attrs.backgroundColor) addWarning(ctx, "LOSSY_TABLE_STYLE", cellPath, cellName);
      if (Array.isArray(attrs.colwidth) && attrs.colwidth.length > 0) {
        addWarning(ctx, "LOSSY_TABLE_STYLE", cellPath, cellName);
      }
      const rawAlign = attrs.textAlign ?? attrs.align ?? cell.content?.[0]?.attrs?.textAlign;
      const align: Align =
        rawAlign === "left" || rawAlign === "center" || rawAlign === "right" ? rawAlign : null;
      const text = flattenCellBlocksToInlineText(ctx, cell, cellPath);

      for (let dr = 0; dr < rowspan; dr += 1) {
        const targetRow = (grid[rIdx + dr] ??= []);
        for (let dc = 0; dc < colspan; dc += 1) {
          targetRow[colCursor + dc] = { text: dr === 0 && dc === 0 ? text : "", align };
          maxCols = Math.max(maxCols, colCursor + dc + 1);
        }
      }
      colCursor += colspan;
    });
  });

  if (maxCols === 0) return "";
  const formatRow = (r: number) =>
    `| ${Array.from({ length: maxCols }, (_, c) => grid[r]?.[c]?.text ?? "").join(" | ")} |`;
  const delims = Array.from({ length: maxCols }, (_, c) => {
    const a = grid.find((row) => row?.[c]?.align)?.[c]?.align;
    return a === "center" ? ":---:" : a === "right" ? "---:" : a === "left" ? ":---" : "---";
  });
  return [
    formatRow(0),
    `| ${delims.join(" | ")} |`,
    ...Array.from({ length: grid.length - 1 }, (_, i) => formatRow(i + 1)),
  ].join("\n");
}

function serializeBlockNode(ctx: SerializerContext, node: JSONContent, path: string): string {
  const type = node.type ?? "paragraph";

  switch (type) {
    case "paragraph": {
      checkBlockVisualStyleLoss(ctx, node, path);
      if (
        !ctx.inTableCell &&
        node.content?.length === 1 &&
        node.content[0].type === "math" &&
        Boolean(node.content[0].attrs?.block)
      ) {
        const latex = String(node.content[0].attrs?.latex ?? "").trim();
        return latex ? `$$\n${latex}\n$$` : "";
      }
      return serializeInlineSequence(ctx, node.content, `${path}.content`);
    }

    case "heading": {
      checkBlockVisualStyleLoss(ctx, node, path);
      const rawLevel = Number(node.attrs?.level) || 1;
      const level = Math.min(6, Math.max(1, rawLevel));
      const hashes = "#".repeat(level);
      const text = serializeInlineSequence(ctx, node.content, `${path}.content`).trim();
      return text ? `${hashes} ${text}` : hashes;
    }

    case "codeBlock": {
      const lang = typeof node.attrs?.language === "string" ? node.attrs.language.trim() : "";
      const code = (node.content ?? []).map((child) => child.text ?? "").join("");
      const fence = computeCodeBlockFence(code);
      return `${fence}${lang}\n${code}\n${fence}`;
    }

    case "horizontalRule": {
      return "---";
    }

    case "blockquote": {
      const inner = serializeBlockSequence(ctx, node.content, `${path}.content`);
      if (!inner) return ">";
      return inner
        .split("\n")
        .map((line) => (line.length > 0 ? `> ${line}` : ">"))
        .join("\n");
    }

    case "callout": {
      const [kind, defaultIcon, exact] =
        COLOR_TO_ALERT_KIND[String(node.attrs?.color ?? "default")] ?? COLOR_TO_ALERT_KIND.default;
      if (!exact || String(node.attrs?.icon ?? "💡") !== defaultIcon) {
        addWarning(ctx, "LOSSY_CALLOUT_ATTRS", path, "callout", `Callout mapped to [!${kind}]`);
      }
      const inner = serializeBlockSequence(ctx, node.content, `${path}.content`);
      return [`[!${kind}]`, ...(inner ? inner.split("\n") : [])]
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    }

    case "toggleBlock":
      addWarning(ctx, "LOSSY_TOGGLE_FLATTENED", path, "toggleBlock");
      return serializeBlockSequence(ctx, node.content, `${path}.content`);

    case "columnLayout": {
      const cols = (node.content ?? []).filter((c) => c.type === "column");
      addWarning(ctx, "LOSSY_COLUMN_FLATTENED", path, "columnLayout");
      return cols
        .map((col, idx) => serializeBlockSequence(ctx, col.content, `${path}.columns[${idx}]`))
        .filter(Boolean)
        .join("\n\n");
    }

    case "column": {
      return serializeBlockSequence(ctx, node.content, `${path}.content`);
    }

    case "bulletList":
    case "orderedList":
    case "taskList": {
      const isTask = type === "taskList";
      const isOrdered = type === "orderedList";
      const start = isOrdered ? Math.max(1, Number(node.attrs?.start) || 1) : 1;
      const itemType = isTask ? "taskItem" : "listItem";
      return (node.content ?? [])
        .filter((it) => it.type === itemType)
        .map((item, idx) => {
          const marker = isTask
            ? item.attrs?.checked
              ? "- [x] "
              : "- [ ] "
            : isOrdered
              ? `${start + idx}. `
              : "- ";
          const body = serializeListItemContent(ctx, item.content, `${path}.items[${idx}]`);
          return prefixLines(body, marker, isOrdered ? " ".repeat(marker.length) : "  ");
        })
        .join("\n");
    }

    case "table": {
      return serializeTableNode(ctx, node, path);
    }

    case "image": {
      return serializeInlineNode(ctx, node, path);
    }

    case "video":
    case "embed": {
      const isVideo = type === "video";
      const rawUrl = String(isVideo ? (node.attrs?.src ?? "") : (node.attrs?.url ?? ""));
      if (ctx.profile === "ai-strict") {
        addWarning(ctx, "STRICT_MEDIA_STRIPPED", path, type);
        return "";
      }
      const safeUrl = isVideo
        ? normalizeSafeMediaUrl(rawUrl, "video", { surface: "static" })
        : normalizeSafeUrl(rawUrl);
      if (!safeUrl) {
        addWarning(
          ctx,
          isVideo ? "UNSAFE_MEDIA_URL_REJECTED" : "UNSAFE_LINK_URL_STRIPPED",
          path,
          type,
        );
        return "";
      }
      addWarning(ctx, "LOSSY_MEDIA_DOWNGRADED", path, type);
      if (isVideo && /^data:/i.test(safeUrl)) return "[video]";
      const destUrl =
        isVideo && !/^(?:[a-z][a-z0-9+.-]*:|\/|\.\.?\/|[#?])/i.test(safeUrl)
          ? `./${safeUrl}`
          : safeUrl;
      const label = isVideo ? destUrl : String(node.attrs?.title ?? "").trim() || destUrl;
      return `[${sanitizeInlineBracketText(label, ctx.inTableCell)}](${formatMarkdownDestination(destUrl)})`;
    }

    default: {
      if (node.content?.length) {
        return serializeBlockSequence(ctx, node.content, `${path}.content`);
      }
      return "";
    }
  }
}

function serializeListItemContent(
  ctx: SerializerContext,
  blocks: JSONContent[] | undefined,
  basePath: string,
): string {
  if (!blocks || blocks.length === 0) return "";
  const parts: string[] = [];
  blocks.forEach((block, idx) => {
    const rendered = serializeBlockNode(ctx, block, `${basePath}[${idx}]`);
    if (idx === 0) {
      parts.push(rendered);
      return;
    }
    const prev = blocks[idx - 1];
    const isTightSubList =
      prev?.type === "paragraph" &&
      (block.type === "bulletList" || block.type === "orderedList" || block.type === "taskList");
    parts.push(isTightSubList ? rendered : `\n${rendered}`);
  });
  return parts.join("\n");
}

function serializeBlockSequence(
  ctx: SerializerContext,
  blocks: JSONContent[] | undefined,
  basePath: string,
): string {
  if (!blocks || blocks.length === 0) return "";
  const renderedBlocks: string[] = [];
  blocks.forEach((block, idx) => {
    const text = serializeBlockNode(ctx, block, `${basePath}[${idx}]`);
    if (
      text.length > 0 ||
      (block.type === "paragraph" && blocks.length > 1 && idx < blocks.length - 1)
    ) {
      renderedBlocks.push(text);
    }
  });
  return renderedBlocks.join("\n\n").trim();
}

export function serializeDocToMarkdown(
  docOrJson: ProseMirrorNode | JSONContent,
  options: SerializeMarkdownOptions = {},
): SerializeMarkdownResult {
  const root = toNormalizedJson(docOrJson);
  const ctx: SerializerContext = {
    profile: options.profile ?? "default",
    warnings: [],
    inTableCell: false,
  };
  const blocks = root.type === "doc" ? (root.content ?? []) : [root];
  return { markdown: serializeBlockSequence(ctx, blocks, "doc.content"), warnings: ctx.warnings };
}
