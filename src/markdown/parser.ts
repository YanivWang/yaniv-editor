import { Fragment, Mark, Slice, type Node as ProseMirrorNode, type Schema } from "@tiptap/pm/model";

import { normalizeSafeMediaUrl, normalizeSafeUrl } from "@/content/security/safeUrl";

import { DEFAULT_MARKDOWN_SCHEMA } from "./defaultSchema";
import {
  MAX_MARKDOWN_NESTING_DEPTH,
  parseMarkdownToMdast,
  type CalloutAlertKind,
  type MdastBlockNode,
  type MdastInlineNode,
  type MdastListItemNode,
  type TableColumnAlign,
} from "./mdast";

import type {
  MarkdownProfile,
  MarkdownTransformWarning,
  MarkdownWarningCode,
  MentionResolver,
  ParseMarkdownOptions,
  ParseMarkdownResult,
  ParseMarkdownSliceResult,
} from "./types";

export const CALLOUT_ALERT_TO_ATTRS: Record<
  CalloutAlertKind,
  { color: "blue" | "green" | "purple" | "orange" | "red"; icon: string }
> = {
  NOTE: { color: "blue", icon: "ℹ️" },
  TIP: { color: "green", icon: "✅" },
  IMPORTANT: { color: "purple", icon: "🔮" },
  WARNING: { color: "orange", icon: "⚠️" },
  CAUTION: { color: "red", icon: "🚨" },
};

interface ParserContext {
  schema: Schema;
  profile: MarkdownProfile;
  mentionResolver?: MentionResolver;
  warnings: MarkdownTransformWarning[];
}

function pushWarning(
  ctx: ParserContext,
  code: MarkdownWarningCode,
  path: string,
  nodeOrMark: string,
  message = `${code}: ${nodeOrMark}`,
): void {
  ctx.warnings.push({ code, path, nodeOrMark, message });
}

function createFallbackLinkOrText(
  schema: Schema,
  label: string,
  rawUrl: string,
  activeMarks: readonly Mark[],
): ProseMirrorNode[] {
  const linkType = schema.marks.link;
  const safeLink = rawUrl ? normalizeSafeUrl(rawUrl) : null;
  return createSafeText(
    schema,
    label,
    linkType && safeLink ? linkType.create({ href: safeLink }).addToSet(activeMarks) : activeMarks,
  );
}

function compileInnerBlocks(
  ctx: ParserContext,
  children: MdastBlockNode[],
  basePath: string,
  depth: number,
): ProseMirrorNode[] {
  const inner = children.flatMap((c, i) =>
    compileBlockNode(ctx, c, `${basePath}[${i}]`, depth + 1),
  );
  return inner.length > 0 ? inner : [ctx.schema.nodes.paragraph.create()];
}

function createSafeText(schema: Schema, value: string, marks: readonly Mark[]): ProseMirrorNode[] {
  return value ? [schema.text(value, marks)] : [];
}

function mergeAdjacentTextNodes(schema: Schema, nodes: ProseMirrorNode[]): ProseMirrorNode[] {
  const merged: ProseMirrorNode[] = [];
  for (const node of nodes) {
    const prev = merged[merged.length - 1];
    if (prev && prev.isText && node.isText && Mark.sameSet(prev.marks, node.marks)) {
      merged[merged.length - 1] = schema.text((prev.text ?? "") + (node.text ?? ""), prev.marks);
    } else {
      merged.push(node);
    }
  }
  return merged;
}

function flattenInlineToPlainText(inlines: MdastInlineNode[]): string {
  return inlines
    .map((n) =>
      "value" in n
        ? n.value
        : "children" in n
          ? flattenInlineToPlainText(n.children)
          : n.type === "mathInline"
            ? n.block
              ? `$$${n.latex}$$`
              : `$${n.latex}$`
            : n.type === "image"
              ? n.alt
                ? `[${n.alt}]`
                : ""
              : n.type === "mentionCandidate"
                ? n.raw
                : "\n",
    )
    .join("");
}

