import { inflateRawSync } from "node:zlib";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  A4_PAGE_HEIGHT_TWIP,
  A4_PAGE_WIDTH_TWIP,
  exportDocJsonToWord,
  exportToWord,
  htmlToDocJson,
  normalizeColorToHex6,
  parseStrictPxValue,
  pxToHalfPoint,
  pxToTwip,
  sanitizeSvgBytes,
} from "./wordExport";

import type { JSONContent } from "@tiptap/core";

vi.mock("file-saver", () => ({ saveAs: vi.fn() }));
const { saveAs } = await import("file-saver");

/** 真实解包 Packer 产出的 `.docx` ZIP 二进制为 `filename -> Uint8Array` 映射 */
async function unpackDocxZip(blob: Blob): Promise<Map<string, Uint8Array>> {
  const ab = await blob.arrayBuffer();
  const buf = new Uint8Array(ab);
  const view = new DataView(ab);
  const files = new Map<string, Uint8Array>();

  // 定位 EOCD
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Invalid DOCX ZIP: missing EOCD");

  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  let cursor = cdOffset;
  const decoder = new TextDecoder("utf-8");

  while (cursor < cdOffset + cdSize) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compSize = view.getUint32(cursor + 20, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(buf.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    const content = method === 8 ? new Uint8Array(inflateRawSync(raw)) : raw;
    files.set(name, content);
  }
  return files;
}

function readXml(files: Map<string, Uint8Array>, path: string): string {
  const bytes = files.get(path);
  if (!bytes) throw new Error(`Missing ZIP entry: ${path}`);
  return new TextDecoder("utf-8").decode(bytes);
}

/** 真实有效的 1x1 透明 PNG 二进制 */
const REAL_PNG_1X1 = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

/** 合法 RIFF WEBP 头（VP8X 2x2） */
const SYNTHETIC_WEBP = (() => {
  const b = new Uint8Array(30);
  b.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  b.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  b.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  b[24] = 1; // width = 2
  b[27] = 1; // height = 2
  return b;
})();

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("严格单位换算与颜色/SVG 纯函数", () => {
  it("仅接受正数 px 换算，拒绝 em/rem/% 盲算", () => {
    expect(parseStrictPxValue("20px")).toBe(20);
    expect(parseStrictPxValue("14.5px")).toBe(14.5);
    expect(parseStrictPxValue(120)).toBe(120);
    expect(parseStrictPxValue("1.5em")).toBeNull();
    expect(parseStrictPxValue("2rem")).toBeNull();
    expect(parseStrictPxValue("100%")).toBeNull();
    expect(parseStrictPxValue("-10px")).toBeNull();

    expect(pxToTwip(100)).toBe(1500);
    expect(pxToHalfPoint(20)).toBe(30);
  });

  it("normalizeColorToHex6 正确归一化 Hex / RGB / 命名色", () => {
    expect(normalizeColorToHex6("#f0a")).toBe("FF00AA");
    expect(normalizeColorToHex6("#a3e635")).toBe("A3E635");
    expect(normalizeColorToHex6("rgb(16, 185, 129)")).toBe("10B981");
    expect(normalizeColorToHex6("rgba(0, 0, 0, 0)")).toBeNull();
    expect(normalizeColorToHex6("blue")).toBe("2563EB");
  });

  it("sanitizeSvgBytes 剥离 script、on*、foreignObject 与外部 href/url()", () => {
    const dirty = new TextEncoder().encode(
      `<svg width="40" height="40" onclick="alert(1)"><script>evil()</script><foreignObject><div>x</div></foreignObject><a href="https://evil.example/leak"><rect fill="url(https://evil.example/bg)" width="40" height="40"/></a><use href="#localId"/></svg>`,
    );
    const cleaned = new TextDecoder().decode(sanitizeSvgBytes(dirty)!);
    expect(cleaned).toContain("<svg");
    expect(cleaned).not.toContain("<script");
    expect(cleaned).not.toContain("onclick");
    expect(cleaned).not.toContain("foreignObject");
    expect(cleaned).not.toContain("https://evil.example");
    expect(cleaned).toContain('href="#localId"');
  });
});

describe("exportDocJsonToWord 真实 OOXML ZIP 解包断言", () => {
  it("直出 A4 页面、全组合 Marks、跨行列底色表格、自定义有序 start、任务项、Callout、Toggle/分栏、Math 与媒体外链", async () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1, textAlign: "center" },
          content: [{ type: "text", text: "季度工程架构报告" }],
        },
        {
          type: "paragraph",
          attrs: { lineHeight: "1.5" },
          content: [
            {
              type: "text",
              text: "高亮彩色字",
              marks: [
                { type: "bold" },
                { type: "italic" },
                { type: "underline" },
                { type: "strike" },
                { type: "highlight", attrs: { color: "#A3E635" } },
                {
                  type: "textStyle",
                  attrs: { color: "#1D4ED8", fontFamily: "Georgia, serif", fontSize: "20px" },
                },
                { type: "aiHighlight", attrs: { status: "suggested" } },
              ],
            },
            { type: "text", text: " " },
            {
              type: "text",
              text: "官方文档",
              marks: [{ type: "link", attrs: { href: "https://example.com/docs" } }],
            },
            { type: "text", text: " " },
            { type: "text", text: "inlineCode()", marks: [{ type: "code" }] },
            { type: "text", text: " " },
            { type: "math", attrs: { latex: "E=mc^2", block: false } },
          ],
        },
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                {
                  type: "tableHeader",
                  attrs: { rowspan: 2, colspan: 1, backgroundColor: "#FFEB3B", colwidth: [180] },
                  content: [{ type: "paragraph", content: [{ type: "text", text: "跨行表头" }] }],
                },
                {
                  type: "tableHeader",
                  attrs: { colspan: 2, rowspan: 1, colwidth: [200, 200] },
                  content: [{ type: "paragraph", content: [{ type: "text", text: "跨列指标" }] }],
                },
              ],
            },
            {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  content: [
                    { type: "paragraph", content: [{ type: "text", text: "单元格段一" }] },
                    { type: "paragraph", content: [{ type: "text", text: "单元格段二" }] },
                  ],
                },
                {
                  type: "tableCell",
                  content: [{ type: "paragraph", content: [{ type: "text", text: "达标" }] }],
                },
              ],
            },
          ],
        },
        {
          type: "orderedList",
          attrs: { start: 5 },
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "第五步启动" }] }],
            },
          ],
        },
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: { checked: true },
              content: [{ type: "paragraph", content: [{ type: "text", text: "已完成项" }] }],
            },
            {
              type: "taskItem",
              attrs: { checked: false },
              content: [{ type: "paragraph", content: [{ type: "text", text: "待办项" }] }],
            },
          ],
        },
        {
          type: "callout",
          attrs: { color: "blue", icon: "ℹ️" },
          content: [{ type: "paragraph", content: [{ type: "text", text: "重要架构提示" }] }],
        },
        {
          type: "toggleBlock",
          content: [{ type: "paragraph", content: [{ type: "text", text: "折叠展开正文" }] }],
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
        { type: "video", attrs: { src: "https://cdn.example.com/demo.mp4" } },
        { type: "embed", attrs: { url: "https://example.com/card", title: "外部参考卡片" } },
      ],
    };

    const { blob, warnings } = await exportDocJsonToWord(doc);
    const files = await unpackDocxZip(blob);

    expect(files.has("[Content_Types].xml")).toBe(true);
    expect(files.has("word/document.xml")).toBe(true);
    expect(files.has("word/_rels/document.xml.rels")).toBe(true);

    const docXml = readXml(files, "word/document.xml");
    const relsXml = readXml(files, "word/_rels/document.xml.rels");
    const numXml = readXml(files, "word/numbering.xml");

    // A4 纸型与页边距
    expect(docXml).toContain(`w:w="${A4_PAGE_WIDTH_TWIP}"`);
    expect(docXml).toContain(`w:h="${A4_PAGE_HEIGHT_TWIP}"`);
    expect(docXml).toContain('w:top="1440"');

    // 全组合 Marks（20px -> 30 half-points、RGB 字体色、w:shd 高亮底色、aiHighlight 静默忽略）
    expect(docXml).toContain('w:sz w:val="30"');
    expect(docXml).toContain('w:color w:val="1D4ED8"');
    expect(docXml).toContain('w:fill="A3E635"');
    expect(docXml).toContain("inlineCode()");
    expect(docXml).toContain("$E=mc^2$");
    expect(relsXml).toContain("https://example.com/docs");

    // 表格跨行/跨列/背景色/表头/多段内容
    expect(docXml).toContain('w:vMerge w:val="restart"');
    expect(docXml).toContain('w:vMerge w:val="continue"');
    expect(docXml).toContain('w:gridSpan w:val="2"');
    expect(docXml).toContain('w:fill="FFEB3B"');
    expect(docXml).toContain("<w:tblHeader/>");
    expect(docXml).toContain("单元格段一");
    expect(docXml).toContain("单元格段二");

    // 有序列表自定义 start=5
    expect(numXml).toContain('w:start w:val="5"');

    // 任务项、Callout、Toggle、分栏与外链卡片
    expect(docXml).toContain("☑ ");
    expect(docXml).toContain("☐ ");
    expect(docXml).toContain("ℹ️ ");
    expect(docXml).toContain("重要架构提示");
    expect(docXml).toContain("折叠展开正文");
    expect(docXml).toContain("左栏内容");
    expect(docXml).toContain("右栏内容");
    expect(relsXml).toContain("https://cdn.example.com/demo.mp4");
    expect(relsXml).toContain("https://example.com/card");

    expect(warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining([
        "LOSSY_TOGGLE_FLATTENED",
        "LOSSY_COLUMN_FLATTENED",
        "LOSSY_MEDIA_DOWNGRADED",
      ]),
    );
  });

  it("字节魔数媒体管线：PNG 直出与单飞去重、WebP 转 PNG、SVG 清洗 + PNG fallback、魔数伪装与拉取失败优雅降级", async () => {
    const dirtySvg = new TextEncoder().encode(
      `<svg width="100" height="50" onload="alert(1)"><script>hack()</script><foreignObject>bad</foreignObject><a href="https://evil.example/track"><rect width="100" height="50"/></a></svg>`,
    );

    const mediaResolver = vi.fn(async (src: string) => {
      if (src === "https://cdn.example.com/a.png") return { bytes: REAL_PNG_1X1 };
      if (src === "https://cdn.example.com/b.webp") return { bytes: SYNTHETIC_WEBP };
      if (src === "https://cdn.example.com/c.svg") return { bytes: dirtySvg };
      if (src === "https://cdn.example.com/fake.png") {
        return { bytes: new TextEncoder().encode("<html>not a png</html>") };
      }
      if (src === "https://cdn.example.com/fail.png") throw new Error("network timeout");
      return null;
    });

    const transcodeImageToPng = vi.fn(async (_bytes: Uint8Array, fmt: "webp" | "avif" | "svg") => {
      if (fmt === "webp" || fmt === "svg") {
        // 附带不同尾字节以区分各自 SHA1 哈希落盘为独立 word/media/*.png
        const distinctPng = new Uint8Array(REAL_PNG_1X1.length + 1);
        distinctPng.set(REAL_PNG_1X1, 0);
        distinctPng[REAL_PNG_1X1.length] = fmt === "webp" ? 1 : 2;
        return { pngBytes: distinctPng, width: 64, height: 32 };
      }
      return null;
    });

    const doc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            // 同一张 PNG 出现两次，验证 Promise 单飞去重
            {
              type: "image",
              attrs: { src: "https://cdn.example.com/a.png", alt: "图A1", width: "120px" },
            },
            { type: "image", attrs: { src: "https://cdn.example.com/a.png", alt: "图A2" } },
            { type: "image", attrs: { src: "https://cdn.example.com/b.webp", alt: "图B" } },
            { type: "image", attrs: { src: "https://cdn.example.com/c.svg", alt: "图C" } },
            { type: "image", attrs: { src: "https://cdn.example.com/fake.png", alt: "伪造图" } },
            { type: "image", attrs: { src: "https://cdn.example.com/fail.png", alt: "超时图" } },
            { type: "image", attrs: { src: "javascript:alert(1)", alt: "恶意图" } },
          ],
        },
      ],
    };

    const { blob, warnings } = await exportDocJsonToWord(doc, {
      mediaResolver,
      transcodeImageToPng,
    });

    // 同 URL `a.png` 只请求一次
    expect(
      mediaResolver.mock.calls.filter(([url]) => url === "https://cdn.example.com/a.png"),
    ).toHaveLength(1);
    expect(transcodeImageToPng).toHaveBeenCalledTimes(2);

    const files = await unpackDocxZip(blob);
    const docXml = readXml(files, "word/document.xml");
    const mediaEntries = Array.from(files.entries()).filter(([k]) => k.startsWith("word/media/"));

    expect(docXml).toContain("a:blip");
    // 至少包含 PNG 与清洗后的 SVG + PNG fallback
    const pngEntries = mediaEntries.filter(([k]) => k.endsWith(".png"));
    const svgEntries = mediaEntries.filter(([k]) => k.endsWith(".svg"));
    expect(pngEntries.length).toBeGreaterThanOrEqual(3);
    expect(svgEntries.length).toBe(1);

    // 验证落盘 PNG 真实魔数
    for (const [, bytes] of pngEntries) {
      expect(Array.from(bytes.subarray(0, 8))).toEqual([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);
    }
    // 验证落盘 SVG 已被严格清洗
    const embeddedSvgText = new TextDecoder().decode(svgEntries[0][1]);
    expect(embeddedSvgText).not.toContain("<script");
    expect(embeddedSvgText).not.toContain("onload");
    expect(embeddedSvgText).not.toContain("foreignObject");
    expect(embeddedSvgText).not.toContain("https://evil.example");

    // 失败/伪装/危险协议图片降级为可读占位且回报对应 warnings，绝不中断整份导出
    expect(docXml).toContain("[Image: 伪造图]");
    expect(docXml).toContain("[Image: 超时图]");
    expect(docXml).toContain("[Image: 恶意图]");
    expect(warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(["IMAGE_INVALID_MAGIC", "IMAGE_FETCH_FAILED", "IMAGE_UNSAFE_URL"]),
    );
  });

  it("纯 Node 无转码器时 WebP 优雅降级为占位文本并记录 IMAGE_TRANSCODE_UNAVAILABLE", async () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "image", attrs: { src: "https://cdn.example.com/only.webp", alt: "WebP图" } },
          ],
        },
      ],
    };
    const { blob, warnings } = await exportDocJsonToWord(doc, {
      mediaResolver: async () => ({ bytes: SYNTHETIC_WEBP }),
      transcodeImageToPng: async () => null,
    });
    const files = await unpackDocxZip(blob);
    expect(readXml(files, "word/document.xml")).toContain("[Image: WebP图]");
    expect(warnings.some((w) => w.code === "IMAGE_TRANSCODE_UNAVAILABLE")).toBe(true);
  });
});

