import { getSchema } from "@tiptap/core";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TextStyle } from "@tiptap/extension-text-style";
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { afterEach, describe, expect, it } from "vitest";

import { adaptJsonToSchema, prepareEditorContent } from "@/core/session/contentAdapter";
import { Embed } from "@/extensions/embed";
import { FontSize } from "@/extensions/fontSize";
import { LineHeight } from "@/extensions/lineHeight";
import { Mention } from "@/extensions/mention";
import { ResizableImage } from "@/extensions/resizableImage";
import {
  SafeColor,
  SafeFontFamily,
  SafeHighlight,
  SafeTextAlign,
} from "@/extensions/safeStyleExtensions";
import {
  TableCellWithBackground,
  TableHeaderWithBackground,
} from "@/extensions/table/TableCellWithBackground";
import { Video } from "@/extensions/video";

import {
  AttributeStyleGuard,
  normalizeSafeCssColor,
  normalizeSafeFontFamily,
  normalizeSafeFontSize,
  normalizeSafeLineHeight,
  normalizeSafeVerticalAlign,
  sanitizeInlineStyleAttribute,
} from "./styleValuePolicy";

const FULL_STYLE_EXTENSIONS = [
  StarterKit,
  TextStyle,
  SafeColor,
  SafeFontFamily,
  SafeHighlight.configure({ multicolor: true }),
  SafeTextAlign.configure({ types: ["heading", "paragraph"] }),
  FontSize,
  LineHeight,
  ResizableImage,
  Video,
  Embed,
  Mention,
  Table.configure({ resizable: true }),
  TableRow,
  TableHeaderWithBackground,
  TableCellWithBackground,
  AttributeStyleGuard,
];

