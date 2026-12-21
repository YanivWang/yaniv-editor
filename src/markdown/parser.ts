import { Fragment, Mark, Slice, type Node as ProseMirrorNode, type Schema } from "@tiptap/pm/model";

import { normalizeSafeMediaUrl, normalizeSafeUrl } from "@/content/security/safeUrl";

import { DEFAULT_MARKDOWN_SCHEMA } from "./defaultSchema";
import {
  parseMarkdownToMdast,
  type CalloutAlertKind,
  type MdastBlockNode,
  type MdastInlineNode,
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
  message: string,
): void {
  ctx.warnings.push({ code, path, nodeOrMark, message });
}

function createSafeText(schema: Schema, value: string, marks: readonly Mark[]): ProseMirrorNode[] {
  if (!value) return [];
  return [schema.text(value, marks)];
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

function compileInlineNodes(
  ctx: ParserContext,
  inlines: MdastInlineNode[],
  activeMarks: readonly Mark[],
  basePath: string,
): ProseMirrorNode[] {
  const { schema } = ctx;
  const result: ProseMirrorNode[] = [];

  for (let idx = 0; idx < inlines.length; idx += 1) {
    const node = inlines[idx];
    const path = `${basePath}[${idx}]`;

    switch (node.type) {
      case "text": {
        result.push(...createSafeText(schema, node.value, activeMarks));
        break;
      }

      case "hardBreak": {
        if (schema.nodes.hardBreak) {
          result.push(schema.nodes.hardBreak.create(null, null, activeMarks));
        } else {
          result.push(...createSafeText(schema, "\n", activeMarks));
        }
        break;
      }

      case "inlineCode": {
        const codeMarkType = schema.marks.code;
        if (codeMarkType) {
          const nextMarks = codeMarkType.create().addToSet(activeMarks);
          result.push(...createSafeText(schema, node.value, nextMarks));
        } else {
          pushWarning(
            ctx,
            "SCHEMA_MARK_UNSUPPORTED",
            path,
            "code",
            "当前 Schema 未启用 code Mark，已降级为普通纯文本",
          );
          result.push(...createSafeText(schema, node.value, activeMarks));
        }
        break;
      }

      case "strong": {
        const boldMarkType = schema.marks.bold;
        if (boldMarkType) {
          const nextMarks = boldMarkType.create().addToSet(activeMarks);
          result.push(...compileInlineNodes(ctx, node.children, nextMarks, `${path}.children`));
        } else {
          pushWarning(
            ctx,
            "SCHEMA_MARK_UNSUPPORTED",
            path,
            "bold",
            "当前 Schema 未启用 bold Mark，已保留纯文本内容",
          );
          result.push(...compileInlineNodes(ctx, node.children, activeMarks, `${path}.children`));
        }
        break;
      }

      case "emphasis": {
        const italicMarkType = schema.marks.italic;
        if (italicMarkType) {
          const nextMarks = italicMarkType.create().addToSet(activeMarks);
          result.push(...compileInlineNodes(ctx, node.children, nextMarks, `${path}.children`));
        } else {
          pushWarning(
            ctx,
            "SCHEMA_MARK_UNSUPPORTED",
            path,
            "italic",
            "当前 Schema 未启用 italic Mark，已保留纯文本内容",
          );
          result.push(...compileInlineNodes(ctx, node.children, activeMarks, `${path}.children`));
        }
        break;
      }

      case "delete": {
        const strikeMarkType = schema.marks.strike;
        if (strikeMarkType) {
          const nextMarks = strikeMarkType.create().addToSet(activeMarks);
          result.push(...compileInlineNodes(ctx, node.children, nextMarks, `${path}.children`));
        } else {
          pushWarning(
            ctx,
            "SCHEMA_MARK_UNSUPPORTED",
            path,
            "strike",
            "当前 Schema 未启用 strike Mark，已保留纯文本内容",
          );
          result.push(...compileInlineNodes(ctx, node.children, activeMarks, `${path}.children`));
        }
        break;
      }

      case "link": {
        const safeHref = normalizeSafeUrl(node.url);
        if (!safeHref) {
          pushWarning(
            ctx,
            "UNSAFE_LINK_URL_STRIPPED",
            path,
            "link",
            `已剥离非安全超链接地址 "${node.url}"，仅保留锚文本`,
          );
          result.push(...compileInlineNodes(ctx, node.children, activeMarks, `${path}.children`));
          break;
        }
        const linkMarkType = schema.marks.link;
        if (!linkMarkType) {
          pushWarning(
            ctx,
            "SCHEMA_MARK_UNSUPPORTED",
            path,
            "link",
            "当前 Schema 未启用 link Mark，已降级为普通纯文本",
          );
          result.push(...compileInlineNodes(ctx, node.children, activeMarks, `${path}.children`));
          break;
        }
        const linkMark = linkMarkType.create({ href: safeHref });
        const nextMarks = linkMark.addToSet(activeMarks);
        result.push(...compileInlineNodes(ctx, node.children, nextMarks, `${path}.children`));
        break;
      }

      case "image": {
        if (ctx.profile === "ai-strict") {
          pushWarning(
            ctx,
            "STRICT_MEDIA_STRIPPED",
            path,
            "image",
            `ai-strict 防外带策略已剥离图片资源 (${node.alt || "image"})`,
          );
          if (node.alt) {
            result.push(...createSafeText(schema, `[${node.alt}]`, activeMarks));
          }
          break;
        }

        const safeSrc = normalizeSafeMediaUrl(node.url, "image", { surface: "static" });
        if (!safeSrc) {
          pushWarning(
            ctx,
            "UNSAFE_MEDIA_URL_REJECTED",
            path,
            "image",
            `已拒绝不安全或会话态图片地址 "${node.url}"（静态白名单禁止 blob:/javascript:/data:image/svg+xml）`,
          );
          if (node.alt) {
            result.push(...createSafeText(schema, `[${node.alt}]`, activeMarks));
          }
          break;
        }

        const imageNodeType = schema.nodes.image;
        if (!imageNodeType) {
          pushWarning(
            ctx,
            "SCHEMA_NODE_UNSUPPORTED",
            path,
            "image",
            "当前 Schema 未启用 image 节点，已降级为外链或替代文本",
          );
          const fallbackText = node.alt || safeSrc;
          const linkType = schema.marks.link;
          const safeLink = normalizeSafeUrl(safeSrc);
          if (linkType && safeLink) {
            result.push(
              ...createSafeText(
                schema,
                fallbackText,
                linkType.create({ href: safeLink }).addToSet(activeMarks),
              ),
            );
          } else {
            result.push(...createSafeText(schema, fallbackText, activeMarks));
          }
          break;
        }

        result.push(
          imageNodeType.create(
            {
              src: safeSrc,
              alt: node.alt || null,
              title: node.title || null,
            },
            null,
            imageNodeType.isInline ? activeMarks : undefined,
          ),
        );
        break;
      }

      case "mathInline": {
        const mathType = schema.nodes.math;
        if (mathType) {
          result.push(
            mathType.create({
              latex: node.latex,
              block: node.block,
            }),
          );
        } else {
          pushWarning(
            ctx,
            "SCHEMA_NODE_UNSUPPORTED",
            path,
            "math",
            "当前 Schema 未启用 math 节点，公式已降级为代码文本",
          );
          const rawExpr = node.block ? `$$${node.latex}$$` : `$${node.latex}$`;
          const codeMark = schema.marks.code;
          const fallbackMarks = codeMark ? codeMark.create().addToSet(activeMarks) : activeMarks;
          result.push(...createSafeText(schema, rawExpr, fallbackMarks));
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
          // 严守安全红线：未命中受权 mentionResolver 时保留原始 @handle 纯文本，绝不臆造用户 ID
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

/**
 * 确保列表项 `listItem` / `taskItem` 满足 `paragraph block*` 内容约束。
 */
function ensureListItemBlocks(schema: Schema, blocks: ProseMirrorNode[]): ProseMirrorNode[] {
  if (blocks.length === 0) {
    return [schema.nodes.paragraph.create()];
  }
  if (blocks[0].type.name !== "paragraph") {
    return [schema.nodes.paragraph.create(), ...blocks];
  }
  return blocks;
}

function compileBlockNode(
  ctx: ParserContext,
  block: MdastBlockNode,
  path: string,
): ProseMirrorNode[] {
  const { schema } = ctx;

  switch (block.type) {
    case "paragraph": {
      const inlines = compileInlineNodes(ctx, block.children, Mark.none, `${path}.children`);
      // 若目标 Schema 的 image 是块级节点而非行内节点，安全拆分段落
      const hasBlockChild = inlines.some((n) => !n.isInline);
      if (!hasBlockChild) {
        return [createParagraphWithInlines(schema, inlines)];
      }
      const chunks: ProseMirrorNode[] = [];
      let buf: ProseMirrorNode[] = [];
      const flush = () => {
        if (buf.length > 0) {
          chunks.push(createParagraphWithInlines(schema, buf));
          buf = [];
        }
      };
      for (const n of inlines) {
        if (n.isInline) buf.push(n);
        else {
          flush();
          chunks.push(n);
        }
      }
      flush();
      return chunks.length > 0 ? chunks : [schema.nodes.paragraph.create()];
    }

    case "heading": {
      const inlines = compileInlineNodes(ctx, block.children, Mark.none, `${path}.children`);
      const headingType = schema.nodes.heading;
      if (!headingType) {
        pushWarning(
          ctx,
          "SCHEMA_NODE_UNSUPPORTED",
          path,
          "heading",
          `当前 Schema 未启用 heading 节点，H${block.depth} 已降级为普通段落`,
        );
        return [createParagraphWithInlines(schema, inlines)];
      }
      return [headingType.create({ level: block.depth }, inlines.length > 0 ? inlines : undefined)];
    }

    case "code": {
      const codeBlockType = schema.nodes.codeBlock;
      if (!codeBlockType) {
        pushWarning(
          ctx,
          "SCHEMA_NODE_UNSUPPORTED",
          path,
          "codeBlock",
          "当前 Schema 未启用 codeBlock 节点，围栏代码块已降级为段落文本",
        );
        const lines = block.value.split("\n");
        const codeMark = schema.marks.code;
        const marks = codeMark ? [codeMark.create()] : Mark.none;
        const inlines: ProseMirrorNode[] = [];
        lines.forEach((line, idx) => {
          if (idx > 0 && schema.nodes.hardBreak) {
            inlines.push(schema.nodes.hardBreak.create());
          }
          if (line.length > 0) {
            inlines.push(schema.text(line, marks));
          }
        });
        return [createParagraphWithInlines(schema, inlines)];
      }
      const textContent = block.value.length > 0 ? [schema.text(block.value)] : undefined;
      return [codeBlockType.create({ language: block.lang || null }, textContent)];
    }

    /**
     * 关键契约（闭环 B5）：本仓 `MathExtension` 为 `inline: true` 节点！
     * 遇到顶层块级 `$$...$$` 时，必须包裹进 `paragraph` 并生成 `math({ latex, block: true })`，
     * 严禁直接作为 `doc` 顶层块节点插入。
     */
    case "mathBlock": {
      const mathType = schema.nodes.math;
      if (mathType) {
        const mathNode = mathType.create({
          latex: block.latex,
          block: true,
        });
        return mathType.isInline ? [schema.nodes.paragraph.create(null, [mathNode])] : [mathNode];
      }
      pushWarning(
        ctx,
        "SCHEMA_NODE_UNSUPPORTED",
        path,
        "math",
        "当前 Schema 未启用 math 节点，块级公式已降级为代码文本",
      );
      if (schema.nodes.codeBlock) {
        const content = block.latex ? [schema.text(block.latex)] : undefined;
        return [schema.nodes.codeBlock.create({ language: "latex" }, content)];
      }
      const codeMark = schema.marks.code;
      const marks = codeMark ? [codeMark.create()] : Mark.none;
      return [
        createParagraphWithInlines(schema, createSafeText(schema, `$$${block.latex}$$`, marks)),
      ];
    }

    case "thematicBreak": {
      const hrType = schema.nodes.horizontalRule;
      if (!hrType) {
        pushWarning(
          ctx,
          "SCHEMA_NODE_UNSUPPORTED",
          path,
          "horizontalRule",
          "当前 Schema 未启用 horizontalRule 节点，分割线已降级为文本段落",
        );
        return [createParagraphWithInlines(schema, createSafeText(schema, "---", Mark.none))];
      }
      return [hrType.create()];
    }

    case "blockquote": {
      const inner = block.children.flatMap((child, idx) =>
        compileBlockNode(ctx, child, `${path}.children[${idx}]`),
      );
      const safeInner = inner.length > 0 ? inner : [schema.nodes.paragraph.create()];
      const bqType = schema.nodes.blockquote;
      if (!bqType) {
        pushWarning(
          ctx,
          "SCHEMA_NODE_UNSUPPORTED",
          path,
          "blockquote",
          "当前 Schema 未启用 blockquote 节点，已展开内部段落",
        );
        return safeInner;
      }
      return [bqType.create(null, safeInner)];
    }

    case "callout": {
      const inner = block.children.flatMap((child, idx) =>
        compileBlockNode(ctx, child, `${path}.children[${idx}]`),
      );
      const safeInner = inner.length > 0 ? inner : [schema.nodes.paragraph.create()];
      const calloutType = schema.nodes.callout;
      if (calloutType) {
        const mapped = CALLOUT_ALERT_TO_ATTRS[block.alertKind];
        return [calloutType.create({ color: mapped.color, icon: mapped.icon }, safeInner)];
      }
      // 未开启 notionBlocks/callout 时按 3.2 节规范优雅回退为普通 blockquote
      const bqType = schema.nodes.blockquote;
      if (bqType) {
        return [bqType.create(null, safeInner)];
      }
      pushWarning(
        ctx,
        "SCHEMA_NODE_UNSUPPORTED",
        path,
        "callout",
        "当前 Schema 未启用 callout 与 blockquote 节点，已展开内部段落",
      );
      return safeInner;
    }

    case "list": {
      if (block.task) {
        const taskListType = schema.nodes.taskList;
        const taskItemType = schema.nodes.taskItem;
        if (taskListType && taskItemType) {
          const items = block.items.map((item, idx) => {
            const children = item.children.flatMap((c, cIdx) =>
              compileBlockNode(ctx, c, `${path}.items[${idx}].children[${cIdx}]`),
            );
            return taskItemType.create(
              { checked: Boolean(item.checked) },
              ensureListItemBlocks(schema, children),
            );
          });
          return [taskListType.create(null, items)];
        }
        pushWarning(
          ctx,
          "SCHEMA_NODE_UNSUPPORTED",
          path,
          "taskList",
          "当前 Schema 未启用 taskList 节点，任务列表已退化为普通段落",
        );
        return block.items.flatMap((item, idx) => {
          const prefix = item.checked ? "[x] " : "[ ] ";
          const compiled = item.children.flatMap((c, cIdx) =>
            compileBlockNode(ctx, c, `${path}.items[${idx}].children[${cIdx}]`),
          );
          if (compiled.length > 0 && compiled[0].type.name === "paragraph") {
            const first = compiled[0];
            const prefixedContent = [schema.text(prefix), ...first.content.content];
            return [
              schema.nodes.paragraph.create(first.attrs, prefixedContent),
              ...compiled.slice(1),
            ];
          }
          return [createParagraphWithInlines(schema, [schema.text(prefix)]), ...compiled];
        });
      }

      const listType = block.ordered ? schema.nodes.orderedList : schema.nodes.bulletList;
      const listItemType = schema.nodes.listItem;
      if (listType && listItemType) {
        const items = block.items.map((item, idx) => {
          const children = item.children.flatMap((c, cIdx) =>
            compileBlockNode(ctx, c, `${path}.items[${idx}].children[${cIdx}]`),
          );
          return listItemType.create(null, ensureListItemBlocks(schema, children));
        });
        const attrs = block.ordered ? { start: block.start } : null;
        return [listType.create(attrs, items)];
      }

      pushWarning(
        ctx,
        "SCHEMA_NODE_UNSUPPORTED",
        path,
        block.ordered ? "orderedList" : "bulletList",
        "当前 Schema 未启用列表节点，已退化为普通段落",
      );
      return block.items.flatMap((item, idx) => {
        const marker = block.ordered ? `${block.start + idx}. ` : "• ";
        const compiled = item.children.flatMap((c, cIdx) =>
          compileBlockNode(ctx, c, `${path}.items[${idx}].children[${cIdx}]`),
        );
        if (compiled.length > 0 && compiled[0].type.name === "paragraph") {
          const first = compiled[0];
          return [
            schema.nodes.paragraph.create(first.attrs, [
              schema.text(marker),
              ...first.content.content,
            ]),
            ...compiled.slice(1),
          ];
        }
        return [createParagraphWithInlines(schema, [schema.text(marker)]), ...compiled];
      });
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
          const para = createParagraphWithInlines(schema, compiledInlines, align);
          return typeToUse.create(Object.keys(cellAttrs).length > 0 ? cellAttrs : null, [para]);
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

      // table gate 关闭时按行展开为分隔文本段（闭环 3.2 节规范）
      pushWarning(
        ctx,
        "SCHEMA_NODE_UNSUPPORTED",
        path,
        "table",
        "当前 Schema 未启用 table 节点，GFM 表格已按行展开为分隔文本段落",
      );
      const allRows = [block.header, ...block.rows];
      return allRows.map((row, rIdx) => {
        const rowInlines: ProseMirrorNode[] = [];
        row.forEach((cell, cIdx) => {
          if (cIdx > 0) {
            rowInlines.push(schema.text(" | "));
          }
          rowInlines.push(
            ...compileInlineNodes(ctx, cell, Mark.none, `${path}.fallbackRow[${rIdx}][${cIdx}]`),
          );
        });
        return createParagraphWithInlines(schema, mergeAdjacentTextNodes(schema, rowInlines));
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

/**
 * 将 Markdown 文本解析为目标 Schema 的 ProseMirror 文档节点与 `JSONContent`（纯函数、无 DOM 同构）。
 */
export function parseMarkdownToDoc(
  markdown: string,
  options: ParseMarkdownOptions = {},
): ParseMarkdownResult {
  const { schema, blocks, warnings } = compileMarkdownBlocks(markdown, options);
  const safeBlocks = blocks.length > 0 ? blocks : [schema.nodes.paragraph.create()];
  const doc = schema.nodes.doc.create(null, safeBlocks);

  return {
    doc,
    json: doc.toJSON() as ParseMarkdownResult["json"],
    warnings,
  };
}

/**
 * 将 Markdown 文本解析为可直接插入当前选区的 ProseMirror `Slice`。
 * 单段落无特殊块结构时设置 `openStart = 1, openEnd = 1` 以无缝融入光标所在行。
 */
export function parseMarkdownToSlice(
  markdown: string,
  options: ParseMarkdownOptions = {},
): ParseMarkdownSliceResult {
  const { schema, blocks, warnings } = compileMarkdownBlocks(markdown, options);
  if (blocks.length === 0) {
    return { slice: Slice.empty, warnings };
  }

  const isSinglePlainInlineParagraph =
    blocks.length === 1 &&
    blocks[0].type.name === "paragraph" &&
    !markdown.trimStart().startsWith("#") &&
    !markdown.trimStart().startsWith(">") &&
    !markdown.trimStart().startsWith("$$") &&
    !(
      blocks[0].childCount === 1 &&
      blocks[0].firstChild?.type.name === "math" &&
      blocks[0].firstChild.attrs.block === true
    );

  const fragment = Fragment.fromArray(blocks);
  const slice = isSinglePlainInlineParagraph
    ? new Slice(fragment, 1, 1)
    : new Slice(fragment, 0, 0);

  void schema;

  return { slice, warnings };
}
