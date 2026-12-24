/**
 * 受限纯 TypeScript RTF 分组解析与正文图像提取器（4.1 节 · 闭环 B7）。
 *
 * 设计与安全不变量：
 * 1. 纯迭代显式栈（零递归），强制执行最大输入体积（默认 20 MB）、最大分组深度（默认 128）、
 *    括号平衡校验、`\binN` 越界/负值熔断、单图体积/像素上限与累计解码总字节/总像素上限；
 * 2. 严格遵守 RTF 规范：凡带 `{\*\...}` 可忽略目的前缀且目的字不在显式白名单内的扩展组（如 `mmathPict`、
 *    `background`、`fldinst`、`objdata`）整棵子树排除；同时排除页眉/页脚/脚注/尾注/批注/修订删除/
 *    列表图片（`listtable`/`listpicture`/`listtext`/`pntext`）、`nonshppict`、`shprslt` 及 `{\upr{...}{\*\ud{...}}}` 旧分支；
 * 3. 完整支持 `{\*\shppict{\pict...}}`、裸 `{\pict...}` 以及浮动图 `{\shp{\*\shpinst\shplidN{\sp{\sn pib}{\sv{\pict...}}}}}`
 *    （同时排除 `fillBlip` 填充纹理与 `fIsBullet=1` 项目符号，支持 `\'hh` 转义与大小写不敏感匹配）；
 * 4. 提取正安全整数 `\shplid` 确定性主键与正文拓扑顺序：遇到 `\emfblip`/`\wmetafile`/`\macpict` 矢量图时
 *    保留其 `kind: "vector"` 槽位（零大块内存分配），防止后续位图顺延错位；
 * 5. 支持十六进制与 `\pict` 内 `\binN` 二进制流，解码后强制真实 PNG/JPEG 魔数与像素宽高校验（Fail-Closed）。
 */
import { detectImageFormatFromBytes, readImageDimensionsFromBytes } from "@/utils/imageBytesProbe";

export interface RtfParserLimits {
  /** 允许扫描的最大 RTF 字符串长度（默认 20 MB） */
  maxRtfChars?: number;
  /** 允许的最大 `{ ... }` 嵌套深度（默认 128） */
  maxGroupDepth?: number;
  /** 正文允许提取的最大图像槽位数（默认 64） */
  maxImages?: number;
  /** 单张图像解码后的最大字节数（默认 10 MB） */
  maxSingleImageBytes?: number;
  /** 整份 RTF 累计解码图像字节上限（默认 32 MB） */
  maxTotalDecodedBytes?: number;
  /** 单张图像最大像素数（默认 25,000,000 px） */
  maxSingleImagePixels?: number;
  /** 整份 RTF 累计最大像素数（默认 120,000,000 px） */
  maxTotalImagePixels?: number;
}

export const DEFAULT_RTF_PARSER_LIMITS: Required<RtfParserLimits> = {
  maxRtfChars: 20 * 1024 * 1024,
  maxGroupDepth: 128,
  maxImages: 64,
  maxSingleImageBytes: 10 * 1024 * 1024,
  maxTotalDecodedBytes: 32 * 1024 * 1024,
  maxSingleImagePixels: 25_000_000,
  maxTotalImagePixels: 120_000_000,
};

export type RtfParseWarningCode =
  | "RTF_TOO_LARGE"
  | "RTF_INVALID_HEADER"
  | "RTF_MAX_DEPTH_EXCEEDED"
  | "RTF_UNBALANCED_GROUPS"
  | "RTF_BIN_OUT_OF_BOUNDS"
  | "RTF_IMAGE_LIMIT_EXCEEDED"
  | "RTF_VECTOR_IMAGE_UNSUPPORTED"
  | "RTF_IMAGE_TOO_LARGE"
  | "RTF_TOTAL_BYTES_EXCEEDED"
  | "RTF_IMAGE_MAGIC_MISMATCH"
  | "RTF_IMAGE_PIXEL_LIMIT_EXCEEDED";

export interface RtfParseWarning {
  code: RtfParseWarningCode;
  message: string;
  imageIndex?: number;
}

export type RtfPictureKind = "raster" | "vector" | "invalid";

