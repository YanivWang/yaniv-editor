/**
 * 纯 TypeScript、零依赖的同构 DOCX ZIP 安全预扫描与图片字节魔数/尺寸解析器。
 *
 * 在将 `.docx` 交由 `mammoth` 全量解压前拦截：
 * 1. 非法 ZIP 结构或超大归档文件；
 * 2. ZIP 条目数爆炸（`> maxEntries`）；
 * 3. Central Directory / Local Header 累计解压字节超限（`> maxUncompressedBytes`）与异常压缩比炸弹；
 * 4. `word/media/*` 嵌入图片的真实像素头超限（单图 `> 25MP` 或整包 `> 120MP` 防解码 OOM）。
 */

export type DocxGuardErrorCode =
  | "DOCX_FILE_TOO_LARGE"
  | "DOCX_INVALID_ZIP"
  | "DOCX_TOO_MANY_ENTRIES"
  | "DOCX_UNCOMPRESSED_TOO_LARGE"
  | "DOCX_SUSPICIOUS_COMPRESSION_RATIO"
  | "DOCX_IMAGE_PIXEL_LIMIT_EXCEEDED"
  | "DOCX_TOTAL_IMAGE_PIXELS_EXCEEDED";

export class DocxSecurityGuardError extends Error {
  readonly code: DocxGuardErrorCode;
  readonly detail?: string;

  constructor(code: DocxGuardErrorCode, detail?: string) {
    super(detail ? `[${code}] ${detail}` : `[${code}] DOCX security guard rejected file`);
    this.name = "DocxSecurityGuardError";
    this.code = code;
    this.detail = detail;
  }
}

export function isDocxSecurityGuardError(error: unknown): error is DocxSecurityGuardError {
  return error instanceof DocxSecurityGuardError;
}

export interface DocxZipGuardLimits {
  /** 原始 `.docx` 文件体积上限（默认 30 MB） */
  maxArchiveBytes?: number;
  /** ZIP 条目数上限（默认 2000） */
  maxEntries?: number;
  /** 累计解压后总字节上限（默认 64 MB） */
  maxUncompressedBytes?: number;
  /** 单条目解压后 `>= 1MB` 时的最大允许压缩比（默认 100） */
  maxCompressionRatio?: number;
  /** 单张嵌入图片最大像素数（默认 25,000,000 px） */
  maxSingleImagePixels?: number;
  /** 整份文档所有嵌入图片累计最大像素数（默认 120,000,000 px） */
  maxTotalImagePixels?: number;
}

export interface DocxZipInspectionReport {
  entryCount: number;
  totalUncompressedBytes: number;
  imageCount: number;
  totalImagePixels: number;
}

export const DEFAULT_DOCX_ZIP_LIMITS: Required<DocxZipGuardLimits> = {
  maxArchiveBytes: 30 * 1024 * 1024,
  maxEntries: 2000,
  maxUncompressedBytes: 64 * 1024 * 1024,
  maxCompressionRatio: 100,
  maxSingleImagePixels: 25_000_000,
  maxTotalImagePixels: 120_000_000,
};

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL_DIR = 0x02014b50;
const SIG_LOCAL_HEADER = 0x04034b50;
const MIN_RATIO_CHECK_UNCOMPRESSED_BYTES = 1024 * 1024; // 1 MB
const IMAGE_HEADER_PROBE_BYTES = 256 * 1024; // 256 KB 覆盖 PNG/GIF/BMP/WebP/AVIF 与常规 JPEG EXIF/ICC 段
const JPEG_EXTENDED_PROBE_BYTES = 2 * 1024 * 1024; // 合法超大 EXIF/ICC JPEG 二次探测上限 2 MB
const DEFLATE_INPUT_CHUNK_BYTES = 4096; // 分片喂入 DecompressionStream，严禁整块送入 30MB 炸弹引发 OOM

import {
  detectImageFormatFromBytes,
  readImageDimensionsFromBytes,
  type DetectedImageFormat,
  type ImageDimensions,
} from "@/utils/imageBytesProbe";

