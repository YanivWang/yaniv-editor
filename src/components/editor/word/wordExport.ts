/**
 * Word 导出工具
 * @description 动态加载可选依赖 `docx` 与 `file-saver`，将编辑器 HTML 内容导出为 .docx 文件
 */
import { loadDocxPeer, loadFileSaverPeer } from "@/utils/optionalPeer";
import { normalizeSafeUrl } from "@/utils/safeUrl";

/** 内联文本样式上下文 */
interface InlineStyle {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  link: string | null;
  superscript: boolean;
  subscript: boolean;
}

const defaultInlineStyle: InlineStyle = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  code: false,
  link: null,
  superscript: false,
  subscript: false,
};

interface ParagraphDecoration {
  indent?: Record<string, unknown>;
  border?: Record<string, unknown>;
}

/**
 * 将编辑器 HTML 导出为 .docx 文件并下载
 * @param html - 编辑器 HTML 内容
 * @param filename - 文件名（不含扩展名）
 */
export async function exportToWord(html: string, filename = "document"): Promise<void> {
  const [docxMod, saveAs] = await Promise.all([loadDocxPeer(), loadFileSaverPeer()]);

  const {
    Document,
    Paragraph,
    TextRun,
    HeadingLevel,
    AlignmentType,
    Table,
    TableRow,
    TableCell,
    WidthType,
    Packer,
    ExternalHyperlink,
    BorderStyle,
  } = docxMod;

  const HEADING_MAP: Record<string, unknown> = {
    H1: HeadingLevel.HEADING_1,
    H2: HeadingLevel.HEADING_2,
    H3: HeadingLevel.HEADING_3,
    H4: HeadingLevel.HEADING_4,
    H5: HeadingLevel.HEADING_5,
    H6: HeadingLevel.HEADING_6,
  };

  const ALIGN_MAP: Record<string, unknown> = {
    left: AlignmentType.LEFT,
    center: AlignmentType.CENTER,
    right: AlignmentType.RIGHT,
    justify: AlignmentType.JUSTIFIED,
  };

  const BLOCKQUOTE_STYLE: ParagraphDecoration = {
    indent: { left: 720 },
    border: { left: { style: BorderStyle.SINGLE, size: 6, color: "999999" } },
  };

  function getAlignment(el: Element): unknown {
    const style = (el as HTMLElement).style?.textAlign;
    if (style && ALIGN_MAP[style]) return ALIGN_MAP[style];
    return undefined;
  }

  function parseInlineNodes(node: Node, style: InlineStyle): unknown[] {
    const runs: unknown[] = [];

    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || "";
      if (!text) return runs;

      const run = new TextRun({
        text,
        bold: style.bold || undefined,
        italics: style.italic || undefined,
        underline: style.underline ? {} : undefined,
        strike: style.strike || undefined,
        font: style.code ? { name: "Courier New" } : undefined,
        superScript: style.superscript || undefined,
        subScript: style.subscript || undefined,
      });

      if (style.link) {
        runs.push(
          new ExternalHyperlink({
            children: [
              new TextRun({
                text,
                bold: style.bold || undefined,
                italics: style.italic || undefined,
                underline: {},
                style: "Hyperlink",
              }),
            ],
            link: style.link,
          }),
        );
      } else {
        runs.push(run);
      }

      return runs;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return runs;

    const el = node as Element;
    const tag = el.tagName.toUpperCase();

    const newStyle = { ...style };
    if (tag === "STRONG" || tag === "B") newStyle.bold = true;
    if (tag === "EM" || tag === "I") newStyle.italic = true;
    if (tag === "U") newStyle.underline = true;
    if (tag === "S" || tag === "DEL" || tag === "STRIKE") newStyle.strike = true;
    if (tag === "CODE") newStyle.code = true;
    if (tag === "SUP") newStyle.superscript = true;
    if (tag === "SUB") newStyle.subscript = true;
    if (tag === "A") {
      newStyle.link = normalizeSafeUrl(el.getAttribute("href") ?? "");
    }

    if (tag === "BR") {
      runs.push(new TextRun({ break: 1 }));
      return runs;
    }

    for (const child of Array.from(el.childNodes)) {
      runs.push(...parseInlineNodes(child, newStyle));
    }

    return runs;
  }

  function parseListItemInline(li: Element): unknown[] {
    const runs: unknown[] = [];

    for (const child of Array.from(li.childNodes)) {
      const tag =
        child.nodeType === Node.ELEMENT_NODE ? (child as Element).tagName.toUpperCase() : "";
      if (tag === "UL" || tag === "OL") continue;

      runs.push(...parseInlineNodes(child, { ...defaultInlineStyle }));
    }

    return runs;
  }

  function parseListItem(li: Element, ordered: boolean, level: number): unknown[] {
    const paragraphs: unknown[] = [];
    const runs = parseListItemInline(li);

    if (runs.length > 0) {
      paragraphs.push(
        new Paragraph({
          children: runs,
          numbering: ordered
            ? { reference: "ordered-list", level }
            : { reference: "bullet-list", level },
        }),
      );
    }

    for (const child of Array.from(li.children)) {
      const childTag = child.tagName.toUpperCase();
      if (childTag === "UL") {
        paragraphs.push(...parseList(child, false, level + 1));
      } else if (childTag === "OL") {
        paragraphs.push(...parseList(child, true, level + 1));
      }
    }

    return paragraphs;
  }

  function parseList(list: Element, ordered: boolean, level = 0): unknown[] {
    const paragraphs: unknown[] = [];
    for (const li of Array.from(list.children)) {
      if (li.tagName.toUpperCase() === "LI") {
        paragraphs.push(...parseListItem(li, ordered, level));
      }
    }
    return paragraphs;
  }

  function parseTable(tableEl: Element): unknown {
    const rows: unknown[] = [];

    const trElements = tableEl.querySelectorAll("tr");
    for (const tr of Array.from(trElements)) {
      const cells: unknown[] = [];
      const tdElements = tr.querySelectorAll("td, th");
      for (const td of Array.from(tdElements)) {
        cells.push(
          new TableCell({
            children: [
              new Paragraph({
                children: parseInlineNodes(td, { ...defaultInlineStyle }),
              }),
            ],
            width: { size: 100, type: WidthType.AUTO },
          }),
        );
      }
      if (cells.length > 0) {
        rows.push(new TableRow({ children: cells }));
      }
    }

    return new Table({
      rows,
      width: { size: 100, type: WidthType.PERCENTAGE },
    });
  }

  function parseCodeBlock(pre: Element): unknown[] {
    const code = pre.querySelector("code") || pre;
    const text = code.textContent || "";
    const lines = text.split("\n");

    return lines.map(
      (line) =>
        new Paragraph({
          children: [
            new TextRun({
              text: line || " ",
              font: { name: "Courier New" },
              size: 20,
            }),
          ],
          spacing: { before: 0, after: 0 },
        }),
    );
  }

  function parseBlockNodes(container: Element, decoration?: ParagraphDecoration): unknown[] {
    const elements: unknown[] = [];

    for (const node of Array.from(container.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent?.trim();
        if (text) {
          elements.push(new Paragraph({ ...decoration, children: [new TextRun({ text })] }));
        }
        continue;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) continue;

      const el = node as Element;
      const tag = el.tagName.toUpperCase();

      if (HEADING_MAP[tag]) {
        const runs = parseInlineNodes(el, { ...defaultInlineStyle });
        elements.push(
          new Paragraph({
            ...decoration,
            heading: HEADING_MAP[tag],
            children: runs,
            alignment: getAlignment(el),
          }),
        );
        continue;
      }

      if (tag === "P") {
        const runs = parseInlineNodes(el, { ...defaultInlineStyle });
        if (runs.length > 0) {
          elements.push(
            new Paragraph({
              ...decoration,
              children: runs,
              alignment: getAlignment(el),
            }),
          );
        } else {
          elements.push(new Paragraph({ ...decoration }));
        }
        continue;
      }

      if (tag === "UL") {
        elements.push(...parseList(el, false));
        continue;
      }
      if (tag === "OL") {
        elements.push(...parseList(el, true));
        continue;
      }

      if (tag === "PRE") {
        elements.push(...parseCodeBlock(el));
        continue;
      }

      if (tag === "TABLE") {
        elements.push(parseTable(el));
        continue;
      }

      if (tag === "BLOCKQUOTE") {
        elements.push(...parseBlockNodes(el, BLOCKQUOTE_STYLE));
        continue;
      }

      if (tag === "HR") {
        elements.push(
          new Paragraph({
            ...decoration,
            children: [new TextRun({ text: "─".repeat(50) })],
            alignment: AlignmentType.CENTER,
          }),
        );
        continue;
      }

      if (el.children.length > 0) {
        elements.push(...parseBlockNodes(el, decoration));
      } else {
        const text = el.textContent?.trim();
        if (text) {
          elements.push(new Paragraph({ ...decoration, children: [new TextRun({ text })] }));
        }
      }
    }

    return elements;
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  const children = parseBlockNodes(doc.body);

  if (children.length === 0) {
    children.push(new Paragraph({}));
  }

  const document = new Document({
    numbering: {
      config: [
        {
          reference: "bullet-list",
          levels: [
            {
              level: 0,
              format: "bullet",
              text: "\u2022",
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 720, hanging: 360 } } },
            },
            {
              level: 1,
              format: "bullet",
              text: "\u25CB",
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 1440, hanging: 360 } } },
            },
            {
              level: 2,
              format: "bullet",
              text: "\u25AA",
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 2160, hanging: 360 } } },
            },
          ],
        },
        {
          reference: "ordered-list",
          levels: [
            {
              level: 0,
              format: "decimal",
              text: "%1.",
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 720, hanging: 360 } } },
            },
            {
              level: 1,
              format: "lowerLetter",
              text: "%2.",
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 1440, hanging: 360 } } },
            },
            {
              level: 2,
              format: "lowerRoman",
              text: "%3.",
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 2160, hanging: 360 } } },
            },
          ],
        },
      ],
    },
    sections: [
      {
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(document);
  saveAs(blob, `${filename}.docx`);
}
