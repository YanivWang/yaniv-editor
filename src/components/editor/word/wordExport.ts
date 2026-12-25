/**
 * 高保真 Schema `JSONContent` 直出 OOXML（`.docx`）导出引擎（v0.5.0 批次 4）。
 *
 * 架构与安全契约：
 * 1. `exportDocJsonToWord(doc, options)` 为唯一导出核心，返回 `{ blob, warnings }`；
 *    旧版 `exportToWord(html, filename)` 经零 DOM 同构 HAST 清洗转 `JSONContent` 后委派至此核心，零双套实现；
 * 2. 显式 A4 页面（`11906 × 16838` twips）与严格 `px -> twip / half-point` 单位换算（拒绝对 `em`/`rem`/`%` 盲算）；
 * 3. 全组合 Marks（6 位 RGB 字体色、`w:shd` 高亮底色、等宽行内代码、上下标、安全超链接、静默解包历史 `aiHighlight`）、
 *    跨行列合并与底色/列宽表格、多级无序列表、独立重启/自定义 `start` 有序列表、任务列表、Callout、Toggle/分栏、媒体外链与 Math；
 * 4. 严格适配 `docx@9.7.1` 的字节魔数媒体解析管线（单飞去重、超时与字节上限、WebP/AVIF 转真 PNG、SVG 清洗 + 必填 PNG fallback、
 *    单图失败优雅降级为可读占位 + `warnings` 绝不中断整份导出）。
 */
import { parseHtmlFragmentToHast, serializeHastToHtml } from "@/content/hastParser";
import { sanitizeHtmlToHast } from "@/content/sanitize";
import { loadDocxPeer, loadFileSaverPeer } from "@/utils/optionalPeer";
import { normalizeSafeMediaUrl, normalizeSafeUrl } from "@/utils/safeUrl";

import {
  DEFAULT_DOCX_ZIP_LIMITS,
  detectImageFormatFromBytes,
  readImageDimensionsFromBytes,
  type DetectedImageFormat,
  type ImageDimensions,
} from "./docxZipGuard";

import type { JSONContent } from "@tiptap/core";
import type { Element as HastElement, Root as HastRoot, RootContent as HastContent } from "hast";

export type WordExportWarningCode =
  | "IMAGE_FETCH_FAILED"
  | "IMAGE_UNSAFE_URL"
  | "IMAGE_INVALID_MAGIC"
  | "IMAGE_TOO_LARGE"
  | "IMAGE_TOTAL_LIMIT_EXCEEDED"
  | "IMAGE_TRANSCODE_UNAVAILABLE"
  | "LOSSY_TOGGLE_FLATTENED"
  | "LOSSY_COLUMN_FLATTENED"
  | "LOSSY_MEDIA_DOWNGRADED"
  | "UNSAFE_LINK_STRIPPED";

export interface WordExportWarning {
  code: WordExportWarningCode;
  message: string;
}

export interface WordMediaResolveContext {
  signal: AbortSignal;
  maxBytes: number;
}

export interface WordResolvedMedia {
  bytes: Uint8Array;
  contentType?: string;
  /** 当流式读取或响应头提前判定体积超限时标记为 `true`，避免白分配巨型哨兵数组 */
  tooLarge?: boolean;
}

export type WordMediaResolver = (
  src: string,
  ctx: WordMediaResolveContext,
) => Promise<WordResolvedMedia | null>;

export type WordImageTranscoder = (
  bytes: Uint8Array,
  sourceFormat: "webp" | "avif" | "svg",
) => Promise<{ pngBytes: Uint8Array; width?: number; height?: number } | null>;

export interface WordExportOptions {
  /** 可插拔媒体解析器（默认支持安全的 `data:` 解码与带超时/限额的 `fetch`） */
  mediaResolver?: WordMediaResolver;
  /** 可插拔 WebP/AVIF/SVG -> PNG 栅格化/转码器（默认在浏览器端使用 `createImageBitmap`/离屏 Canvas） */
  transcodeImageToPng?: WordImageTranscoder;
  /** 单张图片请求超时（毫秒，默认 8000） */
  mediaTimeoutMs?: number;
  /** 单张图片最大字节数（默认 8 MB） */
  maxSingleImageBytes?: number;
  /** 整份文档累计图片最大字节数（默认 32 MB） */
  maxTotalImageBytes?: number;
}

export interface WordExportResult {
  blob: Blob;
  warnings: WordExportWarning[];
}

export const A4_PAGE_WIDTH_TWIP = 11906;
export const A4_PAGE_HEIGHT_TWIP = 16838;
export const A4_MARGIN_TWIP = 1440;
export const A4_CONTENT_WIDTH_TWIP = A4_PAGE_WIDTH_TWIP - A4_MARGIN_TWIP * 2; // 9026 twips
export const A4_MAX_IMAGE_WIDTH_PX = 560;

const DEFAULT_MEDIA_TIMEOUT_MS = 8000;
const DEFAULT_MAX_SINGLE_IMAGE_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_IMAGE_BYTES = 32 * 1024 * 1024;
const DEFAULT_IMAGE_WIDTH_PX = 400;
const DEFAULT_IMAGE_HEIGHT_PX = 300;
const MAX_TABLE_SPAN = 128;

const NAMED_COLORS: Record<string, string> = {
  black: "000000",
  white: "FFFFFF",
  red: "DC2626",
  green: "16A34A",
  blue: "2563EB",
  yellow: "FEF08A",
  orange: "EA580C",
  purple: "9333EA",
  pink: "DB2777",
  gray: "6B7280",
  grey: "6B7280",
  cyan: "0891B2",
  teal: "0D9488",
  indigo: "4F46E5",
  brown: "92400E",
};

const CALLOUT_THEME: Record<string, { fill: string; border: string; defaultIcon: string }> = {
  default: { fill: "F8FAFC", border: "94A3B8", defaultIcon: "💡" },
  gray: { fill: "F3F4F6", border: "9CA3AF", defaultIcon: "💬" },
  brown: { fill: "FEF3C7", border: "B45309", defaultIcon: "📦" },
  orange: { fill: "FFF7ED", border: "EA580C", defaultIcon: "⚠️" },
  yellow: { fill: "FEFCE8", border: "CA8A04", defaultIcon: "⭐" },
  green: { fill: "F0FDF4", border: "16A34A", defaultIcon: "✅" },
  blue: { fill: "EFF6FF", border: "2563EB", defaultIcon: "ℹ️" },
  purple: { fill: "FAF5FF", border: "9333EA", defaultIcon: "🔮" },
  pink: { fill: "FDF2F8", border: "DB2777", defaultIcon: "🌸" },
  red: { fill: "FEF2F2", border: "DC2626", defaultIcon: "🚨" },
};

/** 仅接受正有限数字或严格 `Npx` 字符串，严禁对 `em`/`rem`/`%` 盲算。 */
export function parseStrictPxValue(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      return Number.isFinite(n) && n > 0 ? n : null;
    }
    const m = /^(\d+(?:\.\d+)?)px$/i.exec(trimmed);
    if (m) {
      const n = Number(m[1]);
      return Number.isFinite(n) && n > 0 ? n : null;
    }
  }
  return null;
}

export function pxToTwip(px: number): number {
  return Math.max(1, Math.round(px * 15));
}

export function pxToHalfPoint(px: number): number {
  return Math.max(2, Math.round(px * 1.5));
}