export {
  detectImageFormatFromBytes,
  readImageDimensionsFromBytes,
  type DetectedImageFormat,
  type ImageDimensions,
};

interface InflatePrefixResult {
  bytes: Uint8Array;
  /** 实际解压出的字节数是否超过了 `maxBytes`（用于抓捕头大小谎报炸弹） */
  exceededMaxBytes: boolean;
}

/**
 * 分片按需解压 DEFLATE 原始流的前 `maxBytes` 字节。
 * 每次仅向 `DecompressionStream` 喂入 4KB 压缩输入，严禁一次性喂入整块炸弹引发 OOM。
 */
async function inflateDeflatePrefixSafe(
  compressed: Uint8Array,
  maxBytes: number,
): Promise<InflatePrefixResult | null> {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();

    let stopWriting = false;
    const writePromise = (async () => {
      try {
        for (let offset = 0; offset < compressed.byteLength && !stopWriting;) {
          await writer.ready;
          if (stopWriting) break;
          const end = Math.min(compressed.byteLength, offset + DEFLATE_INPUT_CHUNK_BYTES);
          await writer.write(compressed.subarray(offset, end));
          offset = end;
        }
        if (!stopWriting) {
          await writer.close();
        }
      } catch {
        // 读取端提前 cancel/abort 导致 write/close 报错属预期行为
      }
    })();

    const chunks: Uint8Array[] = [];
    let collected = 0;
    let exceededMaxBytes = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        if (collected + value.byteLength > maxBytes) {
          exceededMaxBytes = true;
          const remain = maxBytes - collected;
          if (remain > 0) {
            chunks.push(value.subarray(0, remain));
            collected += remain;
          }
          break;
        }
        chunks.push(value);
        collected += value.byteLength;
      }
    } finally {
      stopWriting = true;
      await reader.cancel().catch(() => undefined);
      await writer.abort().catch(() => undefined);
      await writePromise;
    }

    const merged = new Uint8Array(collected);
    let pos = 0;
    for (const chunk of chunks) {
      merged.set(chunk, pos);
      pos += chunk.byteLength;
    }
    return { bytes: merged, exceededMaxBytes };
  } catch {
    return null;
  }
}

function normalizeZipEntryPath(raw: string): string {
  if (raw.includes("\0")) {
    throw new DocxSecurityGuardError("DOCX_INVALID_ZIP", "NUL byte in ZIP entry name");
  }
  const unified = raw.replace(/\\/g, "/");
  const isDir = unified.endsWith("/");
  const segments = unified.split("/");
  const normalized: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      throw new DocxSecurityGuardError(
        "DOCX_INVALID_ZIP",
        `Unsafe path traversal in ZIP entry "${raw}"`,
      );
    }
    normalized.push(seg);
  }
  const joined = normalized.join("/");
  return isDir && joined ? `${joined}/` : joined;
}

function findEocdOffset(view: DataView, byteLength: number): number {
  const minOffset = Math.max(0, byteLength - 65557);
  for (let offset = byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === SIG_EOCD) {
      const commentLen = view.getUint16(offset + 20, true);
      if (offset + 22 + commentLen === byteLength) {
        return offset;
      }
    }
  }
  return -1;
}

function decodeZipEntryName(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
  let s = "";
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
  return s;
}

/**
 * 预扫描 `.docx` 的 ZIP 目录与 `word/media/*` 嵌入图片尺寸，防范 ZIP 炸弹与巨图解码 OOM。
 */
