// @vitest-environment jsdom

import { deflateRawSync } from "node:zlib";

import { undo } from "@tiptap/pm/history";
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { MaxLengthGuard } from "@/extensions/maxLengthGuard";
import { ResizableImage } from "@/extensions/resizableImage";
import { installBrowserStubs, installLayoutStubs } from "@/testing/mountEditor";
import type { MammothImageElementInput } from "@/utils/optionalPeer";

const convertToHtml = vi.fn();

vi.mock("mammoth", () => ({
  default: {
    convertToHtml: (...args: unknown[]) => convertToHtml(...args),
    images: {
      imgElement: (fn: (image: MammothImageElementInput) => Promise<Record<string, string>>) => fn,
    },
  },
}));

import { readImageDimensionsFromBytes } from "./docxZipGuard";
import { exportDocJsonToWord } from "./wordExport";
import {
  commitImportedWordHtml,
  convertWordToHtml,
  DocxSecurityGuardError,
  importWordFile,
  inspectDocxZipSecurity,
  isDocxSecurityGuardError,
} from "./wordImport";

import type { Extensions } from "@tiptap/core";

beforeAll(() => {
  installBrowserStubs();
  installLayoutStubs();
});

interface SyntheticZipEntry {
  name: string;
  data: Uint8Array;
  deflate?: boolean;
  overrideCdUncompressed?: number;
  overrideLocalUncompressed?: number;
}

/** 构造标准 PKWARE ZIP 字节流（支持 STORE/DEFLATE 与自定义 header 大小用于防炸弹测试） */
function buildSyntheticZip(entries: SyntheticZipEntry[]): ArrayBuffer {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const compressed = entry.deflate ? new Uint8Array(deflateRawSync(entry.data)) : entry.data;
    const method = entry.deflate ? 8 : 0;
    const cdUncomp = entry.overrideCdUncompressed ?? entry.data.byteLength;
    const localUncomp = entry.overrideLocalUncompressed ?? entry.data.byteLength;

    const local = new Uint8Array(30 + nameBytes.length + compressed.byteLength);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    // 显式写入超大非零 CRC-32，确保任何将 CD +16 CRC 误读为 compressedSize 的回归都会瞬间暴露
    lv.setUint32(14, 0xdeadbeef, true);
    lv.setUint32(18, compressed.byteLength, true);
    lv.setUint32(22, localUncomp, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(compressed, 30 + nameBytes.length);
    localParts.push(local);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, 0xdeadbeef, true);
    cv.setUint32(20, compressed.byteLength, true);
    cv.setUint32(24, cdUncomp, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += local.byteLength;
  }

  const cdOffset = offset;
  const cdSize = cdParts.reduce((sum, p) => sum + p.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  const total = cdOffset + cdSize + eocd.byteLength;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of [...localParts, ...cdParts, eocd]) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  return out.buffer;
}

/** 构造仅包含合法 PNG 签名与指定宽高的最小字节流 */
function createPngBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false); // IHDR length
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = 8; // bit depth
  bytes[25] = 6; // RGBA
  return bytes;
}