function compileMarkWrapper(
  ctx: ParserContext,
  markName: "bold" | "italic" | "strike",
  children: MdastInlineNode[],
  activeMarks: readonly Mark[],
  path: string,
  depth: number,
): ProseMirrorNode[] {
  const markType = ctx.schema.marks[markName];
  if (!markType) {
    pushWarning(ctx, "SCHEMA_MARK_UNSUPPORTED", path, markName);
    return compileInlineNodes(ctx, children, activeMarks, `${path}.children`, depth + 1);
  }
  return compileInlineNodes(
    ctx,
    children,
    markType.create().addToSet(activeMarks),
    `${path}.children`,
    depth + 1,
  );
}

function compileInlineNodes(
  ctx: ParserContext,
  inlines: MdastInlineNode[],
  activeMarks: readonly Mark[],
  basePath: string,
  depth = 0,
): ProseMirrorNode[] {
  const { schema } = ctx;
  if (depth >= MAX_MARKDOWN_NESTING_DEPTH) {
    return createSafeText(schema, flattenInlineToPlainText(inlines), activeMarks);
  }
  const result: ProseMirrorNode[] = [];

  for (let idx = 0; idx < inlines.length; idx += 1) {
    const node = inlines[idx];
    const path = `${basePath}[${idx}]`;

    switch (node.type) {
      case "text":
        result.push(...createSafeText(schema, node.value, activeMarks));
        break;
      case "hardBreak":
        if (schema.nodes.hardBreak) {
          result.push(schema.nodes.hardBreak.create(null, null, activeMarks));
        } else {
          result.push(...createSafeText(schema, "\n", activeMarks));
        }
        break;
      case "inlineCode": {
        const codeType = schema.marks.code;
        if (codeType) {
          const hadLink = activeMarks.some((m) => m.type.name === "link");
          const nextMarks = codeType.create().addToSet(activeMarks);
          if (hadLink && !nextMarks.some((m) => m.type.name === "link")) {
            pushWarning(ctx, "SCHEMA_MARK_UNSUPPORTED", path, "link", "code mark excludes link");
          }
          result.push(...createSafeText(schema, node.value, nextMarks));
        } else {
          pushWarning(ctx, "SCHEMA_MARK_UNSUPPORTED", path, "code");
          result.push(...createSafeText(schema, node.value, activeMarks));
        }
        break;
      }
      case "strong":
        result.push(...compileMarkWrapper(ctx, "bold", node.children, activeMarks, path, depth));
        break;
      case "emphasis":
        result.push(...compileMarkWrapper(ctx, "italic", node.children, activeMarks, path, depth));
        break;
      case "delete":
        result.push(...compileMarkWrapper(ctx, "strike", node.children, activeMarks, path, depth));
        break;
      case "link": {
        const safeHref = normalizeSafeUrl(node.url);
        const linkType = schema.marks.link;
        if (!safeHref) {
          pushWarning(ctx, "UNSAFE_LINK_URL_STRIPPED", path, "link", `Unsafe link: ${node.url}`);
          result.push(
            ...compileInlineNodes(ctx, node.children, activeMarks, `${path}.children`, depth + 1),
          );
        } else if (!linkType) {
          pushWarning(ctx, "SCHEMA_MARK_UNSUPPORTED", path, "link");
          result.push(
            ...compileInlineNodes(ctx, node.children, activeMarks, `${path}.children`, depth + 1),
          );
        } else {
          result.push(
            ...compileInlineNodes(
              ctx,
              node.children,
              linkType.create({ href: safeHref }).addToSet(activeMarks),
              `${path}.children`,
              depth + 1,
            ),
          );
        }
        break;
      }

      case "image": {
        if (ctx.profile === "ai-strict") {
          pushWarning(ctx, "STRICT_MEDIA_STRIPPED", path, "image", "Strict profile stripped image");
          if (node.alt) result.push(...createSafeText(schema, `[${node.alt}]`, activeMarks));
          break;
        }
        const safeSrc = normalizeSafeMediaUrl(node.url, "image", { surface: "static" });
        if (!safeSrc) {
          pushWarning(
            ctx,
            "UNSAFE_MEDIA_URL_REJECTED",
            path,
            "image",
            `Rejected image: ${node.url}`,
          );
          if (node.alt) result.push(...createSafeText(schema, `[${node.alt}]`, activeMarks));
          break;
        }
        const imageNodeType = schema.nodes.image;
        if (!imageNodeType) {
          pushWarning(ctx, "SCHEMA_NODE_UNSUPPORTED", path, "image");
          result.push(
            ...createFallbackLinkOrText(schema, node.alt || safeSrc, safeSrc, activeMarks),
          );
          break;
        }
        result.push(
          imageNodeType.create(
            { src: safeSrc, alt: node.alt || null, title: node.title || null },
            null,
            imageNodeType.isInline ? activeMarks : undefined,
          ),
        );
        break;
      }
      case "mathInline": {
        const mathType = schema.nodes.math;
        if (mathType) {
          result.push(mathType.create({ latex: node.latex, block: node.block }));
        } else {
          pushWarning(ctx, "SCHEMA_NODE_UNSUPPORTED", path, "math");
          const rawExpr = node.block ? `$$${node.latex}$$` : `$${node.latex}$`;
          const codeMark = schema.marks.code;
          result.push(
            ...createSafeText(
              schema,
              rawExpr,
              codeMark ? codeMark.create().addToSet(activeMarks) : activeMarks,
            ),
          );
        }
        break;
      }

      case "mentionCandidate": {
        const resolved = ctx.mentionResolver?.(node.handle);
        const mentionType = schema.nodes.mention;
        if (resolved && resolved.id && resolved.label && mentionType) {
          const safeHref = resolved.href ? normalizeSafeUrl(resolved.href) : null;
          result.push(
            mentionType.create({
              id: resolved.id,
              label: resolved.label,
              href: safeHref,
              mentionType: resolved.type ?? "user",
            }),
          );
        } else {
          result.push(...createSafeText(schema, node.raw, activeMarks));
        }
        break;
      }
    }
  }

  return mergeAdjacentTextNodes(schema, result);
}

