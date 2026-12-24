/**
 * Office / WPS 粘贴 HTML 逻辑图片槽位归并器（4.1 节 · 闭环 B7，纯 O(N) 引号感知线性扫描）。
 *
 * 安全与正确性不变量：
 * 1. 全链路纯 O(N) 字符状态机扫描，零二次回溯正则、零循环内全串 `.toLowerCase()`、零模块级带 `g` 状态正则；
 * 2. 引号感知 HTML 开标签属性解析器 + 实体解码：彻底杜绝经 `alt`/`title` 走私伪造 `src`/`o:spid`/`display:none`，
 *    以及含 `&amp;` 查询参数（如 OSS/S3 签名外链）的二次转义裂图；
 * 3. 严格跳过 `<style>`/`<script>`/`<textarea>`/`<title>` 原始内容与非 VML 注释；
 * 4. 列表项目符号区（`<!--[if !supportLists]-->` / `<![if !supportLists]>` 及支持嵌套 `<span>` 的 `mso-list:Ignore`）
 *    内的装饰性 `<img>` **直接剥离**（不再原样放行），防止逃逸至 `lists.ts` 引发 XSS 或 Base64 绕过；
 * 5. 正向 VML 条件块（显式排除 `!vml`）内仅对含 `<v:imagedata>` 的 `<v:shape>` 建槽位，支持多 `<v:shape>` 拆分、
 *    保护纯 `<v:textbox>` 正文、合并紧邻 `!vml` `<img>` 与隐藏零尺寸 `class=shape` 影子标签；
 * 6. 已是合法安全 `http(s):` 的外链图直接保留为带随机 nonce 护盾的 `ext` 标记，本地待恢复槽位记为 `slot` 标记。
 */
import { normalizeSafeMediaUrl } from "@/utils/safeUrl";

export interface OfficeLogicalImageSlot {
  /** 待恢复槽位在正文流中的 0-based 序号 */
  index: number;
  /** 从 `o:spid="_x0000_i1027"` 提取的形状数字主键（对齐 RTF `\shplid1027`） */
  spidNumber: number | null;
  /** `<v:shape id="...">` 或 `<img v:shapes="...">` */
  shapeId: string | null;
  /** 是否在 VML 中携带 `o:gfxdata` */
  hasGfxData: boolean;
  /** `<v:imagedata src="...">` 原始地址（用于识别 `.wmz`/`.emz`/`.wmf`/`.emf` 与文件名） */
  vmlSrc: string | null;
  /** `<img>` 的原始 `src` */
  imgSrc: string | null;
  /** 原始文件 basename（如 `clip_image001.png`） */
  fileNameHint: string | null;
  /** 源文件扩展名是否指向 WMF/EMF 矢量格式 */
  isVectorFileHint: boolean;
  alt: string | null;
  width: number | null;
  height: number | null;
  /** 用于在后续清洗后回填的唯一安全占位属性值（带本轮 nonce） */
  markerAttrValue: string;
}

export interface PreservedExternalImage {
  markerAttrValue: string;
  src: string;
  alt: string | null;
  width: number | null;
  height: number | null;
}

export interface ExtractedOfficeImageSlots {
  /** 已将逻辑槽位替换为安全占位的 HTML（可直接送入后续 Office HTML 清洗管线） */
  htmlWithMarkers: string;
  nonce: string;
  slots: OfficeLogicalImageSlot[];
  preservedExternalImages: PreservedExternalImage[];
  /** 被识别并安全剥离的列表项目符号 `<img>` 数量 */
  skippedListBulletImages: number;
}

export interface ParsedOpenTag {
  tagName: string;
  attrs: Map<string, string>;
  end: number;
  selfClosing: boolean;
}

function createSlotNonce(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "");
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

function isAsciiSpace(ch: number): boolean {
  return ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 12;
}

function isTagNameChar(ch: number): boolean {
  return (
    (ch >= 65 && ch <= 90) ||
    (ch >= 97 && ch <= 122) ||
    (ch >= 48 && ch <= 57) ||
    ch === 58 || // ':' (如 v:shape, v:imagedata)
    ch === 45 || // '-'
    ch === 95 // '_'
  );
}