function docxFile(entries?: SyntheticZipEntry[]): File {
  const buf = buildSyntheticZip(
    entries ?? [
      {
        name: "word/document.xml",
        data: new TextEncoder().encode("<w:document><w:body/></w:document>"),
      },
    ],
  );
  return new File([buf], "a.docx", {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}

function mammothReturns(html: string, messages: Array<{ message: string }> = []): void {
  convertToHtml.mockResolvedValue({ value: html, messages });
}

let editor: Editor | null = null;

function createEditor(content = "<p>原有内容</p>", maxLength?: number): Editor {
  const el = document.createElement("div");
  document.body.append(el);
  const extensions: Extensions = [StarterKit.configure({ link: false }), ResizableImage];
  if (typeof maxLength === "number") {
    extensions.push(MaxLengthGuard.configure({ getMaxLength: () => maxLength }));
  }
  editor = new Editor({ element: el, extensions, content });
  return editor;
}

beforeEach(() => {
  convertToHtml.mockReset();
});

afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("DOCX ZIP 与图片像素防炸弹预扫描（docxZipGuard）", () => {
  it("拒绝非法非 ZIP 二进制文件，不进入 mammoth", async () => {
    const fake = new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], "broken.docx");
    await expect(convertWordToHtml(fake)).rejects.toSatisfy(
      (e: unknown) => isDocxSecurityGuardError(e) && e.code === "DOCX_INVALID_ZIP",
    );
    expect(convertToHtml).not.toHaveBeenCalled();
  });

  it("拦截 ZIP 条目数爆炸、累计解压字节爆炸与异常压缩比炸弹（含 Local Header 交叉核验）", async () => {
    const manyEntries: SyntheticZipEntry[] = Array.from({ length: 12 }, (_, idx) => ({
      name: `word/part-${idx}.xml`,
      data: new Uint8Array([65]),
    }));
    await expect(
      inspectDocxZipSecurity(buildSyntheticZip(manyEntries), { maxEntries: 10 }),
    ).rejects.toMatchObject({ code: "DOCX_TOO_MANY_ENTRIES" });

    // Central Directory 谎报 100B，与 Local Header 10MB 矛盾 -> 立即拒收
    const deceptiveZip = buildSyntheticZip([
      {
        name: "word/document.xml",
        data: new Uint8Array(64),
        overrideCdUncompressed: 100,
        overrideLocalUncompressed: 10 * 1024 * 1024,
      },
    ]);
    await expect(
      inspectDocxZipSecurity(deceptiveZip, { maxUncompressedBytes: 5 * 1024 * 1024 }),
    ).rejects.toMatchObject({ code: "DOCX_INVALID_ZIP" });

    // 累计解压字节超限 -> 拦截 DOCX_UNCOMPRESSED_TOO_LARGE
    const oversizeZip = buildSyntheticZip([
      {
        name: "word/document.xml",
        data: new Uint8Array(100),
        overrideCdUncompressed: 10 * 1024 * 1024,
        overrideLocalUncompressed: 10 * 1024 * 1024,
      },
    ]);
    await expect(
      inspectDocxZipSecurity(oversizeZip, { maxUncompressedBytes: 5 * 1024 * 1024 }),
    ).rejects.toMatchObject({ code: "DOCX_UNCOMPRESSED_TOO_LARGE" });

    // 高压缩比炸弹：压缩后 100B 声明解压后 20MB（压缩比 > 100）
    const ratioZip = buildSyntheticZip([
      {
        name: "word/document.xml",
        data: new Uint8Array(100),
        overrideCdUncompressed: 20 * 1024 * 1024,
        overrideLocalUncompressed: 20 * 1024 * 1024,
      },
    ]);
    await expect(
      inspectDocxZipSecurity(ratioZip, { maxUncompressedBytes: 64 * 1024 * 1024 }),
    ).rejects.toMatchObject({ code: "DOCX_SUSPICIOUS_COMPRESSION_RATIO" });

    // CD+Local 双重谎报小 uncompressedSize 隐藏 DEFLATE 炸弹 -> 分片抽样解压抓现行
    const realBombPayload = new Uint8Array(32 * 1024);
    for (let i = 0; i < realBombPayload.length; i += 1) realBombPayload[i] = i % 251;
    const lyingDeflateZip = buildSyntheticZip([
      {
        name: "word/media/lie.png",
        data: realBombPayload,
        deflate: true,
        overrideCdUncompressed: 64,
        overrideLocalUncompressed: 64,
      },
    ]);
    await expect(inspectDocxZipSecurity(lyingDeflateZip)).rejects.toMatchObject({
      code: "DOCX_INVALID_ZIP",
    });
  });

  it("真实 exportDocJsonToWord 产出的标准 .docx（含真实 CRC-32 与嵌入 PNG）100% 通过预扫描", async () => {
    const validPng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
      0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00,
      0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
      0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const { blob } = await exportDocJsonToWord(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Hello Real DOCX" },
              { type: "image", attrs: { src: "https://cdn.example.com/dot.png", alt: "点" } },
            ],
          },
        ],
      },
      { mediaResolver: async () => ({ bytes: validPng }) },
    );
    const report = await inspectDocxZipSecurity(await blob.arrayBuffer());
    expect(report.entryCount).toBeGreaterThanOrEqual(8);
    expect(report.imageCount).toBe(1);
    expect(report.totalImagePixels).toBe(1);
  });

  it("拦截子目录媒体炸弹、路径穿越、AVIF ispe 像素炸弹、畸形 AVIF Fail-Closed 与位图头边界", async () => {
    // 子目录媒体绕过：word/media/sub/bomb.png
    const subdirBomb = buildSyntheticZip([
      { name: "word/media/sub/bomb.png", data: createPngBytes(6000, 6000) },
    ]);
    await expect(inspectDocxZipSecurity(subdirBomb)).rejects.toMatchObject({
      code: "DOCX_IMAGE_PIXEL_LIMIT_EXCEEDED",
    });

    // 路径穿越：../media/bomb.png
    const traversalZip = buildSyntheticZip([
      { name: "../media/bomb.png", data: createPngBytes(10, 10) },
    ]);
    await expect(inspectDocxZipSecurity(traversalZip)).rejects.toMatchObject({
      code: "DOCX_INVALID_ZIP",
    });

    // 构造含 ftyp=avif 与 meta->iprp->ipco->ispe(6000x6000) 的 AVIF 像素炸弹
    const buildAvifBytes = (w?: number, h?: number): Uint8Array => {
      const ftyp = new Uint8Array(16);
      new DataView(ftyp.buffer).setUint32(0, 16, false);
      ftyp.set([0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66], 4); // "ftypavif"
      if (w === undefined || h === undefined) return ftyp;
      const ispe = new Uint8Array(20);
      const iv = new DataView(ispe.buffer);
      iv.setUint32(0, 20, false);
      ispe.set([0x69, 0x73, 0x70, 0x65], 4); // "ispe"
      iv.setUint32(12, w, false);
      iv.setUint32(16, h, false);
      const ipco = new Uint8Array(8 + ispe.length);
      new DataView(ipco.buffer).setUint32(0, ipco.length, false);
      ipco.set([0x69, 0x70, 0x63, 0x6f], 4);
      ipco.set(ispe, 8);
      const iprp = new Uint8Array(8 + ipco.length);
      new DataView(iprp.buffer).setUint32(0, iprp.length, false);
      iprp.set([0x69, 0x70, 0x72, 0x70], 4);
      iprp.set(ipco, 8);
      const meta = new Uint8Array(12 + iprp.length);
      new DataView(meta.buffer).setUint32(0, meta.length, false);
      meta.set([0x6d, 0x65, 0x74, 0x61], 4); // fullbox +4B version/flags
      meta.set(iprp, 12);
      const out = new Uint8Array(ftyp.length + meta.length);
      out.set(ftyp, 0);
      out.set(meta, ftyp.length);
      return out;
    };

    const avifBomb = buildSyntheticZip([
      { name: "word/media/pic.avif", data: buildAvifBytes(6000, 6000) },
    ]);
    await expect(inspectDocxZipSecurity(avifBomb)).rejects.toMatchObject({
      code: "DOCX_IMAGE_PIXEL_LIMIT_EXCEEDED",
    });
    // 缺失 ispe 的畸形 AVIF：Fail-Closed 拒收
    const brokenAvif = buildSyntheticZip([
      { name: "word/media/broken.avif", data: buildAvifBytes() },
    ]);
    await expect(inspectDocxZipSecurity(brokenAvif)).rejects.toMatchObject({
      code: "DOCX_IMAGE_PIXEL_LIMIT_EXCEEDED",
    });

    // OS/2 12-byte BMP、JPEG SOS 停扫、VP8 坏同步字节边界校验
    const os2Bmp = new Uint8Array(22);
    os2Bmp[0] = 0x42;
    os2Bmp[1] = 0x4d;
    const bv = new DataView(os2Bmp.buffer);
    bv.setUint32(14, 12, true);
    bv.setUint16(18, 320, true);
    bv.setUint16(20, 240, true);
    expect(readImageDimensionsFromBytes(os2Bmp)).toEqual({ width: 320, height: 240 });

    // JPEG 仅有 SOI + SOS(0xDA) + 熵数据中伪造的 FF C0，必须在 SOS 处停止并返回 null
    const fakeJpg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xda, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x64,
      0x00, 0x64,
    ]);
    expect(readImageDimensionsFromBytes(fakeJpg)).toBeNull();

    // WebP VP8 缺少 0x9d 0x01 0x2a 帧同步字节时拒绝读取
    const badVp8 = new Uint8Array(30);
    badVp8.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 0);
    badVp8.set([0x56, 0x50, 0x38, 0x20], 12); // "VP8 "
    expect(readImageDimensionsFromBytes(badVp8)).toBeNull();
  });

  it("拦截 word/media/* 单图超像素（含 DEFLATE 压缩）与整包累计像素炸弹", async () => {
    const giantPng = createPngBytes(6000, 6000); // 36,000,000 px > 25,000,000
    const singleBomb = buildSyntheticZip([
      { name: "word/media/image1.png", data: giantPng, deflate: true },
    ]);
    await expect(inspectDocxZipSecurity(singleBomb)).rejects.toSatisfy(
      (e: unknown) =>
        e instanceof DocxSecurityGuardError && e.code === "DOCX_IMAGE_PIXEL_LIMIT_EXCEEDED",
    );

    // 6 张 5000x5000（单张 25MP 合法，但整包 150MP > 120MP）
    const sixMaxImgs = Array.from({ length: 6 }, (_, i) => ({
      name: `word/media/img${i}.png`,
      data: createPngBytes(5000, 5000),
    }));
    await expect(inspectDocxZipSecurity(buildSyntheticZip(sixMaxImgs))).rejects.toMatchObject({
      code: "DOCX_TOTAL_IMAGE_PIXELS_EXCEEDED",
    });

    // 合法图片正常放行并汇报统计
    const okZip = buildSyntheticZip([
      { name: "word/media/ok.png", data: createPngBytes(800, 600), deflate: true },
    ]);
    const report = await inspectDocxZipSecurity(okZip);
    expect(report.imageCount).toBe(1);
    expect(report.totalImagePixels).toBe(480_000);
  });
});