export interface RtfBodyImageEntry {
  /** 在正文拓扑中的 0-based 序号 */
  index: number;
  kind: RtfPictureKind;
  /** 从 `{\*\picprop\shplidN}` 或 `\shpinst\shplidN` 提取的正整数主键（对齐 Word HTML `o:spid="_x0000_iN"`） */
  shplid: number | null;
  /** 可选 `\bliptag` 标识 */
  bliptag: string | null;
  /** RTF 声明的图像格式控制字（如 `pngblip` / `jpegblip` / `emfblip` / `wmetafile`） */
  declaredFormat: string | null;
  /** 经真实字节魔数校验后的格式（仅 `kind === "raster"` 非空） */
  detectedFormat: "png" | "jpg" | null;
  mimeType: "image/png" | "image/jpeg" | null;
  bytes: Uint8Array | null;
  width: number | null;
  height: number | null;
  /** 内容去重指纹（仅 `kind === "raster"` 非空） */
  contentHash: string | null;
  /** 当 `kind !== "raster"` 时的结构化诊断码 */
  warningCode?: RtfParseWarningCode;
  warningMessage?: string;
}

export interface RtfParseResult {
  images: RtfBodyImageEntry[];
  warnings: RtfParseWarning[];
  /** 是否发生括号失衡、超深截断、超量截断等导致正文拓扑不可信的异常 */
  ambiguous: boolean;
  /** 被排除的非正文图像数（页眉/页脚/列表图/nonshppict/shprslt 副本等） */
  excludedPictureCount: number;
}

/** 显式放行的 `{\*\...}` 可忽略目的字白名单；其余未知 `{\*\...}` 一律整组排除（遵循 RTF 规范） */
const ALLOWED_IGNORABLE_DESTINATIONS = new Set(["shppict", "picprop", "shpinst", "ud"]);

/** 一旦成为分组目的字，整棵子树完全排除出正文图像扫描 */
const EXCLUDED_DESTINATIONS = new Set([
  "fonttbl",
  "colortbl",
  "stylesheet",
  "info",
  "listtable",
  "listoverridetable",
  "listpicture",
  "listtext",
  "pntext",
  "pn",
  "pndesc",
  "header",
  "headerr",
  "headerl",
  "headerf",
  "footer",
  "footerr",
  "footerl",
  "footerf",
  "footnote",
  "endnote",
  "ftnsep",
  "ftnsepc",
  "aftnsep",
  "aftnsepc",
  "ftncn",
  "aftncn",
  "annotation",
  "atndate",
  "atnid",
  "atnauthor",
  "atnref",
  "nonshppict",
  "shprslt",
  "background",
  "mmathPict",
  "deleted",
  "objdata",
  "objclass",
  "xe",
  "tc",
  "datastore",
  "themedata",
  "colorschememapping",
  "latentstyles",
  "rsidtbl",
  "generator",
  "mmathPr",
  "xmlnstbl",
]);

interface SpPropTracker {
  spDepth: number;
  currentSn: string;
  currentSv: string;
  readingSnDepth: number;
  readingSvDepth: number;
}

interface ShpinstContext extends SpPropTracker {
  depth: number;
  shplid: number | null;
  isBullet: boolean;
  /** 本 `\shpinst` 内已追加到 `images` 的正文图索引（若后置出现 `fIsBullet=1` 可回溯剔除） */
  emittedImageIndices: number[];
}

interface PictAccumulator extends SpPropTracker {
  depth: number;
  shplid: number | null;
  bliptag: string | null;
  declaredFormat: string | null;
  isVector: boolean;
  isBullet: boolean;
  hexParts: string[];
  hexCharCount: number;
  binaryChunks: Uint8Array[];
  binaryByteCount: number;
  oversized: boolean;
  ownerShpinst: ShpinstContext | null;
}

interface GroupFrame {
  depth: number;
  excluded: boolean;
  isPict: boolean;
  isPicprop: boolean;
  isShpinst: boolean;
  isUpr: boolean;
  /** `{\upr{...}{\*\ud{...}}}` 中已跳过旧 ANSI 备选子组标记 */
  uprSeenFirstChild: boolean;
  /** 分组刚开启且尚未读到首个目的地控制字或正文内容 */
  atGroupStart: boolean;
  ignorablePrefix: boolean;
}

function hexNibble(code: number): number {
  if (code >= 48 && code <= 57) return code - 48; // 0-9
  if (code >= 97 && code <= 102) return code - 87; // a-f
  if (code >= 65 && code <= 70) return code - 55; // A-F
  return -1;
}