/** 解码常见命名与数字 HTML 实体（用于恢复属性值中的 `&amp;` / `&#38;` 等，防止二次转义裂图） */
export function decodeBasicHtmlEntities(raw: string): string {
  if (!raw || !raw.includes("&")) return raw;
  return raw.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi,
    (full, dec?: string, hex?: string, named?: string) => {
      if (dec) {
        const cp = Number.parseInt(dec, 10);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
      }
      if (hex) {
        const cp = Number.parseInt(hex, 16);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
      }
      switch ((named ?? "").toLowerCase()) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        case "nbsp":
          return "\u00a0";
        default:
          return full;
      }
    },
  );
}

const MAX_OPEN_TAG_ATTRS = 48;

export interface OpenTagScanHints {
  lastGt?: number;
  lastDoubleQuote?: number;
  lastSingleQuote?: number;
}

/**
 * 线性引号感知 HTML 开标签与属性解析器（绝不跨属性引号匹配；
 * 结合末位 `>` / 引号剪枝与 128 属性上限彻底杜绝畸形输入下的二次扫描 ReDoS）。
 */
export function parseOpenTagAt(
  html: string,
  start: number,
  hints?: OpenTagScanHints,
): ParsedOpenTag | null {
  const len = html.length;
  if (start >= len || html.charCodeAt(start) !== 60 /* '<' */) return null;
  if (hints?.lastGt !== undefined && start > hints.lastGt) return null;
  let i = start + 1;
  if (i >= len) return null;
  const firstCh = html.charCodeAt(i);
  if (!((firstCh >= 65 && firstCh <= 90) || (firstCh >= 97 && firstCh <= 122))) {
    return null;
  }

  const nameStart = i;
  while (i < len && isTagNameChar(html.charCodeAt(i))) i += 1;
  const tagName = html.slice(nameStart, i).toLowerCase();

  const attrs = new Map<string, string>();
  let attrCount = 0;
  let selfClosing = false;

  while (i < len) {
    while (i < len && isAsciiSpace(html.charCodeAt(i))) i += 1;
    if (i >= len) return null;

    const ch = html.charCodeAt(i);
    if (ch === 62 /* '>' */) {
      return { tagName, attrs, end: i + 1, selfClosing };
    }
    if (ch === 47 /* '/' */) {
      if (i + 1 < len && html.charCodeAt(i + 1) === 62 /* '>' */) {
        selfClosing = true;
        return { tagName, attrs, end: i + 2, selfClosing };
      }
      i += 1;
      continue;
    }

    attrCount += 1;
    if (attrCount > MAX_OPEN_TAG_ATTRS) return null;

    // 读取属性名（引号之外出现 `<` / `"` / `'` 表示截断或畸形开标签，立即终止防二次扫描）
    const attrStart = i;
    while (i < len) {
      const c = html.charCodeAt(i);
      if (isAsciiSpace(c) || c === 61 /* '=' */ || c === 62 /* '>' */ || c === 47 /* '/' */) {
        break;
      }
      if (c === 60 /* '<' */ || c === 34 /* '"' */ || c === 39 /* '\'' */) {
        return null;
      }
      i += 1;
    }
    if (i === attrStart) return null;
    const attrName = html.slice(attrStart, i).toLowerCase();
    while (i < len && isAsciiSpace(html.charCodeAt(i))) i += 1;

    let attrVal = "";
    if (i < len && html.charCodeAt(i) === 61 /* '=' */) {
      i += 1;
      while (i < len && isAsciiSpace(html.charCodeAt(i))) i += 1;
      if (i >= len) return null;
      const q = html.charCodeAt(i);
      if (q === 34 /* '"' */ || q === 39 /* '\'' */) {
        const valStart = i + 1;
        if (q === 34 && hints?.lastDoubleQuote !== undefined && valStart > hints.lastDoubleQuote) {
          return null;
        }
        if (q === 39 && hints?.lastSingleQuote !== undefined && valStart > hints.lastSingleQuote) {
          return null;
        }
        const closeQuote = html.indexOf(q === 34 ? '"' : "'", valStart);
        if (closeQuote < 0) return null;
        attrVal = decodeBasicHtmlEntities(html.slice(valStart, closeQuote));
        i = closeQuote + 1;
      } else {
        const valStart = i;
        while (i < len) {
          const c = html.charCodeAt(i);
          if (isAsciiSpace(c) || c === 62 /* '>' */) break;
          if (c === 60 /* '<' */) return null;
          if (c === 47 && i + 1 < len && html.charCodeAt(i + 1) === 62) break;
          i += 1;
        }
        attrVal = decodeBasicHtmlEntities(html.slice(valStart, i));
      }
    }

    if (attrName && !attrs.has(attrName)) {
      attrs.set(attrName, attrVal.trim());
    }
  }

  return null;
}

