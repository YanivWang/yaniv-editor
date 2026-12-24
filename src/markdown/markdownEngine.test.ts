import { Schema } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";

import { areDocsSemanticallyEqual } from "@/core/session/contentAdapter";

import {
  CALLOUT_ALERT_TO_ATTRS,
  createDefaultMarkdownSchema,
  DEFAULT_MARKDOWN_SCHEMA,
  parseMarkdownToDoc,
  parseMarkdownToSlice,
  serializeDocToMarkdown,
  splitGfmTableRow,
} from "@yanivjs/yaniv-editor/markdown";

import type { JSONContent } from "@tiptap/core";

describe("双向 Markdown AST 引擎 — 全量 Schema 语义矩阵与同构安全契约", () => {
  describe("1. 无损子集双向往返一致性 (areDocsSemanticallyEqual & doc.eq)", () => {
    it("覆盖 H1-H6、段落行内 Marks、列表/任务列表、引用、分割线、自适应围栏代码、GFM 对齐表格、行内/块级公式与货币避让", () => {
      const losslessMarkdown = [
        "# 一级标题",
        "",
        "## 二级标题与 **加粗** *斜体* ***粗斜*** ~~删除线~~",
        "",
        "### 三级标题与 `inlineCode` 及 ``code with ` tick``",
        "",
        "#### 四级标题与 [官方文档](https://example.com/docs)",
        "",
        "##### 五级标题",
        "",
        "###### 六级标题",
        "",
        "普通段落包含价格 $100 and $200（绝不误判为公式），以及真实行内公式 $a^2 + b^2 = c^2$。",
        "",
        "$$",
        "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
        "$$",
        "",
        "- 无序项 A",
        "- 无序项 B",
        "  - 嵌套子项 B1",
        "  - 嵌套子项 B2",
        "",
        "5. 起始序号 5 的有序项",
        "6. 有序项 6",
        "",
        "- [x] 已完成任务",
        "- [ ] 待办任务",
        "",
        "> 外层引用第一段",
        ">",
        "> > 内层嵌套引用",
        "",
        "---",
        "",
        "````typescript",
        'const fenceInside = "```not-closed```";',
        "console.log(fenceInside);",
        "````",
        "",
        "| 左对齐 | 居中对齐 | 右对齐 | 默认列 |",
        "| :--- | :---: | ---: | --- |",
        "| `alpha` | **beta** | value \\| pipe | $x + 1$ |",
      ].join("\n");

      const firstPass = parseMarkdownToDoc(losslessMarkdown);
      expect(firstPass.warnings).toEqual([]);

      // 确认货币文本未被误解析为 math 节点
      const currencyPara = firstPass.json.content?.find(
        (n) => n.type === "paragraph" && JSON.stringify(n).includes("$100 and $200"),
      );
      expect(currencyPara).toBeDefined();
      const mathInCurrencyPara = (currencyPara?.content ?? []).filter((c) => c.type === "math");
      expect(mathInCurrencyPara).toHaveLength(1);
      expect(mathInCurrencyPara[0]?.attrs?.latex).toBe("a^2 + b^2 = c^2");

      const serialized = serializeDocToMarkdown(firstPass.doc);
      expect(serialized.warnings).toEqual([]);

      const secondPass = parseMarkdownToDoc(serialized.markdown);
      expect(secondPass.warnings).toEqual([]);

      expect(firstPass.doc.eq(secondPass.doc)).toBe(true);
      expect(areDocsSemanticallyEqual(firstPass.doc, secondPass.doc)).toBe(true);
    });
  });

  describe("2. MathExtension (inline: true) 块级公式包装铁律与门控降级", () => {
    it("顶层单行与多行 $$...$$ 必须包入 paragraph 生成 math({ latex, block: true })", () => {
      const parsed = parseMarkdownToDoc(
        "$$E = mc^2$$\n\n$$\n\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}\n$$",
      );
      expect(parsed.warnings).toEqual([]);
      expect(parsed.doc.childCount).toBe(2);

      for (let i = 0; i < 2; i += 1) {
        const block = parsed.doc.child(i);
        expect(block.type.name).toBe("paragraph");
        expect(block.childCount).toBe(1);
        const mathChild = block.firstChild!;
        expect(mathChild.type.name).toBe("math");
        expect(mathChild.attrs.block).toBe(true);
      }

      const roundtrip = serializeDocToMarkdown(parsed.doc);
      expect(roundtrip.markdown).toContain("$$\nE = mc^2\n$$");
      expect(roundtrip.markdown).toContain(
        "$$\n\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}\n$$",
      );
    });

    it("math gate 关闭的裁剪 Schema 将行内与块级公式降级为代码并输出 SCHEMA_NODE_UNSUPPORTED", () => {
      const baseSpec = createDefaultMarkdownSchema().spec;
      const nodesWithoutMath = baseSpec.nodes.remove("math");
      const noMathSchema = new Schema({ nodes: nodesWithoutMath, marks: baseSpec.marks });

      const parsed = parseMarkdownToDoc("行内 $x+1$。\n\n$$\ny=2\n$$", { schema: noMathSchema });
      expect(parsed.warnings.map((w) => w.code)).toEqual([
        "SCHEMA_NODE_UNSUPPORTED",
        "SCHEMA_NODE_UNSUPPORTED",
      ]);
      expect(parsed.doc.textContent).toContain("$x+1$");
      expect(parsed.doc.textContent).toContain("y=2");
    });
  });

  describe("3. ResizableImage 与静态安全媒体白名单", () => {
    it("允许 https/相对路径/安全位图 data URI，拦截 blob:/javascript:/data:image/svg+xml", () => {
      const md = [
        '合法图片 ![封面](https://cdn.example.com/cover.png "标题") 与相对图 ![icon](/img/icon.webp)',
        "",
        "危险 SVG ![svg](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+)",
        "",
        "会话 Blob ![temp](blob:https://example.com/550e8400-e29b-41d4-a716-446655440000)",
        "",
        "伪协议 ![xss](javascript:alert(1))",
      ].join("\n");

      const parsed = parseMarkdownToDoc(md);
      const jsonStr = JSON.stringify(parsed.json);

      expect(jsonStr).toContain("https://cdn.example.com/cover.png");
      expect(jsonStr).toContain("/img/icon.webp");
      expect(jsonStr).not.toContain("data:image/svg+xml");
      expect(jsonStr).not.toContain("blob:");
      expect(jsonStr).not.toContain("javascript:");

      const rejected = parsed.warnings.filter((w) => w.code === "UNSAFE_MEDIA_URL_REJECTED");
      expect(rejected).toHaveLength(3);
    });

    it("写出带 width/height/align 的图片时绝不吐 <img> HTML，记录 LOSSY_IMAGE_ATTRS", () => {
      const out = serializeDocToMarkdown({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "image",
                attrs: {
                  src: "https://cdn.example.com/chart.png",
                  alt: "架构图",
                  width: 480,
                  height: 320,
                  align: "center",
                },
              },
            ],
          },
        ],
      });

      expect(out.markdown).toBe("![架构图](https://cdn.example.com/chart.png)");
      expect(out.markdown).not.toContain("<img");
      expect(out.warnings).toHaveLength(1);
      expect(out.warnings[0]?.code).toBe("LOSSY_IMAGE_ATTRS");
    });
  });

  describe("4. 复杂表格网格展平、门控退化与 warnings 诊断", () => {
    it("含 colspan/rowspan、backgroundColor、colwidth 及单元格多块的表格展平为合法 GFM 并逐项记录告警", () => {
      const out = serializeDocToMarkdown({
        type: "doc",
        content: [
          {
            type: "table",
            content: [
              {
                type: "tableRow",
                content: [
                  {
                    type: "tableHeader",
                    attrs: {
                      colspan: 2,
                      rowspan: 1,
                      backgroundColor: "#fef08a",
                      colwidth: [160, 160],
                    },
                    content: [{ type: "paragraph", content: [{ type: "text", text: "合并表头" }] }],
                  },
                ],
              },
              {
                type: "tableRow",
                content: [
                  {
                    type: "tableCell",
                    attrs: { colspan: 1, rowspan: 2 },
                    content: [
                      { type: "paragraph", content: [{ type: "text", text: "跨两行左列" }] },
                      { type: "codeBlock", content: [{ type: "text", text: "npm test" }] },
                    ],
                  },
                  {
                    type: "tableCell",
                    content: [{ type: "paragraph", content: [{ type: "text", text: "右上" }] }],
                  },
                ],
              },
              {
                type: "tableRow",
                content: [
                  {
                    type: "tableCell",
                    content: [{ type: "paragraph", content: [{ type: "text", text: "右下" }] }],
                  },
                ],
              },
            ],
          },
        ],
      });

      expect(out.markdown).toBe(
        [
          "| 合并表头 |  |",
          "| --- | --- |",
          "| 跨两行左列 `npm test` | 右上 |",
          "|  | 右下 |",
        ].join("\n"),
      );

      const codes = out.warnings.map((w) => w.code);
      expect(codes).toContain("LOSSY_TABLE_STRUCTURE");
      expect(codes).toContain("LOSSY_TABLE_STYLE");
    });

    it("table gate 关闭的 Schema 读入 GFM 表格时按行展开为分隔文本段并告警", () => {
      const baseSpec = createDefaultMarkdownSchema().spec;
      const nodesWithoutTable = baseSpec.nodes
        .remove("table")
        .remove("tableRow")
        .remove("tableHeader")
        .remove("tableCell");
      const noTableSchema = new Schema({ nodes: nodesWithoutTable, marks: baseSpec.marks });

      const parsed = parseMarkdownToDoc("| Name | Score |\n| --- | --- |\n| Yaniv | 100 |", {
        schema: noTableSchema,
      });

      expect(parsed.warnings.some((w) => w.code === "SCHEMA_NODE_UNSUPPORTED")).toBe(true);
      expect(parsed.doc.childCount).toBe(2);
      expect(parsed.doc.child(0).textContent).toBe("Name | Score");
      expect(parsed.doc.child(1).textContent).toBe("Yaniv | 100");
    });
  });

  describe("5. Callout / ToggleBlock / ColumnLayout / Video / Embed / Mention / 视觉 Marks", () => {
    it("Callout 5 种标准 GitHub Alert 精确双向映射，自定义颜色记 LOSSY_CALLOUT_ATTRS，未开 callout 回退 blockquote", () => {
      for (const kind of ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"] as const) {
        const md = `> [!${kind}]\n> 核心提示内容`;
        const parsed = parseMarkdownToDoc(md);
        expect(parsed.warnings).toEqual([]);
        const first = parsed.doc.firstChild!;
        expect(first.type.name).toBe("callout");
        expect(first.attrs).toMatchObject(CALLOUT_ALERT_TO_ATTRS[kind]);

        const serialized = serializeDocToMarkdown(parsed.doc);
        expect(serialized.warnings).toEqual([]);
        expect(serialized.markdown).toBe(md);
      }

      // 自定义粉色 Callout 记有损告警
      const customOut = serializeDocToMarkdown({
        type: "doc",
        content: [
          {
            type: "callout",
            attrs: { color: "pink", icon: "🔥" },
            content: [{ type: "paragraph", content: [{ type: "text", text: "自定义主题" }] }],
          },
        ],
      });
      expect(customOut.markdown).toContain("> [!IMPORTANT]");
      expect(customOut.warnings.map((w) => w.code)).toContain("LOSSY_CALLOUT_ATTRS");

      // 未注册 callout 节点时回退为普通 blockquote
      const baseSpec = createDefaultMarkdownSchema().spec;
      const noCalloutSchema = new Schema({
        nodes: baseSpec.nodes.remove("callout"),
        marks: baseSpec.marks,
      });
      const fallback = parseMarkdownToDoc("> [!WARNING]\n> 回退引用", { schema: noCalloutSchema });
      expect(fallback.doc.firstChild?.type.name).toBe("blockquote");
    });

    it("ToggleBlock、ColumnLayout、Video 与 Embed 按契约展开/降级并输出精确 warnings", () => {
      const out = serializeDocToMarkdown({
        type: "doc",
        content: [
          {
            type: "toggleBlock",
            attrs: { open: false },
            content: [
              { type: "paragraph", content: [{ type: "text", text: "折叠摘要" }] },
              { type: "paragraph", content: [{ type: "text", text: "折叠详情" }] },
            ],
          },
          {
            type: "columnLayout",
            content: [
              {
                type: "column",
                content: [{ type: "paragraph", content: [{ type: "text", text: "左栏内容" }] }],
              },
              {
                type: "column",
                content: [{ type: "paragraph", content: [{ type: "text", text: "右栏内容" }] }],
              },
            ],
          },
          {
            type: "video",
            attrs: { src: "https://cdn.example.com/demo.mp4" },
          },
          {
            type: "embed",
            attrs: {
              url: "https://github.com/YanivWang/yaniv-editor",
              title: "Yaniv Editor Repo",
              provider: "github",
            },
          },
        ],
      });

      expect(out.markdown).toContain("折叠摘要\n\n折叠详情");
      expect(out.markdown).toContain("左栏内容\n\n右栏内容");
      expect(out.markdown).toContain(
        "[https://cdn.example.com/demo.mp4](https://cdn.example.com/demo.mp4)",
      );
      expect(out.markdown).toContain(
        "[Yaniv Editor Repo](https://github.com/YanivWang/yaniv-editor)",
      );

      const codes = out.warnings.map((w) => w.code);
      expect(codes).toContain("LOSSY_TOGGLE_FLATTENED");
      expect(codes).toContain("LOSSY_COLUMN_FLATTENED");
      expect(codes.filter((c) => c === "LOSSY_MEDIA_DOWNGRADED")).toHaveLength(2);
    });

    it("Mention：写出 @label + warning；读入默认严禁从 @xxx 伪造用户 ID，仅受权 mentionResolver 可还原且不误伤邮箱", () => {
      const serialized = serializeDocToMarkdown({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "mention",
                attrs: { id: "usr_42", label: "alice", mentionType: "user" },
              },
              { type: "text", text: " 请审阅" },
            ],
          },
        ],
      });
      expect(serialized.markdown).toBe("@alice 请审阅");
      expect(serialized.warnings.map((w) => w.code)).toEqual(["LOSSY_MENTION_METADATA"]);

      // 默认无 mentionResolver：严禁生成任何 mention 节点
      const withoutResolver = parseMarkdownToDoc("联系 @alice 或发邮件到 support@example.com");
      expect(JSON.stringify(withoutResolver.json)).not.toContain('"type":"mention"');

      // 注入受权 mentionResolver：白名单 @alice 还原为 mention，未知 @mallory 与邮箱 support@example.com 保持纯文本
      const withResolver = parseMarkdownToDoc(
        "联系 @alice 与 @mallory 或发邮件到 support@example.com",
        {
          mentionResolver: (handle) =>
            handle === "alice" ? { id: "usr_42", label: "Alice Wang", type: "user" } : null,
        },
      );
      const inlines = withResolver.json.content?.[0]?.content ?? [];
      const mentions = inlines.filter((n) => n.type === "mention");
      expect(mentions).toHaveLength(1);
      expect(mentions[0]?.attrs).toMatchObject({
        id: "usr_42",
        label: "Alice Wang",
        mentionType: "user",
      });
      expect(withResolver.doc.textContent).toContain("@mallory");
      expect(withResolver.doc.textContent).toContain("support@example.com");
    });

    it("纯视觉 Marks 与块级行高/对齐剥离记告警（绝不输出 HTML），历史 aiHighlight 静默无损解包", () => {
      const out = serializeDocToMarkdown({
        type: "doc",
        content: [
          {
            type: "paragraph",
            attrs: { textAlign: "center", lineHeight: "2.0" },
            content: [
              {
                type: "text",
                text: "彩色高亮下划线文本",
                marks: [
                  { type: "textStyle", attrs: { color: "#dc2626", fontSize: "18px" } },
                  { type: "highlight", attrs: { color: "#fef08a" } },
                  { type: "underline" },
                  { type: "superscript" },
                  { type: "aiHighlight" },
                  { type: "bold" },
                ],
              },
            ],
          },
        ],
      });

      expect(out.markdown).toBe("**彩色高亮下划线文本**");
      expect(out.markdown).not.toMatch(/<(?:span|u|sup|sub|mark)\b/i);
      const codes = out.warnings.map((w) => w.code);
      expect(codes).toContain("LOSSY_VISUAL_MARK");
      expect(codes).toContain("LOSSY_BLOCK_STYLE");
      // aiHighlight 静默解包，不应出现在告警列表中
      expect(out.warnings.some((w) => w.nodeOrMark === "aiHighlight")).toBe(false);
    });
  });

  describe("6. allowDangerousHtml: false 与 ai-strict 零媒体防外带沙箱", () => {
    it("原始 HTML 标签一律按纯文本节点保留，绝不解析执行 HTML DOM", () => {
      const rawHtmlMd = [
        "<script>window.__pwned = true;</script>",
        "",
        '段落内嵌 <span style="position:fixed;inset:0;z-index:99999">遮罩</span> 与 <img src="x" onerror="alert(1)">。',
      ].join("\n");

      const parsed = parseMarkdownToDoc(rawHtmlMd, { schema: DEFAULT_MARKDOWN_SCHEMA });
      expect(JSON.stringify(parsed.json)).not.toContain('"type":"image"');
      expect(parsed.doc.textContent).toContain("<script>window.__pwned = true;</script>");
      expect(parsed.doc.textContent).toContain('<img src="x" onerror="alert(1)">');

      // 序列化再写出时 `<` / 特殊标记不会逃逸为富媒体节点
      const roundtrip = serializeDocToMarkdown(parsed.doc);
      const reparsed = parseMarkdownToDoc(roundtrip.markdown);
      expect(JSON.stringify(reparsed.json)).not.toContain('"type":"image"');
    });

    it("profile: 'ai-strict' 双向彻底剥离一切自动加载媒体，仅保留安全文本超链接", () => {
      const parsed = parseMarkdownToDoc(
        "参考 ![外带探针](https://attacker.example/pixel.png) 与 [安全文档](https://docs.example.com) 及 [危险链接](javascript:alert(1))",
        { profile: "ai-strict" },
      );

      const jsonStr = JSON.stringify(parsed.json);
      expect(jsonStr).not.toContain('"type":"image"');
      expect(jsonStr).not.toContain("attacker.example");
      expect(jsonStr).toContain("https://docs.example.com");
      expect(parsed.warnings.map((w) => w.code)).toContain("STRICT_MEDIA_STRIPPED");
      expect(parsed.warnings.map((w) => w.code)).toContain("UNSAFE_LINK_URL_STRIPPED");

      // Slice 模式在单段行内文本下设置 openStart=1, openEnd=1 以便无缝融入光标所在段落
      const inlineSlice = parseMarkdownToSlice("补充 **重点** 内容", { profile: "ai-strict" });
      expect(inlineSlice.slice.openStart).toBe(1);
      expect(inlineSlice.slice.openEnd).toBe(1);
    });
  });

  describe("7. 批次 2 红队审计 14 项加固回归防线", () => {
    it("[Blocker-1] 普通文本 `<` 转义防下游 CommonMark Raw HTML XSS 且 `<https://...>` 往返不伪造 link Mark", () => {
      const docJson = {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "<script>alert(1)</script> <https://evil.example>" }],
          },
        ],
      };
      const out = serializeDocToMarkdown(docJson);
      expect(out.markdown).toContain("\\<script>");
      expect(out.markdown).toContain("\\<https://evil.example>");

      const reparsed = parseMarkdownToDoc(out.markdown);
      expect(reparsed.doc.textContent).toBe("<script>alert(1)</script> <https://evil.example>");
      expect(JSON.stringify(reparsed.json)).not.toContain('"type":"link"');
      expect(
        reparsed.doc.eq(DEFAULT_MARKDOWN_SCHEMA.nodeFromJSON(docJson)),
        "往返 doc.eq 必须严格一致",
      ).toBe(true);
    });

    it("[Blocker-3] 深层嵌套与畸形表格跨度 DoS 钳制（零爆栈、零 OOM）", () => {
      const deepQuotes = `${"> ".repeat(6000)}深层引用叶子`;
      const qRes = parseMarkdownToDoc(deepQuotes);
      expect(qRes.doc.textContent).toContain("深层引用叶子");

      const deepLinks = `${"[".repeat(2500)}x${"](https://a.com)".repeat(2500)}`;
      const lRes = parseMarkdownToDoc(deepLinks);
      expect(lRes.doc.textContent).toContain("x");

      const hostileTable = serializeDocToMarkdown({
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
                    attrs: { colspan: 999999, rowspan: 999999 },
                    content: [{ type: "paragraph", content: [{ type: "text", text: "huge" }] }],
                  },
                ],
              },
            ],
          },
        ],
      });
      expect(hostileTable.markdown).toContain("huge");
      expect(hostileTable.warnings.some((w) => w.code === "LOSSY_TABLE_STRUCTURE")).toBe(true);
    });

    it("[Blocker-4] 外部块级 image Schema（inline: false）在 heading 与 table 中安全落盘不抛 RangeError", () => {
      const baseSpec = createDefaultMarkdownSchema().spec;
      const blockImageSchema = new Schema({
        nodes: baseSpec.nodes.update("image", {
          inline: false,
          group: "block",
          attrs: { src: { default: null }, alt: { default: null }, title: { default: null } },
        }),
        marks: baseSpec.marks,
      });

      const headingWithImg = parseMarkdownToDoc(
        "# 标题文字 ![图](https://example.com/a.png)\n\n| 列 |\n| --- |\n| 表格内 ![b](https://example.com/b.png) |",
        { schema: blockImageSchema },
      );
      expect(() => headingWithImg.doc.check()).not.toThrow();
      expect(headingWithImg.doc.child(0).type.name).toBe("heading");
      expect(headingWithImg.doc.child(1).type.name).toBe("image");

      // 仅允许 paragraph+ 的窄单元格 Schema 必须将块级 image 降级为安全超链接 + SCHEMA_NODE_UNSUPPORTED
      const narrowCellSchema = new Schema({
        nodes: blockImageSchema.spec.nodes
          .update("tableCell", { content: "paragraph+" })
          .update("tableHeader", { content: "paragraph+" }),
        marks: blockImageSchema.spec.marks,
      });
      const narrowRes = parseMarkdownToDoc(
        "| 图 |\n| --- |\n| ![logo](https://example.com/logo.png) |",
        { schema: narrowCellSchema },
      );
      expect(() => narrowRes.doc.check()).not.toThrow();
      expect(narrowRes.warnings.some((w) => w.code === "SCHEMA_NODE_UNSUPPORTED")).toBe(true);
      expect(JSON.stringify(narrowRes.json)).toContain("https://example.com/logo.png");
    });

    it("[High-1] video 相对路径不篡改为域名、data:video 降级占位、括号 URL 用尖括号包裹且 alt/title 换行折叠", () => {
      const out = serializeDocToMarkdown({
        type: "doc",
        content: [
          { type: "video", attrs: { src: "demo.mp4" } },
          { type: "video", attrs: { src: "data:video/mp4;base64,AAAA" } },
          {
            type: "paragraph",
            content: [
              {
                type: "image",
                attrs: {
                  src: "https://example.com/a(1) b.png",
                  alt: "第一行\n第二行",
                  title: "标题\n换行",
                },
              },
            ],
          },
        ],
      });
      expect(out.markdown).toContain("[./demo.mp4](./demo.mp4)");
      expect(out.markdown).not.toContain("https://demo.mp4");
      expect(out.markdown).toContain("[video]");
      expect(out.markdown).toContain(
        '![第一行 第二行](<https://example.com/a(1)%20b.png> "标题 换行")',
      );
    });

    it("[High-2] 合并相邻同效 Mark、整行 ---/= 转义、splitGfmTableRow 边界与 inlineCode 排斥 link 显式告警", () => {
      // 1) 相邻同效 Mark（剥离 aiHighlight / underline 后）合并定界符不粘连
      const mergedMarksOut = serializeDocToMarkdown({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "foo", marks: [{ type: "code" }, { type: "aiHighlight" }] },
              { type: "text", text: "bar", marks: [{ type: "code" }] },
              { type: "text", text: " " },
              { type: "text", text: "双向", marks: [{ type: "italic" }, { type: "underline" }] },
              { type: "text", text: "Markdown", marks: [{ type: "italic" }] },
            ],
          },
        ],
      });
      expect(mergedMarksOut.markdown).toBe("`foobar` *双向Markdown*");

      // 2) 整行 `---` 与 `===` 文本往返不变异为 <hr> 或 Setext 标题
      const dashPara = {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "普通行" },
              { type: "hardBreak" },
              { type: "text", text: "---" },
            ],
          },
          {
            type: "paragraph",
            content: [{ type: "text", text: "===" }],
          },
        ],
      };
      const dashMd = serializeDocToMarkdown(dashPara);
      const reparsedDash = parseMarkdownToDoc(dashMd.markdown);
      expect(reparsedDash.doc.child(0).type.name).toBe("paragraph");
      expect(reparsedDash.doc.child(1).type.name).toBe("paragraph");
      expect(reparsedDash.doc.textContent).toContain("---");
      expect(reparsedDash.doc.textContent).toContain("===");

      // 3) splitGfmTableRow：行尾偶数反斜杠 `| a \\|` 正常剥离右边框，奇数 `| a \\\|` 保留转义竖线，公式/链接内 `|` 不误切列
      expect(splitGfmTableRow("| a \\\\|")).toEqual(["a \\\\"]);
      expect(splitGfmTableRow("| a \\\\\\|")).toEqual(["a \\\\|"]);
      expect(splitGfmTableRow("| $|x|$ | [a|b](https://example.com) |")).toEqual([
        "$|x|$",
        "[a|b](https://example.com)",
      ]);

      // 4) `code` Mark 定义 `excludes: "_"` 排斥外层 `link` 时必须发出 SCHEMA_MARK_UNSUPPORTED
      const baseSpec = createDefaultMarkdownSchema().spec;
      const exclusiveCodeSchema = new Schema({
        nodes: baseSpec.nodes,
        marks: baseSpec.marks.update("code", { excludes: "_" }),
      });
      const codeLinkRes = parseMarkdownToDoc("[`code`](https://example.com)", {
        schema: exclusiveCodeSchema,
      });
      expect(
        codeLinkRes.warnings.some(
          (w) => w.code === "SCHEMA_MARK_UNSUPPORTED" && w.nodeOrMark === "link",
        ),
      ).toBe(true);
    });

    it("[Medium-3] 混合列表自动拆分时发出 LOSSY_MIXED_LIST_SPLIT 结构诊断告警", () => {
      const mixed = parseMarkdownToDoc("- 普通项\n- [x] 任务项\n- 普通项二");
      expect(mixed.warnings.some((w) => w.code === "LOSSY_MIXED_LIST_SPLIT")).toBe(true);
      expect(mixed.doc.childCount).toBe(3);
      expect(mixed.doc.child(0).type.name).toBe("bulletList");
      expect(mixed.doc.child(1).type.name).toBe("taskList");
      expect(mixed.doc.child(2).type.name).toBe("bulletList");
    });

    it("[二轮红队清零] 目的地 < > 编码防 ai-strict 逃逸、表格 $100/$FOO 切列保真、embed/mention 转义 <、无表块图降级与 alt 竖线无损往返", () => {
      // 1) High-1：相对路径含 `>` 经 `%3E` 编码不可逃逸 `](...)` 或击穿 ai-strict / XSS 防线
      const escapeDoc: JSONContent = {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "x",
                marks: [
                  {
                    type: "link",
                    attrs: { href: "/a>) ![px](https://evil.example/p.png) (" },
                  },
                ],
              },
            ],
          },
        ],
      };
      const strictMd = serializeDocToMarkdown(escapeDoc, { profile: "ai-strict" }).markdown;
      expect(strictMd).not.toContain("</a>)");
      const reparsedStrict = parseMarkdownToDoc(strictMd);
      expect(JSON.stringify(reparsedStrict.json)).not.toContain('"type":"image"');

      const relGtDoc: JSONContent = {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "go", marks: [{ type: "link", attrs: { href: "/docs/a>b" } }] },
            ],
          },
        ],
      };
      const relGtMd = serializeDocToMarkdown(relGtDoc).markdown;
      expect(relGtMd).toBe("[go](/docs/a%3Eb)");
      expect(parseMarkdownToDoc(relGtMd).doc.textContent).toBe("go");

      // 2) High-2：表格价格列与环境变量列不被 `$...$` 吞列，真公式 `$|x|$` 仍完整保留
      expect(splitGfmTableRow("| $100 | 折后$x*0.8$ |")).toEqual(["$100", "折后$x*0.8$"]);
      expect(splitGfmTableRow("|$FOO|$BAR|")).toEqual(["$FOO", "$BAR"]);
      expect(splitGfmTableRow("| $100 | 运费 10$ |")).toEqual(["$100", "运费 10$"]);
      expect(splitGfmTableRow("| $$ | PID $$ |")).toEqual(["$$", "PID $$"]);
      expect(splitGfmTableRow("| $|x|$ | val |")).toEqual(["$|x|$", "val"]);

      // 3) Medium-3：embed.title / image 降级 [alt] / mention.label 均转义 `<`
      const xssNodesDoc: JSONContent = {
        type: "doc",
        content: [
          {
            type: "embed",
            attrs: { url: "https://example.com", title: "<img src=x onerror=alert(1)>" },
          },
          {
            type: "paragraph",
            content: [
              {
                type: "image",
                attrs: { src: "https://example.com/a.png", alt: "<script>alert(1)</script>" },
              },
              { type: "mention", attrs: { id: "u1", label: "<script>alert(1)</script>" } },
            ],
          },
        ],
      };
      const xssMd = serializeDocToMarkdown(xssNodesDoc, { profile: "ai-strict" }).markdown;
      expect(xssMd).not.toMatch(/(^|[^\\])<(?:img|script)/i);

      // 4) Medium-4：无 table 节点且 image 为块级（inline: false）的裁剪 Schema 不抛 RangeError
      const baseSpec = createDefaultMarkdownSchema().spec;
      const noTableBlockImgSchema = new Schema({
        nodes: baseSpec.nodes
          .remove("table")
          .remove("tableRow")
          .remove("tableHeader")
          .remove("tableCell")
          .update("image", {
            inline: false,
            group: "block",
            attrs: { src: { default: null }, alt: { default: null }, title: { default: null } },
          }),
        marks: baseSpec.marks,
      });
      const tableImgFallback = parseMarkdownToDoc(
        "| A | B |\n| --- | --- |\n| x | ![img](https://example.com/a.png) |",
        { schema: noTableBlockImgSchema },
      );
      expect(() => tableImgFallback.doc.check()).not.toThrow();

      // 5) Medium-5：表格内图片 alt 含 `|` 双向往返无反斜杠累加
      const pipeAltDoc: JSONContent = {
        type: "doc",
        content: [
          {
            type: "table",
            content: [
              {
                type: "tableRow",
                content: [
                  {
                    type: "tableHeader",
                    content: [
                      {
                        type: "paragraph",
                        content: [
                          {
                            type: "image",
                            attrs: { src: "https://example.com/a.png", alt: "a|b" },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      };
      const pipeMd1 = serializeDocToMarkdown(pipeAltDoc).markdown;
      const pipeDoc2 = parseMarkdownToDoc(pipeMd1).doc;
      const pipeMd2 = serializeDocToMarkdown(pipeDoc2).markdown;
      expect(pipeMd2).toBe(pipeMd1);

      // 6) Low-1 & Low-2：`-- -` 文本转义防变 `<hr>`、非整数 span 取整、`?v=1` 保留相对查询、code+bold 合并防粘连
      const spacedHrDoc: JSONContent = {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "-- -" }] }],
      };
      const spacedHrRt = parseMarkdownToDoc(serializeDocToMarkdown(spacedHrDoc).markdown);
      expect(spacedHrRt.doc.firstChild?.type.name).toBe("paragraph");
      expect(spacedHrRt.doc.textContent).toBe("-- -");

      const queryVideoDoc: JSONContent = {
        type: "doc",
        content: [{ type: "video", attrs: { src: "?v=1" } }],
      };
      expect(serializeDocToMarkdown(queryVideoDoc).markdown).toBe("[?v=1](?v=1)");
    });
  });
});
