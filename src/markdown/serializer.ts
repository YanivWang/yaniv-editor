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

const COLOR_TO_ALERT_KIND: Record<
  string,
  { kind: CalloutAlertKind; defaultIcon: string; exact: boolean }
> = {
  blue: { kind: "NOTE", defaultIcon: "ℹ️", exact: true },
  default: { kind: "NOTE", defaultIcon: "💡", exact: false },
  gray: { kind: "NOTE", defaultIcon: "💬", exact: false },
  green: { kind: "TIP", defaultIcon: "✅", exact: true },
  purple: { kind: "IMPORTANT", defaultIcon: "🔮", exact: true },
  orange: { kind: "WARNING", defaultIcon: "⚠️", exact: true },
  yellow: { kind: "WARNING", defaultIcon: "⭐", exact: false },
  brown: { kind: "NOTE", defaultIcon: "📦", exact: false },
  red: { kind: "CAUTION", defaultIcon: "🚨", exact: true },
  pink: { kind: "IMPORTANT", defaultIcon: "🌸", exact: false },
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
  message: string,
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

/**
 * 转义普通文本中的特殊 Markdown 语法字符（防回读时误触发标签/格式或 HTML 混淆）。
 */
function escapeMarkdownText(raw: string, inTableCell: boolean): string {
  let out = raw
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\*/g, "\\*")
    .replace(/~/g, "\\~")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/\$/g, "\\$");

  // 词首或空白后的 `_` 转义，词中下划线（如 `foo_bar`）保持可读不转义
  out = out.replace(/(^|[\s([\-])_/g, "$1\\_").replace(/_($|[\s).,!?:;\-])/g, "\\_$1");

  // 保护行首可能被解析为块级标记的前缀
  out = out.replace(/^(\s*)(#{1,6}\s|>|\d+[.)]\s|[-+]\s)/gm, "$1\\$2");

  if (inTableCell) {
    out = out.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  }
  return out;
}

function wrapInlineCodeSpan(codeText: string, inTableCell: boolean): string {
  const clean = inTableCell ? codeText.replace(/\r?\n/g, " ") : codeText;
  // 计算文本内最长连续反引号长度 N，使用 N+1 个反引号包裹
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
    const alt = String(node.attrs?.alt ?? "").replace(/([[\]\\])/g, "\\$1");
    const title = node.attrs?.title ? String(node.attrs.title).replace(/"/g, '\\"') : "";

    if (ctx.profile === "ai-strict") {
      addWarning(ctx, "STRICT_MEDIA_STRIPPED", path, "image", "ai-strict 策略已剥离写出图片 URL");
      return alt ? `[${alt}]` : "";
    }

    const safeSrc = normalizeSafeMediaUrl(rawSrc, "image", { surface: "static" });
    if (!safeSrc) {
      addWarning(
        ctx,
        "UNSAFE_MEDIA_URL_REJECTED",
        path,
        "image",
        `已拒绝写出非静态安全图片地址 "${rawSrc}"`,
      );
      return alt ? `[${alt}]` : "";
    }

    const hasCustomDimsOrAlign = Boolean(
      node.attrs?.width || node.attrs?.height || node.attrs?.align,
    );
    if (hasCustomDimsOrAlign) {
      addWarning(
        ctx,
        "LOSSY_IMAGE_ATTRS",
        path,
        "image",
        `标准 GFM 图片语法不保留自定义尺寸/对齐属性 (width=${String(node.attrs?.width ?? "auto")}, height=${String(node.attrs?.height ?? "auto")}, align=${String(node.attrs?.align ?? "none")})`,
      );
    }

    const formattedDest = /[\s()]/.test(safeSrc) ? `<${safeSrc}>` : safeSrc;
    return title ? `![${alt}](${formattedDest} "${title}")` : `![${alt}](${formattedDest})`;
  }

  if (type === "mention") {
    const label = String(node.attrs?.label ?? node.attrs?.id ?? "");
    addWarning(
      ctx,
      "LOSSY_MENTION_METADATA",
      path,
      "mention",
      `Mention (@${label}) 写出为纯文本，用户/页面 ID (${String(node.attrs?.id ?? "")}) 与类型元数据不可逆损失`,
    );
    return `@${label}`;
  }

  if (type !== "text") {
    // 未知或未来扩展行内节点：递归序列化其子内容
    if (node.content?.length) {
      return serializeInlineSequence(ctx, node.content, `${path}.content`);
    }
    return "";
  }

  const rawText = node.text ?? "";
  if (!rawText) return "";

  const marks = normalizeMarks(node.marks);
  let hasCode = false;
  let hasBold = false;
  let hasItalic = false;
  let hasStrike = false;
  let linkHref: string | null = null;

  for (const mark of marks) {
    switch (mark.type) {
      case "aiHighlight":
        // 历史落库遗留临时 AI 建议标记：静默无损解包，不报警告也不输出 HTML
        break;
      case "code":
        hasCode = true;
        break;
      case "bold":
        hasBold = true;
        break;
      case "italic":
        hasItalic = true;
        break;
      case "strike":
        hasStrike = true;
        break;
      case "link": {
        const candidateHref = typeof mark.attrs?.href === "string" ? mark.attrs.href : "";
        const safe = normalizeSafeUrl(candidateHref);
        if (safe) {
          linkHref = safe;
        } else {
          addWarning(
            ctx,
            "UNSAFE_LINK_URL_STRIPPED",
            path,
            "link",
            `已剥离非安全链接地址 "${candidateHref}"`,
          );
        }
        break;
      }
      case "underline":
      case "subscript":
      case "superscript":
      case "highlight":
      case "textStyle": {
        if (mark.type === "textStyle") {
          const hasAnyVisual = Boolean(
            mark.attrs?.color || mark.attrs?.fontSize || mark.attrs?.fontFamily,
          );
          if (!hasAnyVisual) break;
        }
        addWarning(
          ctx,
          "LOSSY_VISUAL_MARK",
          path,
          mark.type,
          `标准 GFM Markdown 已剥离纯视觉样式 Mark "${mark.type}" 并保留核心文本`,
        );
        break;
      }
      default:
        break;
    }
  }

  if (hasCode) {
    const codeSpan = wrapInlineCodeSpan(rawText, ctx.inTableCell);
    if (linkHref) {
      const dest = /[\s()]/.test(linkHref) ? `<${linkHref}>` : linkHref;
      return `[${codeSpan}](${dest})`;
    }
    return codeSpan;
  }

  // 处理前后空白外提：Markdown `** text **` 无法识别为加粗，需提为 ` **text** `
  const leadingSpace = /^\s+/.exec(rawText)?.[0] ?? "";
  const trailingSpace = rawText.trim().length > 0 ? (/\s+$/.exec(rawText)?.[0] ?? "") : "";
  const coreRaw =
    rawText.trim().length > 0
      ? rawText.slice(leadingSpace.length, rawText.length - trailingSpace.length)
      : "";

  if (!coreRaw) {
    return ctx.inTableCell ? rawText.replace(/\r?\n/g, " ") : rawText;
  }

  let formatted = escapeMarkdownText(coreRaw, ctx.inTableCell);
  if (hasStrike) formatted = `~~${formatted}~~`;
  if (hasBold && hasItalic) formatted = `***${formatted}***`;
  else if (hasBold) formatted = `**${formatted}**`;
  else if (hasItalic) formatted = `*${formatted}*`;

  if (linkHref) {
    const dest = /[\s()]/.test(linkHref) ? `<${linkHref}>` : linkHref;
    return `${leadingSpace}[${formatted}](${dest})${trailingSpace}`;
  }

  return `${leadingSpace}${formatted}${trailingSpace}`;
}

function serializeInlineSequence(
  ctx: SerializerContext,
  content: JSONContent[] | undefined,
  basePath: string,
): string {
  if (!content || content.length === 0) return "";
  return content
    .map((child, idx) => serializeInlineNode(ctx, child, `${basePath}[${idx}]`))
    .join("");
}

function checkBlockVisualStyleLoss(
  ctx: SerializerContext,
  node: JSONContent,
  path: string,
  allowTextAlign = false,
): void {
  const attrs = node.attrs ?? {};
  if (attrs.lineHeight) {
    addWarning(
      ctx,
      "LOSSY_BLOCK_STYLE",
      path,
      node.type ?? "block",
      `标准 GFM 不保留块级行高 lineHeight (${String(attrs.lineHeight)})`,
    );
  }
  if (!allowTextAlign && attrs.textAlign && attrs.textAlign !== "left") {
    addWarning(
      ctx,
      "LOSSY_BLOCK_STYLE",
      path,
      node.type ?? "block",
      `标准 GFM 不保留段落/标题对齐 textAlign (${String(attrs.textAlign)})`,
    );
  }
}

function prefixLines(text: string, firstPrefix: string, restPrefix: string): string {
  const lines = text.split("\n");
  return lines
    .map((line, idx) => {
      const p = idx === 0 ? firstPrefix : restPrefix;
      return line.length > 0 ? `${p}${line}` : p.trimEnd();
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
    addWarning(
      ctx,
      "LOSSY_TABLE_STRUCTURE",
      cellPath,
      cell.type ?? "tableCell",
      `表格单元格包含多个块节点 (${blocks.length} 个)，已展平至单行 GFM 单元格`,
    );
  }

  const parts: string[] = [];
  blocks.forEach((b, idx) => {
    const bPath = `${cellPath}.content[${idx}]`;
    if (b.type === "paragraph" || b.type === "heading") {
      const cellCtx: SerializerContext = {
        ...ctx,
        inTableCell: true,
      };
      const text = serializeInlineSequence(cellCtx, b.content, `${bPath}.content`).trim();
      if (text) parts.push(text);
      return;
    }
    if (b.type === "codeBlock") {
      const codeVal = (b.content ?? []).map((t) => t.text ?? "").join("");
      addWarning(
        ctx,
        "LOSSY_TABLE_STRUCTURE",
        bPath,
        "codeBlock",
        "表格单元格内的代码块已降级为行内代码段",
      );
      parts.push(wrapInlineCodeSpan(codeVal, true));
      return;
    }
    addWarning(
      ctx,
      "LOSSY_TABLE_STRUCTURE",
      bPath,
      b.type ?? "block",
      `表格单元格内的复杂块节点 "${String(b.type)}" 已展平为文本`,
    );
    const subCtx: SerializerContext = { ...ctx, inTableCell: true };
    const sub = serializeBlockNode(subCtx, b, bPath)
      .replace(/\r?\n+/g, " ")
      .replace(/\|/g, "\\|")
      .trim();
    if (sub) parts.push(sub);
  });

  return parts.join(" ");
}

function serializeTableNode(ctx: SerializerContext, table: JSONContent, path: string): string {
  const rawRows = (table.content ?? []).filter((r) => r.type === "tableRow");
  if (rawRows.length === 0) return "";

  interface GridSlot {
    text: string;
    align: "left" | "center" | "right" | null;
  }

  const grid: Array<Array<GridSlot | null>> = [];
  let maxCols = 0;

  rawRows.forEach((row, rIdx) => {
    if (!grid[rIdx]) grid[rIdx] = [];
    const cells = row.content ?? [];
    let colCursor = 0;

    cells.forEach((cell, cIdx) => {
      while (grid[rIdx][colCursor] !== undefined && grid[rIdx][colCursor] !== null) {
        colCursor += 1;
      }

      const cellPath = `${path}.rows[${rIdx}].cells[${cIdx}]`;
      const attrs = cell.attrs ?? {};
      const colspan = Math.max(1, Number(attrs.colspan) || 1);
      const rowspan = Math.max(1, Number(attrs.rowspan) || 1);

      if (colspan > 1 || rowspan > 1) {
        addWarning(
          ctx,
          "LOSSY_TABLE_STRUCTURE",
          cellPath,
          cell.type ?? "tableCell",
          `GFM 表格不支持合并单元格 (colspan=${colspan}, rowspan=${rowspan})，已按二维网格展平填充空槽位`,
        );
      }
      if (attrs.backgroundColor) {
        addWarning(
          ctx,
          "LOSSY_TABLE_STYLE",
          cellPath,
          cell.type ?? "tableCell",
          `GFM 表格不保留单元格底色 backgroundColor (${String(attrs.backgroundColor)})`,
        );
      }
      if (Array.isArray(attrs.colwidth) && attrs.colwidth.length > 0) {
        addWarning(
          ctx,
          "LOSSY_TABLE_STYLE",
          cellPath,
          cell.type ?? "tableCell",
          `GFM 表格不保留自定义像素列宽 colwidth (${attrs.colwidth.join(",")})`,
        );
      }

      const rawAlign =
        attrs.textAlign ?? attrs.align ?? cell.content?.[0]?.attrs?.textAlign ?? null;
      const align =
        rawAlign === "left" || rawAlign === "center" || rawAlign === "right" ? rawAlign : null;
      const text = flattenCellBlocksToInlineText(ctx, cell, cellPath);

      for (let dr = 0; dr < rowspan; dr += 1) {
        const targetRow = rIdx + dr;
        if (!grid[targetRow]) grid[targetRow] = [];
        for (let dc = 0; dc < colspan; dc += 1) {
          const targetCol = colCursor + dc;
          grid[targetRow][targetCol] = {
            text: dr === 0 && dc === 0 ? text : "",
            align,
          };
          if (targetCol + 1 > maxCols) {
            maxCols = targetCol + 1;
          }
        }
      }

      colCursor += colspan;
    });
  });

  if (maxCols === 0) return "";

  const colAligns: Array<"left" | "center" | "right" | null> = Array.from(
    { length: maxCols },
    (_, colIdx) => {
      for (let r = 0; r < grid.length; r += 1) {
        const candidate = grid[r]?.[colIdx]?.align;
        if (candidate) return candidate;
      }
      return null;
    },
  );

  const formatRow = (rowIdx: number): string => {
    const cells = Array.from(
      { length: maxCols },
      (_, colIdx) => grid[rowIdx]?.[colIdx]?.text ?? "",
    );
    return `| ${cells.join(" | ")} |`;
  };

  const delimiterCells = colAligns.map((a) => {
    if (a === "center") return ":---:";
    if (a === "right") return "---:";
    if (a === "left") return ":---";
    return "---";
  });

  const outLines: string[] = [formatRow(0), `| ${delimiterCells.join(" | ")} |`];
  for (let r = 1; r < grid.length; r += 1) {
    outLines.push(formatRow(r));
  }
  return outLines.join("\n");
}

function serializeBlockNode(ctx: SerializerContext, node: JSONContent, path: string): string {
  const type = node.type ?? "paragraph";

  switch (type) {
    case "paragraph": {
      checkBlockVisualStyleLoss(ctx, node, path);
      // 特判：独占整个段落的块级公式 `paragraph > [math({ block: true })]` 写出为顶层块级 `$$\n...\n$$` 或 `$$...$$`，确保往返无损
      if (
        !ctx.inTableCell &&
        node.content?.length === 1 &&
        node.content[0].type === "math" &&
        Boolean(node.content[0].attrs?.block)
      ) {
        const latex = String(node.content[0].attrs?.latex ?? "").trim();
        if (!latex) return "";
        return `$$\n${latex}\n$$`;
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
      const color = String(node.attrs?.color ?? "default");
      const icon = String(node.attrs?.icon ?? "💡");
      const mapping = COLOR_TO_ALERT_KIND[color] ?? COLOR_TO_ALERT_KIND.default;

      if (!mapping.exact || icon !== mapping.defaultIcon) {
        addWarning(
          ctx,
          "LOSSY_CALLOUT_ATTRS",
          path,
          "callout",
          `Callout 自定义样式 (color="${color}", icon="${icon}") 已归一化映射为 GitHub Alert [!${mapping.kind}]`,
        );
      }

      const inner = serializeBlockSequence(ctx, node.content, `${path}.content`);
      const bodyLines = inner ? inner.split("\n") : [];
      const allLines = [`[!${mapping.kind}]`, ...bodyLines];
      return allLines.map((line) => (line.length > 0 ? `> ${line}` : ">")).join("\n");
    }

    case "toggleBlock": {
      addWarning(
        ctx,
        "LOSSY_TOGGLE_FLATTENED",
        path,
        "toggleBlock",
        `ToggleBlock (open=${String(node.attrs?.open ?? true)}) 折叠交互结构在标准 GFM 中不可逆，已按阅读顺序展开正文`,
      );
      return serializeBlockSequence(ctx, node.content, `${path}.content`);
    }

    case "columnLayout": {
      const cols = (node.content ?? []).filter((c) => c.type === "column");
      addWarning(
        ctx,
        "LOSSY_COLUMN_FLATTENED",
        path,
        "columnLayout",
        `ColumnLayout (${cols.length} 栏布局) 在标准 GFM 中不可逆，已按从左至右阅读顺序展开正文`,
      );
      return cols
        .map((col, idx) => serializeBlockSequence(ctx, col.content, `${path}.columns[${idx}]`))
        .filter((s) => s.length > 0)
        .join("\n\n");
    }

    case "column": {
      return serializeBlockSequence(ctx, node.content, `${path}.content`);
    }

    case "bulletList": {
      const items = (node.content ?? []).filter((it) => it.type === "listItem");
      return items
        .map((item, idx) => {
          const itemBody = serializeListItemContent(ctx, item.content, `${path}.items[${idx}]`);
          return prefixLines(itemBody, "- ", "  ");
        })
        .join("\n");
    }

    case "orderedList": {
      const start = Math.max(1, Number(node.attrs?.start) || 1);
      const items = (node.content ?? []).filter((it) => it.type === "listItem");
      return items
        .map((item, idx) => {
          const num = start + idx;
          const marker = `${num}. `;
          const indent = " ".repeat(marker.length);
          const itemBody = serializeListItemContent(ctx, item.content, `${path}.items[${idx}]`);
          return prefixLines(itemBody, marker, indent);
        })
        .join("\n");
    }

    case "taskList": {
      const items = (node.content ?? []).filter((it) => it.type === "taskItem");
      return items
        .map((item, idx) => {
          const box = item.attrs?.checked ? "- [x] " : "- [ ] ";
          const itemBody = serializeListItemContent(ctx, item.content, `${path}.items[${idx}]`);
          return prefixLines(itemBody, box, "  ");
        })
        .join("\n");
    }

    case "table": {
      return serializeTableNode(ctx, node, path);
    }

    case "video": {
      const rawSrc = String(node.attrs?.src ?? "");
      if (ctx.profile === "ai-strict") {
        addWarning(ctx, "STRICT_MEDIA_STRIPPED", path, "video", "ai-strict 策略已剥离视频地址");
        return "";
      }
      const safeUrl = normalizeSafeMediaUrl(rawSrc, "video", { surface: "static" })
        ? normalizeSafeUrl(rawSrc)
        : null;
      if (!safeUrl) {
        addWarning(
          ctx,
          "UNSAFE_MEDIA_URL_REJECTED",
          path,
          "video",
          `已拒绝写出非静态安全视频地址 "${rawSrc}"`,
        );
        return "";
      }
      addWarning(
        ctx,
        "LOSSY_MEDIA_DOWNGRADED",
        path,
        "video",
        "Video 播放器卡片在标准 Markdown 中已降级为安全超链接",
      );
      return `[${safeUrl}](${safeUrl})`;
    }

    case "embed": {
      const rawUrl = String(node.attrs?.url ?? "");
      const title = String(node.attrs?.title ?? "").trim();
      if (ctx.profile === "ai-strict") {
        addWarning(ctx, "STRICT_MEDIA_STRIPPED", path, "embed", "ai-strict 策略已剥离嵌入卡片");
        return "";
      }
      const safeUrl = normalizeSafeUrl(rawUrl);
      if (!safeUrl) {
        addWarning(
          ctx,
          "UNSAFE_LINK_URL_STRIPPED",
          path,
          "embed",
          `已拒绝写出非安全 Embed 地址 "${rawUrl}"`,
        );
        return "";
      }
      addWarning(
        ctx,
        "LOSSY_MEDIA_DOWNGRADED",
        path,
        "embed",
        `Embed (${String(node.attrs?.provider ?? "bookmark")}) 媒体卡片在标准 Markdown 中已降级为安全超链接`,
      );
      const label = title ? title.replace(/([[\]\\])/g, "\\$1") : safeUrl;
      return `[${label}](${safeUrl})`;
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
    // 空段落若夹在非空块之间则保留空行语义，首尾纯空文档归为空串
    if (
      text.length > 0 ||
      (block.type === "paragraph" && blocks.length > 1 && idx < blocks.length - 1)
    ) {
      renderedBlocks.push(text);
    }
  });
  return renderedBlocks.join("\n\n").trim();
}

/**
 * 将 ProseMirror 文档节点或 Tiptap `JSONContent` 序列化为规范 GFM + LaTeX + Callout Markdown 文本，
 * 并同步返回全链路有损结构/样式诊断 `warnings`（纯函数、无 DOM 同构）。
 */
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
  const markdown = serializeBlockSequence(ctx, blocks, "doc.content");

  return {
    markdown,
    warnings: ctx.warnings,
  };
}