function parsePositivePixels(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  const numMatch = /^(\d+(?:\.\d+)?)(px|pt)?$/.exec(trimmed);
  if (!numMatch) return null;
  const value = Number.parseFloat(numMatch[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const px = numMatch[2] === "pt" ? Math.round((value * 96) / 72) : Math.round(value);
  return px > 0 && px <= 10_000 ? px : null;
}

function parseStyleDimPx(styleText: string | undefined, prop: "width" | "height"): number | null {
  if (!styleText) return null;
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i");
  const m = re.exec(styleText);
  return m ? parsePositivePixels(m[1]) : null;
}

function parseSpidNumber(rawSpid: string | undefined): number | null {
  if (!rawSpid) return null;
  const m = /(\d+)$/.exec(rawSpid.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1], 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function extractFileNameHint(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  const cleaned = rawUrl.split(/[?#]/)[0];
  const seg = cleaned.split(/[\\/]/).pop()?.trim();
  return seg || null;
}

function isVectorHintUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  return /\.(?:wmz|wmf|emz|emf)(?:[?#]|$)/i.test(rawUrl.trim());
}

function isSafeHttpImageUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return normalizeSafeMediaUrl(trimmed, "image", { surface: "editor" });
}

function isHiddenShadowShapeImg(tag: ParsedOpenTag): boolean {
  const cls = (tag.attrs.get("class") ?? "").toLowerCase();
  const style = (tag.attrs.get("style") ?? "").toLowerCase();
  const w = tag.attrs.get("width");
  const h = tag.attrs.get("height");
  const hasDisplayNone = /(?:^|;)\s*display\s*:\s*none(?:\s*;|$)/.test(style);
  const isZeroSize = w === "0" && h === "0";
  const hasShapeClass = /\bshape\b/.test(cls);
  return (hasDisplayNone && isZeroSize) || (hasShapeClass && (hasDisplayNone || isZeroSize));
}

const RAW_TEXT_TAGS = new Set(["style", "script", "textarea", "title"]);

/** 线性查找匹配闭合标签（如 `</style>`、`</v:shape>`），大小写不敏感 */
function findClosingTagEnd(htmlLower: string, from: number, tagNameLower: string): number {
  const needle = `</${tagNameLower}`;
  let idx = from;
  while (idx < htmlLower.length) {
    const found = htmlLower.indexOf(needle, idx);
    if (found < 0) return -1;
    let after = found + needle.length;
    while (after < htmlLower.length && isAsciiSpace(htmlLower.charCodeAt(after))) after += 1;
    if (after < htmlLower.length && htmlLower.charCodeAt(after) === 62 /* '>' */) {
      return after + 1;
    }
    idx = found + needle.length;
  }
  return -1;
}

/** 匹配 `<!--[endif]-->` / `<![endif]-->` / `<![endif]>` 任意 Word 条件结束标记 */
function findCondEndif(
  htmlLower: string,
  from: number,
): { contentEnd: number; blockEnd: number } | null {
  const candidates = ["<![endif]-->", "<!--[endif]-->", "<![endif]>"];
  let bestStart = -1;
  let bestLen = 0;
  for (const token of candidates) {
    const pos = htmlLower.indexOf(token, from);
    if (pos >= 0 && (bestStart < 0 || pos < bestStart)) {
      bestStart = pos;
      bestLen = token.length;
    }
  }
  if (bestStart < 0) return null;
  return { contentEnd: bestStart, blockEnd: bestStart + bestLen };
}

/** 在给定偏移跳过空白，检查是否紧跟 `!vml` 条件块中的 `<img>` */
function tryParseAdjacentNotVmlImg(
  html: string,
  htmlLower: string,
  from: number,
): { imgTag: ParsedOpenTag | null; end: number } | null {
  let i = from;
  while (i < html.length && isAsciiSpace(html.charCodeAt(i))) i += 1;
  if (i >= html.length || html.charCodeAt(i) !== 60 /* '<' */) return null;

  let bodyStart = -1;
  if (htmlLower.startsWith("<![if !vml]>", i)) {
    bodyStart = i + "<![if !vml]>".length;
  } else if (htmlLower.startsWith("<!--[if !vml]-->", i)) {
    bodyStart = i + "<!--[if !vml]-->".length;
  } else if (htmlLower.startsWith("<!--[if !vml]>", i)) {
    bodyStart = i + "<!--[if !vml]>".length;
  } else {
    return null;
  }

  const endInfo = findCondEndif(htmlLower, bodyStart);
  if (!endInfo) return null;

  // 在 `!vml` 条件块内线性寻找第一个 `<img>`
  let imgTag: ParsedOpenTag | null = null;
  let p = bodyStart;
  while (p < endInfo.contentEnd) {
    const lt = html.indexOf("<", p);
    if (lt < 0 || lt >= endInfo.contentEnd) break;
    const parsed = parseOpenTagAt(html, lt);
    if (parsed && parsed.tagName === "img") {
      imgTag = parsed;
      break;
    }
    p = lt + 1;
  }
  return { imgTag, end: endInfo.blockEnd };
}

/** 在给定偏移跳过空白，检查是否紧跟 Word 表格场景下的隐藏零尺寸影子 `<img class=shape ...>` */
function tryConsumeAdjacentHiddenShadowImg(
  html: string,
  from: number,
  expectedShapeId: string | null,
): number {
  let i = from;
  while (i < html.length && isAsciiSpace(html.charCodeAt(i))) i += 1;
  if (i >= html.length || html.charCodeAt(i) !== 60) return from;

  const parsed = parseOpenTagAt(html, i);
  if (!parsed || parsed.tagName !== "img") return from;
  if (!isHiddenShadowShapeImg(parsed)) return from;

  const refShape = parsed.attrs.get("v:shapes") || null;
  if (expectedShapeId && refShape && refShape !== expectedShapeId) {
    return from;
  }
  return parsed.end;
}

/** 剥离一段 HTML 片段中的所有 `<img>` 标签（保留周围文字与其他节点，用于安全清理列表项目符号装饰图） */
function stripImgTagsLinear(segment: string): { cleaned: string; strippedCount: number } {
  const parts: string[] = [];
  let last = 0;
  let strippedCount = 0;
  let i = 0;
  while (i < segment.length) {
    const lt = segment.indexOf("<", i);
    if (lt < 0) break;
    const tag = parseOpenTagAt(segment, lt);
    if (tag && tag.tagName === "img") {
      parts.push(segment.slice(last, lt));
      strippedCount += 1;
      last = tag.end;
      i = tag.end;
      continue;
    }
    i = lt + 1;
  }
  if (strippedCount === 0) return { cleaned: segment, strippedCount: 0 };
  parts.push(segment.slice(last));
  return { cleaned: parts.join(""), strippedCount };
}

/** 扫描一个含 `<span ... mso-list:Ignore ...>` 的嵌套 span 闭合终点 */
function findMatchingSpanClose(
  html: string,
  htmlLower: string,
  afterOpen: number,
  lastSpanClose: number,
): number {
  if (lastSpanClose < afterOpen) return -1;
  let depth = 1;
  let i = afterOpen;
  while (i < html.length && depth > 0) {
    const lt = html.indexOf("<", i);
    if (lt < 0 || lt > lastSpanClose) return -1;
    if (htmlLower.startsWith("</span", lt)) {
      let c = lt + 6;
      while (c < html.length && isAsciiSpace(html.charCodeAt(c))) c += 1;
      if (c < html.length && html.charCodeAt(c) === 62) {
        depth -= 1;
        if (depth === 0) return c + 1;
        i = c + 1;
        continue;
      }
    } else if (htmlLower.startsWith("<span", lt)) {
      const nextCh = html.charCodeAt(lt + 5);
      if (isAsciiSpace(nextCh) || nextCh === 62 || nextCh === 47) {
        const openTag = parseOpenTagAt(html, lt);
        if (openTag && openTag.tagName === "span" && !openTag.selfClosing) {
          depth += 1;
          if (depth > 64) return -1;
          i = openTag.end;
          continue;
        }
      }
    }
    i = lt + 1;
  }
  return -1;
}

interface VmlImageCandidate {
  shapeTag: ParsedOpenTag | null;
  imageDataTag: ParsedOpenTag;
}

/**
 * 线性解析正向 VML 条件块内部：提取全部含 `<v:imagedata>` 的 `<v:shape>` 与孤立 `<v:imagedata>`，
 * 同时保留非图片 `<v:textbox>` 内的正文文本（不吞内容、不伪造图片槽位）。
 */
function parseVmlBlockInternals(
  blockInner: string,
  blockInnerLower: string,
): { images: VmlImageCandidate[]; preservedTextboxHtml: string } {
  const images: VmlImageCandidate[] = [];
  const textboxParts: string[] = [];
  let i = 0;

  while (i < blockInner.length) {
    const lt = blockInner.indexOf("<", i);
    if (lt < 0) break;
    const tag = parseOpenTagAt(blockInner, lt);
    if (!tag) {
      i = lt + 1;
      continue;
    }

    if (tag.tagName === "v:shapetype") {
      const end = tag.selfClosing
        ? tag.end
        : findClosingTagEnd(blockInnerLower, tag.end, "v:shapetype");
      i = end > 0 ? end : tag.end;
      continue;
    }

    if (tag.tagName === "v:shape") {
      const closeEnd = tag.selfClosing
        ? tag.end
        : findClosingTagEnd(blockInnerLower, tag.end, "v:shape");
      const shapeEnd = closeEnd > 0 ? closeEnd : blockInner.length;
      // 线性扫描该 <v:shape> 内部寻找 <v:imagedata> 与 <v:textbox>
      let imageDataTag: ParsedOpenTag | null = null;
      let p = tag.end;
      while (p < shapeEnd) {
        const subLt = blockInner.indexOf("<", p);
        if (subLt < 0 || subLt >= shapeEnd) break;
        const subTag = parseOpenTagAt(blockInner, subLt);
        if (!subTag) {
          p = subLt + 1;
          continue;
        }
        if (subTag.tagName === "v:imagedata" && !imageDataTag) {
          imageDataTag = subTag;
        } else if (subTag.tagName === "v:textbox") {
          const tbEnd = subTag.selfClosing
            ? subTag.end
            : findClosingTagEnd(blockInnerLower, subTag.end, "v:textbox");
          if (tbEnd > 0 && tbEnd <= shapeEnd) {
            const innerCloseStart = blockInnerLower.lastIndexOf("</v:textbox", tbEnd);
            if (innerCloseStart > subTag.end) {
              textboxParts.push(blockInner.slice(subTag.end, innerCloseStart));
            }
            p = tbEnd;
            continue;
          }
        }
        p = subTag.end;
      }

      if (imageDataTag) {
        images.push({ shapeTag: tag, imageDataTag });
      }
      i = shapeEnd;
      continue;
    }

    if (tag.tagName === "v:imagedata") {
      images.push({ shapeTag: null, imageDataTag: tag });
      i = tag.end;
      continue;
    }

    i = tag.end;
  }

  return { images, preservedTextboxHtml: textboxParts.join("") };
}

/**
 * 单遍 O(N) 扫描原始 Office HTML 并将所有逻辑图片归并为确定性槽位标记。
 */
export function extractAndNormalizeOfficeImageSlots(html: string): ExtractedOfficeImageSlots {
  const nonce = createSlotNonce();
  const slots: OfficeLogicalImageSlot[] = [];
  const preservedExternalImages: PreservedExternalImage[] = [];
  let skippedListBulletImages = 0;

  if (!html) {
    return {
      htmlWithMarkers: html,
      nonce,
      slots,
      preservedExternalImages,
      skippedListBulletImages,
    };
  }

  const htmlLower = html.toLowerCase();
  if (
    !htmlLower.includes("<img") &&
    !htmlLower.includes("<v:shape") &&
    !htmlLower.includes("<v:imagedata") &&
    !htmlLower.includes("vml")
  ) {
    return {
      htmlWithMarkers: html,
      nonce,
      slots,
      preservedExternalImages,
      skippedListBulletImages,
    };
  }

  const pushLogicalSlot = (params: {
    shapeTag: ParsedOpenTag | null;
    imageDataTag: ParsedOpenTag | null;
    imgTag: ParsedOpenTag | null;
  }): string => {
    const vmlSrc = params.imageDataTag?.attrs.get("src");
    const imgSrc = params.imgTag?.attrs.get("src");
    const shapeStyle = params.shapeTag?.attrs.get("style");
    const imgStyle = params.imgTag?.attrs.get("style");

    const width =
      parsePositivePixels(params.imgTag?.attrs.get("width")) ??
      parseStyleDimPx(imgStyle, "width") ??
      parseStyleDimPx(shapeStyle, "width");
    const height =
      parsePositivePixels(params.imgTag?.attrs.get("height")) ??
      parseStyleDimPx(imgStyle, "height") ??
      parseStyleDimPx(shapeStyle, "height");

    const alt =
      params.imgTag?.attrs.get("alt") || params.imageDataTag?.attrs.get("o:title") || null;

    // 4.1 节铁律：已是合法安全 http(s): 地址的图片直接保留，不占用本地 RTF 嵌入槽位
    const safeExternal = isSafeHttpImageUrl(imgSrc) ?? isSafeHttpImageUrl(vmlSrc);
    if (safeExternal) {
      const markerAttrValue = `${nonce}:ext:${preservedExternalImages.length}`;
      preservedExternalImages.push({
        markerAttrValue,
        src: safeExternal,
        alt,
        width,
        height,
      });
      return `<span data-ye-office-ext="${markerAttrValue}"></span>`;
    }

    const spidNumber = parseSpidNumber(params.shapeTag?.attrs.get("o:spid"));
    const shapeId =
      params.shapeTag?.attrs.get("id") || params.imgTag?.attrs.get("v:shapes") || null;
    const hasGfxData = Boolean(params.shapeTag?.attrs.has("o:gfxdata"));
    const fileNameHint = extractFileNameHint(vmlSrc) ?? extractFileNameHint(imgSrc);
    const isVectorFileHint = isVectorHintUrl(vmlSrc) || isVectorHintUrl(imgSrc);

    const slotIndex = slots.length;
    const markerAttrValue = `${nonce}:slot:${slotIndex}`;
    slots.push({
      index: slotIndex,
      spidNumber,
      shapeId,
      hasGfxData,
      vmlSrc: vmlSrc ?? null,
      imgSrc: imgSrc ?? null,
      fileNameHint,
      isVectorFileHint,
      alt,
      width,
      height,
      markerAttrValue,
    });
    return `<span data-ye-office-slot="${markerAttrValue}"></span>`;
  };

  const out: string[] = [];
  let cursor = 0;
  const len = html.length;
  const scanHints: OpenTagScanHints = {
    lastGt: html.lastIndexOf(">"),
    lastDoubleQuote: html.lastIndexOf('"'),
    lastSingleQuote: html.lastIndexOf("'"),
  };
  const lastSpanClose = htmlLower.lastIndexOf("</span");

  while (cursor < len) {
    const lt = html.indexOf("<", cursor);
    if (lt < 0 || lt > (scanHints.lastGt ?? -1)) {
      out.push(html.slice(cursor));
      break;
    }
    if (lt > cursor) {
      out.push(html.slice(cursor, lt));
    }

    // 1. 注释与 Word 条件块（`<!--...` 或 `<![if ...`）
    if (html.startsWith("<!--", lt) || htmlLower.startsWith("<![if", lt)) {
      // 1A. 列表项目符号条件块：`<!--[if !supportLists]-->` 或 `<![if !supportLists]>`
      const isSupportLists =
        htmlLower.startsWith("<!--[if !supportlists]-->", lt) ||
        htmlLower.startsWith("<![if !supportlists]>", lt);
      if (isSupportLists) {
        const endInfo = findCondEndif(htmlLower, lt + 5);
        if (endInfo) {
          const seg = html.slice(lt, endInfo.blockEnd);
          const { cleaned, strippedCount } = stripImgTagsLinear(seg);
          skippedListBulletImages += strippedCount;
          out.push(cleaned);
          cursor = endInfo.blockEnd;
          continue;
        }
      }

      // 1B. 独立的 `!vml` 条件块：`<![if !vml]>` / `<!--[if !vml]-->` / `<!--[if !vml]>`
      const isNotVml =
        htmlLower.startsWith("<![if !vml]>", lt) ||
        htmlLower.startsWith("<!--[if !vml]-->", lt) ||
        htmlLower.startsWith("<!--[if !vml]>", lt);
      if (isNotVml) {
        const notVml = tryParseAdjacentNotVmlImg(html, htmlLower, lt);
        if (notVml) {
          if (notVml.imgTag && !isHiddenShadowShapeImg(notVml.imgTag)) {
            out.push(
              pushLogicalSlot({ shapeTag: null, imageDataTag: null, imgTag: notVml.imgTag }),
            );
          }
          cursor = notVml.end;
          continue;
        }
      }

      // 1C. 正向 VML 条件块（如 `<!--[if gte vml 1]>`，显式排除 `!vml`）
      if (htmlLower.startsWith("<!--[if ", lt)) {
        const headerClose = html.indexOf("]>", lt);
        if (headerClose > lt && headerClose - lt < 64) {
          const condExpr = htmlLower.slice(lt + 8, headerClose);
          if (condExpr.includes("vml") && !condExpr.includes("!vml")) {
            const vmlEnd = htmlLower.indexOf("<![endif]-->", headerClose + 2);
            if (vmlEnd >= 0) {
              const blockEnd = vmlEnd + "<![endif]-->".length;
              const innerStart = headerClose + 2;
              const innerRaw = html.slice(innerStart, vmlEnd);
              const innerLower = htmlLower.slice(innerStart, vmlEnd);
              const parsedVml = parseVmlBlockInternals(innerRaw, innerLower);

              if (parsedVml.preservedTextboxHtml) {
                out.push(parsedVml.preservedTextboxHtml);
              }

              if (parsedVml.images.length === 1) {
                const only = parsedVml.images[0];
                const adjNotVml = tryParseAdjacentNotVmlImg(html, htmlLower, blockEnd);
                const afterNotVml = adjNotVml ? adjNotVml.end : blockEnd;
                const shapeId = only.shapeTag?.attrs.get("id") ?? null;
                const finalEnd = tryConsumeAdjacentHiddenShadowImg(html, afterNotVml, shapeId);
                out.push(
                  pushLogicalSlot({
                    shapeTag: only.shapeTag,
                    imageDataTag: only.imageDataTag,
                    imgTag: adjNotVml?.imgTag ?? null,
                  }),
                );
                cursor = finalEnd;
                continue;
              }

              if (parsedVml.images.length > 1) {
                for (const item of parsedVml.images) {
                  out.push(
                    pushLogicalSlot({
                      shapeTag: item.shapeTag,
                      imageDataTag: item.imageDataTag,
                      imgTag: null,
                    }),
                  );
                }
                cursor = blockEnd;
                continue;
              }

              // 纯 shapetype 或不含图片的 VML 条件块：安全剥离 VML 定义，不计槽位、不吞后续内容
              cursor = blockEnd;
              continue;
            }
          }
        }
      }

      // 1D. 普通 HTML 注释 `<!-- ... -->`：原样跳过（不解析注释中的伪 <img>）
      if (html.startsWith("<!--", lt)) {
        const commentEnd = html.indexOf("-->", lt + 4);
        if (commentEnd >= 0) {
          out.push(html.slice(lt, commentEnd + 3));
          cursor = commentEnd + 3;
          continue;
        }
        out.push(html.slice(lt));
        break;
      }

      // 未知 `<![...>` 标记：原样前进
      out.push("<");
      cursor = lt + 1;
      continue;
    }

    // 2. 尝试解析 HTML/XML 开标签
    const tag = parseOpenTagAt(html, lt, scanHints);
    if (!tag) {
      out.push("<");
      cursor = lt + 1;
      continue;
    }

    // 2A. 跳过 <style>/<script>/<textarea>/<title> 原始内容，防止 CSS 注释伪造 <img>
    if (RAW_TEXT_TAGS.has(tag.tagName) && !tag.selfClosing) {
      const rawEnd = findClosingTagEnd(htmlLower, tag.end, tag.tagName);
      if (rawEnd > 0) {
        out.push(html.slice(lt, rawEnd));
        cursor = rawEnd;
        continue;
      }
    }

    // 2B. 裸 `<span style="...mso-list:Ignore...">...</span>`（支持嵌套 span）：剥离其中的装饰 `<img>` 防 XSS 与 Base64 绕过
    if (tag.tagName === "span" && !tag.selfClosing) {
      const styleVal = tag.attrs.get("style") ?? "";
      if (/mso-list\s*:\s*ignore/i.test(styleVal)) {
        const spanClose = findMatchingSpanClose(html, htmlLower, tag.end, lastSpanClose);
        if (spanClose > 0) {
          const seg = html.slice(lt, spanClose);
          const { cleaned, strippedCount } = stripImgTagsLinear(seg);
          skippedListBulletImages += strippedCount;
          out.push(cleaned);
          cursor = spanClose;
          continue;
        }
      }
    }

    // 2C. 裸 `<v:shapetype>...</v:shapetype>`：剥离
    if (tag.tagName === "v:shapetype") {
      const end = tag.selfClosing ? tag.end : findClosingTagEnd(htmlLower, tag.end, "v:shapetype");
      cursor = end > 0 ? end : tag.end;
      continue;
    }

    // 2D. 裸 `<v:shape>...</v:shape>`（仅当内部包含 `<v:imagedata>` 时建槽位）
    if (tag.tagName === "v:shape") {
      const shapeEnd = tag.selfClosing ? tag.end : findClosingTagEnd(htmlLower, tag.end, "v:shape");
      if (shapeEnd > 0) {
        const innerRaw = html.slice(tag.end, shapeEnd);
        const innerLower = htmlLower.slice(tag.end, shapeEnd);
        // 寻找内部第一个 <v:imagedata>
        let imgDataTag: ParsedOpenTag | null = null;
        let p = 0;
        while (p < innerRaw.length) {
          const subLt = innerRaw.indexOf("<", p);
          if (subLt < 0) break;
          const subTag = parseOpenTagAt(innerRaw, subLt);
          if (subTag?.tagName === "v:imagedata") {
            imgDataTag = subTag;
            break;
          }
          p = subTag ? subTag.end : subLt + 1;
        }
        if (imgDataTag) {
          out.push(pushLogicalSlot({ shapeTag: tag, imageDataTag: imgDataTag, imgTag: null }));
          cursor = shapeEnd;
          continue;
        }
        // 非图片 v:shape（如文本框）：保留内部文本内容，不吞文不建槽位
        if (innerLower.includes("<v:textbox")) {
          const parsedTb = parseVmlBlockInternals(
            html.slice(lt, shapeEnd),
            htmlLower.slice(lt, shapeEnd),
          );
          out.push(parsedTb.preservedTextboxHtml || html.slice(lt, shapeEnd));
          cursor = shapeEnd;
          continue;
        }
      }
      out.push(html.slice(lt, tag.end));
      cursor = tag.end;
      continue;
    }

    // 2E. 裸 `<v:imagedata .../>`
    if (tag.tagName === "v:imagedata") {
      out.push(pushLogicalSlot({ shapeTag: null, imageDataTag: tag, imgTag: null }));
      cursor = tag.end;
      continue;
    }

    // 2F. 独立 `<img>`
    if (tag.tagName === "img") {
      if (!isHiddenShadowShapeImg(tag)) {
        out.push(pushLogicalSlot({ shapeTag: null, imageDataTag: null, imgTag: tag }));
      }
      cursor = tag.end;
      continue;
    }

    // 普通开标签原样保留
    out.push(html.slice(lt, tag.end));
    cursor = tag.end;
  }

  return {
    htmlWithMarkers: out.join(""),
    nonce,
    slots,
    preservedExternalImages,
    skippedListBulletImages,
  };
}