describe("convertWordToHtml 的同构安全清洗与受控并发图片管线", () => {
  it("安全链接保留并补上 target 与安全 rel，危险协议/脚本与内联事件全剥离", async () => {
    mammothReturns(
      '<p><a href="https://example.com/a" onclick="alert(1)">站外</a><a href="javascript:alert(1)">点我</a><script>evil()</script></p>',
    );

    const result = await convertWordToHtml(docxFile());

    expect(result.html).toContain('href="https://example.com/a"');
    expect(result.html).toContain('target="_blank"');
    expect(result.html).toContain("noopener noreferrer");
    expect(result.html).not.toContain("javascript:");
    expect(result.html).not.toContain("onclick");
    expect(result.html).not.toContain("<script");
    expect(result.html, "只摘链接，文字要留下").toContain("点我");
  });

  it("站内锚点与相对路径原样保留", async () => {
    mammothReturns('<p><a href="#heading-1">目录</a><a href="/docs/page">站内</a></p>');

    const result = await convertWordToHtml(docxFile());

    expect(result.html).toContain('href="#heading-1"');
    expect(result.html).toContain('href="/docs/page"');
  });

  it("mammoth 警告透传至 messages 与 warnings，且 styleMap 覆盖六级标题", async () => {
    mammothReturns("<p>x</p>", [{ message: "Unrecognised paragraph style" }]);

    const result = await convertWordToHtml(docxFile());

    expect(result.messages).toEqual(["Unrecognised paragraph style"]);
    expect(result.warnings).toContainEqual({
      code: "MAMMOTH_WARNING",
      message: "Unrecognised paragraph style",
    });

    const options = convertToHtml.mock.calls[0][1] as { styleMap: string[] };
    expect(options.styleMap).toHaveLength(6);
    for (let level = 1; level <= 6; level += 1) {
      expect(options.styleMap.join("\n")).toContain(`=> h${level}:fresh`);
    }
  });

  it("配置 uploadImage 时按并发度上限 3 上传嵌入图片并校验安全 URL，拒绝 SVG 与超限图", async () => {
    const pngBytes = createPngBytes(32, 32);
    const svgBytes = new TextEncoder().encode("<svg><script>alert(1)</script></svg>");

    let inFlight = 0;
    let peakInFlight = 0;
    const uploadImage = vi.fn(async (f: File) => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight -= 1;
      if (f.name.includes("-5.")) return "javascript:alert(1)";
      return `https://cdn.example.com/${f.name}`;
    });

    convertToHtml.mockImplementation(
      async (
        _input: unknown,
        opts: { convertImage?: (img: MammothImageElementInput) => Promise<Record<string, string>> },
      ) => {
        const handler = opts.convertImage!;
        const imgs: MammothImageElementInput[] = [
          ...Array.from({ length: 5 }, (_, i) => ({
            contentType: "image/png",
            altText: `img-${i + 1}`,
            read: async () => pngBytes,
            readAsArrayBuffer: async () => pngBytes.slice().buffer,
          })),
          {
            contentType: "image/svg+xml",
            altText: "xss-svg",
            read: async () => svgBytes,
            readAsArrayBuffer: async () => svgBytes.slice().buffer,
          },
          {
            contentType: "image/png",
            altText: "too-big",
            read: async () => new Uint8Array(4096),
            readAsArrayBuffer: async () => new Uint8Array(4096).buffer,
          },
        ];

        const attrsList = await Promise.all(imgs.map((img) => handler(img)));
        const html = attrsList
          .filter((a) => a.src)
          .map((a) => `<img src="${a.src}" alt="${a.alt ?? ""}" />`)
          .join("");
        return { value: `<p>${html}</p>`, messages: [] };
      },
    );

    const result = await convertWordToHtml(docxFile(), {
      uploadImage,
      imageConcurrency: 3,
      maxImageSizeBytes: 1024,
    });

    expect(uploadImage).toHaveBeenCalledTimes(5);
    expect(peakInFlight).toBeLessThanOrEqual(3);
    expect(peakInFlight).toBeGreaterThanOrEqual(2);
    expect(result.html).toContain("https://cdn.example.com/word-image-1.png");
    expect(result.html).not.toContain("javascript:");
    expect(result.warnings.some((w) => w.code === "UNSAFE_IMAGE_URL")).toBe(true);
    expect(result.warnings.some((w) => w.code === "IMAGE_UNSUPPORTED_FORMAT")).toBe(true);
    expect(result.warnings.some((w) => w.code === "IMAGE_TOO_LARGE")).toBe(true);
  });

  it("未配置 uploadImage 时生成会话 blob: URL 经清洗后保留，并登记至 registerSessionBlobUrl", async () => {
    const pngBytes = createPngBytes(16, 16);
    const createObjSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:https://app.example.com/docx-img-1");
    const registered: string[] = [];

    convertToHtml.mockImplementation(
      async (
        _input: unknown,
        opts: { convertImage?: (img: MammothImageElementInput) => Promise<Record<string, string>> },
      ) => {
        const attrs = await opts.convertImage!({
          contentType: "image/png",
          altText: "local-pic",
          read: async () => pngBytes,
          readAsArrayBuffer: async () => pngBytes.slice().buffer,
        });
        return { value: `<p><img src="${attrs.src}" alt="${attrs.alt}" /></p>`, messages: [] };
      },
    );

    const target = createEditor("<p>旧正文</p>");
    const res = await importWordFile(target, docxFile(), {
      registerSessionBlobUrl: (u) => registered.push(u),
    });

    expect(createObjSpy).toHaveBeenCalledTimes(1);
    expect(res.committed).toBe(true);
    expect(res.html).toContain("blob:https://app.example.com/docx-img-1");
    expect(target.getHTML()).toContain("blob:https://app.example.com/docx-img-1");
    expect(registered).toEqual(["blob:https://app.example.com/docx-img-1"]);
  });

  it("严禁魔数失败回退信任 declaredMime：SVG/恶意载荷伪装 image/png 直接拒收，且静态占位 URL 无法碰撞伪造", async () => {
    const uploadImage = vi.fn(async () => "https://cdn.example.com/should-not-upload.png");
    const svgPayload = new TextEncoder().encode('<svg onload="alert(1)"><rect/></svg>');
    const pngBytes = createPngBytes(16, 16);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:https://app.example.com/real-nonce-1");

    convertToHtml.mockImplementation(
      async (
        _input: unknown,
        opts: { convertImage?: (img: MammothImageElementInput) => Promise<Record<string, string>> },
      ) => {
        const fakeSvgAttrs = await opts.convertImage!({
          contentType: "image/png",
          read: async () => svgPayload,
          readAsArrayBuffer: async () => svgPayload.slice().buffer,
        });
        const realPngAttrs = await opts.convertImage!({
          contentType: "image/png",
          read: async () => pngBytes,
          readAsArrayBuffer: async () => pngBytes.slice().buffer,
        });
        // 恶意伪造静态旧占位路径 https://yaniv-docx-media.invalid/img-1 不得被替换成真实 blob:
        return {
          value: `<p><img src="${fakeSvgAttrs.src ?? ""}"/><img src="${realPngAttrs.src}"/><img src="https://yaniv-docx-media.invalid/img-1"/></p>`,
          messages: [],
        };
      },
    );

    const resWithUpload = await convertWordToHtml(docxFile(), { uploadImage });
    expect(uploadImage).toHaveBeenCalledTimes(1); // 仅真实 PNG 进入上传，SVG 伪装直接拦截
    expect(resWithUpload.warnings.some((w) => w.code === "IMAGE_UNSUPPORTED_FORMAT")).toBe(true);

    const resWithBlob = await convertWordToHtml(docxFile());
    expect(resWithBlob.html).toContain("blob:https://app.example.com/real-nonce-1");
    // 静态猜测 URL 原样保留为无效外链，不会被替换成 blob:
    expect(resWithBlob.html).toContain("https://yaniv-docx-media.invalid/img-1");
  });
});