function computeBytesContentHash(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  let h3 = 0x85ebca6b;
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193);
    h2 = Math.imul(h2 ^ ((b + i) & 0xff), 0x27d4eb2d);
    h3 = Math.imul(h3 ^ b, 0x165667b1) ^ (h3 >>> 13);
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return `${bytes.length.toString(16)}-${hex(h1)}${hex(h2)}${hex(h3)}`;
}

function decodeCleanHexParts(parts: string[], totalHexChars: number): Uint8Array | null {
  const byteLen = Math.floor(totalHexChars / 2);
  if (byteLen <= 0) return null;
  const out = new Uint8Array(byteLen);
  let outIdx = 0;
  let highNibble = -1;

  for (const part of parts) {
    for (let i = 0; i < part.length; i += 1) {
      const nib = hexNibble(part.charCodeAt(i));
      if (nib < 0) continue;
      if (highNibble < 0) {
        highNibble = nib;
      } else {
        if (outIdx < byteLen) {
          out[outIdx++] = (highNibble << 4) | nib;
        }
        highNibble = -1;
      }
    }
  }
  return outIdx === byteLen ? out : out.subarray(0, outIdx);
}

function mergeBinaryChunks(chunks: Uint8Array[], totalBytes: number): Uint8Array | null {
  if (totalBytes <= 0 || chunks.length === 0) return null;
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/** 仅提取纯净十六进制字符片段，杜绝非 hex 垃圾在扫描期占满堆内存 */
function extractCleanHex(segment: string): string {
  let clean = "";
  for (let k = 0; k < segment.length; k += 1) {
    if (hexNibble(segment.charCodeAt(k)) >= 0) {
      clean += segment[k];
    }
  }
  return clean;
}

/**
 * 解析剪贴板中的 RTF 文本并提取正文图像序列与结构化诊断。
 */
export function parseRtfBodyImages(rtf: string, limits?: RtfParserLimits): RtfParseResult {
  const cfg: Required<RtfParserLimits> = {
    maxRtfChars: limits?.maxRtfChars ?? DEFAULT_RTF_PARSER_LIMITS.maxRtfChars,
    maxGroupDepth: limits?.maxGroupDepth ?? DEFAULT_RTF_PARSER_LIMITS.maxGroupDepth,
    maxImages: limits?.maxImages ?? DEFAULT_RTF_PARSER_LIMITS.maxImages,
    maxSingleImageBytes:
      limits?.maxSingleImageBytes ?? DEFAULT_RTF_PARSER_LIMITS.maxSingleImageBytes,
    maxTotalDecodedBytes:
      limits?.maxTotalDecodedBytes ?? DEFAULT_RTF_PARSER_LIMITS.maxTotalDecodedBytes,
    maxSingleImagePixels:
      limits?.maxSingleImagePixels ?? DEFAULT_RTF_PARSER_LIMITS.maxSingleImagePixels,
    maxTotalImagePixels:
      limits?.maxTotalImagePixels ?? DEFAULT_RTF_PARSER_LIMITS.maxTotalImagePixels,
  };

  const warnings: RtfParseWarning[] = [];
  const images: RtfBodyImageEntry[] = [];
  let excludedPictureCount = 0;
  let ambiguous = false;
  let imageLimitReached = false;

  if (!rtf) {
    return { images, warnings, ambiguous: false, excludedPictureCount: 0 };
  }

  if (rtf.length > cfg.maxRtfChars) {
    warnings.push({
      code: "RTF_TOO_LARGE",
      message: `RTF payload length ${rtf.length} exceeds limit ${cfg.maxRtfChars}`,
    });
    return { images, warnings, ambiguous: true, excludedPictureCount: 0 };
  }

  const trimmedStart = rtf.trimStart();
  if (!trimmedStart.startsWith("{\\rtf")) {
    warnings.push({
      code: "RTF_INVALID_HEADER",
      message: "RTF payload does not start with valid {\\rtf header",
    });
    return { images, warnings, ambiguous: true, excludedPictureCount: 0 };
  }

  const maxSingleHexChars = cfg.maxSingleImageBytes * 2;
  let totalDecodedBytes = 0;
  let totalImagePixels = 0;

  const stack: GroupFrame[] = [];
  const shpinstStack: ShpinstContext[] = [];
  let activePict: PictAccumulator | null = null;
  const len = rtf.length;
  let i = 0;

  const currentShpinst = (): ShpinstContext | null =>
    shpinstStack.length > 0 ? shpinstStack[shpinstStack.length - 1] : null;

  const activePropTracker = (): SpPropTracker | null => activePict ?? currentShpinst();

  const finalizePict = (pict: PictAccumulator) => {
    if (pict.isBullet || pict.ownerShpinst?.isBullet) {
      excludedPictureCount += 1;
      return;
    }

    if (images.length >= cfg.maxImages) {
      imageLimitReached = true;
      ambiguous = true;
      if (!warnings.some((w) => w.code === "RTF_IMAGE_LIMIT_EXCEEDED")) {
        warnings.push({
          code: "RTF_IMAGE_LIMIT_EXCEEDED",
          message: `RTF body image count exceeded limit ${cfg.maxImages}`,
        });
      }
      return;
    }

    const idx = images.length;
    const effectiveShplid = pict.shplid ?? pict.ownerShpinst?.shplid ?? null;

    const recordImage = (entry: RtfBodyImageEntry) => {
      images.push(entry);
      if (pict.ownerShpinst) {
        pict.ownerShpinst.emittedImageIndices.push(entry.index);
      }
    };

    if (pict.isVector) {
      const msg = `Unsupported vector image (${pict.declaredFormat ?? "metafile"}) at body index #${idx}`;
      warnings.push({ code: "RTF_VECTOR_IMAGE_UNSUPPORTED", message: msg, imageIndex: idx });
      recordImage({
        index: idx,
        kind: "vector",
        shplid: effectiveShplid,
        bliptag: pict.bliptag,
        declaredFormat: pict.declaredFormat,
        detectedFormat: null,
        mimeType: null,
        bytes: null,
        width: null,
        height: null,
        contentHash: null,
        warningCode: "RTF_VECTOR_IMAGE_UNSUPPORTED",
        warningMessage: msg,
      });
      return;
    }

    if (pict.oversized) {
      const msg = `RTF image #${idx} exceeds maxSingleImageBytes (${cfg.maxSingleImageBytes})`;
      warnings.push({ code: "RTF_IMAGE_TOO_LARGE", message: msg, imageIndex: idx });
      recordImage({
        index: idx,
        kind: "invalid",
        shplid: effectiveShplid,
        bliptag: pict.bliptag,
        declaredFormat: pict.declaredFormat,
        detectedFormat: null,
        mimeType: null,
        bytes: null,
        width: null,
        height: null,
        contentHash: null,
        warningCode: "RTF_IMAGE_TOO_LARGE",
        warningMessage: msg,
      });
      return;
    }

    const estBytes =
      pict.binaryByteCount > 0 ? pict.binaryByteCount : Math.floor(pict.hexCharCount / 2);
    if (
      estBytes <= 0 ||
      (pict.declaredFormat !== "pngblip" && pict.declaredFormat !== "jpegblip")
    ) {
      const msg = `Unsupported or empty RTF picture format (${pict.declaredFormat ?? "unknown"}) at #${idx}`;
      warnings.push({ code: "RTF_IMAGE_MAGIC_MISMATCH", message: msg, imageIndex: idx });
      recordImage({
        index: idx,
        kind: "invalid",
        shplid: effectiveShplid,
        bliptag: pict.bliptag,
        declaredFormat: pict.declaredFormat,
        detectedFormat: null,
        mimeType: null,
        bytes: null,
        width: null,
        height: null,
        contentHash: null,
        warningCode: "RTF_IMAGE_MAGIC_MISMATCH",
        warningMessage: msg,
      });
      return;
    }

    if (totalDecodedBytes + estBytes > cfg.maxTotalDecodedBytes) {
      const msg = `RTF total decoded image bytes exceeded limit ${cfg.maxTotalDecodedBytes} at #${idx}`;
      warnings.push({ code: "RTF_TOTAL_BYTES_EXCEEDED", message: msg, imageIndex: idx });
      recordImage({
        index: idx,
        kind: "invalid",
        shplid: effectiveShplid,
        bliptag: pict.bliptag,
        declaredFormat: pict.declaredFormat,
        detectedFormat: null,
        mimeType: null,
        bytes: null,
        width: null,
        height: null,
        contentHash: null,
        warningCode: "RTF_TOTAL_BYTES_EXCEEDED",
        warningMessage: msg,
      });
      return;
    }

    const bytes =
      pict.binaryByteCount > 0
        ? mergeBinaryChunks(pict.binaryChunks, pict.binaryByteCount)
        : decodeCleanHexParts(pict.hexParts, pict.hexCharCount);
    if (!bytes || bytes.byteLength === 0) {
      const msg = `Failed to decode bytes for RTF image #${idx}`;
      warnings.push({ code: "RTF_IMAGE_MAGIC_MISMATCH", message: msg, imageIndex: idx });
      recordImage({
        index: idx,
        kind: "invalid",
        shplid: effectiveShplid,
        bliptag: pict.bliptag,
        declaredFormat: pict.declaredFormat,
        detectedFormat: null,
        mimeType: null,
        bytes: null,
        width: null,
        height: null,
        contentHash: null,
        warningCode: "RTF_IMAGE_MAGIC_MISMATCH",
        warningMessage: msg,
      });
      return;
    }

    const detected = detectImageFormatFromBytes(bytes);
    if (detected !== "png" && detected !== "jpg") {
      const msg = `RTF image #${idx} magic byte mismatch (declared=${pict.declaredFormat}, detected=${detected ?? "unknown"})`;
      warnings.push({ code: "RTF_IMAGE_MAGIC_MISMATCH", message: msg, imageIndex: idx });
      recordImage({
        index: idx,
        kind: "invalid",
        shplid: effectiveShplid,
        bliptag: pict.bliptag,
        declaredFormat: pict.declaredFormat,
        detectedFormat: null,
        mimeType: null,
        bytes: null,
        width: null,
        height: null,
        contentHash: null,
        warningCode: "RTF_IMAGE_MAGIC_MISMATCH",
        warningMessage: msg,
      });
      return;
    }

    const dims = readImageDimensionsFromBytes(bytes);
    if (!dims) {
      const msg = `Unable to verify pixel dimensions for RTF image #${idx}`;
      warnings.push({ code: "RTF_IMAGE_PIXEL_LIMIT_EXCEEDED", message: msg, imageIndex: idx });
      recordImage({
        index: idx,
        kind: "invalid",
        shplid: effectiveShplid,
        bliptag: pict.bliptag,
        declaredFormat: pict.declaredFormat,
        detectedFormat: null,
        mimeType: null,
        bytes: null,
        width: null,
        height: null,
        contentHash: null,
        warningCode: "RTF_IMAGE_PIXEL_LIMIT_EXCEEDED",
        warningMessage: msg,
      });
      return;
    }

    const pixels = dims.width * dims.height;
    if (pixels > cfg.maxSingleImagePixels || totalImagePixels + pixels > cfg.maxTotalImagePixels) {
      const msg = `RTF image #${idx} (${dims.width}x${dims.height} = ${pixels}px) exceeds pixel limit`;
      warnings.push({ code: "RTF_IMAGE_PIXEL_LIMIT_EXCEEDED", message: msg, imageIndex: idx });
      recordImage({
        index: idx,
        kind: "invalid",
        shplid: effectiveShplid,
        bliptag: pict.bliptag,
        declaredFormat: pict.declaredFormat,
        detectedFormat: null,
        mimeType: null,
        bytes: null,
        width: null,
        height: null,
        contentHash: null,
        warningCode: "RTF_IMAGE_PIXEL_LIMIT_EXCEEDED",
        warningMessage: msg,
      });
      return;
    }

    totalDecodedBytes += bytes.byteLength;
    totalImagePixels += pixels;

    recordImage({
      index: idx,
      kind: "raster",
      shplid: effectiveShplid,
      bliptag: pict.bliptag,
      declaredFormat: pict.declaredFormat,
      detectedFormat: detected,
      mimeType: detected === "png" ? "image/png" : "image/jpeg",
      bytes,
      width: dims.width,
      height: dims.height,
      contentHash: computeBytesContentHash(bytes),
    });
  };

  while (i < len) {
    const ch = rtf.charCodeAt(i);

    // '{' 开启新分组
    if (ch === 123) {
      const nextDepth = stack.length + 1;
      if (nextDepth > cfg.maxGroupDepth) {
        ambiguous = true;
        warnings.push({
          code: "RTF_MAX_DEPTH_EXCEEDED",
          message: `RTF group nesting depth exceeded limit ${cfg.maxGroupDepth}`,
        });
        break;
      }
      const parent = stack.length > 0 ? stack[stack.length - 1] : null;
      let childExcluded = parent ? parent.excluded : false;
      // 遵循 RTF `{\upr{<ansi-fallback>}{\*\ud{<unicode-main>}}}` 语义：仅跳过首个旧备选子组
      if (parent && parent.isUpr && !parent.uprSeenFirstChild) {
        parent.uprSeenFirstChild = true;
        childExcluded = true;
      }
      stack.push({
        depth: nextDepth,
        excluded: childExcluded,
        isPict: false,
        isPicprop: parent ? parent.isPicprop : false,
        isShpinst: parent ? parent.isShpinst : false,
        isUpr: false,
        uprSeenFirstChild: false,
        atGroupStart: true,
        ignorablePrefix: false,
      });
      i += 1;
      continue;
    }

    // '}' 闭合分组
    if (ch === 125) {
      const popped = stack.pop();
      if (!popped) {
        ambiguous = true;
        warnings.push({
          code: "RTF_UNBALANCED_GROUPS",
          message: "Unexpected closing brace '}' in RTF stream",
        });
        break;
      }

      if (activePict) {
        if (popped.depth === activePict.readingSnDepth) {
          activePict.readingSnDepth = -1;
        }
        if (popped.depth === activePict.readingSvDepth) {
          activePict.readingSvDepth = -1;
        }
        if (popped.depth === activePict.spDepth) {
          if (
            activePict.currentSn.trim().toLowerCase() === "fisbullet" &&
            activePict.currentSv.trim() === "1"
          ) {
            activePict.isBullet = true;
          }
          activePict.spDepth = -1;
          activePict.currentSn = "";
          activePict.currentSv = "";
        }
        if (popped.depth === activePict.depth) {
          finalizePict(activePict);
          activePict = null;
        }
      }

      const shpTop = currentShpinst();
      if (shpTop) {
        if (popped.depth === shpTop.readingSnDepth) {
          shpTop.readingSnDepth = -1;
        }
        if (popped.depth === shpTop.readingSvDepth) {
          shpTop.readingSvDepth = -1;
        }
        if (popped.depth === shpTop.spDepth) {
          if (
            shpTop.currentSn.trim().toLowerCase() === "fisbullet" &&
            shpTop.currentSv.trim() === "1"
          ) {
            shpTop.isBullet = true;
          }
          shpTop.spDepth = -1;
          shpTop.currentSn = "";
          shpTop.currentSv = "";
        }
        if (popped.depth === shpTop.depth) {
          shpinstStack.pop();
          // 若 fIsBullet=1 出现在 pib 之后，回溯剔除本 shpinst 发出的项目符号图
          if (shpTop.isBullet && shpTop.emittedImageIndices.length > 0) {
            const removeSet = new Set(shpTop.emittedImageIndices);
            for (let k = images.length - 1; k >= 0; k -= 1) {
              if (removeSet.has(images[k].index)) {
                images.splice(k, 1);
                excludedPictureCount += 1;
              }
            }
            for (let k = 0; k < images.length; k += 1) {
              images[k].index = k;
            }
          }
        }
      }

      i += 1;
      continue;
    }

    const top = stack.length > 0 ? stack[stack.length - 1] : null;

    // '\' 控制字或控制符号
    if (ch === 92) {
      i += 1;
      if (i >= len) break;
      const next = rtf.charCodeAt(i);

      // 非字母控制符号（\*、\'hh、\\、\{、\}、\~、\-、\_ 等）
      if (!((next >= 65 && next <= 90) || (next >= 97 && next <= 122))) {
        if (next === 42 /* '*' */ && top && top.atGroupStart) {
          top.ignorablePrefix = true;
          i += 1;
          continue;
        }
        if (next === 39 /* '\'' */) {
          // \'hh 十六进制字符转义：在读取 sn/sv 属性名值时解码 ASCII 字节（防 \'66IsBullet 绕过）
          const tracker = activePropTracker();
          if (tracker && top && !top.excluded && i + 2 < len) {
            const hi = hexNibble(rtf.charCodeAt(i + 1));
            const lo = hexNibble(rtf.charCodeAt(i + 2));
            if (hi >= 0 && lo >= 0) {
              const decodedChar = String.fromCharCode((hi << 4) | lo);
              if (tracker.readingSnDepth === top.depth) {
                tracker.currentSn += decodedChar;
              } else if (tracker.readingSvDepth === top.depth) {
                tracker.currentSv += decodedChar;
              }
            }
          }
          if (top) top.atGroupStart = false;
          i = Math.min(len, i + 3);
          continue;
        }
        if (top) top.atGroupStart = false;
        i += 1;
        continue;
      }

      // 读取 ASCII 控制字名
      const wordStart = i;
      while (i < len) {
        const c = rtf.charCodeAt(i);
        if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
          i += 1;
        } else {
          break;
        }
      }
      const word = rtf.slice(wordStart, i);

      // 读取可选带符号整数参数
      let hasParam = false;
      let paramNum = 0;
      let paramText = "";
      if (i < len) {
        const c = rtf.charCodeAt(i);
        if (c === 45 /* '-' */ || (c >= 48 && c <= 57)) {
          const pStart = i;
          if (c === 45) i += 1;
          while (i < len && rtf.charCodeAt(i) >= 48 && rtf.charCodeAt(i) <= 57) {
            i += 1;
          }
          paramText = rtf.slice(pStart, i);
          if (paramText !== "-") {
            hasParam = true;
            paramNum = Number.parseInt(paramText, 10);
          }
        }
      }

      // 控制字后的单个可选空格分隔符归属控制字本身
      if (i < len && rtf.charCodeAt(i) === 32) {
        i += 1;
      }

      // 处理 \binN：严禁负值与越界；在合法非矢量 \pict 正文层提取二进制字节，其余精确跳过
      if (word === "bin") {
        if (top) top.atGroupStart = false;
        if (!hasParam || !Number.isSafeInteger(paramNum) || paramNum < 0 || i + paramNum > len) {
          ambiguous = true;
          warnings.push({
            code: "RTF_BIN_OUT_OF_BOUNDS",
            message: `Invalid or out-of-bounds \\bin${paramText} in RTF stream`,
          });
          break;
        }
        if (
          activePict &&
          top &&
          !top.excluded &&
          top.depth === activePict.depth &&
          !activePict.isVector &&
          !activePict.oversized &&
          !imageLimitReached &&
          (activePict.declaredFormat === "pngblip" || activePict.declaredFormat === "jpegblip")
        ) {
          if (activePict.binaryByteCount + paramNum > cfg.maxSingleImageBytes) {
            activePict.oversized = true;
            activePict.binaryChunks = [];
            activePict.binaryByteCount = 0;
          } else {
            const binBytes = new Uint8Array(paramNum);
            for (let b = 0; b < paramNum; b += 1) {
              binBytes[b] = rtf.charCodeAt(i + b) & 0xff;
            }
            activePict.binaryChunks.push(binBytes);
            activePict.binaryByteCount += paramNum;
          }
        }
        i += paramNum;
        continue;
      }

      if (top && top.atGroupStart) {
        top.atGroupStart = false;
        if (EXCLUDED_DESTINATIONS.has(word)) {
          top.excluded = true;
        } else if (top.ignorablePrefix && !ALLOWED_IGNORABLE_DESTINATIONS.has(word)) {
          // 严格遵守 RTF 规范：未知 {\*\...} 扩展目的组整棵子树排除，阻断 mmathPict/background/fldinst 等泄漏
          top.excluded = true;
        } else if (word === "upr" && !top.excluded) {
          top.isUpr = true;
        } else if (word === "shpinst" && !top.excluded) {
          top.isShpinst = true;
          shpinstStack.push({
            depth: top.depth,
            shplid: null,
            isBullet: false,
            spDepth: -1,
            currentSn: "",
            currentSv: "",
            readingSnDepth: -1,
            readingSvDepth: -1,
            emittedImageIndices: [],
          });
        } else if (word === "pict") {
          const ownerShp = currentShpinst();
          // 在 \shpinst 内仅接受 sn === "pib" 的主图，排除 fillBlip 填充纹理等非正文图
          const isNonPibShpPicture =
            ownerShp !== null && ownerShp.currentSn.trim().toLowerCase() !== "pib";

          if (top.excluded || isNonPibShpPicture) {
            excludedPictureCount += 1;
            top.excluded = true;
          } else if (imageLimitReached) {
            ambiguous = true;
            top.excluded = true;
          } else if (!activePict) {
            top.isPict = true;
            activePict = {
              depth: top.depth,
              shplid: ownerShp?.shplid ?? null,
              bliptag: null,
              declaredFormat: null,
              isVector: false,
              isBullet: Boolean(ownerShp?.isBullet),
              hexParts: [],
              hexCharCount: 0,
              binaryChunks: [],
              binaryByteCount: 0,
              oversized: false,
              ownerShpinst: ownerShp,
              spDepth: -1,
              currentSn: "",
              currentSv: "",
              readingSnDepth: -1,
              readingSvDepth: -1,
            };
          }
        } else if (word === "picprop" && activePict) {
          top.isPicprop = true;
        } else if (word === "sp" && !top.excluded) {
          if (activePict && top.isPicprop) {
            activePict.spDepth = top.depth;
            activePict.currentSn = "";
            activePict.currentSv = "";
          } else if (!activePict && top.isShpinst) {
            const shpTop = currentShpinst();
            if (shpTop) {
              shpTop.spDepth = top.depth;
              shpTop.currentSn = "";
              shpTop.currentSv = "";
            }
          }
        } else if (word === "sn" && !top.excluded) {
          const tracker = activePropTracker();
          if (tracker && tracker.spDepth > 0) {
            tracker.readingSnDepth = top.depth;
          }
        } else if (word === "sv" && !top.excluded) {
          const tracker = activePropTracker();
          if (tracker && tracker.spDepth > 0) {
            tracker.readingSvDepth = top.depth;
          }
        }
      }

      // 捕获 \shplid（严格校验正安全整数，与 HTML 侧 parseSpidNumber 对齐）与 \pict 格式控制字
      if (top && !top.excluded) {
        if (word === "shplid" && hasParam && Number.isSafeInteger(paramNum) && paramNum > 0) {
          if (activePict) {
            activePict.shplid = paramNum;
          } else {
            const shpTop = currentShpinst();
            if (shpTop && top.depth === shpTop.depth) {
              shpTop.shplid = paramNum;
            }
          }
        } else if (activePict) {
          if (word === "bliptag" && hasParam) {
            activePict.bliptag = paramText;
          } else if (top.depth === activePict.depth) {
            if (word === "pngblip" || word === "jpegblip") {
              activePict.declaredFormat = word;
            } else if (
              word === "emfblip" ||
              word === "wmetafile" ||
              word === "macpict" ||
              word === "pmmetafile"
            ) {
              activePict.declaredFormat = word;
              activePict.isVector = true;
            } else if (word === "dibitmap" || word === "wbitmap") {
              activePict.declaredFormat = word;
            }
          }
        }
      }

      continue;
    }

    // 非控制字符与非括号文本：快速批量扫描到下一个 `{` / `}` / `\`
    const textStart = i;
    while (i < len) {
      const c = rtf.charCodeAt(i);
      if (c === 123 || c === 125 || c === 92) break;
      i += 1;
    }

    // 一旦在分组内出现非空白文本，不再处于分组起始位置（防 `{Hello \header ...}` 误排）
    if (top && top.atGroupStart) {
      for (let k = textStart; k < i; k += 1) {
        const c = rtf.charCodeAt(k);
        if (c !== 32 && c !== 9 && c !== 10 && c !== 13) {
          top.atGroupStart = false;
          break;
        }
      }
    }

    if (!top || top.excluded) {
      continue;
    }

    const tracker = activePropTracker();
    if (tracker) {
      if (tracker.readingSnDepth === top.depth) {
        tracker.currentSn += rtf.slice(textStart, i);
        continue;
      }
      if (tracker.readingSvDepth === top.depth) {
        tracker.currentSv += rtf.slice(textStart, i);
        continue;
      }
    }

    // 仅在 \pict 直接正文层级（非子组、非矢量图、非超限、未达 maxImages）收集纯净 hex 字符
    if (
      activePict &&
      !imageLimitReached &&
      top.depth === activePict.depth &&
      !activePict.isVector &&
      !activePict.oversized &&
      (activePict.declaredFormat === "pngblip" || activePict.declaredFormat === "jpegblip")
    ) {
      const cleanHex = extractCleanHex(rtf.slice(textStart, i));
      if (cleanHex.length > 0) {
        if (activePict.hexCharCount + cleanHex.length > maxSingleHexChars) {
          activePict.oversized = true;
          activePict.hexParts = [];
          activePict.hexCharCount = 0;
        } else {
          activePict.hexParts.push(cleanHex);
          activePict.hexCharCount += cleanHex.length;
        }
      }
    }
  }

  // 括号未闭合（截断/畸形 RTF）
  if (
    stack.length !== 0 &&
    !warnings.some((w) => w.code === "RTF_MAX_DEPTH_EXCEEDED" || w.code === "RTF_BIN_OUT_OF_BOUNDS")
  ) {
    ambiguous = true;
    warnings.push({
      code: "RTF_UNBALANCED_GROUPS",
      message: `Unclosed RTF groups at end of input (remaining depth=${stack.length})`,
    });
  }

  return {
    images,
    warnings,
    ambiguous,
    excludedPictureCount,
  };
}
