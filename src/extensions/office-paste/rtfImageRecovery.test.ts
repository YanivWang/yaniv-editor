// @vitest-environment jsdom
/**
 * 4.1 节桌面 Word / WPS 剪贴板逻辑图片身份归并与保守恢复测试套件（基于真实脱敏桌面 Word fixture）。
 */
import fs from "node:fs";
import path from "node:path";

import Image from "@tiptap/extension-image";
import { Table } from "@tiptap/extension-table";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableRow } from "@tiptap/extension-table-row";
import { TextStyle } from "@tiptap/extension-text-style";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { Editor } from "@tiptap/vue-3";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { FontSize } from "@/extensions/fontSize";
import { SafeColor, SafeFontFamily } from "@/extensions/safeStyleExtensions";
import { TableCellWithBackground } from "@/extensions/table/TableCellWithBackground";
import { installBrowserStubs, installLayoutStubs } from "@/testing/mountEditor";
import { detectImageFormatFromBytes } from "@/utils/imageBytesProbe";

import duplicateImageFixture from "./__fixtures__/word-macos-duplicate-image.json";
import headerAndTableFixture from "./__fixtures__/word-macos-header-and-table.json";
import listpictureFixture from "./__fixtures__/word-macos-listpicture-and-body.json";
import multiImagesFixture from "./__fixtures__/word-macos-multi-images.json";
import pngAndWmfFixture from "./__fixtures__/word-macos-png-and-wmf-vector.json";
import wpsHeaderListVectorFixture from "./__fixtures__/wps-macos-header-list-vector.json";
import wpsMultiImagesFixture from "./__fixtures__/wps-macos-multi-images.json";
import wpsTableDuplicateFixture from "./__fixtures__/wps-macos-table-and-duplicate.json";
import {
  bindOfficeSlotsToRtfImages,
  materializeOfficeImageMarkers,
  recoverOfficeImagesFromClipboard,
} from "./officeImageRecovery";
import { extractAndNormalizeOfficeImageSlots } from "./officeImageSlots";
import { OfficePaste, type OfficePasteOptions } from "./officePaste";
import { parseRtfBodyImages } from "./rtfImageParser";
import { isOfficeHtml } from "./utils";

import type { LargePasteOutcome } from "./largePastePipeline";

const PLACEHOLDER_HTML = "<span data-office-paste-image>[图片未能导入]</span>";

interface WordFixture {
  html: string;
  rtf: string;
  plainText: string;
}