describe("importWordFile 单步可撤销原子写入与后置 closeHistory 封口", () => {
  it("前序打字 -> 导入 -> 紧随打字：1 次 Undo 仅撤回后续打字，2 次 Undo 精确还原导入前原文", async () => {
    const target = createEditor("<p>原有</p>");
    // 模拟前序打字
    target.view.dispatch(target.state.tr.insertText("内容", target.state.doc.content.size - 1));
    expect(target.getText()).toBe("原有内容");
    const beforeImportJson = target.getJSON();

    mammothReturns("<h1>导入的标题</h1><p>导入尾段</p>");
    const res = await importWordFile(target, docxFile());
    expect(res.committed).toBe(true);
    expect(target.getHTML()).toContain("导入的标题");
    const afterImportJson = target.getJSON();

    // 紧接着在导入文档末尾打字，检验后置 closeHistory 封口隔离
    target.view.dispatch(target.state.tr.insertText("追加", target.state.doc.content.size - 1));
    expect(target.getText()).toContain("导入尾段追加");

    expect(undo(target.state, target.view.dispatch)).toBe(true);
    expect(target.getJSON()).toEqual(afterImportJson);

    expect(undo(target.state, target.view.dispatch)).toBe(true);
    expect(target.getJSON()).toEqual(beforeImportJson);
  });

  it("转换结果为空或被 MaxLengthGuard 拒写时返回 committed=false 并及时回收临时 blob URL", async () => {
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

    const target = createEditor("<p>原有内容</p>", 10);
    mammothReturns("");
    const emptyRes = await importWordFile(target, docxFile());
    expect(emptyRes.committed).toBe(false);
    expect(target.getHTML()).toBe("<p>原有内容</p>");

    // 超长内容触发 MaxLengthGuard 拦截
    const ok = commitImportedWordHtml(target, "<p>这一段内容远远超过十个字符上限限制</p>", {
      createdBlobUrls: ["blob:https://app.example.com/orphan-1"],
    });
    expect(ok).toBe(false);
    expect(target.getHTML()).toBe("<p>原有内容</p>");
    expect(revokeSpy).toHaveBeenCalledWith("blob:https://app.example.com/orphan-1");
  });

  it("图片的合法 data: 地址能进文档，危险协议进不来", async () => {
    const target = createEditor("<p>x</p>");
    mammothReturns(
      '<p><img src="data:image/png;base64,iVBORw0KGgo=" /><img src="javascript:alert(1)" /></p>',
    );

    await importWordFile(target, docxFile());

    const html = target.getHTML();
    expect(html).toContain("data:image/png;base64,iVBORw0KGgo=");
    expect(html).not.toContain("javascript:");
  });
});

