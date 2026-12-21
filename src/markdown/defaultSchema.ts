import { Schema } from "@tiptap/pm/model";

/**
 * 构建纯同构、零浏览器 DOM / 零 Vue NodeView 依赖的默认全量 ProseMirror Schema。
 *
 * 对齐本仓 Full + Notion 全部内置节点与 Marks 的 JSON 结构与属性集，
 * 支持在 Node 22 后端或 SSR 无 `Editor` 实例时直接执行 `parseMarkdownToDoc` / `serializeDocToMarkdown`。
 */
export function createDefaultMarkdownSchema(): Schema {
  return new Schema({
    nodes: {
      doc: {
        content: "block+",
      },
      paragraph: {
        group: "block",
        content: "inline*",
        attrs: {
          textAlign: { default: null },
          lineHeight: { default: null },
        },
        toDOM: () => ["p", 0],
      },
      heading: {
        group: "block",
        content: "inline*",
        defining: true,
        attrs: {
          level: { default: 1 },
          textAlign: { default: null },
          lineHeight: { default: null },
          id: { default: null },
          "data-toc-id": { default: null },
        },
        toDOM: (node) => [`h${Number(node.attrs.level) || 1}`, 0],
      },
      blockquote: {
        group: "block",
        content: "block+",
        defining: true,
        toDOM: () => ["blockquote", 0],
      },
      callout: {
        group: "block",
        content: "block+",
        defining: true,
        attrs: {
          icon: { default: "💡" },
          color: { default: "default" },
        },
        toDOM: () => ["div", { "data-type": "callout" }, 0],
      },
      toggleBlock: {
        group: "block",
        content: "block+",
        defining: true,
        attrs: {
          open: { default: true },
        },
        toDOM: () => ["div", { "data-type": "toggle" }, 0],
      },
      columnLayout: {
        group: "block",
        content: "column+",
        isolating: true,
        toDOM: () => ["div", { "data-type": "column-layout" }, 0],
      },
      column: {
        content: "block+",
        defining: true,
        isolating: true,
        toDOM: () => ["div", { "data-type": "column" }, 0],
      },
      codeBlock: {
        group: "block",
        content: "text*",
        marks: "",
        code: true,
        defining: true,
        attrs: {
          language: { default: null },
        },
        toDOM: () => ["pre", ["code", 0]],
      },
      horizontalRule: {
        group: "block",
        toDOM: () => ["hr"],
      },
      bulletList: {
        group: "block",
        content: "listItem+",
        toDOM: () => ["ul", 0],
      },
      orderedList: {
        group: "block",
        content: "listItem+",
        attrs: {
          start: { default: 1 },
          type: { default: null },
        },
        toDOM: (node) =>
          node.attrs.start === 1 ? ["ol", 0] : ["ol", { start: node.attrs.start }, 0],
      },
      listItem: {
        content: "paragraph block*",
        defining: true,
        toDOM: () => ["li", 0],
      },
      taskList: {
        group: "block",
        content: "taskItem+",
        toDOM: () => ["ul", { "data-type": "taskList" }, 0],
      },
      taskItem: {
        content: "paragraph block*",
        defining: true,
        attrs: {
          checked: { default: false },
        },
        toDOM: (node) => [
          "li",
          { "data-type": "taskItem", "data-checked": String(Boolean(node.attrs.checked)) },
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
      tableRow: {
        content: "(tableCell | tableHeader)*",
        tableRole: "row",
        toDOM: () => ["tr", 0],
      },
      tableHeader: {
        content: "block+",
        tableRole: "header_cell",
        isolating: true,
        attrs: {
          colspan: { default: 1 },
          rowspan: { default: 1 },
          colwidth: { default: null },
          align: { default: null },
          textAlign: { default: null },
          backgroundColor: { default: null },
        },
        toDOM: () => ["th", 0],
      },
      tableCell: {
        content: "block+",
        tableRole: "cell",
        isolating: true,
        attrs: {
          colspan: { default: 1 },
          rowspan: { default: 1 },
          colwidth: { default: null },
          align: { default: null },
          textAlign: { default: null },
          backgroundColor: { default: null },
        },
        toDOM: () => ["td", 0],
      },
      video: {
        group: "block",
        atom: true,
        attrs: {
          src: { default: null },
          width: { default: null },
          height: { default: null },
          controls: { default: true },
          autoplay: { default: false },
          loop: { default: false },
          muted: { default: false },
          poster: { default: null },
          align: { default: null },
        },
        toDOM: (node) => ["video", { src: node.attrs.src ?? "" }],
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
        toDOM: (node) => ["div", { "data-type": "embed", "data-url": node.attrs.url }],
      },
      text: {
        group: "inline",
      },
      hardBreak: {
        inline: true,
        group: "inline",
        selectable: false,
        toDOM: () => ["br"],
      },
      image: {
        inline: true,
        group: "inline",
        draggable: true,
        attrs: {
          src: { default: null },
          alt: { default: null },
          title: { default: null },
          width: { default: null },
          height: { default: null },
          align: { default: null },
        },
        toDOM: (node) => ["img", { src: node.attrs.src ?? "", alt: node.attrs.alt ?? "" }],
      },
      /**
       * 严守本仓 MathExtension 核心契约：`inline: true` + `group: "inline"`！
       * 块级公式通过 `attrs.block === true` 置于 `paragraph` 内表达。
       */
      math: {
        inline: true,
        group: "inline",
        atom: true,
        attrs: {
          latex: { default: "" },
          block: { default: false },
        },
        toDOM: (node) => [
          "span",
          {
            "data-type": "math",
            "data-latex": node.attrs.latex,
            "data-block": node.attrs.block ? "true" : "false",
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
        toDOM: (node) => [
          "span",
          { "data-type": "mention", "data-id": node.attrs.id },
          `@${node.attrs.label}`,
        ],
      },
    },
    marks: {
      bold: {
        toDOM: () => ["strong", 0],
      },
      italic: {
        toDOM: () => ["em", 0],
      },
      strike: {
        toDOM: () => ["s", 0],
      },
      underline: {
        toDOM: () => ["u", 0],
      },
      subscript: {
        excludes: "superscript",
        toDOM: () => ["sub", 0],
      },
      superscript: {
        excludes: "subscript",
        toDOM: () => ["sup", 0],
      },
      code: {
        excludes: "_",
        code: true,
        toDOM: () => ["code", 0],
      },
      link: {
        inclusive: false,
        attrs: {
          href: { default: null },
          target: { default: "_blank" },
          rel: { default: "noopener noreferrer nofollow" },
          class: { default: null },
        },
        toDOM: (mark) => ["a", { href: mark.attrs.href ?? "" }, 0],
      },
      textStyle: {
        attrs: {
          color: { default: null },
          fontFamily: { default: null },
          fontSize: { default: null },
        },
        toDOM: () => ["span", 0],
      },
      highlight: {
        attrs: {
          color: { default: null },
        },
        toDOM: () => ["mark", 0],
      },
    },
  });
}

export const DEFAULT_MARKDOWN_SCHEMA: Schema = createDefaultMarkdownSchema();