function createParagraphWithInlines(
  schema: Schema,
  inlineNodes: ProseMirrorNode[],
  textAlign?: TableColumnAlign,
): ProseMirrorNode {
  const paragraphType = schema.nodes.paragraph;
  const attrs = textAlign && "textAlign" in (paragraphType.spec.attrs ?? {}) ? { textAlign } : null;
  return paragraphType.create(attrs, inlineNodes.length > 0 ? inlineNodes : undefined);
}

function ensureListItemBlocks(schema: Schema, blocks: ProseMirrorNode[]): ProseMirrorNode[] {
  if (blocks.length === 0) {
    return [schema.nodes.paragraph.create()];
  }
  if (blocks[0].type.name !== "paragraph") {
    return [schema.nodes.paragraph.create(), ...blocks];
  }
  return blocks;
}

function splitInlinesAndBlockNodes(
  schema: Schema,
  nodes: ProseMirrorNode[],
  textAlign?: TableColumnAlign,
): ProseMirrorNode[] {
  const hasBlockChild = nodes.some((n) => !n.isInline);
  if (!hasBlockChild) {
    return [createParagraphWithInlines(schema, nodes, textAlign)];
  }
  const chunks: ProseMirrorNode[] = [];
  let buf: ProseMirrorNode[] = [];
  const flush = () => {
    if (buf.length > 0) {
      chunks.push(createParagraphWithInlines(schema, buf, textAlign));
      buf = [];
    }
  };
  for (const n of nodes) {
    if (n.isInline) buf.push(n);
    else {
      flush();
      chunks.push(n);
    }
  }
  flush();
  return chunks.length > 0 ? chunks : [createParagraphWithInlines(schema, [], textAlign)];
}

