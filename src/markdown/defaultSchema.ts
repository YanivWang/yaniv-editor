import { Schema, type AttributeSpec, type DOMOutputSpec, type NodeSpec } from "@tiptap/pm/model";

function nullAttrs(...names: string[]): Record<string, AttributeSpec> {
  return Object.fromEntries(names.map((n) => [n, { default: null }]));
}

function el(tag: string, attrs?: Record<string, string>): () => DOMOutputSpec {
  return () => (attrs ? [tag, attrs, 0] : [tag, 0]);
}

function blockSpec(
  tag: string,
  content: string,
  extra: Partial<NodeSpec> = {},
  domAttrs?: Record<string, string>,
): NodeSpec {
  return { group: "block", content, toDOM: el(tag, domAttrs), ...extra };
}

function tableCellSpec(tableRole: string, tag: string): NodeSpec {
  return {
    content: "block+",
    tableRole,
    isolating: true,
    attrs: {
      colspan: { default: 1 },
      rowspan: { default: 1 },
      ...nullAttrs("colwidth", "align", "textAlign", "backgroundColor"),
    },
    toDOM: el(tag),
  };
}

/** 构建纯同构、零 DOM / 零 Vue 依赖的默认全量 ProseMirror Schema。 */
export function createDefaultMarkdownSchema(): Schema {
  return new Schema({
    nodes: {
      doc: { content: "block+" },
      paragraph: blockSpec("p", "inline*", { attrs: nullAttrs("textAlign", "lineHeight") }),
      heading: {
        group: "block",
        content: "inline*",
        defining: true,
        attrs: {
          level: { default: 1 },
          ...nullAttrs("textAlign", "lineHeight", "id", "data-toc-id"),
        },
        toDOM: (n) => [`h${Number(n.attrs.level) || 1}`, 0],
      },
      blockquote: blockSpec("blockquote", "block+", { defining: true }),
      callout: blockSpec(
        "div",
        "block+",
        { defining: true, attrs: { icon: { default: "💡" }, color: { default: "default" } } },
        { "data-type": "callout" },
      ),
      toggleBlock: blockSpec(
        "div",
        "block+",
        { defining: true, attrs: { open: { default: true } } },
        { "data-type": "toggle" },
      ),
      columnLayout: blockSpec(
        "div",
        "column+",
        { isolating: true },
        { "data-type": "column-layout" },
      ),
      column: {
        content: "block+",
        defining: true,
        isolating: true,
        toDOM: el("div", { "data-type": "column" }),
      },
      codeBlock: {
        group: "block",
        content: "text*",
        marks: "",
        code: true,
        defining: true,
        attrs: nullAttrs("language"),
        toDOM: () => ["pre", ["code", 0]],
      },
      horizontalRule: { group: "block", toDOM: () => ["hr"] },
      bulletList: blockSpec("ul", "listItem+"),
      orderedList: {
        group: "block",
        content: "listItem+",
        attrs: { start: { default: 1 }, ...nullAttrs("type") },
        toDOM: (n) => (n.attrs.start === 1 ? ["ol", 0] : ["ol", { start: n.attrs.start }, 0]),
      },
      listItem: { content: "paragraph block*", defining: true, toDOM: el("li") },
      taskList: blockSpec("ul", "taskItem+", {}, { "data-type": "taskList" }),
      taskItem: {
        content: "paragraph block*",
        defining: true,
        attrs: { checked: { default: false } },
        toDOM: (n) => [
          "li",
          { "data-type": "taskItem", "data-checked": String(Boolean(n.attrs.checked)) },
          0,
        ],
      },
      table: {
        group: "block",
        content: "tableRow+",
        tableRole: "table",
        isolating: true,
        toDOM: () => ["table", ["tbody", 0]],
      },
      tableRow: { content: "(tableCell | tableHeader)*", tableRole: "row", toDOM: el("tr") },
      tableHeader: tableCellSpec("header_cell", "th"),
      tableCell: tableCellSpec("cell", "td"),
      video: {
        group: "block",
        atom: true,
        attrs: {
          ...nullAttrs("src", "width", "height", "poster", "align"),
          controls: { default: true },
          autoplay: { default: false },
          loop: { default: false },
          muted: { default: false },
        },
        toDOM: (n) => ["video", { src: n.attrs.src ?? "" }],
      },
      embed: {
        group: "block",
        atom: true,
        attrs: {
          url: { default: "" },
          title: { default: "" },
          description: { default: "" },
          image: { default: null },
          provider: { default: "bookmark" },
        },
        toDOM: (n) => ["div", { "data-type": "embed", "data-url": n.attrs.url }],
      },
      text: { group: "inline" },
      hardBreak: { inline: true, group: "inline", selectable: false, toDOM: () => ["br"] },
      image: {
        inline: true,
        group: "inline",
        draggable: true,
        attrs: nullAttrs("src", "alt", "title", "width", "height", "align"),
        toDOM: (n) => ["img", { src: n.attrs.src ?? "", alt: n.attrs.alt ?? "" }],
      },
      math: {
        inline: true,
        group: "inline",
        atom: true,
        attrs: { latex: { default: "" }, block: { default: false } },
        toDOM: (n) => [
          "span",
          {
            "data-type": "math",
            "data-latex": n.attrs.latex,
            "data-block": n.attrs.block ? "true" : "false",
          },
        ],
      },
      mention: {
        inline: true,
        group: "inline",
        atom: true,
        selectable: false,
        attrs: {
          id: { default: "" },
          label: { default: "" },
          href: { default: null },
          mentionType: { default: "user" },
        },
        toDOM: (n) => [
          "span",
          { "data-type": "mention", "data-id": n.attrs.id },
          `@${n.attrs.label}`,
        ],
      },
    },
    marks: {
      bold: { toDOM: el("strong") },
      italic: { toDOM: el("em") },
      strike: { toDOM: el("s") },
      underline: { toDOM: el("u") },
      subscript: { excludes: "superscript", toDOM: el("sub") },
      superscript: { excludes: "subscript", toDOM: el("sup") },
      code: { excludes: "_", code: true, toDOM: el("code") },
      link: {
        inclusive: false,
        attrs: {
          href: { default: null },
          target: { default: "_blank" },
          rel: { default: "noopener noreferrer nofollow" },
          class: { default: null },
        },
        toDOM: (m) => ["a", { href: m.attrs.href ?? "" }, 0],
      },
      textStyle: { attrs: nullAttrs("color", "fontFamily", "fontSize"), toDOM: el("span") },
      highlight: { attrs: nullAttrs("color"), toDOM: el("mark") },
    },
  });
}

export const DEFAULT_MARKDOWN_SCHEMA: Schema = createDefaultMarkdownSchema();