export async function inspectDocxZipSecurity(
  buffer: ArrayBuffer,
  limits?: DocxZipGuardLimits,
): Promise<DocxZipInspectionReport> {
  const cfg: Required<DocxZipGuardLimits> = {
    maxArchiveBytes: limits?.maxArchiveBytes ?? DEFAULT_DOCX_ZIP_LIMITS.maxArchiveBytes,
    maxEntries: limits?.maxEntries ?? DEFAULT_DOCX_ZIP_LIMITS.maxEntries,
    maxUncompressedBytes:
      limits?.maxUncompressedBytes ?? DEFAULT_DOCX_ZIP_LIMITS.maxUncompressedBytes,
    maxCompressionRatio: limits?.maxCompressionRatio ?? DEFAULT_DOCX_ZIP_LIMITS.maxCompressionRatio,
    maxSingleImagePixels:
      limits?.maxSingleImagePixels ?? DEFAULT_DOCX_ZIP_LIMITS.maxSingleImagePixels,
    maxTotalImagePixels: limits?.maxTotalImagePixels ?? DEFAULT_DOCX_ZIP_LIMITS.maxTotalImagePixels,
  };

  const byteLength = buffer.byteLength;
  if (byteLength > cfg.maxArchiveBytes) {
    throw new DocxSecurityGuardError(
      "DOCX_FILE_TOO_LARGE",
      `Archive size ${byteLength} exceeds ${cfg.maxArchiveBytes} bytes`,
    );
  }
  if (byteLength < 22) {
    throw new DocxSecurityGuardError("DOCX_INVALID_ZIP", "Archive shorter than ZIP EOCD minimum");
  }

  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const eocdOffset = findEocdOffset(view, byteLength);
  if (eocdOffset < 0) {
    throw new DocxSecurityGuardError("DOCX_INVALID_ZIP", "Missing ZIP End of Central Directory");
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new DocxSecurityGuardError("DOCX_INVALID_ZIP", "ZIP64 archives are not permitted");
  }
  if (totalEntries > cfg.maxEntries) {
    throw new DocxSecurityGuardError(
      "DOCX_TOO_MANY_ENTRIES",
      `ZIP entry count ${totalEntries} exceeds limit ${cfg.maxEntries}`,
    );
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new DocxSecurityGuardError("DOCX_INVALID_ZIP", "ZIP Central Directory out of bounds");
  }

  let cursor = cdOffset;
  let parsedEntries = 0;
  let totalUncompressedBytes = 0;
  let imageCount = 0;
  let totalImagePixels = 0;

  while (cursor < cdOffset + cdSize) {
    if (cursor + 46 > cdOffset + cdSize) {
      throw new DocxSecurityGuardError("DOCX_INVALID_ZIP", "Truncated Central Directory entry");
    }
    if (view.getUint32(cursor, true) !== SIG_CENTRAL_DIR) {
      throw new DocxSecurityGuardError("DOCX_INVALID_ZIP", "Invalid Central Directory signature");
    }

    parsedEntries += 1;
    if (parsedEntries > cfg.maxEntries) {
      throw new DocxSecurityGuardError(
        "DOCX_TOO_MANY_ENTRIES",
        `Parsed ZIP entries exceeded limit ${cfg.maxEntries}`,
      );
    }

    // PKWARE Central Directory Header: +10 method, +16 CRC-32, +20 compressedSize, +24 uncompressedSize
    const compressionMethod = view.getUint16(cursor + 10, true);
    const cdCompressedSize = view.getUint32(cursor + 20, true);
    const cdUncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    if (
      cdCompressedSize === 0xffffffff ||
      cdUncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      throw new DocxSecurityGuardError("DOCX_INVALID_ZIP", "ZIP64 entry is not permitted");
    }

    const entryEnd = cursor + 46 + nameLen + extraLen + commentLen;
    if (entryEnd > cdOffset + cdSize) {
      throw new DocxSecurityGuardError("DOCX_INVALID_ZIP", "Central Directory entry overflow");
    }

    const rawEntryName = decodeZipEntryName(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    const entryName = normalizeZipEntryPath(rawEntryName);
    cursor = entryEnd;

    // 同步交叉核验 Local File Header（防止 Central Directory 与 Local Header 矛盾/谎报）
    if (localHeaderOffset + 30 > cdOffset) {
      throw new DocxSecurityGuardError("DOCX_INVALID_ZIP", "Local header offset out of bounds");
    }
    if (view.getUint32(localHeaderOffset, true) !== SIG_LOCAL_HEADER) {
      throw new DocxSecurityGuardError("DOCX_INVALID_ZIP", "Invalid Local File Header signature");
    }
    const localFlags = view.getUint16(localHeaderOffset + 6, true);
    const localMethod = view.getUint16(localHeaderOffset + 8, true);
    const localCompressedSize = view.getUint32(localHeaderOffset + 18, true);
    const localUncompressedSize = view.getUint32(localHeaderOffset + 22, true);
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataOffset = localHeaderOffset + 30 + localNameLen + localExtraLen;

    if (localCompressedSize === 0xffffffff || localUncompressedSize === 0xffffffff) {
      throw new DocxSecurityGuardError("DOCX_INVALID_ZIP", "ZIP64 local entry is not permitted");
    }
    if (localMethod !== compressionMethod) {
      throw new DocxSecurityGuardError(
        "DOCX_INVALID_ZIP",
        `Mismatched compression method for entry "${entryName}"`,
      );
    }

    const hasDataDescriptor = (localFlags & 0x0008) !== 0;
    if (!hasDataDescriptor) {
      if (
        localCompressedSize !== cdCompressedSize ||
        localUncompressedSize !== cdUncompressedSize
      ) {
        throw new DocxSecurityGuardError(
          "DOCX_INVALID_ZIP",
          `Mismatched local/central sizes for entry "${entryName}"`,
        );
      }
    } else if (
      (localCompressedSize !== 0 && localCompressedSize !== cdCompressedSize) ||
      (localUncompressedSize !== 0 && localUncompressedSize !== cdUncompressedSize)
    ) {
      throw new DocxSecurityGuardError(
        "DOCX_INVALID_ZIP",
        `Mismatched data-descriptor sizes for entry "${entryName}"`,
      );
    }

    const effectiveCompressed = Math.max(cdCompressedSize, localCompressedSize);
    const effectiveUncompressed = Math.max(cdUncompressedSize, localUncompressedSize);

    if (effectiveCompressed > 0 && dataOffset + effectiveCompressed > cdOffset) {
      throw new DocxSecurityGuardError("DOCX_INVALID_ZIP", "Local entry payload out of bounds");
    }

    totalUncompressedBytes += effectiveUncompressed;
    if (totalUncompressedBytes > cfg.maxUncompressedBytes) {
      throw new DocxSecurityGuardError(
        "DOCX_UNCOMPRESSED_TOO_LARGE",
        `Uncompressed size ${totalUncompressedBytes} exceeds ${cfg.maxUncompressedBytes} bytes`,
      );
    }

    if (effectiveUncompressed >= MIN_RATIO_CHECK_UNCOMPRESSED_BYTES) {
      const ratio = effectiveUncompressed / Math.max(1, effectiveCompressed);
      if (ratio > cfg.maxCompressionRatio) {
        throw new DocxSecurityGuardError(
          "DOCX_SUSPICIOUS_COMPRESSION_RATIO",
          `Entry "${entryName}" compression ratio ${ratio.toFixed(1)} exceeds ${cfg.maxCompressionRatio}`,
        );
      }
    }

    const isDirectoryEntry = entryName.endsWith("/");
    const isMediaEntry =
      !isDirectoryEntry &&
      (/^word\/media\//i.test(entryName) || /\.(?:png|jpe?g|gif|bmp|webp|avif)$/i.test(entryName));

    // 对所有可疑低声明体积的 DEFLATE 条目执行前缀抽样校验，防 CD+Local 双重谎报 uncompressedSize
    const shouldVerifyDeflateLie =
      !isMediaEntry &&
      !isDirectoryEntry &&
      compressionMethod === 8 &&
      effectiveCompressed >= 256 &&
      effectiveUncompressed < MIN_RATIO_CHECK_UNCOMPRESSED_BYTES &&
      effectiveUncompressed <= Math.max(4096, effectiveCompressed * 2);

    if (shouldVerifyDeflateLie) {
      const payloadSlice = bytes.subarray(dataOffset, dataOffset + effectiveCompressed);
      const probe = await inflateDeflatePrefixSafe(payloadSlice, effectiveUncompressed);
      if (probe && probe.exceededMaxBytes) {
        throw new DocxSecurityGuardError(
          "DOCX_INVALID_ZIP",
          `Entry "${entryName}" actual inflated size exceeds declared ${effectiveUncompressed} bytes`,
        );
      }
    }

    // 针对 word/media/** 或任意图片条目执行安全头解压与像素宽高预扫描（Fail-Closed）
    if (isMediaEntry && effectiveCompressed > 0) {
      if (compressionMethod !== 0 && compressionMethod !== 8) {
        throw new DocxSecurityGuardError(
          "DOCX_INVALID_ZIP",
          `Unsupported compression method ${compressionMethod} for media "${entryName}"`,
        );
      }
      const payloadSlice = bytes.subarray(dataOffset, dataOffset + effectiveCompressed);
      const extractPrefix = async (probeMax: number): Promise<Uint8Array | null> => {
        if (compressionMethod === 0) {
          return payloadSlice.subarray(0, Math.min(payloadSlice.byteLength, probeMax));
        }
        const inflated = await inflateDeflatePrefixSafe(payloadSlice, probeMax);
        if (!inflated) return null;
        if (
          inflated.bytes.byteLength > effectiveUncompressed ||
          (inflated.exceededMaxBytes && probeMax >= effectiveUncompressed)
        ) {
          throw new DocxSecurityGuardError(
            "DOCX_INVALID_ZIP",
            `Media "${entryName}" actual inflated size exceeds declared ${effectiveUncompressed} bytes`,
          );
        }
        return inflated.bytes;
      };

      const initialProbeMax = Math.max(
        IMAGE_HEADER_PROBE_BYTES,
        Math.min(effectiveUncompressed + 1, IMAGE_HEADER_PROBE_BYTES),
      );
      let headerBytes = await extractPrefix(initialProbeMax);

      if (headerBytes && headerBytes.byteLength > 0) {
        const format = detectImageFormatFromBytes(headerBytes);
        let dims = readImageDimensionsFromBytes(headerBytes);

        // 对合法含超大 EXIF/ICC 段的 JPEG 执行至多 2MB 二次探测
        if (
          format === "jpg" &&
          !dims &&
          headerBytes.byteLength < effectiveUncompressed &&
          headerBytes.byteLength < JPEG_EXTENDED_PROBE_BYTES
        ) {
          const extendedMax = Math.min(effectiveUncompressed, JPEG_EXTENDED_PROBE_BYTES);
          const extendedBytes = await extractPrefix(extendedMax);
          if (extendedBytes && extendedBytes.byteLength > headerBytes.byteLength) {
            headerBytes = extendedBytes;
            dims = readImageDimensionsFromBytes(headerBytes);
          }
        }

        // 光栅位图识别成功但无法解析出合法像素宽高时 Fail-Closed，严禁静默放行像素炸弹
        if (format && format !== "svg" && !dims) {
          throw new DocxSecurityGuardError(
            "DOCX_IMAGE_PIXEL_LIMIT_EXCEEDED",
            `Unable to verify raster image dimensions for "${entryName}" (${format})`,
          );
        }

        if (dims) {
          imageCount += 1;
          const pixels = dims.width * dims.height;
          if (pixels > cfg.maxSingleImagePixels) {
            throw new DocxSecurityGuardError(
              "DOCX_IMAGE_PIXEL_LIMIT_EXCEEDED",
              `Image "${entryName}" (${dims.width}x${dims.height} = ${pixels}px) exceeds limit ${cfg.maxSingleImagePixels}px`,
            );
          }
          totalImagePixels += pixels;
          if (totalImagePixels > cfg.maxTotalImagePixels) {
            throw new DocxSecurityGuardError(
              "DOCX_TOTAL_IMAGE_PIXELS_EXCEEDED",
              `Total image pixels ${totalImagePixels}px exceeds limit ${cfg.maxTotalImagePixels}px`,
            );
          }
        }
      }
    }
  }

  return {
    entryCount: parsedEntries,
    totalUncompressedBytes,
    imageCount,
    totalImagePixels,
  };
}