/** 归一化 CSS 颜色为 OOXML 6 位大写 RGB 十六进制（不含 `#`）。 */
export function normalizeColorToHex6(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  if (!s || s === "transparent" || s === "inherit" || s === "initial") return null;
  if (NAMED_COLORS[s]) return NAMED_COLORS[s];

  const hex3 = /^#([0-9a-f]{3})$/.exec(s);
  if (hex3) {
    const [r, g, b] = hex3[1];
    return `${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const hex6 = /^#([0-9a-f]{6})$/.exec(s);
  if (hex6) return hex6[1].toUpperCase();

  const hex8 = /^#([0-9a-f]{6})([0-9a-f]{2})$/.exec(s);
  if (hex8) {
    return hex8[2] === "00" ? null : hex8[1].toUpperCase();
  }

  const rgb =
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+))?\s*\)$/.exec(s);
  if (rgb) {
    const alpha = rgb[4] !== undefined ? Number(rgb[4]) : 1;
    if (!Number.isFinite(alpha) || alpha <= 0) return null;
    const toHex = (v: string) =>
      Math.max(0, Math.min(255, Number.parseInt(v, 10)))
        .toString(16)
        .padStart(2, "0");
    return `${toHex(rgb[1])}${toHex(rgb[2])}${toHex(rgb[3])}`.toUpperCase();
  }
  return null;
}

function normalizeFontFamily(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const first = raw
    .split(",")[0]
    ?.trim()
    .replace(/^['"]|['"]$/g, "")
    .trim();
  return first && first.length <= 64 ? first : undefined;
}

function parseLineHeightMultiplier(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0.8 && raw <= 5 ? raw : null;
  }
  if (typeof raw === "string") {
    const m = /^\s*(\d+(?:\.\d+)?)\s*$/.exec(raw);
    if (m) {
      const n = Number(m[1]);
      return Number.isFinite(n) && n >= 0.8 && n <= 5 ? n : null;
    }
  }
  return null;
}

function decodeBase64(base64: string): Uint8Array {
  if (typeof atob === "function") {
    const bin = atob(base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(base64, "base64"));
  }
  return new Uint8Array(0);
}

function decodeBasicXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&colon;/gi, ":")
    .replace(/&tab;/gi, "\t")
    .replace(/&newline;/gi, "\n")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function getXmlLocalName(qualifiedName: string): string {
  const colonIdx = qualifiedName.lastIndexOf(":");
  return (colonIdx >= 0 ? qualifiedName.slice(colonIdx + 1) : qualifiedName).toLowerCase();
}

function hasUnsafeCssUrlReference(decodedVal: string): boolean {
  const urlRe = /url\s*\(([^)]*)\)/gi;
  let matched = false;
  for (const m of decodedVal.matchAll(urlRe)) {
    matched = true;
    const inner = m[1]
      .trim()
      .replace(/^['"]|['"]$/g, "")
      .trim();
    // 仅放行同文档渐变/滤镜锚点 `url(#id)`，剥离一切外部资源或伪协议
    if (!/^#[a-zA-Z0-9_-]+$/.test(inner)) {
      return true;
    }
  }
  return !matched && /url\s*\(/i.test(decodedVal);
}

/**
 * 严格剥离 SVG 中的脚本、样式外带、SMIL 动画注入、foreignObject、CDATA 混淆与任意命名空间前缀的外部引用。
 */
export function sanitizeSvgBytes(bytes: Uint8Array): Uint8Array | null {
  const decoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;
  const raw = decoder
    ? decoder.decode(bytes)
    : Array.from(bytes, (b) => String.fromCharCode(b)).join("");

  const FORBIDDEN_LOCAL_BLOCKS = new Set([
    "script",
    "style",
    "foreignobject",
    "iframe",
    "object",
    "embed",
    "applet",
    "audio",
    "video",
    "canvas",
    "frame",
    "frameset",
    "meta",
    "link",
    "base",
    "set",
    "animate",
    "animatetransform",
    "animatemotion",
    "animatecolor",
    "discard",
    "handler",
    "listener",
    "feimage",
  ]);

  const cleanTags = (input: string): string => {
    let out = "";
    const skipStack: string[] = [];
    for (let i = 0; i < input.length;) {
      const open = input.indexOf("<", i);
      if (open === -1) {
        if (skipStack.length === 0) out += input.slice(i);
        break;
      }
      if (skipStack.length === 0) out += input.slice(i, open);

      // 注释直接剥离
      if (input.startsWith("<!--", open)) {
        const end = input.indexOf("-->", open + 4);
        i = end === -1 ? input.length : end + 3;
        continue;
      }

      // CDATA 整体消费（防 CDATA 内引号欺骗朴素 `<...>` 扫描器）
      if (input.startsWith("<![CDATA[", open)) {
        const end = input.indexOf("]]>", open + 9);
        if (end === -1) break;
        if (skipStack.length === 0) {
          const textBody = input.slice(open + 9, end);
          out += textBody.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        }
        i = end + 3;
        continue;
      }

      // DOCTYPE / ENTITY 等声明一律剥离
      if (input.startsWith("<!", open)) {
        const end = input.indexOf(">", open + 2);
        i = end === -1 ? input.length : end + 1;
        continue;
      }

      // 处理指令（仅放行开头的 <?xml ...?>，严禁 <?xml-stylesheet ...?> 外带）
      if (input.startsWith("<?", open)) {
        const end = input.indexOf("?>", open + 2);
        if (end === -1) break;
        const pi = input.slice(open, end + 2);
        if (skipStack.length === 0 && /^<\?xml(?:\s|\?>)/i.test(pi)) {
          out += pi;
        }
        i = end + 2;
        continue;
      }

      let j = open + 1;
      let quote = "";
      for (; j < input.length; j += 1) {
        const ch = input[j];
        if (quote) {
          if (ch === quote) quote = "";
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === ">") {
          break;
        }
      }
      if (j >= input.length) break;

      const rawTag = input.slice(open, j + 1);
      i = j + 1;

      const closeMatch = /^<\s*\/\s*([a-z0-9:_-]+)/i.exec(rawTag);
      if (closeMatch) {
        const localName = getXmlLocalName(closeMatch[1]);
        if (skipStack.length > 0 && skipStack[skipStack.length - 1] === localName) {
          skipStack.pop();
        } else if (skipStack.length === 0 && !FORBIDDEN_LOCAL_BLOCKS.has(localName)) {
          out += `</${closeMatch[1]}>`;
        }
        continue;
      }

      const openMatch = /^<\s*([a-z0-9:_-]+)/i.exec(rawTag);
      if (!openMatch) continue;

      const rawTagName = openMatch[1];
      const localName = getXmlLocalName(rawTagName);
      const selfClosing = /\/\s*>$/.test(rawTag);
      if (FORBIDDEN_LOCAL_BLOCKS.has(localName)) {
        if (!selfClosing) skipStack.push(localName);
        continue;
      }
      if (skipStack.length > 0) continue;

      // 命名空间无关的属性清洗：剥离任意 prefix:on*、prefix:href/src/to/from/values、外部 url(...) 与实体伪装脚本协议
      const inner = rawTag.slice(openMatch[0].length, selfClosing ? -2 : -1);
      const safeAttrs: string[] = [];
      const attrRe = /([a-zA-Z_:][a-zA-Z0-9:._-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
      for (const m of inner.matchAll(attrRe)) {
        const attrName = m[1];
        const lowerAttr = attrName.toLowerCase();
        const attrLocal = getXmlLocalName(attrName);
        const attrVal = m[2] ?? m[3] ?? m[4] ?? "";
        const decodedVal = decodeBasicXmlEntities(attrVal);
        const normalizedDecoded = decodedVal.replace(/[\u0000-\u0020]+/g, "");

        if (attrLocal.startsWith("on")) continue;
        if (
          attrLocal === "src" ||
          attrLocal === "from" ||
          attrLocal === "to" ||
          attrLocal === "values"
        ) {
          continue;
        }
        if (attrLocal === "href") {
          if (!/^#[a-zA-Z0-9_-]+$/.test(decodedVal.trim())) continue;
        }
        if (
          /^(?:javascript|vbscript|data):/i.test(normalizedDecoded) ||
          /javascript\s*:/i.test(decodedVal) ||
          /vbscript\s*:/i.test(decodedVal) ||
          /@import\b/i.test(decodedVal) ||
          /expression\s*\(/i.test(decodedVal)
        ) {
          continue;
        }
        if (
          lowerAttr === "style" &&
          /url\s*\(/i.test(decodedVal) &&
          hasUnsafeCssUrlReference(decodedVal)
        ) {
          continue;
        }
        if (lowerAttr !== "style" && hasUnsafeCssUrlReference(decodedVal)) {
          continue;
        }

        // 不对已合法存在的 XML 实体（如 &amp; / &quot; / &#10;）做二次转义
        const escapedVal = attrVal
          .replace(/&(?!#(?:\d+|x[0-9a-fA-F]+);|[a-zA-Z][a-zA-Z0-9]+;)/g, "&amp;")
          .replace(/"/g, "&quot;");
        safeAttrs.push(`${attrName}="${escapedVal}"`);
      }
      const attrStr = safeAttrs.length > 0 ? ` ${safeAttrs.join(" ")}` : "";
      out += selfClosing ? `<${rawTagName}${attrStr}/>` : `<${rawTagName}${attrStr}>`;
    }
    return out;
  };

  const sanitized = cleanTags(raw).trim();
  if (!/<(?:[a-z0-9_-]+:)?svg\b/i.test(sanitized)) return null;
  return Uint8Array.from(new TextEncoder().encode(sanitized));
}

function readSvgDimensions(bytes: Uint8Array): ImageDimensions | null {
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  const svgStart = head.search(/<(?:[a-z0-9_-]+:)?svg\b/i);
  if (svgStart === -1) return null;
  const svgEnd = head.indexOf(">", svgStart);
  if (svgEnd === -1) return null;
  const openTag = head.slice(svgStart, svgEnd + 1);

  const wMatch = /\bwidth\s*=\s*["'](\d+(?:\.\d+)?)(?:px)?["']/i.exec(openTag);
  const hMatch = /\bheight\s*=\s*["'](\d+(?:\.\d+)?)(?:px)?["']/i.exec(openTag);
  if (wMatch && hMatch) {
    const w = Number(wMatch[1]);
    const h = Number(hMatch[1]);
    if (w > 0 && h > 0) return { width: Math.round(w), height: Math.round(h) };
  }
  const vbMatch =
    /\bviewBox\s*=\s*["']\s*[-\d.]+\s+[-\d.]+\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*["']/i.exec(
      openTag,
    );
  if (vbMatch) {
    const w = Number(vbMatch[1]);
    const h = Number(vbMatch[2]);
    if (w > 0 && h > 0) return { width: Math.round(w), height: Math.round(h) };
  }
  return null;
}

async function defaultBrowserTranscodeToPng(
  bytes: Uint8Array,
  sourceFormat: "webp" | "avif" | "svg",
): Promise<{ pngBytes: Uint8Array; width?: number; height?: number } | null> {
  if (typeof document === "undefined" && typeof OffscreenCanvas === "undefined") return null;

  const mime =
    sourceFormat === "svg"
      ? "image/svg+xml"
      : sourceFormat === "avif"
        ? "image/avif"
        : "image/webp";

  const drawAndEncode = async (
    source: CanvasImageSource,
    width: number,
    height: number,
  ): Promise<{ pngBytes: Uint8Array; width: number; height: number } | null> => {
    // 严格保持纵横比等比缩放，避免 4000x800 等超宽图被非等比压扁成 2048x800
    const maxEdge = 2048;
    const scale = Math.min(1, maxEdge / Math.max(1, width), maxEdge / Math.max(1, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(source, 0, 0, w, h);
      const blob = await canvas.convertToBlob({ type: "image/png" });
      return { pngBytes: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
    }
    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(source, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/png"),
      );
      if (!blob) return null;
      return { pngBytes: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
    }
    return null;
  };

  if (sourceFormat !== "svg" && typeof createImageBitmap === "function") {
    try {
      const blob = new Blob([bytes], { type: mime });
      const bitmap = await createImageBitmap(blob);
      try {
        return await drawAndEncode(bitmap, bitmap.width, bitmap.height);
      } finally {
        bitmap.close?.();
      }
    } catch {
      return null;
    }
  }

  if (typeof Image !== "undefined" && typeof URL !== "undefined" && URL.createObjectURL) {
    const blob = new Blob([bytes], { type: mime });
    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement | null>((resolve) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => resolve(null);
        el.src = objUrl;
      });
      if (!img) return null;
      const dims = sourceFormat === "svg" ? readSvgDimensions(bytes) : null;
      const w = img.naturalWidth || dims?.width || DEFAULT_IMAGE_WIDTH_PX;
      const h = img.naturalHeight || dims?.height || DEFAULT_IMAGE_HEIGHT_PX;
      return await drawAndEncode(img, w, h);
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  }

  return null;
}

async function defaultFetchMediaResolver(
  src: string,
  ctx: WordMediaResolveContext,
): Promise<WordResolvedMedia | null> {
  if (/^data:/i.test(src)) {
    const commaIdx = src.indexOf(",");
    if (commaIdx === -1) return null;
    const meta = src.slice(5, commaIdx);
    const dataPart = src.slice(commaIdx + 1);
    const contentType = meta.split(";")[0]?.trim().toLowerCase() || "";
    const isBase64 = /;base64$/i.test(meta);
    // 解码前先校验上界防超大 data: URI 撑爆内存
    if (isBase64) {
      const estimatedBytes = Math.floor((dataPart.length * 3) / 4);
      if (estimatedBytes > ctx.maxBytes + 4) {
        return { bytes: new Uint8Array(0), contentType, tooLarge: true };
      }
    } else if (dataPart.length > ctx.maxBytes * 3 + 64) {
      return { bytes: new Uint8Array(0), contentType, tooLarge: true };
    }
    const bytes = isBase64
      ? decodeBase64(dataPart)
      : new TextEncoder().encode(decodeURIComponent(dataPart));
    if (bytes.byteLength > ctx.maxBytes) {
      return { bytes: new Uint8Array(0), contentType, tooLarge: true };
    }
    return { bytes, contentType };
  }

  if (typeof fetch !== "function") return null;
  const resp = await fetch(src, { signal: ctx.signal, credentials: "same-origin" });
  if (!resp.ok) return null;

  const contentType = resp.headers?.get?.("content-type") ?? undefined;
  const contentLengthHeader = resp.headers?.get?.("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > ctx.maxBytes) {
      await resp.body?.cancel?.().catch(() => undefined);
      return { bytes: new Uint8Array(0), contentType, tooLarge: true };
    }
  }

  // 优先按流分片读取并实时计量，彻底防范无 Content-Length 的 chunked 巨型响应 OOM
  if (resp.body && typeof resp.body.getReader === "function") {
    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > ctx.maxBytes) {
          await reader.cancel().catch(() => undefined);
          return { bytes: new Uint8Array(0), contentType, tooLarge: true };
        }
        chunks.push(value);
      }
    } catch (err) {
      await reader.cancel().catch(() => undefined);
      throw err;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes: merged, contentType };
  }

  const ab = await resp.arrayBuffer();
  if (ab.byteLength > ctx.maxBytes) {
    return { bytes: new Uint8Array(0), contentType, tooLarge: true };
  }
  return {
    bytes: new Uint8Array(ab),
    contentType,
  };
}

function fitImageDimensionsToA4(
  natural: ImageDimensions | null,
  attrWidth: number | null,
  attrHeight: number | null,
): ImageDimensions {
  const baseW = attrWidth ?? natural?.width ?? DEFAULT_IMAGE_WIDTH_PX;
  const baseH =
    attrHeight ??
    (attrWidth && natural
      ? Math.round((attrWidth * natural.height) / Math.max(1, natural.width))
      : (natural?.height ?? DEFAULT_IMAGE_HEIGHT_PX));

  if (baseW <= A4_MAX_IMAGE_WIDTH_PX) {
    return { width: Math.max(1, Math.round(baseW)), height: Math.max(1, Math.round(baseH)) };
  }
  const ratio = A4_MAX_IMAGE_WIDTH_PX / baseW;
  return {
    width: A4_MAX_IMAGE_WIDTH_PX,
    height: Math.max(1, Math.round(baseH * ratio)),
  };
}

interface PreparedMediaAsset {
  kind: "regular" | "svg";
  type: "png" | "jpg" | "gif" | "bmp" | "svg";
  data: Uint8Array;
  fallbackPng?: Uint8Array;
  dimensions: ImageDimensions | null;
}

function stashEditorBlobImagesInHast(
  children: HastContent[],
  nonce: string,
  blobMap: Map<string, string>,
): void {
  for (const node of children) {
    if (node.type !== "element") continue;
    if (node.tagName.toLowerCase() === "img" && typeof node.properties?.src === "string") {
      const safeEditorUrl = normalizeSafeMediaUrl(node.properties.src, "image", {
        surface: "editor",
      });
      if (safeEditorUrl && /^blob:/i.test(safeEditorUrl)) {
        const placeholder = `https://yaniv-export-blob.invalid/${nonce}/img-${blobMap.size + 1}`;
        blobMap.set(placeholder, safeEditorUrl);
        node.properties.src = placeholder;
      }
    }
    if (node.children?.length) {
      stashEditorBlobImagesInHast(node.children, nonce, blobMap);
    }
  }
}

function restoreEditorBlobImagesInHast(
  children: HastContent[],
  blobMap: Map<string, string>,
): void {
  for (const node of children) {
    if (node.type !== "element") continue;
    if (node.tagName.toLowerCase() === "img" && typeof node.properties?.src === "string") {
      const originalBlob = blobMap.get(node.properties.src);
      if (originalBlob) {
        node.properties.src = originalBlob;
      }
    }
    if (node.children?.length) {
      restoreEditorBlobImagesInHast(node.children, blobMap);
    }
  }
}

/**
 * 将同构清洗后的 HAST 转换为统一 `JSONContent`，供旧版 `exportToWord(html)` 复用唯一 OOXML 核心。
 * 在保持完整 `sanitizeHtmlToHast` 清洗的同时无损保留合法编辑态会话 `blob:` 图片，交由媒体解析器处理或降级告警。
 */
export function htmlToDocJson(html: string): JSONContent {
  const blobMap = new Map<string, string>();
  let sanitizeInput = html;
  if (/blob:/i.test(html)) {
    const parsed = parseHtmlFragmentToHast(html);
    if (!parsed.error && parsed.tree.children.length > 0) {
      const nonce =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      stashEditorBlobImagesInHast(parsed.tree.children, nonce, blobMap);
      if (blobMap.size > 0) {
        sanitizeInput = serializeHastToHtml(parsed.tree);
      }
    }
  }
  const root: HastRoot = sanitizeHtmlToHast(sanitizeInput);
  if (blobMap.size > 0) {
    restoreEditorBlobImagesInHast(root.children, blobMap);
  }
  const blocks = convertHastBlocks(root.children);
  return {
    type: "doc",
    content: blocks.length > 0 ? blocks : [{ type: "paragraph" }],
  };
}

function parseStyleMap(rawStyle: unknown): Record<string, string> {
  const map: Record<string, string> = {};
  if (typeof rawStyle !== "string") return map;
  for (const decl of rawStyle.split(";")) {
    const colon = decl.indexOf(":");
    if (colon <= 0) continue;
    const key = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (key && val) map[key] = val;
  }
  return map;
}

function getHastClasses(el: HastElement): string[] {
  const cls: unknown = el.properties?.className;
  if (Array.isArray(cls)) return cls.map(String);
  if (typeof cls === "string") return cls.split(/\s+/).filter(Boolean);
  return [];
}

function extractPlainTextFromHast(nodes: HastContent[]): string {
  let out = "";
  for (const n of nodes) {
    if (n.type === "text") out += n.value;
    else if (n.type === "element") out += extractPlainTextFromHast(n.children);
  }
  return out;
}

type JsonMark = NonNullable<JSONContent["marks"]>[number];

function convertHastInlines(nodes: HastContent[], marks: JsonMark[]): JSONContent[] {
  const out: JSONContent[] = [];
  for (const node of nodes) {
    if (node.type === "text") {
      if (node.value) {
        out.push(
          marks.length > 0
            ? { type: "text", text: node.value, marks: [...marks] }
            : { type: "text", text: node.value },
        );
      }
      continue;
    }
    if (node.type !== "element") continue;

    const tag = node.tagName.toLowerCase();
    const props = node.properties ?? {};
    const style = parseStyleMap(props.style);

    if (tag === "br") {
      out.push({ type: "hardBreak" });
      continue;
    }
    if (tag === "img") {
      out.push({
        type: "image",
        attrs: {
          src: typeof props.src === "string" ? props.src : "",
          alt: typeof props.alt === "string" ? props.alt : null,
          title: typeof props.title === "string" ? props.title : null,
          width: props.width ?? style.width ?? null,
          height: props.height ?? style.height ?? null,
        },
      });
      continue;
    }
    if (tag === "span" && props.dataType === "math") {
      out.push({
        type: "math",
        attrs: {
          latex: String(props.dataLatex ?? extractPlainTextFromHast(node.children)),
          block: props.dataBlock === "true",
        },
      });
      continue;
    }
    if (tag === "span" && props.dataType === "mention") {
      out.push({
        type: "mention",
        attrs: {
          id: String(props.dataId ?? ""),
          label: extractPlainTextFromHast(node.children).replace(/^@/, ""),
          href: typeof props.dataHref === "string" ? props.dataHref : null,
        },
      });
      continue;
    }

    const nextMarks = [...marks];
    if (tag === "strong" || tag === "b") nextMarks.push({ type: "bold" });
    else if (tag === "em" || tag === "i") nextMarks.push({ type: "italic" });
    else if (tag === "u") nextMarks.push({ type: "underline" });
    else if (tag === "s" || tag === "del" || tag === "strike") nextMarks.push({ type: "strike" });
    else if (tag === "code") nextMarks.push({ type: "code" });
    else if (tag === "sub") nextMarks.push({ type: "subscript" });
    else if (tag === "sup") nextMarks.push({ type: "superscript" });
    else if (tag === "mark") {
      nextMarks.push({
        type: "highlight",
        attrs: { color: style["background-color"] ?? String(props.dataColor ?? "#FEF08A") },
      });
    } else if (tag === "a" && typeof props.href === "string" && props.href) {
      nextMarks.push({ type: "link", attrs: { href: props.href } });
    }

    if (style.color || style["font-family"] || style["font-size"]) {
      nextMarks.push({
        type: "textStyle",
        attrs: {
          color: style.color ?? null,
          fontFamily: style["font-family"] ?? null,
          fontSize: style["font-size"] ?? null,
        },
      });
    }
    if (tag === "span" && style["background-color"]) {
      nextMarks.push({ type: "highlight", attrs: { color: style["background-color"] } });
    }

    out.push(...convertHastInlines(node.children, nextMarks));
  }
  return out;
}

function convertHastListItems(listEl: HastElement, isTaskList: boolean): JSONContent[] {
  const items: JSONContent[] = [];
  for (const child of listEl.children) {
    if (child.type !== "element" || child.tagName.toLowerCase() !== "li") continue;
    const itemBlocks: JSONContent[] = [];
    const inlineBuf: HastContent[] = [];
    const flushInlines = () => {
      if (inlineBuf.length === 0) return;
      const inlines = convertHastInlines(inlineBuf, []);
      inlineBuf.length = 0;
      const hasVisible = inlines.some((n) => n.type !== "text" || Boolean(n.text?.trim()));
      if (hasVisible) itemBlocks.push({ type: "paragraph", content: inlines });
    };

    for (const sub of child.children) {
      if (
        sub.type === "element" &&
        [
          "p",
          "ul",
          "ol",
          "blockquote",
          "pre",
          "table",
          "div",
          "h1",
          "h2",
          "h3",
          "h4",
          "h5",
          "h6",
        ].includes(sub.tagName.toLowerCase())
      ) {
        flushInlines();
        itemBlocks.push(...convertHastBlocks([sub]));
      } else {
        inlineBuf.push(sub);
      }
    }
    flushInlines();

    items.push({
      type: isTaskList ? "taskItem" : "listItem",
      attrs: isTaskList ? { checked: child.properties?.dataChecked === "true" } : undefined,
      content: itemBlocks.length > 0 ? itemBlocks : [{ type: "paragraph" }],
    });
  }
  return items;
}

function convertHastTable(tableEl: HastElement): JSONContent {
  const rows: JSONContent[] = [];
  const collectTr = (nodes: HastContent[]) => {
    for (const n of nodes) {
      if (n.type !== "element") continue;
      const tag = n.tagName.toLowerCase();
      if (tag === "tr") {
        const cells: JSONContent[] = [];
        for (const c of n.children) {
          if (c.type !== "element") continue;
          const cTag = c.tagName.toLowerCase();
          if (cTag !== "td" && cTag !== "th") continue;
          const style = parseStyleMap(c.properties?.style);
          const colspan = Math.max(1, Number.parseInt(String(c.properties?.colSpan ?? 1), 10) || 1);
          const rowspan = Math.max(1, Number.parseInt(String(c.properties?.rowSpan ?? 1), 10) || 1);
          const rawColwidth = c.properties?.colwidth ?? c.properties?.dataColwidth;
          const colwidth =
            typeof rawColwidth === "string"
              ? rawColwidth
                  .split(",")
                  .map((s) => Number.parseFloat(s.trim()))
                  .filter((v) => Number.isFinite(v) && v > 0)
              : null;
          const cellBlocks = convertHastBlocks(c.children);
          const bgColor =
            style["background-color"] ??
            (typeof c.properties?.dataBackgroundColor === "string"
              ? c.properties.dataBackgroundColor
              : null);
          const textAlign =
            style["text-align"] ??
            (typeof c.properties?.dataTextAlign === "string"
              ? c.properties.dataTextAlign
              : typeof c.properties?.align === "string"
                ? c.properties.align
                : null);
          const verticalAlign =
            style["vertical-align"] ??
            (typeof c.properties?.dataVerticalAlign === "string"
              ? c.properties.dataVerticalAlign
              : typeof c.properties?.valign === "string"
                ? c.properties.valign
                : null);
          cells.push({
            type: cTag === "th" ? "tableHeader" : "tableCell",
            attrs: {
              colspan,
              rowspan,
              colwidth: colwidth && colwidth.length > 0 ? colwidth : null,
              backgroundColor: bgColor,
              textAlign,
              verticalAlign,
            },
            content: cellBlocks.length > 0 ? cellBlocks : [{ type: "paragraph" }],
          });
        }
        if (cells.length > 0) rows.push({ type: "tableRow", content: cells });
      } else if (tag === "thead" || tag === "tbody" || tag === "tfoot") {
        collectTr(n.children);
      }
    }
  };
  collectTr(tableEl.children);
  return { type: "table", content: rows };
}

function convertHastBlocks(nodes: HastContent[]): JSONContent[] {
  const blocks: JSONContent[] = [];
  const orphanInlines: HastContent[] = [];

  const flushOrphans = () => {
    if (orphanInlines.length === 0) return;
    const inlines = convertHastInlines(orphanInlines, []);
    orphanInlines.length = 0;
    const hasVisible = inlines.some((n) => n.type !== "text" || Boolean(n.text?.trim()));
    if (hasVisible) blocks.push({ type: "paragraph", content: inlines });
  };

  for (const node of nodes) {
    if (node.type === "text") {
      if (node.value.trim()) orphanInlines.push(node);
      continue;
    }
    if (node.type !== "element") continue;

    const tag = node.tagName.toLowerCase();
    const props = node.properties ?? {};
    const style = parseStyleMap(props.style);
    const classes = getHastClasses(node);

    const headingMatch = /^h([1-6])$/.exec(tag);
    if (headingMatch) {
      flushOrphans();
      blocks.push({
        type: "heading",
        attrs: {
          level: Number(headingMatch[1]),
          textAlign: style["text-align"] ?? null,
          lineHeight: style["line-height"] ?? null,
        },
        content: convertHastInlines(node.children, []),
      });
      continue;
    }

    if (tag === "p") {
      flushOrphans();
      blocks.push({
        type: "paragraph",
        attrs: {
          textAlign: style["text-align"] ?? null,
          lineHeight: style["line-height"] ?? null,
        },
        content: convertHastInlines(node.children, []),
      });
      continue;
    }

    if (tag === "blockquote") {
      flushOrphans();
      const inner = convertHastBlocks(node.children);
      blocks.push({
        type: "blockquote",
        content: inner.length > 0 ? inner : [{ type: "paragraph" }],
      });
      continue;
    }

    if (tag === "pre") {
      flushOrphans();
      const codeEl = node.children.find(
        (c): c is HastElement => c.type === "element" && c.tagName.toLowerCase() === "code",
      );
      const text = extractPlainTextFromHast(codeEl ? codeEl.children : node.children);
      blocks.push({
        type: "codeBlock",
        content: text ? [{ type: "text", text }] : [],
      });
      continue;
    }

    if (tag === "ul" || tag === "ol") {
      flushOrphans();
      const isTask =
        tag === "ul" && (props.dataType === "taskList" || classes.includes("task-list"));
      const listType = isTask ? "taskList" : tag === "ol" ? "orderedList" : "bulletList";
      const start = tag === "ol" && typeof props.start === "number" ? props.start : 1;
      blocks.push({
        type: listType,
        attrs: tag === "ol" ? { start } : undefined,
        content: convertHastListItems(node, isTask),
      });
      continue;
    }

    if (tag === "table") {
      flushOrphans();
      blocks.push(convertHastTable(node));
      continue;
    }

    if (tag === "hr") {
      flushOrphans();
      blocks.push({ type: "horizontalRule" });
      continue;
    }

    if (tag === "video") {
      flushOrphans();
      blocks.push({ type: "video", attrs: { src: String(props.src ?? "") } });
      continue;
    }

    if (tag === "div" || tag === "details" || tag === "section" || tag === "article") {
      flushOrphans();
      if (props.dataType === "callout" || classes.includes("callout-block")) {
        blocks.push({
          type: "callout",
          attrs: {
            color: String(props.dataColor ?? "default"),
            icon: String(props.dataIcon ?? "💡"),
          },
          content: convertHastBlocks(node.children),
        });
      } else if (
        tag === "details" ||
        props.dataType === "toggle" ||
        classes.includes("toggle-block")
      ) {
        blocks.push({ type: "toggleBlock", content: convertHastBlocks(node.children) });
      } else if (props.dataType === "column-layout" || classes.includes("column-layout")) {
        blocks.push({ type: "columnLayout", content: convertHastBlocks(node.children) });
      } else if (props.dataType === "column" || classes.includes("column-block")) {
        blocks.push({ type: "column", content: convertHastBlocks(node.children) });
      } else if (props.dataType === "embed" || classes.includes("embed-block")) {
        blocks.push({
          type: "embed",
          attrs: {
            url: String(props.dataUrl ?? ""),
            title: extractPlainTextFromHast(node.children).trim(),
          },
        });
      } else {
        blocks.push(...convertHastBlocks(node.children));
      }
      continue;
    }

    orphanInlines.push(node);
  }

  flushOrphans();
  return blocks;
}

/**
 * 唯一核心：将 Tiptap / ProseMirror `JSONContent` 直出为高保真 OOXML `.docx` `Blob` 与结构/媒体诊断 `warnings`。
 */
export async function exportDocJsonToWord(
  doc: JSONContent,
  options: WordExportOptions = {},
): Promise<WordExportResult> {
  const docxMod = await loadDocxPeer();
  const {
    Document,
    Paragraph,
    TextRun,
    ImageRun,
    HeadingLevel,
    AlignmentType,
    Table,
    TableRow,
    TableCell,
    WidthType,
    Packer,
    ExternalHyperlink,
    BorderStyle,
    ShadingType,
    VerticalAlign,
  } = docxMod;

  const warnings: WordExportWarning[] = [];
  const mediaResolver = options.mediaResolver ?? defaultFetchMediaResolver;
  const transcodeToPng = options.transcodeImageToPng ?? defaultBrowserTranscodeToPng;
  const mediaTimeoutMs = options.mediaTimeoutMs ?? DEFAULT_MEDIA_TIMEOUT_MS;
  const maxSingleImageBytes = options.maxSingleImageBytes ?? DEFAULT_MAX_SINGLE_IMAGE_BYTES;
  const maxTotalImageBytes = options.maxTotalImageBytes ?? DEFAULT_MAX_TOTAL_IMAGE_BYTES;

  let totalMediaBytes = 0;
  const mediaInFlightCache = new Map<string, Promise<PreparedMediaAsset | null>>();

  const HEADING_MAP: Record<number, unknown> = {
    1: HeadingLevel.HEADING_1,
    2: HeadingLevel.HEADING_2,
    3: HeadingLevel.HEADING_3,
    4: HeadingLevel.HEADING_4,
    5: HeadingLevel.HEADING_5,
    6: HeadingLevel.HEADING_6,
  };

  const ALIGN_MAP: Record<string, unknown> = {
    left: AlignmentType.LEFT,
    center: AlignmentType.CENTER,
    right: AlignmentType.RIGHT,
    justify: AlignmentType.JUSTIFIED,
  };

  const shadingClear = (fill: string) => ({
    type: ShadingType?.CLEAR ?? "clear",
    color: "auto",
    fill,
  });

  // 为每个有序列表独立分配 numbering 实例，确保自定义 `start` 与多列表重启 100% 准确
  let orderedListSeq = 0;
  const numberingConfigs: Record<string, unknown>[] = [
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
        {
          level: 3,
          format: "bullet",
          text: "\u2022",
          alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 2880, hanging: 360 } } },
        },
      ],
    },
  ];

  function allocateOrderedNumbering(startAt: number, targetLevel = 0): string {
    orderedListSeq += 1;
    const reference = `ordered-list-${orderedListSeq}`;
    const safeStart = Math.max(1, Math.min(100000, Math.trunc(startAt) || 1));
    const clampedLevel = Math.min(3, Math.max(0, Math.trunc(targetLevel) || 0));
    numberingConfigs.push({
      reference,
      levels: [
        {
          level: 0,
          format: "decimal",
          text: "%1.",
          start: clampedLevel === 0 ? safeStart : 1,
          alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 720, hanging: 360 } } },
        },
        {
          level: 1,
          format: "lowerLetter",
          text: "%2.",
          start: clampedLevel === 1 ? safeStart : 1,
          alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 1440, hanging: 360 } } },
        },
        {
          level: 2,
          format: "lowerRoman",
          text: "%3.",
          start: clampedLevel === 2 ? safeStart : 1,
          alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 2160, hanging: 360 } } },
        },
        {
          level: 3,
          format: "decimal",
          text: "%4.",
          start: clampedLevel === 3 ? safeStart : 1,
          alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 2880, hanging: 360 } } },
        },
      ],
    });
    return reference;
  }

  async function resolveMediaAsset(rawSrc: string): Promise<PreparedMediaAsset | null> {
    const safeSrc = normalizeSafeMediaUrl(rawSrc, "image", { surface: "editor" });
    if (!safeSrc) {
      warnings.push({ code: "IMAGE_UNSAFE_URL", message: `Skipped unsafe image URL: ${rawSrc}` });
      return null;
    }

    const cached = mediaInFlightCache.get(safeSrc);
    if (cached) return cached;

    const promise = (async (): Promise<PreparedMediaAsset | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), mediaTimeoutMs);
      let resolved: WordResolvedMedia | null = null;
      try {
        resolved = await mediaResolver(safeSrc, {
          signal: controller.signal,
          maxBytes: maxSingleImageBytes,
        });
      } catch (err) {
        warnings.push({
          code: "IMAGE_FETCH_FAILED",
          message: `Failed to fetch image ${safeSrc}: ${err instanceof Error ? err.message : String(err)}`,
        });
        return null;
      } finally {
        clearTimeout(timer);
      }

      if (resolved?.tooLarge) {
        warnings.push({
          code: "IMAGE_TOO_LARGE",
          message: `Image ${safeSrc} exceeds single image limit (${maxSingleImageBytes}B)`,
        });
        return null;
      }
      if (!resolved || !resolved.bytes || resolved.bytes.byteLength === 0) {
        warnings.push({ code: "IMAGE_FETCH_FAILED", message: `Empty image payload: ${safeSrc}` });
        return null;
      }
      if (resolved.bytes.byteLength > maxSingleImageBytes) {
        warnings.push({
          code: "IMAGE_TOO_LARGE",
          message: `Image ${safeSrc} (${resolved.bytes.byteLength}B) exceeds single image limit`,
        });
        return null;
      }
      if (totalMediaBytes + resolved.bytes.byteLength > maxTotalImageBytes) {
        warnings.push({
          code: "IMAGE_TOTAL_LIMIT_EXCEEDED",
          message: `Total image budget exceeded at ${safeSrc}`,
        });
        return null;
      }

      const format: DetectedImageFormat | null = detectImageFormatFromBytes(resolved.bytes);
      if (!format) {
        warnings.push({
          code: "IMAGE_INVALID_MAGIC",
          message: `Unrecognized image magic bytes for ${safeSrc}`,
        });
        return null;
      }

      if (format === "png" || format === "jpg" || format === "gif" || format === "bmp") {
        totalMediaBytes += resolved.bytes.byteLength;
        return {
          kind: "regular",
          type: format,
          data: resolved.bytes,
          dimensions: readImageDimensionsFromBytes(resolved.bytes),
        };
      }

      if (format === "webp" || format === "avif") {
        // 转码前先校验真实位图头像素，阻断 WebP/AVIF 像素炸弹撑爆 createImageBitmap
        const preDims = readImageDimensionsFromBytes(resolved.bytes);
        if (
          preDims &&
          preDims.width * preDims.height > DEFAULT_DOCX_ZIP_LIMITS.maxSingleImagePixels
        ) {
          warnings.push({
            code: "IMAGE_TOO_LARGE",
            message: `${format.toUpperCase()} image ${safeSrc} (${preDims.width}x${preDims.height}) exceeds pixel limit`,
          });
          return null;
        }
        const transcoded = await transcodeToPng(resolved.bytes, format).catch(() => null);
        if (!transcoded || detectImageFormatFromBytes(transcoded.pngBytes) !== "png") {
          warnings.push({
            code: "IMAGE_TRANSCODE_UNAVAILABLE",
            message: `Cannot transcode ${format.toUpperCase()} image to PNG: ${safeSrc}`,
          });
          return null;
        }
        // 转码产物必须重新校验单图与整包字节预算，防止小 WebP 膨胀为超大 PNG 绕过限额
        if (transcoded.pngBytes.byteLength > maxSingleImageBytes) {
          warnings.push({
            code: "IMAGE_TOO_LARGE",
            message: `Transcoded PNG for ${safeSrc} (${transcoded.pngBytes.byteLength}B) exceeds single image limit`,
          });
          return null;
        }
        if (totalMediaBytes + transcoded.pngBytes.byteLength > maxTotalImageBytes) {
          warnings.push({
            code: "IMAGE_TOTAL_LIMIT_EXCEEDED",
            message: `Total image budget exceeded after transcoding ${safeSrc}`,
          });
          return null;
        }
        totalMediaBytes += transcoded.pngBytes.byteLength;
        const dims =
          transcoded.width && transcoded.height
            ? { width: transcoded.width, height: transcoded.height }
            : readImageDimensionsFromBytes(transcoded.pngBytes);
        return { kind: "regular", type: "png", data: transcoded.pngBytes, dimensions: dims };
      }

      // SVG：严格清洗 + 必填 PNG fallback（docx@9.7.1 SvgMediaOptions）
      const cleanSvg = sanitizeSvgBytes(resolved.bytes);
      if (!cleanSvg) {
        warnings.push({
          code: "IMAGE_INVALID_MAGIC",
          message: `SVG failed sanitization: ${safeSrc}`,
        });
        return null;
      }
      const rasterized = await transcodeToPng(cleanSvg, "svg").catch(() => null);
      if (!rasterized || detectImageFormatFromBytes(rasterized.pngBytes) !== "png") {
        warnings.push({
          code: "IMAGE_TRANSCODE_UNAVAILABLE",
          message: `SVG PNG fallback unavailable for ${safeSrc}`,
        });
        return null;
      }
      const combinedSvgBytes = cleanSvg.byteLength + rasterized.pngBytes.byteLength;
      if (
        rasterized.pngBytes.byteLength > maxSingleImageBytes ||
        combinedSvgBytes > maxSingleImageBytes
      ) {
        warnings.push({
          code: "IMAGE_TOO_LARGE",
          message: `Rasterized SVG fallback for ${safeSrc} (${combinedSvgBytes}B) exceeds single image limit`,
        });
        return null;
      }
      if (totalMediaBytes + combinedSvgBytes > maxTotalImageBytes) {
        warnings.push({
          code: "IMAGE_TOTAL_LIMIT_EXCEEDED",
          message: `Total image budget exceeded after rasterizing SVG ${safeSrc}`,
        });
        return null;
      }
      totalMediaBytes += combinedSvgBytes;
      const svgDims =
        rasterized.width && rasterized.height
          ? { width: rasterized.width, height: rasterized.height }
          : (readSvgDimensions(cleanSvg) ?? readImageDimensionsFromBytes(rasterized.pngBytes));
      return {
        kind: "svg",
        type: "svg",
        data: cleanSvg,
        fallbackPng: rasterized.pngBytes,
        dimensions: svgDims,
      };
    })();

    mediaInFlightCache.set(safeSrc, promise);
    return promise;
  }

  interface ParagraphDecoration {
    indent?: Record<string, unknown>;
    border?: Record<string, unknown>;
    shading?: Record<string, unknown>;
    boldDefault?: boolean;
    defaultAlignment?: unknown;
  }

  function pickParagraphProps(
    dec?: ParagraphDecoration,
    includeIndent = true,
  ): Record<string, unknown> {
    if (!dec) return {};
    const out: Record<string, unknown> = {};
    if (includeIndent && dec.indent) out.indent = dec.indent;
    if (dec.border) out.border = dec.border;
    if (dec.shading) out.shading = dec.shading;
    return out;
  }

  const BLOCKQUOTE_DECORATION: ParagraphDecoration = {
    indent: { left: 720 },
    border: { left: { style: BorderStyle.SINGLE, size: 6, color: "999999" } },
  };

  interface ExtractedMarks {
    bold: boolean;
    italic: boolean;
    underline: boolean;
    strike: boolean;
    code: boolean;
    superscript: boolean;
    subscript: boolean;
    color?: string;
    fontFamily?: string;
    fontSizeHalfPt?: number;
    highlightFill?: string;
    linkHref?: string;
  }

  function extractMarks(rawMarks: JSONContent["marks"], boldDefault = false): ExtractedMarks {
    const out: ExtractedMarks = {
      bold: boldDefault,
      italic: false,
      underline: false,
      strike: false,
      code: false,
      superscript: false,
      subscript: false,
    };
    if (!rawMarks) return out;
    for (const raw of rawMarks) {
      const type = typeof raw === "string" ? raw : raw.type;
      const attrs =
        typeof raw === "string" ? undefined : (raw.attrs as Record<string, unknown> | undefined);
      switch (type) {
        case "aiHighlight":
          break;
        case "bold":
          out.bold = true;
          break;
        case "italic":
          out.italic = true;
          break;
        case "underline":
          out.underline = true;
          break;
        case "strike":
          out.strike = true;
          break;
        case "code":
          out.code = true;
          break;
        case "superscript":
          out.superscript = true;
          break;
        case "subscript":
          out.subscript = true;
          break;
        case "highlight": {
          const fill = normalizeColorToHex6(attrs?.color) ?? "FEF08A";
          out.highlightFill = fill;
          break;
        }
        case "textStyle": {
          const c = normalizeColorToHex6(attrs?.color);
          if (c) out.color = c;
          const fam = normalizeFontFamily(attrs?.fontFamily);
          if (fam) out.fontFamily = fam;
          const px = parseStrictPxValue(attrs?.fontSize);
          if (px !== null) out.fontSizeHalfPt = pxToHalfPoint(px);
          break;
        }
        case "link": {
          const rawHref = typeof attrs?.href === "string" ? attrs.href : "";
          const safeHref = normalizeSafeUrl(rawHref);
          if (safeHref) out.linkHref = safeHref;
          else if (rawHref) {
            warnings.push({
              code: "UNSAFE_LINK_STRIPPED",
              message: `Stripped unsafe link: ${rawHref}`,
            });
          }
          break;
        }
      }
    }
    return out;
  }

  function buildTextRunOptions(
    text: string,
    m: ExtractedMarks,
    isLink = false,
  ): Record<string, unknown> {
    const opts: Record<string, unknown> = { text };
    if (m.bold) opts.bold = true;
    if (m.italic) opts.italics = true;
    if (m.underline || isLink) opts.underline = {};
    if (m.strike) opts.strike = true;
    if (m.superscript) opts.superScript = true;
    if (m.subscript) opts.subScript = true;
    if (m.color) opts.color = m.color;
    else if (isLink) opts.style = "Hyperlink";
    if (m.fontSizeHalfPt) opts.size = m.fontSizeHalfPt;

    if (m.code) {
      opts.font = { name: "Courier New" };
      opts.shading = shadingClear(m.highlightFill ?? "F1F5F9");
    } else {
      if (m.fontFamily) opts.font = { name: m.fontFamily };
      if (m.highlightFill) opts.shading = shadingClear(m.highlightFill);
    }
    return opts;
  }

  async function buildInlineRuns(
    nodes: JSONContent[] | undefined,
    boldDefault = false,
  ): Promise<unknown[]> {
    if (!nodes || nodes.length === 0) return [];
    const runs: unknown[] = [];

    for (const node of nodes) {
      const type = node.type ?? "text";

      if (type === "text") {
        const text = node.text ?? "";
        if (!text) continue;
        const m = extractMarks(node.marks, boldDefault);
        if (m.linkHref) {
          runs.push(
            new ExternalHyperlink({
              link: m.linkHref,
              children: [new TextRun(buildTextRunOptions(text, m, true))],
            }),
          );
        } else {
          runs.push(new TextRun(buildTextRunOptions(text, m, false)));
        }
        continue;
      }

      if (type === "hardBreak") {
        runs.push(new TextRun({ break: 1 }));
        continue;
      }

      if (type === "math") {
        const latex = String(node.attrs?.latex ?? "").trim();
        const isBlock = Boolean(node.attrs?.block);
        if (latex) {
          runs.push(
            new TextRun({
              text: isBlock ? `$$${latex}$$` : `$${latex}$`,
              font: { name: "Cambria Math" },
              italics: true,
              shading: shadingClear("F8FAFC"),
            }),
          );
        }
        continue;
      }

      if (type === "mention") {
        const label = String(node.attrs?.label ?? node.attrs?.id ?? "");
        const safeHref =
          typeof node.attrs?.href === "string" ? normalizeSafeUrl(node.attrs.href) : null;
        const mentionRun = new TextRun({
          text: `@${label}`,
          color: "2563EB",
          bold: true,
        });
        runs.push(
          safeHref ? new ExternalHyperlink({ link: safeHref, children: [mentionRun] }) : mentionRun,
        );
        continue;
      }

      if (type === "image") {
        const rawSrc = String(node.attrs?.src ?? "");
        const alt = String(node.attrs?.alt ?? "").trim();
        const attrW = parseStrictPxValue(node.attrs?.width);
        const attrH = parseStrictPxValue(node.attrs?.height);

        const asset = rawSrc ? await resolveMediaAsset(rawSrc) : null;
        if (asset && typeof ImageRun === "function") {
          const transformation = fitImageDimensionsToA4(asset.dimensions, attrW, attrH);
          const altText = alt ? { name: alt, description: alt, title: alt } : undefined;
          if (asset.kind === "svg" && asset.fallbackPng) {
            runs.push(
              new ImageRun({
                type: "svg",
                data: Uint8Array.from(asset.data),
                fallback: { type: "png", data: Uint8Array.from(asset.fallbackPng) },
                transformation,
                altText,
              }),
            );
          } else if (asset.kind === "regular") {
            runs.push(
              new ImageRun({
                type: asset.type,
                data: Uint8Array.from(asset.data),
                transformation,
                altText,
              }),
            );
          }
        } else {
          const placeholder = alt ? `[Image: ${alt}]` : rawSrc ? `[Image: ${rawSrc}]` : "[Image]";
          runs.push(new TextRun({ text: placeholder, italics: true, color: "6B7280" }));
        }
        continue;
      }

      if (node.content?.length) {
        runs.push(...(await buildInlineRuns(node.content, boldDefault)));
      }
    }

    return runs;
  }

  function buildParagraphSpacing(node: JSONContent): Record<string, unknown> | undefined {
    const mult = parseLineHeightMultiplier(node.attrs?.lineHeight);
    return mult ? { line: Math.round(mult * 240) } : undefined;
  }

  function resolveAlignment(node: JSONContent, decoration?: ParagraphDecoration): unknown {
    const align = typeof node.attrs?.textAlign === "string" ? node.attrs.textAlign : "";
    return ALIGN_MAP[align] ?? decoration?.defaultAlignment;
  }

  function mergeDecoration(
    base: ParagraphDecoration | undefined,
    extra: ParagraphDecoration,
  ): ParagraphDecoration {
    return {
      indent: extra.indent ?? base?.indent,
      border: extra.border ?? base?.border,
      shading: extra.shading ?? base?.shading,
      boldDefault: extra.boldDefault ?? base?.boldDefault,
      defaultAlignment: extra.defaultAlignment ?? base?.defaultAlignment,
    };
  }

  async function buildListParagraphs(
    listNode: JSONContent,
    kind: "bullet" | "ordered" | "task",
    level: number,
    orderedRef?: string,
    decoration?: ParagraphDecoration,
  ): Promise<unknown[]> {
    const out: unknown[] = [];
    const effectiveLevel = Math.min(3, level);
    const activeOrderedRef =
      kind === "ordered"
        ? (orderedRef ??
          allocateOrderedNumbering(Number(listNode.attrs?.start) || 1, effectiveLevel))
        : undefined;

    for (const item of listNode.content ?? []) {
      const checked = kind === "task" ? Boolean(item.attrs?.checked) : null;
      let usedFirstParagraph = false;

      for (const child of item.content ?? []) {
        if (child.type === "bulletList") {
          out.push(
            ...(await buildListParagraphs(child, "bullet", level + 1, undefined, decoration)),
          );
          continue;
        }
        if (child.type === "orderedList") {
          const childStart = Number(child.attrs?.start) || 1;
          const nextEffectiveLevel = Math.min(3, level + 1);
          const childRef =
            kind === "ordered" && childStart === 1
              ? activeOrderedRef
              : allocateOrderedNumbering(childStart, nextEffectiveLevel);
          out.push(
            ...(await buildListParagraphs(child, "ordered", level + 1, childRef, decoration)),
          );
          continue;
        }
        if (child.type === "taskList") {
          out.push(...(await buildListParagraphs(child, "task", level + 1, undefined, decoration)));
          continue;
        }

        if (child.type === "paragraph" || child.type === "heading") {
          const runs = await buildInlineRuns(child.content, decoration?.boldDefault);
          if (!usedFirstParagraph) {
            usedFirstParagraph = true;
            if (kind === "task") {
              const prefix = checked ? "☑ " : "☐ ";
              out.push(
                new Paragraph({
                  ...pickParagraphProps(decoration, false),
                  indent: { left: 720 * (effectiveLevel + 1), hanging: 360 },
                  alignment: resolveAlignment(child, decoration),
                  children: [new TextRun({ text: prefix }), ...runs],
                }),
              );
            } else {
              // 带 numbering 的列表段落不再叠加外层 blockquote.indent，避免覆盖多级列表悬挂缩进
              out.push(
                new Paragraph({
                  ...pickParagraphProps(decoration, false),
                  alignment: resolveAlignment(child, decoration),
                  numbering:
                    kind === "ordered"
                      ? { reference: activeOrderedRef, level: effectiveLevel }
                      : { reference: "bullet-list", level: effectiveLevel },
                  children: runs,
                }),
              );
            }
          } else {
            out.push(
              new Paragraph({
                ...pickParagraphProps(decoration, false),
                indent: { left: 720 * (effectiveLevel + 1) },
                alignment: resolveAlignment(child, decoration),
                children: runs,
              }),
            );
          }
          continue;
        }

        out.push(...(await buildBlockElements([child], decoration)));
      }

      if (!usedFirstParagraph && kind === "task") {
        out.push(
          new Paragraph({
            ...pickParagraphProps(decoration, false),
            indent: { left: 720 * (effectiveLevel + 1), hanging: 360 },
            children: [new TextRun({ text: checked ? "☑ " : "☐ " })],
          }),
        );
      }
    }

    return out;
  }

  async function buildTableElement(tableNode: JSONContent): Promise<unknown> {
    const rawRows = (tableNode.content ?? []).filter((r) => r.type === "tableRow");
    if (rawRows.length === 0) return new Paragraph({});

    // 计算逻辑总列数与列宽数组（px -> twip，超版心时等比缩放至 A4_CONTENT_WIDTH_TWIP）
    const occupied: boolean[][] = [];
    const colWidthsPx: Array<number | null> = [];
    let totalCols = 0;

    rawRows.forEach((row, rIdx) => {
      occupied[rIdx] ??= [];
      let col = 0;
      for (const cell of row.content ?? []) {
        while (occupied[rIdx][col]) col += 1;
        const colspan = Math.min(
          MAX_TABLE_SPAN,
          Math.max(1, Math.trunc(Number(cell.attrs?.colspan) || 1)),
        );
        const rowspan = Math.min(
          MAX_TABLE_SPAN,
          Math.max(1, Math.trunc(Number(cell.attrs?.rowspan) || 1)),
        );
        const cwArr = Array.isArray(cell.attrs?.colwidth) ? cell.attrs.colwidth : null;
        for (let dc = 0; dc < colspan; dc += 1) {
          const px = cwArr ? parseStrictPxValue(cwArr[dc]) : null;
          if (px !== null && !colWidthsPx[col + dc]) {
            colWidthsPx[col + dc] = px;
          }
        }
        for (let dr = 0; dr < rowspan; dr += 1) {
          occupied[rIdx + dr] ??= [];
          for (let dc = 0; dc < colspan; dc += 1) {
            occupied[rIdx + dr][col + dc] = true;
          }
        }
        col += colspan;
        totalCols = Math.max(totalCols, col);
      }
    });

    const columnWidthsTwip: number[] = [];
    if (totalCols > 0) {
      const hasAnyExplicitWidth = colWidthsPx.some((w) => w !== null);
      if (hasAnyExplicitWidth) {
        const defaultColPx = Math.max(60, Math.round(A4_MAX_IMAGE_WIDTH_PX / totalCols));
        const rawTwips = Array.from({ length: totalCols }, (_, i) =>
          pxToTwip(colWidthsPx[i] ?? defaultColPx),
        );
        const sum = rawTwips.reduce((a, b) => a + b, 0);
        const scale = sum > A4_CONTENT_WIDTH_TWIP ? A4_CONTENT_WIDTH_TWIP / sum : 1;
        for (const t of rawTwips) columnWidthsTwip.push(Math.max(360, Math.round(t * scale)));
      } else {
        const evenTwip = Math.max(360, Math.floor(A4_CONTENT_WIDTH_TWIP / totalCols));
        for (let i = 0; i < totalCols; i += 1) columnWidthsTwip.push(evenTwip);
      }
    }

    const docxRows: unknown[] = [];
    const rowOccupied: boolean[][] = [];

    for (let rIdx = 0; rIdx < rawRows.length; rIdx += 1) {
      const row = rawRows[rIdx];
      rowOccupied[rIdx] ??= [];
      let col = 0;
      const docxCells: unknown[] = [];
      let isHeaderRow = (row.content?.length ?? 0) > 0;

      for (const cell of row.content ?? []) {
        while (rowOccupied[rIdx][col]) col += 1;
        const isHeaderCell = cell.type === "tableHeader";
        if (!isHeaderCell) isHeaderRow = false;

        const colspan = Math.min(
          MAX_TABLE_SPAN,
          Math.max(1, Math.trunc(Number(cell.attrs?.colspan) || 1)),
        );
        const rowspan = Math.min(
          MAX_TABLE_SPAN,
          Math.max(1, Math.trunc(Number(cell.attrs?.rowspan) || 1)),
        );
        for (let dr = 0; dr < rowspan; dr += 1) {
          rowOccupied[rIdx + dr] ??= [];
          for (let dc = 0; dc < colspan; dc += 1) {
            rowOccupied[rIdx + dr][col + dc] = true;
          }
        }

        const cellWidthTwip = columnWidthsTwip.slice(col, col + colspan).reduce((a, b) => a + b, 0);
        const bgHex =
          normalizeColorToHex6(cell.attrs?.backgroundColor) ?? (isHeaderCell ? "F1F5F9" : null);
        const cellAlign =
          typeof cell.attrs?.textAlign === "string" ? ALIGN_MAP[cell.attrs.textAlign] : undefined;
        const cellDecoration: ParagraphDecoration | undefined =
          isHeaderCell || cellAlign
            ? {
                boldDefault: isHeaderCell || undefined,
                defaultAlignment: cellAlign,
              }
            : undefined;
        const cellBlocks = await buildBlockElements(cell.content ?? [], cellDecoration);
        const safeCellChildren = cellBlocks.length > 0 ? cellBlocks : [new Paragraph({})];

        const cellOptions: Record<string, unknown> = {
          children: safeCellChildren,
          width:
            cellWidthTwip > 0
              ? { size: cellWidthTwip, type: WidthType.DXA }
              : { size: 100, type: WidthType.AUTO },
        };
        if (colspan > 1) cellOptions.columnSpan = colspan;
        if (rowspan > 1) cellOptions.rowSpan = rowspan;
        if (bgHex) cellOptions.shading = shadingClear(bgHex);
        const rawVAlign =
          typeof cell.attrs?.verticalAlign === "string"
            ? cell.attrs.verticalAlign.trim().toLowerCase()
            : "";
        if (rawVAlign === "top") {
          cellOptions.verticalAlign = VerticalAlign?.TOP ?? "top";
        } else if (rawVAlign === "middle") {
          cellOptions.verticalAlign = VerticalAlign?.CENTER ?? "center";
        } else if (rawVAlign === "bottom") {
          cellOptions.verticalAlign = VerticalAlign?.BOTTOM ?? "bottom";
        }

        docxCells.push(new TableCell(cellOptions));
        col += colspan;
      }

      // 全行均被上一行 rowSpan 占满的逻辑空行必须保留，否则 docx 会把 vMerge="continue" 错插到后续行
      const hasRowSpanContinuation = rowOccupied[rIdx].some(Boolean);
      if (docxCells.length > 0 || hasRowSpanContinuation) {
        docxRows.push(new TableRow({ children: docxCells, tableHeader: isHeaderRow || undefined }));
      }
    }

    if (docxRows.length === 0 || totalCols === 0) {
      return new Paragraph({});
    }

    return new Table({
      rows: docxRows,
      width: { size: A4_CONTENT_WIDTH_TWIP, type: WidthType.DXA },
      columnWidths: columnWidthsTwip.length > 0 ? columnWidthsTwip : undefined,
    });
  }

  async function buildBlockElements(
    nodes: JSONContent[] | undefined,
    decoration?: ParagraphDecoration,
  ): Promise<unknown[]> {
    if (!nodes || nodes.length === 0) return [];
    const elements: unknown[] = [];

    for (const node of nodes) {
      const type = node.type ?? "paragraph";

      switch (type) {
        case "heading": {
          const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1));
          const runs = await buildInlineRuns(node.content, decoration?.boldDefault);
          elements.push(
            new Paragraph({
              ...pickParagraphProps(decoration),
              heading: HEADING_MAP[level],
              alignment: resolveAlignment(node, decoration),
              spacing: buildParagraphSpacing(node),
              children: runs,
            }),
          );
          break;
        }

        case "paragraph": {
          const isStandaloneBlockMath =
            node.content?.length === 1 &&
            node.content[0].type === "math" &&
            Boolean(node.content[0].attrs?.block);
          const runs = await buildInlineRuns(node.content, decoration?.boldDefault);
          elements.push(
            new Paragraph({
              ...pickParagraphProps(decoration),
              alignment: isStandaloneBlockMath
                ? AlignmentType.CENTER
                : resolveAlignment(node, decoration),
              spacing: buildParagraphSpacing(node),
              children: runs,
            }),
          );
          break;
        }

        case "blockquote": {
          const nextDec = mergeDecoration(decoration, BLOCKQUOTE_DECORATION);
          elements.push(...(await buildBlockElements(node.content, nextDec)));
          break;
        }

        case "callout": {
          const theme =
            CALLOUT_THEME[String(node.attrs?.color ?? "default")] ?? CALLOUT_THEME.default;
          const icon = String(node.attrs?.icon ?? theme.defaultIcon);
          const calloutDec = mergeDecoration(decoration, {
            indent: { left: 360, right: 240 },
            shading: shadingClear(theme.fill),
            border: {
              left: { style: BorderStyle.SINGLE, size: 18, color: theme.border, space: 8 },
            },
          });
          const innerNodes = node.content ?? [];
          if (innerNodes.length > 0 && innerNodes[0].type === "paragraph") {
            const firstRuns = await buildInlineRuns(innerNodes[0].content, calloutDec.boldDefault);
            elements.push(
              new Paragraph({
                indent: calloutDec.indent,
                border: calloutDec.border,
                shading: calloutDec.shading,
                alignment: resolveAlignment(innerNodes[0], calloutDec),
                children: [new TextRun({ text: `${icon} ` }), ...firstRuns],
              }),
            );
            elements.push(...(await buildBlockElements(innerNodes.slice(1), calloutDec)));
          } else {
            elements.push(
              new Paragraph({
                indent: calloutDec.indent,
                border: calloutDec.border,
                shading: calloutDec.shading,
                children: [new TextRun({ text: icon })],
              }),
            );
            elements.push(...(await buildBlockElements(innerNodes, calloutDec)));
          }
          break;
        }

        case "codeBlock": {
          const codeText = (node.content ?? []).map((c) => c.text ?? "").join("");
          const lines = codeText.split("\n");
          for (const line of lines) {
            elements.push(
              new Paragraph({
                indent: { left: 240, right: 240 },
                shading: shadingClear("F8FAFC"),
                border: { left: { style: BorderStyle.SINGLE, size: 6, color: "CBD5E1", space: 6 } },
                spacing: { before: 0, after: 0 },
                children: [
                  new TextRun({
                    text: line || " ",
                    font: { name: "Courier New" },
                    size: 20,
                  }),
                ],
              }),
            );
          }
          break;
        }

        case "bulletList":
          elements.push(...(await buildListParagraphs(node, "bullet", 0, undefined, decoration)));
          break;

        case "orderedList":
          elements.push(...(await buildListParagraphs(node, "ordered", 0, undefined, decoration)));
          break;

        case "taskList":
          elements.push(...(await buildListParagraphs(node, "task", 0, undefined, decoration)));
          break;

        case "table":
          elements.push(await buildTableElement(node));
          break;

        case "horizontalRule":
          elements.push(
            new Paragraph({
              border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "CBD5E1", space: 1 } },
              children: [],
            }),
          );
          break;

        case "toggleBlock":
          warnings.push({
            code: "LOSSY_TOGGLE_FLATTENED",
            message: "ToggleBlock expanded linearly for DOCX export",
          });
          elements.push(...(await buildBlockElements(node.content, decoration)));
          break;

        case "columnLayout":
          warnings.push({
            code: "LOSSY_COLUMN_FLATTENED",
            message: "ColumnLayout flattened in reading order for DOCX export",
          });
          for (const col of node.content ?? []) {
            elements.push(...(await buildBlockElements(col.content, decoration)));
          }
          break;

        case "column":
          elements.push(...(await buildBlockElements(node.content, decoration)));
          break;

        case "image": {
          const runs = await buildInlineRuns([node], decoration?.boldDefault);
          const rawAlign = typeof node.attrs?.align === "string" ? node.attrs.align : "";
          elements.push(
            new Paragraph({
              ...pickParagraphProps(decoration),
              alignment: ALIGN_MAP[rawAlign] ?? decoration?.defaultAlignment,
              children: runs,
            }),
          );
          break;
        }

        case "video":
        case "embed": {
          const isVideo = type === "video";
          const rawUrl = String(isVideo ? (node.attrs?.src ?? "") : (node.attrs?.url ?? ""));
          const safeUrl = isVideo
            ? normalizeSafeMediaUrl(rawUrl, "video", { surface: "static" })
            : normalizeSafeUrl(rawUrl);
          const title =
            String(node.attrs?.title ?? "").trim() || safeUrl || (isVideo ? "Video" : "Embed");
          warnings.push({
            code: "LOSSY_MEDIA_DOWNGRADED",
            message: `${type} exported as link card`,
          });
          const labelPrefix = isVideo ? "🎬 " : "🔗 ";
          const cardRuns: unknown[] = [new TextRun({ text: labelPrefix })];
          if (safeUrl && !/^data:/i.test(safeUrl)) {
            cardRuns.push(
              new ExternalHyperlink({
                link: safeUrl,
                children: [new TextRun({ text: title, style: "Hyperlink", underline: {} })],
              }),
            );
          } else {
            cardRuns.push(new TextRun({ text: title, italics: true, color: "6B7280" }));
          }
          elements.push(
            new Paragraph({
              shading: shadingClear("F8FAFC"),
              border: { left: { style: BorderStyle.SINGLE, size: 12, color: "64748B", space: 6 } },
              indent: { left: 240 },
              children: cardRuns,
            }),
          );
          break;
        }

        default: {
          if (node.content?.length) {
            elements.push(...(await buildBlockElements(node.content, decoration)));
          }
          break;
        }
      }
    }

    return elements;
  }

  const topNodes = doc?.type === "doc" ? (doc.content ?? []) : doc ? [doc] : [];
  const children = await buildBlockElements(topNodes);
  if (children.length === 0) {
    children.push(new Paragraph({}));
  }

  const document = new Document({
    numbering: { config: numberingConfigs },
    sections: [
      {
        properties: {
          page: {
            size: { width: A4_PAGE_WIDTH_TWIP, height: A4_PAGE_HEIGHT_TWIP },
            margin: {
              top: A4_MARGIN_TWIP,
              right: A4_MARGIN_TWIP,
              bottom: A4_MARGIN_TWIP,
              left: A4_MARGIN_TWIP,
            },
          },
        },
        children,
      },
    ],
  });

  const blob: Blob = await Packer.toBlob(document);
  return { blob, warnings };
}

/**
 * 兼容入口：将编辑器 HTML 经同构 HAST 转 `JSONContent` 后委派给唯一核心 `exportDocJsonToWord` 并触发下载。
 */
export async function exportToWord(
  html: string,
  filename = "document",
  options?: WordExportOptions,
): Promise<void> {
  const [result, saveAs] = await Promise.all([
    exportDocJsonToWord(htmlToDocJson(html), options),
    loadFileSaverPeer(),
  ]);
  saveAs(result.blob, `${filename}.docx`);
}