function createEditorHost(options: Partial<OfficePasteOptions> = {}): {
  editor: Editor;
  root: HTMLDivElement;
  portal: HTMLDivElement;
} {
  const root = document.createElement("div");
  root.className = "yaniv-editor";
  const portal = document.createElement("div");
  portal.className = "yaniv-editor__overlay-portal";
  const mountEl = document.createElement("div");
  root.append(portal, mountEl);
  document.body.append(root);

  const editor = new Editor({
    element: mountEl,
    extensions: [
      StarterKit,
      Image.configure({ allowBase64: false }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCellWithBackground,
      OfficePaste.configure({
        imagePlaceholderHtml: PLACEHOLDER_HTML,
        ...options,
      }),
    ],
    content: "<p>前置保留段落</p>",
  });
  editor.commands.focus("end");
  return { editor, root, portal };
}

function dispatchOfficeClipboardPaste(
  editor: Editor,
  payload: { html: string; rtf?: string; appRtf?: string; plainText?: string },
): boolean {
  const map: Record<string, string> = {
    "text/html": payload.html,
    "text/plain": payload.plainText ?? "",
  };
  if (payload.rtf !== undefined) map["text/rtf"] = payload.rtf;
  if (payload.appRtf !== undefined) map["application/rtf"] = payload.appRtf;

  const types = Object.keys(map);
  const clipboardData = {
    types,
    files: [] as unknown as FileList,
    items: [] as unknown as DataTransferItemList,
    getData: (type: string) => map[type] ?? "",
  } as unknown as DataTransfer;

  const ev = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(ev, "clipboardData", { value: clipboardData });
  editor.view.dom.dispatchEvent(ev);
  return ev.defaultPrevented;
}

/** 构造最小合法 PNG 字节并支持自定义 IHDR 宽高（用于像素炸弹测试） */
function makeSyntheticPngHex(width: number, height: number): string {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  // IHDR length = 13
  bytes[11] = 13;
  // "IHDR"
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const dv = new DataView(bytes.buffer);
  dv.setUint32(16, width, false);
  dv.setUint32(20, height, false);
  bytes[24] = 8; // bit depth
  bytes[25] = 2; // RGB
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

const cleanupRoots: Array<{ editor: Editor; root: HTMLElement }> = [];

beforeAll(() => {
  installBrowserStubs();
  installLayoutStubs();
});

afterEach(() => {
  while (cleanupRoots.length > 0) {
    const item = cleanupRoots.pop()!;
    if (!item.editor.isDestroyed) item.editor.destroy();
    item.root.remove();
  }
  vi.restoreAllMocks();
});

describe("真实桌面 Microsoft Word 剪贴板配对样本 — 槽位归并、RTF 解析与确定性恢复", () => {
  it("样本 1（多图 PNG+JPEG+PNG 混排）：3 组互斥 VML/!vml 归并为 3 槽位，成对消解 nonshppict，按 shplid 精确恢复 + 单步 Undo/Redo", async () => {
    const fixture = multiImagesFixture as WordFixture;
    const extracted = extractAndNormalizeOfficeImageSlots(fixture.html);
    expect(extracted.slots).toHaveLength(3);
    expect(extracted.slots.map((s) => s.spidNumber)).toEqual([1027, 1026, 1025]);

    const rtfParsed = parseRtfBodyImages(fixture.rtf);
    expect(rtfParsed.ambiguous).toBe(false);
    expect(rtfParsed.images).toHaveLength(3);
    expect(rtfParsed.images.map((i) => i.shplid)).toEqual([1027, 1026, 1025]);
    expect(rtfParsed.images.map((i) => i.detectedFormat)).toEqual(["png", "jpg", "png"]);
    expect(rtfParsed.excludedPictureCount).toBe(3); // 3 份 nonshppict 降级副本被消解

    const uploadedMimes: string[] = [];
    const fallbackNotice = vi.fn();
    let settledOutcome: LargePasteOutcome | null = null;
    let resolveDone!: () => void;
    const donePromise = new Promise<void>((r) => {
      resolveDone = r;
    });

    const host = createEditorHost({
      getUploadImage: () => async (file) => {
        uploadedMimes.push(file.type);
        return `https://cdn.example.com/multi/${uploadedMimes.length}-${file.name}`;
      },
      onPasteFromOfficeWithImages: fallbackNotice,
      onLargePasteSettled: (outcome) => {
        settledOutcome = outcome;
        resolveDone();
      },
    });
    cleanupRoots.push(host);

    const prevented = dispatchOfficeClipboardPaste(host.editor, fixture);
    expect(prevented).toBe(true);
    await donePromise;

    expect(settledOutcome!.status).toBe("committed");
    expect(settledOutcome!.recoveredImages).toBe(3);
    expect(settledOutcome!.placeholderImages).toBe(0);
    expect(settledOutcome!.uniqueUploads).toBe(3);
    expect(fallbackNotice).not.toHaveBeenCalled();
    expect(uploadedMimes.sort()).toEqual(["image/jpeg", "image/png", "image/png"]);

    const html = host.editor.getHTML();
    expect(html).toContain("多图混排样本");
    expect(html).not.toContain("data-office-paste-image");
    const imgs = Array.from(host.editor.view.dom.querySelectorAll("img"));
    expect(imgs).toHaveLength(3);
    expect(
      imgs.every((img) => img.getAttribute("src")?.startsWith("https://cdn.example.com/multi/")),
    ).toBe(true);

    // 单步 Undo 完整撤回 + 单步 Redo 完整重做
    expect(host.editor.commands.undo()).toBe(true);
    expect(host.editor.view.dom.querySelectorAll("img")).toHaveLength(0);
    expect(host.editor.getText()).toContain("前置保留段落");
    expect(host.editor.commands.redo()).toBe(true);
    expect(host.editor.view.dom.querySelectorAll("img")).toHaveLength(3);
  });

  it("样本 2（同一张图重复出现）：同图内容哈希去重仅调用 1 次 uploadImage，两处均填入同一安全 URL", async () => {
    const fixture = duplicateImageFixture as WordFixture;
    const uploadSpy = vi.fn(async (file: File) => `https://cdn.example.com/dedup/${file.name}`);

    let settled: LargePasteOutcome | null = null;
    let resolveDone!: () => void;
    const donePromise = new Promise<void>((r) => {
      resolveDone = r;
    });

    const host = createEditorHost({
      getUploadImage: () => uploadSpy,
      onLargePasteSettled: (o) => {
        settled = o;
        resolveDone();
      },
    });
    cleanupRoots.push(host);

    expect(dispatchOfficeClipboardPaste(host.editor, fixture)).toBe(true);
    await donePromise;

    expect(settled!.status).toBe("committed");
    expect(settled!.recoveredImages).toBe(2);
    expect(settled!.placeholderImages).toBe(0);
    expect(settled!.uniqueUploads).toBe(1);
    expect(uploadSpy).toHaveBeenCalledTimes(1);

    const imgs = Array.from(host.editor.view.dom.querySelectorAll("img"));
    expect(imgs).toHaveLength(2);
    expect(imgs[0].getAttribute("src")).toBe(imgs[1].getAttribute("src"));
    expect(imgs[0].getAttribute("src")).toMatch(/^https:\/\/cdn\.example\.com\/dedup\//);
  });

  it("样本 3（页眉图片 + 表格内隐藏影子 img）：排除 headerr 页眉图，合并三写隐藏影子，精确恢复正文与表格 2 张图", async () => {
    const fixture = headerAndTableFixture as WordFixture;
    const extracted = extractAndNormalizeOfficeImageSlots(fixture.html);
    // 原始 HTML 含 3 个 <img>（含表格内 display:none 隐藏影子），归并后必须严格为 2 个逻辑槽位
    expect(extracted.slots).toHaveLength(2);
    expect(extracted.slots.map((s) => s.spidNumber)).toEqual([1027, 1026]);

    const rtfParsed = parseRtfBodyImages(fixture.rtf);
    // RTF 中 headerr 内页眉图 + 3 个 nonshppict 均被排除，仅余 2 张正文图
    expect(rtfParsed.images).toHaveLength(2);
    expect(rtfParsed.images.map((i) => i.shplid)).toEqual([1027, 1026]);

    let seq = 0;
    let settled: LargePasteOutcome | null = null;
    let resolveDone!: () => void;
    const donePromise = new Promise<void>((r) => {
      resolveDone = r;
    });

    const host = createEditorHost({
      getUploadImage: () => async () => `https://cdn.example.com/tbl/${++seq}.png`,
      onLargePasteSettled: (o) => {
        settled = o;
        resolveDone();
      },
    });
    cleanupRoots.push(host);

    expect(dispatchOfficeClipboardPaste(host.editor, fixture)).toBe(true);
    await donePromise;

    expect(settled!.status).toBe("committed");
    expect(settled!.recoveredImages).toBe(2);
    expect(settled!.placeholderImages).toBe(0);
    const tableImgs = host.editor.view.dom.querySelectorAll("table img");
    const allImgs = host.editor.view.dom.querySelectorAll("img");
    expect(allImgs).toHaveLength(2);
    expect(tableImgs).toHaveLength(1);
    expect(host.editor.getHTML()).toContain("表格左格");
  });

  it("样本 4（PNG + 真实 WMF 矢量图）：PNG 恢复为安全 URL，WMF 就地占位并返回 RTF_VECTOR_IMAGE_UNSUPPORTED（绝不顺延）", async () => {
    const fixture = pngAndWmfFixture as WordFixture;
    const rtfParsed = parseRtfBodyImages(fixture.rtf);
    expect(rtfParsed.images).toHaveLength(2);
    expect(rtfParsed.images[0].kind).toBe("raster");
    expect(rtfParsed.images[1].kind).toBe("vector");
    expect(rtfParsed.images[1].declaredFormat).toBe("wmetafile");

    const fallbackNotice = vi.fn();
    let settled: LargePasteOutcome | null = null;
    let resolveDone!: () => void;
    const donePromise = new Promise<void>((r) => {
      resolveDone = r;
    });

    const host = createEditorHost({
      getUploadImage: () => async () => "https://cdn.example.com/vec/only-png.png",
      onPasteFromOfficeWithImages: fallbackNotice,
      onLargePasteSettled: (o) => {
        settled = o;
        resolveDone();
      },
    });
    cleanupRoots.push(host);

    expect(dispatchOfficeClipboardPaste(host.editor, fixture)).toBe(true);
    await donePromise;

    expect(settled!.status).toBe("committed");
    expect(settled!.recoveredImages).toBe(1);
    expect(settled!.placeholderImages).toBe(1);
    expect(settled!.warnings?.some((w) => w.code === "RTF_VECTOR_IMAGE_UNSUPPORTED")).toBe(true);
    expect(fallbackNotice).toHaveBeenCalledTimes(1);

    const imgs = host.editor.view.dom.querySelectorAll("img");
    expect(imgs).toHaveLength(1);
    expect(imgs[0].getAttribute("src")).toBe("https://cdn.example.com/vec/only-png.png");
    expect(host.editor.getText()).toContain("[图片未能导入]");
  });

  it("样本 5（listpicture 图片项目符号 + 正文图撞 shplid1025）：彻底排除列表图与 mso-list:Ignore 装饰图，仅恢复 2 张正文图", async () => {
    const fixture = listpictureFixture as WordFixture;
    const extracted = extractAndNormalizeOfficeImageSlots(fixture.html);
    expect(extracted.skippedListBulletImages).toBe(2);
    expect(extracted.slots).toHaveLength(2);
    expect(extracted.slots.map((s) => s.spidNumber)).toEqual([1026, 1025]);

    const rtfParsed = parseRtfBodyImages(fixture.rtf);
    expect(rtfParsed.images).toHaveLength(2);
    expect(rtfParsed.images.map((i) => i.shplid)).toEqual([1026, 1025]);

    const uploadSpy = vi.fn(async () => "https://cdn.example.com/lp/body.png");
    let settled: LargePasteOutcome | null = null;
    let resolveDone!: () => void;
    const donePromise = new Promise<void>((r) => {
      resolveDone = r;
    });

    const host = createEditorHost({
      getUploadImage: () => uploadSpy,
      onLargePasteSettled: (o) => {
        settled = o;
        resolveDone();
      },
    });
    cleanupRoots.push(host);

    expect(dispatchOfficeClipboardPaste(host.editor, fixture)).toBe(true);
    await donePromise;

    expect(settled!.status).toBe("committed");
    expect(settled!.recoveredImages).toBe(2);
    expect(settled!.placeholderImages).toBe(0);
    expect(uploadSpy).toHaveBeenCalledTimes(1); // 正文两张为同图，去重只传 1 次
    expect(host.editor.view.dom.querySelectorAll("img")).toHaveLength(2);
    expect(host.editor.view.dom.querySelectorAll("ul li")).toHaveLength(2);
    expect(host.editor.getText()).toContain("图片项目符号一");
  });
});

describe("保守恢复铁律、安全外链保留与安全防护（DoS / OOM / 失配 / 取消回收）", () => {
  it("HTML 中已是合法安全 https:// 的外链图直接保留，不占用 RTF 槽位计数", async () => {
    const pngHex = makeSyntheticPngHex(16, 12);
    const html = [
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body>',
      '<p class="MsoNormal"><img src="https://cdn.example.com/keep-me.png" alt="外链图" width="80" height="40"></p>',
      '<p class="MsoNormal"><img src="file:///Users/sample/local.png" width="16" height="12"></p>',
      "</body></html>",
    ].join("");
    const rtf = `{\\rtf1\\ansi{\\*\\shppict{\\pict\\pngblip ${pngHex}}}}`;

    const recovery = await recoverOfficeImagesFromClipboard(html, rtf, {
      uploadImage: async () => "https://cdn.example.com/recovered-local.png",
    });

    expect(recovery.extracted.preservedExternalImages).toHaveLength(1);
    expect(recovery.extracted.slots).toHaveLength(1);
    expect(recovery.recoveredCount).toBe(1);
    expect(recovery.placeholderCount).toBe(0);

    const out = materializeOfficeImageMarkers(
      recovery.extracted.htmlWithMarkers,
      recovery,
      PLACEHOLDER_HTML,
    );
    expect(out).toContain('src="https://cdn.example.com/keep-me.png"');
    expect(out).toContain('src="https://cdn.example.com/recovered-local.png"');
  });

  it("数量失配时严守保守铁律：禁止按猜测顺延绑定，全部未匹配槽位就地占位并返回 RTF_COUNT_MISMATCH", () => {
    const pngHex = makeSyntheticPngHex(12, 12);
    const html =
      '<p class="MsoNormal"><img src="file:///a.png"><img src="file:///b.png"><img src="file:///c.png"></p>';
    const rtf = `{\\rtf1\\ansi{\\pict\\pngblip ${pngHex}}{\\pict\\pngblip ${pngHex}}}`;

    const extracted = extractAndNormalizeOfficeImageSlots(html);
    const parsed = parseRtfBodyImages(rtf);
    const plan = bindOfficeSlotsToRtfImages(extracted.slots, parsed.images, {
      rtfAmbiguous: parsed.ambiguous,
      hasRtfPayload: true,
    });

    expect(extracted.slots).toHaveLength(3);
    expect(parsed.images).toHaveLength(2);
    expect(plan.resolutions.every((r) => r.status === "placeholder")).toBe(true);
    expect(plan.warnings.some((w) => w.code === "RTF_COUNT_MISMATCH")).toBe(true);
  });

  it("RTF 嵌套深度炸弹、括号不平衡与 \\bin 越界炸弹均毫秒级安全熔断并标记 ambiguous", () => {
    const deepBomb = `{\\rtf1${"{".repeat(300)}${"}".repeat(300)}}`;
    const r1 = parseRtfBodyImages(deepBomb, { maxGroupDepth: 64 });
    expect(r1.ambiguous).toBe(true);
    expect(r1.warnings.some((w) => w.code === "RTF_MAX_DEPTH_EXCEEDED")).toBe(true);

    const unbalanced = "{\\rtf1\\ansi{\\pict\\pngblip 89504e47";
    const r2 = parseRtfBodyImages(unbalanced);
    expect(r2.ambiguous).toBe(true);
    expect(r2.warnings.some((w) => w.code === "RTF_UNBALANCED_GROUPS")).toBe(true);

    const binBomb = "{\\rtf1\\ansi\\bin99999999 abc}";
    const r3 = parseRtfBodyImages(binBomb);
    expect(r3.ambiguous).toBe(true);
    expect(r3.warnings.some((w) => w.code === "RTF_BIN_OUT_OF_BOUNDS")).toBe(true);

    const hugeRtf = "{\\rtf1" + "a".repeat(2048) + "}";
    const r4 = parseRtfBodyImages(hugeRtf, { maxRtfChars: 512 });
    expect(r4.ambiguous).toBe(true);
    expect(r4.warnings.some((w) => w.code === "RTF_TOO_LARGE")).toBe(true);
  });

  it("像素炸弹（IHDR 声明 10000x10000 > 25MP）与伪装魔数（\\pngblip 塞 SVG）均被 Fail-Closed 拦截降级", () => {
    const pixelBombHex = makeSyntheticPngHex(10_000, 10_000);
    const svgHex = Array.from(new TextEncoder().encode("<svg onload=alert(1)></svg>"), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");

    const rtf = `{\\rtf1\\ansi{\\pict\\pngblip ${pixelBombHex}}{\\pict\\pngblip ${svgHex}}}`;
    const parsed = parseRtfBodyImages(rtf);
    expect(parsed.images).toHaveLength(2);
    expect(parsed.images[0].kind).toBe("invalid");
    expect(parsed.images[0].warningCode).toBe("RTF_IMAGE_PIXEL_LIMIT_EXCEEDED");
    expect(parsed.images[1].kind).toBe("invalid");
    expect(parsed.images[1].warningCode).toBe("RTF_IMAGE_MAGIC_MISMATCH");
  });

  it("单图上传失败或返回 javascript: 不安全 URL 时仅局部降级，不影响同文档其余正常图", async () => {
    const png1 = makeSyntheticPngHex(16, 16);
    const png2 = makeSyntheticPngHex(20, 20);
    const png3 = makeSyntheticPngHex(24, 24);
    const html =
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body>' +
      '<p class="MsoNormal"><img src="file:///1.png"><img src="file:///2.png"><img src="file:///3.png"></p>' +
      "</body></html>";
    const rtf = `{\\rtf1\\ansi{\\pict\\pngblip ${png1}}{\\pict\\pngblip ${png2}}{\\pict\\pngblip ${png3}}}`;

    let call = 0;
    const recovery = await recoverOfficeImagesFromClipboard(html, rtf, {
      uploadImage: async () => {
        call += 1;
        if (call === 1) return "https://cdn.example.com/ok-1.png";
        if (call === 2) throw new Error("network 503");
        return "javascript:alert(1)";
      },
    });

    expect(recovery.recoveredCount).toBe(1);
    expect(recovery.placeholderCount).toBe(2);
    expect(recovery.warnings.some((w) => w.code === "IMAGE_UPLOAD_FAILED")).toBe(true);
    expect(recovery.warnings.some((w) => w.code === "UNSAFE_IMAGE_URL")).toBe(true);
  });

  it("未配置 uploadImage 时走会话级 blob: URL 并在提交后登记；中途取消/销毁立即 revokeObjectURL 且 0 脏数据", async () => {
    const fixture = multiImagesFixture as WordFixture;
    let blobSeq = 0;
    const created: string[] = [];
    const revoked: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      const url = `blob:http://localhost/office-rtf-${++blobSeq}`;
      created.push(url);
      return url;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((u) => {
      revoked.push(String(u));
    });

    // 1) 正常提交（使用 application/rtf 备选 MIME 类型）：登记 3 个会话 blob URL
    const registered: string[] = [];
    let settled1: LargePasteOutcome | null = null;
    let resolve1!: () => void;
    const p1 = new Promise<void>((r) => {
      resolve1 = r;
    });
    const host1 = createEditorHost({
      registerSessionBlobUrl: (u) => registered.push(u),
      onLargePasteSettled: (o) => {
        settled1 = o;
        resolve1();
      },
    });
    cleanupRoots.push(host1);

    expect(
      dispatchOfficeClipboardPaste(host1.editor, {
        html: fixture.html,
        appRtf: fixture.rtf,
        plainText: fixture.plainText,
      }),
    ).toBe(true);
    await p1;

    expect(settled1!.status).toBe("committed");
    expect(settled1!.recoveredImages).toBe(3);
    expect(registered).toHaveLength(3);
    expect(revoked).toHaveLength(0);

    // 2) 粘贴中途立即销毁编辑器：所有已生成的 blob URL 必须立刻 revoke 且不写入脏数据
    const beforeCreated = created.length;
    let settled2: LargePasteOutcome | null = null;
    let resolve2!: () => void;
    const p2 = new Promise<void>((r) => {
      resolve2 = r;
    });
    const host2 = createEditorHost({
      largePasteMinChunkDelayMs: 30,
      onLargePasteSettled: (o) => {
        settled2 = o;
        resolve2();
      },
    });
    cleanupRoots.push(host2);

    dispatchOfficeClipboardPaste(host2.editor, fixture);
    host2.editor.destroy();
    await p2;

    expect(settled2!.status).toBe("cancelled");
    const createdIn2 = created.slice(beforeCreated);
    for (const u of createdIn2) {
      expect(revoked).toContain(u);
    }
  });

  it("4.1 与 4.2 联动：>64KB 超长 Word 文档含真实 RTF 多图，立即挂进度浮层，跨 >550ms 单事务提交并 1 次 Undo/Redo 原子回退", async () => {
    const fixture = multiImagesFixture as WordFixture;
    const filler = Array.from(
      { length: 900 },
      (_, idx) =>
        `<p class="MsoNormal">超长图文联动压力段落 #${idx + 1} —— 校验超长分片与 RTF 图片恢复单步 Undo 闭环。</p>`,
    ).join("");
    const hugeWordHtml = fixture.html.replace("</body>", `${filler}</body>`);
    expect(hugeWordHtml.length).toBeGreaterThan(64 * 1024);

    let settled: LargePasteOutcome | null = null;
    let resolveDone!: () => void;
    const donePromise = new Promise<void>((r) => {
      resolveDone = r;
    });

    const host = createEditorHost({
      largePasteMinChunkDelayMs: 15,
      getUploadImage: () => async (file) => `https://cdn.example.com/huge/${file.name}`,
      onLargePasteSettled: (o) => {
        settled = o;
        resolveDone();
      },
    });
    cleanupRoots.push(host);

    expect(
      dispatchOfficeClipboardPaste(host.editor, {
        html: hugeWordHtml,
        rtf: fixture.rtf,
        plainText: fixture.plainText,
      }),
    ).toBe(true);
    // 超长粘贴必须同步立即挂出进度浮层
    expect(host.portal.querySelector("[data-ye-large-paste-progress]")).not.toBeNull();

    await donePromise;
    expect(settled!.status).toBe("committed");
    expect(settled!.recoveredImages).toBe(3);
    expect(settled!.placeholderImages).toBe(0);
    expect(host.portal.querySelector("[data-ye-large-paste-progress]")).toBeNull();
    expect(host.editor.view.dom.querySelectorAll("img")).toHaveLength(3);
    expect(host.editor.getText()).toContain("超长图文联动压力段落 #900");

    // 1 次 Undo 全量撤回 900 段 + 3 图，1 次 Redo 全量恢复
    expect(host.editor.commands.undo()).toBe(true);
    expect(host.editor.view.dom.querySelectorAll("img")).toHaveLength(0);
    expect(host.editor.getText()).not.toContain("超长图文联动压力段落 #900");
    expect(host.editor.getText()).toContain("前置保留段落");

    expect(host.editor.commands.redo()).toBe(true);
    expect(host.editor.view.dom.querySelectorAll("img")).toHaveLength(3);
    expect(host.editor.getText()).toContain("超长图文联动压力段落 #900");
  });

  it("累计上传总字节上限局部降级、spid 查无此图拒顺延与重复 shplid 歧义保护", async () => {
    const png1 = makeSyntheticPngHex(16, 16);
    const png2 = makeSyntheticPngHex(20, 20);
    const html =
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body>' +
      '<p class="MsoNormal"><img src="file:///1.png"><img src="file:///2.png"></p></body></html>';
    const rtf = `{\\rtf1\\ansi{\\pict\\pngblip ${png1}}{\\pict\\pngblip ${png2}}}`;

    // 单图 33B，将总限额设为 40B：默认先由 RTF 解码限额前置阻断（RTF_TOTAL_BYTES_EXCEEDED）；放宽 RTF 限额后由上传阶段阻断（IMAGE_UPLOAD_TOTAL_LIMIT_EXCEEDED）
    const recRtfCap = await recoverOfficeImagesFromClipboard(html, rtf, {
      maxTotalUploadBytes: 40,
      uploadImage: async () => "https://cdn.example.com/cap/ok.png",
    });
    expect(recRtfCap.recoveredCount).toBe(1);
    expect(recRtfCap.placeholderCount).toBe(1);
    expect(recRtfCap.warnings.some((w) => w.code === "RTF_TOTAL_BYTES_EXCEEDED")).toBe(true);

    const recUploadCap = await recoverOfficeImagesFromClipboard(html, rtf, {
      maxTotalUploadBytes: 40,
      rtfLimits: { maxTotalDecodedBytes: 1024 },
      uploadImage: async () => "https://cdn.example.com/cap/ok.png",
    });
    expect(recUploadCap.recoveredCount).toBe(1);
    expect(recUploadCap.placeholderCount).toBe(1);
    expect(recUploadCap.warnings.some((w) => w.code === "IMAGE_UPLOAD_TOTAL_LIMIT_EXCEEDED")).toBe(
      true,
    );

    // 带 spid=9999 的槽位在 RTF 中查无此 shplid，严禁借用 shplid=1027
    const htmlMissingSpid =
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body>' +
      '<!--[if gte vml 1]><v:shape id="s1" o:spid="_x0000_i9999"><v:imagedata src="file:///x.png"/></v:shape><![endif]-->' +
      '<![if !vml]><img src="file:///x.png"><![endif]></body></html>';
    const rtfOtherSpid = `{\\rtf1\\ansi{\\*\\shppict{\\pict{\\*\\picprop\\shplid1027}\\pngblip ${png1}}}}`;
    const plan1 = bindOfficeSlotsToRtfImages(
      extractAndNormalizeOfficeImageSlots(htmlMissingSpid).slots,
      parseRtfBodyImages(rtfOtherSpid).images,
      { hasRtfPayload: true },
    );
    expect(plan1.resolutions[0].status).toBe("placeholder");
    expect(plan1.warnings.some((w) => w.code === "RTF_BINDING_MISMATCH")).toBe(true);

    // 正文 RTF 故意重复同一 shplid=1027 时拒绝盲绑
    const htmlSpid1027 =
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body>' +
      '<!--[if gte vml 1]><v:shape id="s1" o:spid="_x0000_i1027"><v:imagedata src="file:///x.png"/></v:shape><![endif]--></body></html>';
    const rtfDupSpid = `{\\rtf1\\ansi{\\*\\shppict{\\pict{\\*\\picprop\\shplid1027}\\pngblip ${png1}}}{\\*\\shppict{\\pict{\\*\\picprop\\shplid1027}\\pngblip ${png2}}}}`;
    const plan2 = bindOfficeSlotsToRtfImages(
      extractAndNormalizeOfficeImageSlots(htmlSpid1027).slots,
      parseRtfBodyImages(rtfDupSpid).images,
      { hasRtfPayload: true },
    );
    expect(plan2.resolutions[0].status).toBe("placeholder");
    expect(plan2.warnings.some((w) => w.code === "RTF_BINDING_AMBIGUOUS")).toBe(true);
  });
});

describe("独立红队审计 18 项清零回归测试（原装攻击载荷实测）", () => {
  it("[C1] 裸 mso-list:Ignore 内的恶意 <img onerror> 与 Base64 DataURL 必须被直接剥离，绝不逃逸至正文或主文档 innerHTML", () => {
    const hostileHtml = [
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body>',
      '<p style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore"><img src="x" onerror="alert(1)"></span>列表项</p>',
      '<p><span style="mso-list:Ignore"><span class="pad"></span><img src="data:image/png;base64,iVBORw0KGgo="></span>正文</p>',
      '<p><img src="file:///a.png"></p>',
      "</body></html>",
    ].join("");
    const extracted = extractAndNormalizeOfficeImageSlots(hostileHtml);
    expect(extracted.skippedListBulletImages).toBe(2);
    expect(extracted.slots).toHaveLength(1);
    expect(extracted.preservedExternalImages).toHaveLength(0);
    expect(extracted.htmlWithMarkers).not.toContain("onerror");
    expect(extracted.htmlWithMarkers).not.toContain("data:image/png");
  });

  it("[C2 + H7] 引号感知开标签解析阻断 alt 走私 src/display:none/o:spid，并正确解码外链 &amp; 查询参数不裂图", async () => {
    const smuggleHtml = [
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body>',
      `<p><img alt=" src='https://attacker.evil/pixel.png' " src="file:///C:/secret.png"></p>`,
      `<p><img alt=" width='0' height='0' style='display:none' " src="file:///C:/victim.png" width="300" height="200"></p>`,
      `<p><img src="https://cdn.example.com/a.png?a=1&amp;sig=xyz" alt="A &amp; B"></p>`,
      "</body></html>",
    ].join("");
    const extracted = extractAndNormalizeOfficeImageSlots(smuggleHtml);
    expect(extracted.slots).toHaveLength(2);
    expect(extracted.preservedExternalImages).toHaveLength(1);
    expect(extracted.preservedExternalImages[0].src).toBe(
      "https://cdn.example.com/a.png?a=1&sig=xyz",
    );
    expect(extracted.preservedExternalImages[0].alt).toBe("A & B");

    const rec = await recoverOfficeImagesFromClipboard(smuggleHtml, "");
    const out = materializeOfficeImageMarkers(rec.extracted.htmlWithMarkers, rec, PLACEHOLDER_HTML);
    expect(out).not.toContain("attacker.evil");
    expect(out).toContain('src="https://cdn.example.com/a.png?a=1&amp;sig=xyz"');
    expect(out).not.toContain("&amp;amp;");
    expect(out).toContain('alt="A &amp; B"');
  });

  it("[H1] 畸形未闭合标签（含末尾闭合 > 的奇数引号变体）与大段重复 mso-list:Ignore 严格线性完成，无 ReDoS 冻结与堆爆炸", async () => {
    const t0 = performance.now();
    const malformedImg = '<img a="'.repeat(25_000);
    const malformedImgOddGt = '<img a="'.repeat(25_001) + ">";
    const malformedSpan = '<span a="'.repeat(8_000);
    const malformedSpanOddGt = '<span a="'.repeat(8_001) + ">";
    const manyIgnore = '<span style="mso-list:Ignore">x</span>'.repeat(3_000) + "a".repeat(200_000);

    const r1 = extractAndNormalizeOfficeImageSlots(malformedImg);
    const r1b = extractAndNormalizeOfficeImageSlots(malformedImgOddGt);
    const r2 = extractAndNormalizeOfficeImageSlots(manyIgnore);
    const rec = await recoverOfficeImagesFromClipboard("<p>x</p>", "");
    const out1 = materializeOfficeImageMarkers(malformedSpan, rec, PLACEHOLDER_HTML);
    const out2 = materializeOfficeImageMarkers(malformedSpanOddGt, rec, PLACEHOLDER_HTML);

    const elapsed = performance.now() - t0;
    expect(r1.slots).toHaveLength(0);
    // 末尾闭合 `>` 仅可能与尾段合法配对至多 1 个标签，绝不触发 O(N²) 冻结
    expect(r1b.slots.length).toBeLessThanOrEqual(1);
    expect(r2.slots).toHaveLength(0);
    expect(out1).toBe(malformedSpan);
    expect(out2).toBe(malformedSpanOddGt);
    expect(elapsed).toBeLessThan(400);
  });

  it("[H2 + M2] 正确识别 <!--[if !vml]>、多 <v:shape> 不吞图、纯 <v:textbox> 不误算槽位、忽略 <style> 与 HTML 注释内伪 img", () => {
    const complexHtml = [
      '<style>/* <img src="https://evil.test/in-style.png"> */</style>',
      '<!-- <img src="https://evil.test/in-comment.png"> -->',
      '<!--[if !vml]><img src="file:///only-not-vml.png" onerror="alert(1)"><![endif]-->',
      '<!--[if gte vml 1]><v:shape id="tb1" o:spid="_x0000_s1099"><v:textbox><p>IMPORTANT TEXT</p></v:textbox></v:shape><![endif]-->',
      '<!--[if gte vml 1]><v:shape id="p1" o:spid="_x0000_i1025"><v:imagedata src="file:///1.png"/></v:shape><v:shape id="p2" o:spid="_x0000_i1026"><v:imagedata src="file:///2.png"/></v:shape><![endif]-->',
    ].join("");
    const extracted = extractAndNormalizeOfficeImageSlots(complexHtml);
    expect(extracted.preservedExternalImages).toHaveLength(0);
    expect(extracted.slots).toHaveLength(3);
    expect(extracted.slots.map((s) => s.spidNumber)).toEqual([null, 1025, 1026]);
    expect(extracted.htmlWithMarkers).toContain("IMPORTANT TEXT");
    expect(extracted.htmlWithMarkers).not.toContain("onerror");
  });

  it("[H3 + M3 + M4] RTF 排除未知 {\\*\\mmathPict}、浮动 \\shprslt 与 fillBlip；支持 \\shpinst\\shplid 继承、\\binN 合法流/负值熔断、\\'hh 转义 fIsBullet 与非 hex 垃圾防御", () => {
    const png1 = makeSyntheticPngHex(16, 16);
    const png2 = makeSyntheticPngHex(20, 14);
    const rtf = [
      "{\\rtf1\\ansi",
      `{\\*\\mmathPict{\\pict\\pngblip ${png1}}}`,
      `{\\shp{\\*\\shpinst\\shplid1026{\\sp{\\sn fillBlip}{\\sv{\\pict\\pngblip ${png1}}}}{\\sp{\\sn pib}{\\sv{\\pict\\pngblip ${png2}}}}}{\\shprslt{\\pict\\wmetafile8 01020304}}}`,
      `{\\*\\shppict{\\pict{\\*\\picprop\\shplid1029{\\sp{\\sn \\'66IsBullet}{\\sv 1}}}\\pngblip ${png1}}}`,
      `{Hello \\header{\\pict{\\*\\picprop\\shplid1030}\\pngblip ${png1}}}`,
      "}",
    ].join("");
    const parsed = parseRtfBodyImages(rtf);
    expect(parsed.ambiguous).toBe(false);
    // mmathPict 排除、fillBlip 排除、shprslt 排除、\'66IsBullet 排除；仅留浮动主图 shplid=1026 与非分组首部的 shplid=1030
    expect(parsed.images).toHaveLength(2);
    expect(parsed.images.map((img) => img.shplid)).toEqual([1026, 1030]);

    // 负 \bin 熔断
    const negBin = parseRtfBodyImages("{\\rtf1\\ansi\\bin-5 abc}");
    expect(negBin.ambiguous).toBe(true);
    expect(negBin.warnings.some((w) => w.code === "RTF_BIN_OUT_OF_BOUNDS")).toBe(true);

    // \pict 内合法 \binN 二进制图像直读
    const pngBytes = new Uint8Array(33);
    pngBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    pngBytes[11] = 13;
    pngBytes.set([0x49, 0x48, 0x44, 0x52], 12);
    new DataView(pngBytes.buffer).setUint32(16, 12, false);
    new DataView(pngBytes.buffer).setUint32(20, 10, false);
    pngBytes[24] = 8;
    pngBytes[25] = 2;
    const binStr = Array.from(pngBytes, (b) => String.fromCharCode(b)).join("");
    const binParsed = parseRtfBodyImages(`{\\rtf1\\ansi{\\pict\\pngblip\\bin33 ${binStr}}}`);
    expect(binParsed.images).toHaveLength(1);
    expect(binParsed.images[0].kind).toBe("raster");
    expect(binParsed.images[0].width).toBe(12);
    expect(binParsed.images[0].height).toBe(10);
  });

  it("[H4] 重复 spid 与无 spid 槽位混用时严禁顺延错配", () => {
    const png1 = makeSyntheticPngHex(16, 16);
    const html = [
      '<!--[if gte vml 1]><v:shape id="s1" o:spid="_x0000_i1025"><v:imagedata src="file:///a.png"/></v:shape><![endif]-->',
      '<!--[if gte vml 1]><v:shape id="s2" o:spid="_x0000_i1025"><v:imagedata src="file:///b.png"/></v:shape><![endif]-->',
      '<img src="file:///c.png">',
    ].join("");
    const rtf = `{\\rtf1\\ansi{\\*\\shppict{\\pict{\\*\\picprop\\shplid1025}\\pngblip ${png1}}}}`;
    const plan = bindOfficeSlotsToRtfImages(
      extractAndNormalizeOfficeImageSlots(html).slots,
      parseRtfBodyImages(rtf).images,
      { hasRtfPayload: true },
    );
    expect(plan.resolutions).toHaveLength(3);
    expect(plan.resolutions.every((r) => r.status === "placeholder")).toBe(true);
    expect(plan.warnings.some((w) => w.code === "RTF_BINDING_AMBIGUOUS")).toBe(true);
  });

  it("[H5 + L1] 强制校验本轮 nonce 阻断伪造 data-ye-office-slot/EXT，自定义带值占位属性不产出畸形 HTML", async () => {
    const forgedHtml =
      '<p><span data-ye-office-slot="forged"></span>' +
      '<span DATA-YE-OFFICE-EXT="forged"></span>' +
      `<span title=' data-ye-office-slot="smuggled" '></span>` +
      '<img src="file:///real.png"></p>';
    const rec = await recoverOfficeImagesFromClipboard(forgedHtml, "");
    const customPlaceholder = '<span data-office-paste-image="1">[PH]</span>';
    const out = materializeOfficeImageMarkers(
      rec.extracted.htmlWithMarkers,
      rec,
      customPlaceholder,
    );

    // 三个伪造 span 原样未替换，仅真实 <img> 槽位替换为合法带诊断码的占位
    expect(out).toContain('<span data-ye-office-slot="forged"></span>');
    expect(out).toContain('<span DATA-YE-OFFICE-EXT="forged"></span>');
    expect(out).toContain(`<span title=' data-ye-office-slot="smuggled" '></span>`);
    expect(out).toContain(
      '<span data-office-paste-image="1" data-office-paste-warning="RTF_MISSING">[PH]</span>',
    );
    expect(out).not.toContain('="RTF_MISSING"="1"');
  });

  it("[H6 不变量 #38 + M1] 在途上传期间 registerPlugin 不误断流；切 preview (setEditable(false)) 立即中止；无 image schema 不白传", async () => {
    const fixture = multiImagesFixture as WordFixture;

    // 1) 在途上传期间注册/卸载无关插件（重建 plugin view），不得取消粘贴
    let releaseUpload!: () => void;
    const gate = new Promise<void>((r) => {
      releaseUpload = r;
    });
    let settled1: LargePasteOutcome | null = null;
    let done1!: () => void;
    const p1 = new Promise<void>((r) => {
      done1 = r;
    });

    const host1 = createEditorHost({
      getUploadImage: () => async (file) => {
        await gate;
        return `https://cdn.example.com/inv38/${file.name}`;
      },
      onLargePasteSettled: (o) => {
        settled1 = o;
        done1();
      },
    });
    cleanupRoots.push(host1);

    dispatchOfficeClipboardPaste(host1.editor, fixture);
    // 模拟 @tiptap/vue-3 动态挂/卸 BubbleMenu 触发 plugin view 重建
    host1.editor.registerPlugin(new Plugin({ key: new PluginKey("bubbleProbe") }));
    host1.editor.unregisterPlugin("bubbleProbe");
    releaseUpload();
    await p1;
    expect(settled1!.status).toBe("committed");
    expect(settled1!.recoveredImages).toBe(3);

    // 2) 切入只读 preview 态（setEditable(false) 不发 transaction 只发 update）必须立刻中止在途慢上传
    const neverEndingUpload = vi.fn(() => new Promise<string>(() => {}));
    let settled2: LargePasteOutcome | null = null;
    let done2!: () => void;
    const p2 = new Promise<void>((r) => {
      done2 = r;
    });
    const host2 = createEditorHost({
      getUploadImage: () => neverEndingUpload,
      onLargePasteSettled: (o) => {
        settled2 = o;
        done2();
      },
    });
    cleanupRoots.push(host2);

    dispatchOfficeClipboardPaste(host2.editor, fixture);
    await new Promise((r) => setTimeout(r, 15));
    host2.editor.setEditable(false);
    await p2;
    expect(settled2!.status).toBe("cancelled");

    // 3) Schema 未注册 image 节点时绝不调用 uploadImage 白传
    const root3 = document.createElement("div");
    const mount3 = document.createElement("div");
    root3.append(mount3);
    document.body.append(root3);
    const uploadSpy3 = vi.fn(async () => "https://cdn.example.com/should-not-call.png");
    const editorNoImg = new Editor({
      element: mount3,
      extensions: [
        StarterKit,
        OfficePaste.configure({
          imagePlaceholderHtml: PLACEHOLDER_HTML,
          getUploadImage: () => uploadSpy3,
        }),
      ],
      content: "<p>无图片Schema</p>",
    });
    cleanupRoots.push({ editor: editorNoImg, root: root3 });

    dispatchOfficeClipboardPaste(editorNoImg, fixture);
    await new Promise((r) => setTimeout(r, 40));
    expect(uploadSpy3).not.toHaveBeenCalled();
  });

  it("[M6] imageBytesProbe 正确识别带 UTF-8 BOM (0xEF 0xBB 0xBF) 的合法 SVG", () => {
    const svgWithBom = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      ...new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    ]);
    expect(detectImageFormatFromBytes(svgWithBom)).toBe("svg");
  });
});

describe("真实桌面 WPS macOS 剪贴板样本回归（无 RTF 本地 ksohtml 槽位、表格、列表与脱敏边界）", () => {
  function runTransformPastedHTML(editor: Editor, html: string): string {
    let current = html;
    editor.view.someProp("transformPastedHTML", (fn) => {
      current = fn(current, editor.view);
      return false;
    });
    return current;
  }

  function createStyledEditorHost(options: Partial<OfficePasteOptions> = {}) {
    const root = document.createElement("div");
    root.className = "yaniv-editor";
    const portal = document.createElement("div");
    portal.className = "yaniv-editor__overlay-portal";
    const mountEl = document.createElement("div");
    root.append(portal, mountEl);
    document.body.append(root);

    const editor = new Editor({
      element: mountEl,
      extensions: [
        StarterKit,
        TextStyle,
        FontSize,
        SafeColor,
        SafeFontFamily,
        Image.configure({ allowBase64: false }),
        Table.configure({ resizable: false }),
        TableRow,
        TableHeader,
        TableCellWithBackground,
        OfficePaste.configure({
          imagePlaceholderHtml: PLACEHOLDER_HTML,
          ...options,
        }),
      ],
      content: "<p>WPS前置段落</p>",
    });
    editor.commands.focus("end");
    return { editor, root, portal };
  }

  it("3 份脱敏 WPS 真机 fixture 均无本机路径或真实用户名残留，且全部命中 isOfficeHtml", () => {
    const fixtureNames = [
      "wps-macos-multi-images.json",
      "wps-macos-table-and-duplicate.json",
      "wps-macos-header-list-vector.json",
    ];
    for (const name of fixtureNames) {
      const filePath = path.resolve(
        process.cwd(),
        "src/extensions/office-paste/__fixtures__",
        name,
      );
      const raw = fs.readFileSync(filePath, "utf8");
      // 严守脱敏边界：所有 /Users/<name> 仅允许脱敏后的 sample-user
      const userMatches = raw.match(/\/Users\/([^/\\"'?\s]+)/g) ?? [];
      expect(userMatches.length).toBeGreaterThan(0);
      for (const m of userMatches) {
        expect(m).toBe("/Users/sample-user");
      }
      const parsed = JSON.parse(raw) as WordFixture;
      expect(isOfficeHtml(parsed.html)).toBe(true);
      expect(parsed.rtf).toBe("");
    }
    // Windows / macOS 仅含 ksohtml 路径（正斜杠与反斜杠）的精简 WPS 碎片均命中 isOfficeHtml
    expect(isOfficeHtml('<p><img src="file:///C:/Temp/ksohtml1234/wps1.png"></p>')).toBe(true);
    expect(isOfficeHtml('<p><img src="file:///C:\\Temp\\ksohtml1234\\wps1.png"></p>')).toBe(true);
  });

  it("WPS 样本 1（多图混排）：抽出 2 处本地 ksohtml 槽位、保留 4 位小数 pt 字号/颜色、0 file:// 泄漏并触发温和提示", () => {
    const fixture = wpsMultiImagesFixture as WordFixture;
    const extracted = extractAndNormalizeOfficeImageSlots(fixture.html);
    expect(extracted.slots).toHaveLength(2);
    expect(extracted.slots.map((s) => s.fileNameHint)).toEqual(["wps1.jpg", "wps2.jpg"]);
    expect(extracted.slots.map((s) => [s.width, s.height])).toEqual([
      [180, 120],
      [150, 150],
    ]);

    const noticeSpy = vi.fn();
    const host = createStyledEditorHost({ onPasteFromOfficeWithImages: noticeSpy });
    cleanupRoots.push(host);

    // 同步粘贴路径：transformPastedHTML 剥离 file:// 槽位并落位占位，handlePaste 触发温和提示
    const transformed = runTransformPastedHTML(host.editor, fixture.html);
    expect(transformed).toBeTruthy();
    expect(transformed).not.toContain("file://");
    expect(transformed).not.toContain("ksohtml");
    expect(transformed.match(/data-office-paste-warning="RTF_MISSING"/g)).toHaveLength(2);

    // 注入 Full 样式扩展后解析：保留标题、4 位小数 pt 字号与主题蓝色，不产生坏 img
    host.editor.commands.setContent(transformed);
    const html = host.editor.getHTML();
    expect(html).toContain("多图混排测试样本");
    expect(html).toContain("[图片未能导入]");
    expect(html).not.toContain("file://");
    expect(host.editor.view.dom.querySelectorAll("img")).toHaveLength(0);
    expect(html).toMatch(/font-size:\s*16(?:\.0000)?pt/i);
    expect(html).toMatch(/rgb\(46,\s*116,\s*181\)/i);

    // 派发真实 paste 事件验证 onPasteFromOfficeWithImages 回调触发
    dispatchOfficeClipboardPaste(host.editor, fixture);
    expect(noticeSpy).toHaveBeenCalledTimes(1);
  });

  it("WPS 样本 2（表格内图片 + 同图重复）：完整保留表格结构与单元格内占位、剥离 mso-border 与 file://", () => {
    const fixture = wpsTableDuplicateFixture as WordFixture;
    const extracted = extractAndNormalizeOfficeImageSlots(fixture.html);
    expect(extracted.slots).toHaveLength(2);
    expect(extracted.slots.map((s) => s.fileNameHint)).toEqual(["wps3.jpg", "wps4.jpg"]);

    const host = createStyledEditorHost();
    cleanupRoots.push(host);

    const transformed = runTransformPastedHTML(host.editor, fixture.html);
    expect(transformed).toBeTruthy();
    expect(transformed).not.toContain("file://");
    expect(transformed).not.toContain("mso-border");

    host.editor.commands.setContent(transformed);
    expect(host.editor.view.dom.querySelectorAll("table")).toHaveLength(1);
    expect(host.editor.view.dom.querySelectorAll("table tr")).toHaveLength(2);
    expect(host.editor.view.dom.querySelector("table")?.textContent).toContain(
      "表格左列：同图重复",
    );
    expect(host.editor.view.dom.querySelector("table")?.textContent).toContain("[图片未能导入]");
  });

  it("WPS 样本 3（class=15 列表 + <![if !supportLists]> + 栅格矢量图）：无序列表精准转 ul/li 且无圆点残留", () => {
    const fixture = wpsHeaderListVectorFixture as WordFixture;
    const extracted = extractAndNormalizeOfficeImageSlots(fixture.html);
    expect(extracted.slots).toHaveLength(2);
    expect(extracted.slots.map((s) => s.fileNameHint)).toEqual(["wps5.jpg", "wps6.jpg"]);

    const host = createStyledEditorHost();
    cleanupRoots.push(host);

    const transformed = runTransformPastedHTML(host.editor, fixture.html);
    expect(transformed).toBeTruthy();
    expect(transformed).not.toContain("file://");
    const bodyHtml = transformed.slice(transformed.indexOf("<body"));
    expect(bodyHtml).not.toContain("&#9679;");
    expect(bodyHtml).not.toContain("●");

    host.editor.commands.setContent(transformed);
    const items = Array.from(host.editor.view.dom.querySelectorAll("ul li")).map((li) =>
      li.textContent?.trim(),
    );
    expect(items).toEqual(["无序列表项一", "无序列表项二"]);
    expect(host.editor.getText()).toContain("正文矢量图");
    expect(host.editor.getText()).not.toContain("●");
  });

  it("WPS 裸 <img>（无 VML/o:spid）搭配合法 RTF 或超长异步阈值时：匿名等长拓扑精确恢复 + 单步 Undo/Redo", async () => {
    const fixture = wpsMultiImagesFixture as WordFixture;
    const png1 = makeSyntheticPngHex(180, 120);
    const png2 = makeSyntheticPngHex(150, 150);
    const syntheticRtf = `{\\rtf1\\ansi{\\pict\\pngblip ${png1}}{\\pict\\pngblip ${png2}}}`;

    let uploadSeq = 0;
    let settled: LargePasteOutcome | null = null;
    let resolveDone!: () => void;
    const donePromise = new Promise<void>((r) => {
      resolveDone = r;
    });

    const host = createStyledEditorHost({
      // 同时覆盖超长粘贴分片管线
      largePasteThresholdChars: 1024,
      getUploadImage: () => async () => `https://cdn.example.com/wps-rtf/${++uploadSeq}.png`,
      onLargePasteSettled: (o) => {
        settled = o;
        resolveDone();
      },
    });
    cleanupRoots.push(host);

    const prevented = dispatchOfficeClipboardPaste(host.editor, {
      html: fixture.html,
      rtf: syntheticRtf,
      plainText: fixture.plainText,
    });
    expect(prevented).toBe(true);
    await donePromise;

    expect(settled!.status).toBe("committed");
    expect(settled!.recoveredImages).toBe(2);
    expect(settled!.placeholderImages).toBe(0);
    expect(settled!.uniqueUploads).toBe(2);
    expect(host.editor.view.dom.querySelectorAll("img")).toHaveLength(2);
    expect(host.editor.getHTML()).not.toContain("file://");

    // 单步原子 Undo / Redo
    expect(host.editor.commands.undo()).toBe(true);
    expect(host.editor.view.dom.querySelectorAll("img")).toHaveLength(0);
    expect(host.editor.getText()).toContain("WPS前置段落");
    expect(host.editor.commands.redo()).toBe(true);
    expect(host.editor.view.dom.querySelectorAll("img")).toHaveLength(2);
  });

  it("WPS 列表项内含多段条件注释时，transformLists 非贪婪匹配绝不吞掉后续正文", () => {
    const host = createStyledEditorHost();
    cleanupRoots.push(host);
    const multiCondHtml =
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body>' +
      '<p class=15 style="mso-list:l0 level1 lfo1;"><![if !supportLists]><span>&#9679;&nbsp;</span><![endif]>保留正文前半段<!--[if gte vml 1]><![endif]-->保留正文后半段</p>' +
      "</body></html>";
    const transformed = runTransformPastedHTML(host.editor, multiCondHtml);
    host.editor.commands.setContent(transformed);
    const liText = host.editor.view.dom.querySelector("ul li")?.textContent?.trim();
    expect(liText).toBe("保留正文前半段保留正文后半段");
  });
});