describe("importWordFile / commitImportedWordHtml 光标处插入模式（mode: insert）", () => {
  it("非空段落末尾插入标题与正文：保留原有前文与 h1 标题层级，不产生多余空段，且光标落在插入末尾", async () => {
    const target = createEditor("<p>原有前文</p>");
    // "<p>原有前文</p>" 末尾在 pos = 5
    const endPos = target.state.doc.content.size - 1;
    target.commands.setTextSelection(endPos);

    mammothReturns("<h1>导入标题</h1><p>导入尾段</p>");
    const res = await importWordFile(target, docxFile(), { mode: "insert" });

    expect(res.committed).toBe(true);
    expect(target.getHTML()).toBe("<p>原有前文</p><h1>导入标题</h1><p>导入尾段</p>");

    // 验证光标已落在导入尾段末尾：直接按当前 selection.from 插入文字应紧跟在“导入尾段”之后
    target.view.dispatch(target.state.tr.insertText("追加", target.state.selection.from));
    expect(target.getHTML()).toBe("<p>原有前文</p><h1>导入标题</h1><p>导入尾段追加</p>");
  });

  it("空段落处插入多块内容：干净替换空段落并保留前后文", () => {
    const target = createEditor("<p>第一段</p><p></p><p>末段</p>");
    // <p>第一段</p> 占 0..5，空 <p></p> 内部位置为 6
    const ok = commitImportedWordHtml(target, "<h2>小节标题</h2><p>小节正文</p>", {
      mode: "insert",
      selection: { from: 6, to: 6 },
    });

    expect(ok).toBe(true);
    expect(target.getHTML()).toBe("<p>第一段</p><h2>小节标题</h2><p>小节正文</p><p>末段</p>");
  });

  it("段落中间拆分插入、框选替换（含反向 selection 规范化）与非法 selection 安全夹紧", () => {
    const target = createEditor("<p>前半后半</p>");
    // "前半|后半" => pos = 3
    expect(
      commitImportedWordHtml(target, "<h2>插入标题</h2><p>插入正文</p>", {
        mode: "insert",
        selection: { from: 3, to: 3 },
      }),
    ).toBe(true);
    expect(target.getHTML()).toBe("<p>前半</p><h2>插入标题</h2><p>插入正文</p><p>后半</p>");

    // 框选替换（反向 from > to 应自动规范化，保留未选中文字，清除选中文字）
    const target2 = createEditor("<p>前旧词后</p>");
    expect(
      commitImportedWordHtml(target2, "<p>新块</p>", {
        mode: "insert",
        selection: { from: 4, to: 2 },
      }),
    ).toBe(true);
    expect(target2.getText()).toContain("前");
    expect(target2.getText()).toContain("新块");
    expect(target2.getText()).toContain("后");
    expect(target2.getText()).not.toContain("旧词");

    // 传入 NaN / 超界选区安全夹紧不抛错
    const target3 = createEditor("<p>原文</p>");
    target3.commands.setTextSelection(3);
    expect(
      commitImportedWordHtml(target3, "<p>兜底内容</p>", {
        mode: "insert",
        selection: { from: Number.NaN, to: 99999 },
      }),
    ).toBe(true);
    expect(target3.getText()).toContain("兜底内容");
  });

  it("insert 模式保持单步可撤销原子性（前序打字 -> insert -> 后续打字分步回退）", async () => {
    const target = createEditor("<p>原有</p>");
    target.view.dispatch(target.state.tr.insertText("正文", target.state.doc.content.size - 1));
    const beforeInsertJson = target.getJSON();

    mammothReturns("<h1>插入标题</h1><p>插入段落</p>");
    const res = await importWordFile(target, docxFile(), {
      mode: "insert",
      selection: { from: target.state.doc.content.size - 1, to: target.state.doc.content.size - 1 },
    });
    expect(res.committed).toBe(true);
    const afterInsertJson = target.getJSON();

    target.view.dispatch(target.state.tr.insertText("续写", target.state.selection.from));
    expect(target.getText()).toContain("插入段落续写");

    expect(undo(target.state, target.view.dispatch)).toBe(true);
    expect(target.getJSON()).toEqual(afterInsertJson);

    expect(undo(target.state, target.view.dispatch)).toBe(true);
    expect(target.getJSON()).toEqual(beforeInsertJson);
  });

  it("insert 模式被 MaxLengthGuard 拦截时返回 committed=false 且回收临时 blob URL", () => {
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const target = createEditor("<p>现有五字哦</p>", 8);
    const ok = commitImportedWordHtml(target, "<p>这里插入超长内容超过八字限制</p>", {
      mode: "insert",
      selection: { from: 6, to: 6 },
      createdBlobUrls: ["blob:https://app.example.com/insert-orphan-1"],
    });

    expect(ok).toBe(false);
    expect(target.getHTML()).toBe("<p>现有五字哦</p>");
    expect(revokeSpy).toHaveBeenCalledWith("blob:https://app.example.com/insert-orphan-1");
  });
});