function flattenBlockToPlainText(block: MdastBlockNode): string {
  if (block.type === "paragraph" || block.type === "heading")
    return flattenInlineToPlainText(block.children);
  if (block.type === "code") return block.value;
  if (block.type === "mathBlock") return `$$${block.latex}$$`;
  if (block.type === "thematicBreak") return "---";
  if (block.type === "blockquote" || block.type === "callout") {
    return block.children.map(flattenBlockToPlainText).filter(Boolean).join("\n");
  }
  if (block.type === "list") {
    return block.items
      .map((it) => it.children.map(flattenBlockToPlainText).filter(Boolean).join(" "))
      .filter(Boolean)
      .join("\n");
  }
  return [block.header, ...block.rows]
    .map((r) => r.map(flattenInlineToPlainText).join(" | "))
    .join("\n");
}

function compileBlockNode(
  ctx: ParserContext,
  block: MdastBlockNode,
  path: string,
  depth = 0,
): ProseMirrorNode[] {
  const { schema } = ctx;
  if (depth >= MAX_MARKDOWN_NESTING_DEPTH) {
    const plain = flattenBlockToPlainText(block);
    return [createParagraphWithInlines(schema, createSafeText(schema, plain, Mark.none))];
  }

  switch (block.type) {
    case "paragraph": {
      const inlines = compileInlineNodes(ctx, block.children, Mark.none, `${path}.children`);
      return splitInlinesAndBlockNodes(schema, inlines);
    }

    case "heading": {
      const inlines = compileInlineNodes(ctx, block.children, Mark.none, `${path}.children`);
      const headingType = schema.nodes.heading;
      if (!headingType) {
        pushWarning(ctx, "SCHEMA_NODE_UNSUPPORTED", path, "heading");
        return splitInlinesAndBlockNodes(schema, inlines);
      }
      const inlineChildren = inlines.filter((n) => n.isInline);
      const hoistedBlocks = inlines.filter((n) => !n.isInline);
      return [
        headingType.create(
          { level: block.depth },
          inlineChildren.length > 0 ? inlineChildren : undefined,
        ),
        ...hoistedBlocks,
      ];
    }
    case "code": {
      const codeBlockType = schema.nodes.codeBlock;
      if (!codeBlockType) {
        pushWarning(ctx, "SCHEMA_NODE_UNSUPPORTED", path, "codeBlock");
        const lines = block.value.split("\n");
        const marks = schema.marks.code ? [schema.marks.code.create()] : Mark.none;
        const inlines: ProseMirrorNode[] = [];
        lines.forEach((line, idx) => {
          if (idx > 0 && schema.nodes.hardBreak) inlines.push(schema.nodes.hardBreak.create());
          if (line) inlines.push(schema.text(line, marks));
        });
        return [createParagraphWithInlines(schema, inlines)];
      }
      return [
        codeBlockType.create(
          { language: block.lang || null },
          block.value ? [schema.text(block.value)] : undefined,
        ),
      ];
    }
    case "mathBlock": {
      const mathType = schema.nodes.math;
      if (mathType) {
        const mathNode = mathType.create({ latex: block.latex, block: true });
        return mathType.isInline ? [schema.nodes.paragraph.create(null, [mathNode])] : [mathNode];
      }
      pushWarning(ctx, "SCHEMA_NODE_UNSUPPORTED", path, "math");
      if (schema.nodes.codeBlock) {
        return [
          schema.nodes.codeBlock.create(
            { language: "latex" },
            block.latex ? [schema.text(block.latex)] : undefined,
          ),
        ];
      }
      const marks = schema.marks.code ? [schema.marks.code.create()] : Mark.none;
      return [
        createParagraphWithInlines(schema, createSafeText(schema, `$$${block.latex}$$`, marks)),
      ];
    }
    case "thematicBreak": {
      const hrType = schema.nodes.horizontalRule;
      if (!hrType) {
        pushWarning(ctx, "SCHEMA_NODE_UNSUPPORTED", path, "horizontalRule");
        return [createParagraphWithInlines(schema, createSafeText(schema, "---", Mark.none))];
      }
      return [hrType.create()];
    }
    case "blockquote":
    case "callout": {
      const safeInner = compileInnerBlocks(ctx, block.children, `${path}.children`, depth);
      if (block.type === "callout" && schema.nodes.callout) {
        const mapped = CALLOUT_ALERT_TO_ATTRS[block.alertKind];
        return [schema.nodes.callout.create({ color: mapped.color, icon: mapped.icon }, safeInner)];
      }
      if (schema.nodes.blockquote) return [schema.nodes.blockquote.create(null, safeInner)];
      pushWarning(ctx, "SCHEMA_NODE_UNSUPPORTED", path, block.type);
      return safeInner;
    }

    case "list": {
      if (block.splitFromMixedList) {
        pushWarning(ctx, "LOSSY_MIXED_LIST_SPLIT", path, "list", "Mixed list split by item kind");
      }
      const degradeItems = (
        nodeName: string,
        prefixOf: (item: MdastListItemNode, idx: number) => string,
      ) => {
        pushWarning(ctx, "SCHEMA_NODE_UNSUPPORTED", path, nodeName);
        return block.items.flatMap((item, idx) => {
          const prefix = prefixOf(item, idx);
          const compiled = item.children.flatMap((c, cIdx) =>
            compileBlockNode(ctx, c, `${path}.items[${idx}].children[${cIdx}]`, depth + 1),
          );
          if (compiled[0]?.type.name === "paragraph") {
            return [
              schema.nodes.paragraph.create(compiled[0].attrs, [
                schema.text(prefix),
                ...compiled[0].content.content,
              ]),
              ...compiled.slice(1),
            ];
          }
          return [createParagraphWithInlines(schema, [schema.text(prefix)]), ...compiled];
        });
      };

      const compileItemNodes = (item: MdastListItemNode, idx: number) =>
        ensureListItemBlocks(
          schema,
          item.children.flatMap((c, cIdx) =>
            compileBlockNode(ctx, c, `${path}.items[${idx}].children[${cIdx}]`, depth + 1),
          ),
        );

      const listName = block.task ? "taskList" : block.ordered ? "orderedList" : "bulletList";
      const listType = schema.nodes[listName];
      const itemType = schema.nodes[block.task ? "taskItem" : "listItem"];
      if (listType && itemType) {
        return [
          listType.create(
            block.ordered && !block.task ? { start: block.start } : null,
            block.items.map((item, idx) =>
              itemType.create(
                block.task ? { checked: Boolean(item.checked) } : null,
                compileItemNodes(item, idx),
              ),
            ),
          ),
        ];
      }
      return degradeItems(listName, (item, idx) =>
        block.task
          ? item.checked
            ? "[x] "
            : "[ ] "
          : block.ordered
            ? `${block.start + idx}. `
            : "• ",
      );
    }

    case "table": {
      const tableType = schema.nodes.table;
      const rowType = schema.nodes.tableRow;
      const headerType = schema.nodes.tableHeader;
      const cellType = schema.nodes.tableCell;

      if (tableType && rowType && cellType) {
        const effectiveHeaderType = headerType ?? cellType;
        const buildCell = (
          typeToUse: typeof cellType,
          cellInlines: MdastInlineNode[],
          colIdx: number,
          cellPath: string,
        ) => {
          const align = block.align[colIdx] ?? null;
          const compiledInlines = compileInlineNodes(ctx, cellInlines, Mark.none, cellPath);
          const cellAttrs: Record<string, unknown> = {};
          if (align && "textAlign" in (typeToUse.spec.attrs ?? {})) {
            cellAttrs.textAlign = align;
          }
          const finalAttrs = Object.keys(cellAttrs).length > 0 ? cellAttrs : null;
          const cellBlocks = splitInlinesAndBlockNodes(schema, compiledInlines, align);
          const validated = typeToUse.createAndFill(finalAttrs, cellBlocks);
          if (validated) {
            return validated;
          }

          const downgradedInlines: ProseMirrorNode[] = [];
          for (const node of compiledInlines) {
            if (node.isInline) {
              downgradedInlines.push(node);
              continue;
            }
            pushWarning(ctx, "SCHEMA_NODE_UNSUPPORTED", cellPath, node.type.name);
            const rawSrc = typeof node.attrs?.src === "string" ? node.attrs.src : "";
            const alt = typeof node.attrs?.alt === "string" ? node.attrs.alt : "";
            downgradedInlines.push(
              ...createFallbackLinkOrText(
                schema,
                alt || rawSrc || `[${node.type.name}]`,
                rawSrc,
                Mark.none,
              ),
            );
          }
          return typeToUse.create(finalAttrs, [
            createParagraphWithInlines(
              schema,
              mergeAdjacentTextNodes(schema, downgradedInlines),
              align,
            ),
          ]);
        };

        const headerCells = block.header.map((cell, colIdx) =>
          buildCell(effectiveHeaderType, cell, colIdx, `${path}.header[${colIdx}]`),
        );
        const pmRows: ProseMirrorNode[] = [rowType.create(null, headerCells)];

        block.rows.forEach((row, rIdx) => {
          const cells = row.map((cell, colIdx) =>
            buildCell(cellType, cell, colIdx, `${path}.rows[${rIdx}][${colIdx}]`),
          );
          pmRows.push(rowType.create(null, cells));
        });

        return [tableType.create(null, pmRows)];
      }

      pushWarning(ctx, "SCHEMA_NODE_UNSUPPORTED", path, "table");
      const allRows = [block.header, ...block.rows];
      return allRows.flatMap((row, rIdx) => {
        const rowInlines: ProseMirrorNode[] = [];
        row.forEach((cell, cIdx) => {
          if (cIdx > 0) rowInlines.push(schema.text(" | "));
          rowInlines.push(
            ...compileInlineNodes(ctx, cell, Mark.none, `${path}.fallbackRow[${rIdx}][${cIdx}]`),
          );
        });
        return splitInlinesAndBlockNodes(schema, mergeAdjacentTextNodes(schema, rowInlines));
      });
    }
  }
}