describe("styleValuePolicy — 文法白名单与全通路三道防线（G5 & B4）", () => {
  let editor: Editor | null = null;

  afterEach(() => {
    editor?.destroy();
    editor = null;
    document.body.innerHTML = "";
  });

  it("单属性文法：拦截分号多重声明、url()、var(--*)、!important 与越界超大尺寸", () => {
    expect(normalizeSafeFontSize("14px")).toBe("14px");
    expect(normalizeSafeFontSize("1.25rem")).toBe("1.25rem");
    expect(normalizeSafeFontSize("14px; position: fixed; inset: 0")).toBeNull();
    expect(normalizeSafeFontSize("99999px")).toBeNull();
    expect(normalizeSafeFontSize("0px")).toBeNull();

    expect(normalizeSafeLineHeight("1.75")).toBe("1.75");
    expect(normalizeSafeLineHeight("24px")).toBe("24px");
    expect(normalizeSafeLineHeight("1.5; background: url(https://evil.example/x)")).toBeNull();
    expect(normalizeSafeLineHeight("99")).toBeNull();

    expect(normalizeSafeCssColor("#2563eb")).toBe("#2563eb");
    expect(normalizeSafeCssColor("rgba(37, 99, 235, 0.4)")).toBe("rgba(37, 99, 235, 0.4)");
    expect(normalizeSafeCssColor("red; position: fixed")).toBeNull();
    expect(normalizeSafeCssColor("var(--ye-primary)")).toBeNull();

    expect(normalizeSafeFontFamily('"PingFang SC", "Microsoft YaHei", sans-serif')).toBe(
      '"PingFang SC", "Microsoft YaHei", sans-serif',
    );
    expect(normalizeSafeFontFamily("Arial; background: red")).toBeNull();

    expect(normalizeSafeVerticalAlign("top")).toBe("top");
    expect(normalizeSafeVerticalAlign("MIDDLE")).toBe("middle");
    expect(normalizeSafeVerticalAlign("bottom")).toBe("bottom");
    expect(normalizeSafeVerticalAlign("baseline")).toBeNull();
    expect(normalizeSafeVerticalAlign("middle; position: fixed")).toBeNull();

    expect(
      sanitizeInlineStyleAttribute(
        "color: #111827; vertical-align: middle; position: fixed; inset: 0; z-index: 99999; font-size: 16px; background-image: url(https://evil/a.png)",
      ),
    ).toBe("color: #111827; vertical-align: middle; font-size: 16px");
  });

  it("防线 1 + 2（JSON adaptJsonToSchema + renderHTML）：阻断外部 JSON 样式拼接与危险 Embed 属性", () => {
    const schema = getSchema(FULL_STYLE_EXTENSIONS);
    const adapted = adaptJsonToSchema(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            attrs: { lineHeight: "1.6; position: fixed; inset: 0; background: red" },
            content: [
              {
                type: "text",
                text: "attack",
                marks: [
                  {
                    type: "textStyle",
                    attrs: {
                      fontSize: "14px; position: fixed; inset: 0",
                      color: "#000; z-index: 9999",
                    },
                  },
                  {
                    type: "highlight",
                    attrs: { color: "yellow; position: fixed" },
                  },
                ],
              },
            ],
          },
          {
            type: "image",
            attrs: {
              src: "https://example.com/a.png",
              width: "120px; position: fixed; inset: 0",
              align: "center; position: fixed",
            },
          },
          {
            type: "embed",
            attrs: {
              url: "javascript:alert(1)",
              image: "data:image/svg+xml,<svg onload=alert(1)>",
              provider: "forged" as never,
              title: "card",
            },
          },
        ],
      },
      schema,
    );

    const serialized = JSON.stringify(adapted);
    expect(serialized).not.toContain("position: fixed");
    expect(serialized).not.toContain("javascript:");
    expect(serialized).not.toContain("svg+xml");

    editor = new Editor({
      extensions: FULL_STYLE_EXTENSIONS,
      content: adapted,
    });
    const html = editor.getHTML();
    expect(html).not.toContain("position: fixed");
    expect(html).not.toContain("javascript:");
  });

  it("防线 3（事务级 appendTransaction 补偿）：命令与裸事务注入的恶意样式与危险 Embed URL 被清洗出 getJSON()", () => {
    editor = new Editor({
      extensions: FULL_STYLE_EXTENSIONS,
      content: "<table><tr><td>cell</td></tr></table><p>hello</p>",
    });

    // 尝试通过命令和裸 setMark 写入恶意 CSS 声明
    editor.commands.setTextSelection({ from: 10, to: 15 });
    expect(editor.commands.setFontSize("14px; position: fixed; inset: 0")).toBe(false);
    expect(editor.commands.setLineHeight("2; position: fixed")).toBe(false);

    // 即使绕过命令直接用底层 transaction 强塞非法 mark / 单元格背景色 / 危险 embed
    const textStyleType = editor.schema.marks.textStyle;
    editor.view.dispatch(
      editor.state.tr.addMark(
        10,
        14,
        textStyleType.create({
          fontSize: "16px; position: fixed; inset: 0",
          color: "red; z-index: 99999",
        }),
      ),
    );

    editor.commands.setEmbed({
      url: "java\tscript:alert(1)",
      image: "javascript:alert(2)",
      title: "unsafe embed",
    });

    const jsonText = JSON.stringify(editor.getJSON());
    const htmlText = editor.getHTML();
    expect(jsonText).not.toContain("position: fixed");
    expect(jsonText).not.toContain("z-index");
    expect(jsonText).not.toContain("javascript:");
    expect(htmlText).not.toContain("position: fixed");
    expect(htmlText).not.toContain("javascript:");
  });

  it("红队回归：拦截原型链 constructor + CSS 注释引号失步 PoC、HTML 初始 Highlight/Color/FontFamily 注入与表格 align/colwidth 注入", () => {
    expect(
      sanitizeInlineStyleAttribute(
        "constructor: /* ' */; position: fixed; inset: 0; z-index: 999999; background: url(https://evil.example/steal); /* ' */",
      ),
    ).toBeNull();

    // HTML 初始输入（preview 只读态不触发 appendTransaction）也必须由 SafeHighlight/SafeColor/SafeFontFamily 在 parseHTML 拦截
    const htmlPayload =
      '<p><mark data-color="red; position: fixed; inset: 0; z-index: 99999; background-image: url(https://evil.example/steal)">PWNED</mark><span style="font-family: \'foo\', url(https://evil.example/font); color: var(--ye-hijack)">SPAN</span></p>';
    editor = new Editor({
      extensions: FULL_STYLE_EXTENSIONS,
      editable: false,
      content: prepareEditorContent(htmlPayload, FULL_STYLE_EXTENSIONS),
    });
    expect(editor.getHTML()).not.toContain("position: fixed");
    expect(editor.getHTML()).not.toContain("evil.example");
    expect(editor.getHTML()).not.toContain("--ye-hijack");
    expect(JSON.stringify(editor.getJSON())).not.toContain("position: fixed");
    editor.destroy();

    // JSON tableCell / tableHeader 的原生 align 与 colwidth 数组注入也必须被三道防线拦截
    const tableAttackJson = {
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  attrs: {
                    align: "left; position: fixed; inset: 0; z-index: 99999; background: red",
                    verticalAlign: "middle; position: fixed; inset: 0",
                    colwidth: [
                      "100px; position: fixed; inset: 0; z-index: 99999; background: red; min-width: 1",
                    ],
                  },
                  content: [{ type: "paragraph", content: [{ type: "text", text: "CELL" }] }],
                },
              ],
            },
          ],
        },
      ],
    };
    editor = new Editor({
      extensions: FULL_STYLE_EXTENSIONS,
      content: prepareEditorContent(tableAttackJson, FULL_STYLE_EXTENSIONS),
    });
    expect(editor.getHTML()).not.toContain("position: fixed");
    expect(JSON.stringify(editor.getJSON())).not.toContain("position: fixed");
    editor.destroy();

    // 合法 verticalAlign（style / valign / data-vertical-align）与 backgroundColor 共存无损解析渲染
    editor = new Editor({
      extensions: FULL_STYLE_EXTENSIONS,
      content: prepareEditorContent(
        '<table><tbody><tr><th valign="bottom"><p>H</p></th><td style="background-color: #eff6ff; vertical-align: middle"><p>C</p></td></tr></tbody></table>',
        FULL_STYLE_EXTENSIONS,
      ),
    });
    const tableHtml = editor.getHTML();
    expect(tableHtml).toContain('data-vertical-align="bottom"');
    expect(tableHtml).toContain("vertical-align: bottom");
    expect(tableHtml).toContain('data-vertical-align="middle"');
    expect(tableHtml).toContain("vertical-align: middle");
    expect(tableHtml).toContain("background-color:");
    expect(tableHtml).toContain("data-background-color=");
  });
});