describe("兼容入口 exportToWord(html) 同构委派与内容保真", () => {
  it("产出真实可解包 .docx Blob 并按文件名保存，默认回退 document.docx", async () => {
    await exportToWord("<p>hello</p>", "报告");
    expect(saveAs).toHaveBeenCalledTimes(1);
    const [blob, filename] = vi.mocked(saveAs).mock.calls[0] as [Blob, string];
    expect(blob).toBeInstanceOf(Blob);
    expect(filename).toBe("报告.docx");
    const files = await unpackDocxZip(blob);
    expect(readXml(files, "word/document.xml")).toContain("hello");

    await exportToWord("");
    expect(vi.mocked(saveAs).mock.calls[1][1]).toBe("document.docx");
  });

  it("引用块多段、三层嵌套列表与复杂 HTML 经同构 HAST 委派内容 100% 保真不重复不丢失", async () => {
    const html = [
      "<h1>总标题</h1>",
      "<blockquote><p>引用第一段</p><p>引用第二段</p></blockquote>",
      "<ul><li><b>粗</b>外<ul><li>中<ul><li>内</li></ul></li></ul></li></ul>",
      "<pre><code>line1\nline2</code></pre>",
      "<table><tbody><tr><th>头</th></tr><tr><td>格</td></tr></tbody></table>",
    ].join("");

    await exportToWord(html, "fidelity");
    const [blob] = vi.mocked(saveAs).mock.calls[0] as [Blob, string];
    const files = await unpackDocxZip(blob);
    const xml = readXml(files, "word/document.xml");

    expect(xml).toContain("总标题");
    expect(xml).toContain("引用第一段");
    expect(xml).toContain("引用第二段");
    expect(xml).toContain('w:left="720"');
    expect(xml).toContain("line1");
    expect(xml).toContain("line2");
    expect(xml).toContain("<w:tbl>");
    // 嵌套子项“内”仅出现一次，绝不并入父项重复出现
    expect(xml.match(/内/g)).toHaveLength(1);
    expect(xml.match(/中/g)).toHaveLength(1);
  });

  it("SVG 清洗防命名空间前缀、<style> 外带、SMIL 动画、CDATA 混淆与合法实体防二次转义", () => {
    const hostileSvg = new TextEncoder().encode(
      [
        '<?xml version="1.0"?>',
        '<?xml-stylesheet type="text/xsl" href="https://evil.com/x.xsl"?>',
        '<svg xmlns:s="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/1999/xlink" width="120" height="60">',
        "<s:script>alert(1)</s:script>",
        '<s:style>@import url("https://evil.com/leak.css");</s:style>',
        '<s:foreignObject><iframe src="https://evil.com"/></s:foreignObject>',
        '<a x:href="javascript:alert(1)" x:onload="alert(2)"><rect fill="url(#safeGrad)" title="A &amp; B"/></a>',
        '<set attributeName="href" to="javascript:alert(3)"/>',
        '<animate attributeName="xlink:href" values="javascript:alert(4)"/>',
        '<text><![CDATA["<script>alert(5)</script>]]></text><script>alert(6)</script>',
        "</svg>",
      ].join(""),
    );

    const cleaned = sanitizeSvgBytes(hostileSvg);
    expect(cleaned).not.toBeNull();
    const out = new TextDecoder().decode(cleaned!);
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<s:script");
    expect(out).not.toContain("alert(6)");
    expect(out).toContain("&lt;script&gt;alert(5)&lt;/script&gt;");
    expect(out).not.toContain("xml-stylesheet");
    expect(out).not.toContain("@import");
    expect(out).not.toContain("foreignObject");
    expect(out).not.toContain("iframe");
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("onload");
    expect(out).not.toContain("<set");
    expect(out).not.toContain("<animate");
    expect(out).not.toContain("https://evil.com");
    expect(out).toContain('fill="url(#safeGrad)"');
    // 合法实体 &amp; 不被二次转义成 &amp;amp;
    expect(out).toContain('title="A &amp; B"');
    expect(out).not.toContain("&amp;amp;");
  });

  it("流式 chunked 超限中断、WebP 像素炸弹转码前拦断与转码膨胀字节重检", async () => {
    // 1. 模拟无 Content-Length 的 chunked ReadableStream 响应超限后立即 cancel
    let chunksPulled = 0;
    let streamCancelled = false;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        controller.enqueue(new Uint8Array(600));
      },
      cancel() {
        streamCancelled = true;
      },
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      headers: new Headers({ "content-type": "image/png" }),
      body: hugeStream,
    } as unknown as Response);

    const { warnings: streamWarnings } = await exportDocJsonToWord(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "image", attrs: { src: "https://cdn.example.com/chunked.png" } }],
          },
        ],
      },
      { maxSingleImageBytes: 1000 },
    );
    expect(streamCancelled).toBe(true);
    // ReadableStream 默认 highWaterMark=1 可能多预取 1 个分片，但绝不会无限拉取整段巨流
    expect(chunksPulled).toBeLessThanOrEqual(3);
    expect(streamWarnings.some((w) => w.code === "IMAGE_TOO_LARGE")).toBe(true);
    fetchSpy.mockRestore();

    // 2. 构造 6000x6000 WebP VP8X 像素炸弹，必须在调用 transcodeImageToPng 前即被拦断
    const bombWebp = new Uint8Array(30);
    bombWebp.set([0x52, 0x49, 0x46, 0x46, 22, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 0);
    bombWebp.set([0x56, 0x50, 0x38, 0x58], 12); // "VP8X"
    const wMinus1 = 5999;
    const hMinus1 = 5999;
    bombWebp[24] = wMinus1 & 0xff;
    bombWebp[25] = (wMinus1 >> 8) & 0xff;
    bombWebp[26] = (wMinus1 >> 16) & 0xff;
    bombWebp[27] = hMinus1 & 0xff;
    bombWebp[28] = (hMinus1 >> 8) & 0xff;
    bombWebp[29] = (hMinus1 >> 16) & 0xff;

    const transcodeSpy = vi.fn(async () => ({ pngBytes: REAL_PNG_1X1, width: 1, height: 1 }));
    const { warnings: bombWarnings } = await exportDocJsonToWord(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "image", attrs: { src: "https://cdn.example.com/bomb.webp" } }],
          },
        ],
      },
      { mediaResolver: async () => ({ bytes: bombWebp }), transcodeImageToPng: transcodeSpy },
    );
    expect(transcodeSpy).not.toHaveBeenCalled();
    expect(bombWarnings.some((w) => w.code === "IMAGE_TOO_LARGE")).toBe(true);

    // 3. 合法小 WebP 转码后膨胀成超 maxSingleImageBytes 的 PNG -> 必须被重检拦断
    const inflatedPng = new Uint8Array(2000);
    inflatedPng.set(REAL_PNG_1X1, 0);
    const { warnings: inflatedWarnings } = await exportDocJsonToWord(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "image", attrs: { src: "https://cdn.example.com/expand.webp" } }],
          },
        ],
      },
      {
        maxSingleImageBytes: 1000,
        mediaResolver: async () => ({ bytes: SYNTHETIC_WEBP }),
        transcodeImageToPng: async () => ({ pngBytes: inflatedPng, width: 10, height: 10 }),
      },
    );
    expect(inflatedWarnings.some((w) => w.code === "IMAGE_TOO_LARGE")).toBe(true);
  });

  it("全跨行合并空行不丢行错位、全空表格不崩、二级嵌套 <ol start=5> 生效与 HTML 表格属性/blob 图保留", async () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        // 全跨行合并空行表格（第 2 行所有列均被第 1 行 rowspan=2 占满）
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  attrs: { rowspan: 2, textAlign: "right" },
                  content: [{ type: "paragraph", content: [{ type: "text", text: "全跨A" }] }],
                },
                {
                  type: "tableCell",
                  attrs: { rowspan: 2 },
                  content: [{ type: "paragraph", content: [{ type: "text", text: "全跨B" }] }],
                },
              ],
            },
            { type: "tableRow", content: [] },
            {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  content: [{ type: "paragraph", content: [{ type: "text", text: "第三行1" }] }],
                },
                {
                  type: "tableCell",
                  content: [{ type: "paragraph", content: [{ type: "text", text: "第三行2" }] }],
                },
              ],
            },
          ],
        },
        // 全空表格（防 docx RangeError: Invalid array length）
        { type: "table", content: [{ type: "tableRow", content: [] }] },
        // 一级有序列表内嵌二级 <ol start="5">
        {
          type: "orderedList",
          attrs: { start: 1 },
          content: [
            {
              type: "listItem",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "外层1" }] },
                {
                  type: "orderedList",
                  attrs: { start: 5 },
                  content: [
                    {
                      type: "listItem",
                      content: [
                        { type: "paragraph", content: [{ type: "text", text: "子项从5起" }] },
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

    const { blob } = await exportDocJsonToWord(doc);
    const files = await unpackDocxZip(blob);
    const docXml = readXml(files, "word/document.xml");
    const numXml = readXml(files, "word/numbering.xml");

    // 3 行表格保留完整 3 个 <w:tr>，且第三行正常显示不错位
    expect((docXml.match(/<w:tr\b/g) ?? []).length).toBe(3);
    expect(docXml).toContain("第三行1");
    expect(docXml).toContain('w:val="right"');
    // level 1 具备 w:start w:val="5"
    expect(numXml).toMatch(/w:ilvl="1"[\s\S]*?w:start w:val="5"/);

    // 兼容入口 htmlToDocJson 保留编辑态 blob: 图片与单元格 data-background-color / data-text-align
    const parsedFromHtml = htmlToDocJson(
      '<p><img src="blob:https://app.example.com/local-1" alt="本地图"/></p><table><tr><td style="background-color:#ffeeaa;text-align:center">居中底色</td></tr></table>',
    );
    const { warnings: htmlWarnings } = await exportDocJsonToWord(parsedFromHtml, {
      mediaResolver: async () => null,
    });
    expect(htmlWarnings.some((w) => w.code === "IMAGE_FETCH_FAILED")).toBe(true);
    const htmlTable = parsedFromHtml.content?.find((n) => n.type === "table");
    const htmlCell = htmlTable?.content?.[0]?.content?.[0];
    expect(htmlCell?.attrs?.backgroundColor).toBe("#ffeeaa");
    expect(htmlCell?.attrs?.textAlign).toBe("center");
  });
});