function compileMarkdownBlocks(
  markdown: string,
  options: ParseMarkdownOptions = {},
): {
  schema: Schema;
  blocks: ProseMirrorNode[];
  warnings: MarkdownTransformWarning[];
} {
  const schema = options.schema ?? DEFAULT_MARKDOWN_SCHEMA;
  const profile = options.profile ?? "default";
  const mdast = parseMarkdownToMdast(markdown, {
    enableMentionCandidates: Boolean(options.mentionResolver),
  });

  const ctx: ParserContext = {
    schema,
    profile,
    mentionResolver: options.mentionResolver,
    warnings: [],
  };

  const blocks = mdast.children.flatMap((child, idx) =>
    compileBlockNode(ctx, child, `mdast.children[${idx}]`),
  );

  return {
    schema,
    blocks,
    warnings: ctx.warnings,
  };
}

export function parseMarkdownToDoc(
  markdown: string,
  options: ParseMarkdownOptions = {},
): ParseMarkdownResult {
  const { schema, blocks, warnings } = compileMarkdownBlocks(markdown, options);
  const doc = schema.nodes.doc.create(
    null,
    blocks.length > 0 ? blocks : [schema.nodes.paragraph.create()],
  );
  return { doc, json: doc.toJSON() as ParseMarkdownResult["json"], warnings };
}

export function parseMarkdownToSlice(
  markdown: string,
  options: ParseMarkdownOptions = {},
): ParseMarkdownSliceResult {
  const { blocks, warnings } = compileMarkdownBlocks(markdown, options);
  if (blocks.length === 0) return { slice: Slice.empty, warnings };

  const isSinglePlainInlineParagraph =
    blocks.length === 1 &&
    blocks[0].type.name === "paragraph" &&
    !/^[#>]|^\$\$/.test(markdown.trimStart()) &&
    !(
      blocks[0].childCount === 1 &&
      blocks[0].firstChild?.type.name === "math" &&
      blocks[0].firstChild.attrs.block === true
    );

  const fragment = Fragment.fromArray(blocks);
  return {
    slice: new Slice(
      fragment,
      isSinglePlainInlineParagraph ? 1 : 0,
      isSinglePlainInlineParagraph ? 1 : 0,
    ),
    warnings,
  };
}
