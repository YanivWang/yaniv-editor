/**
 * 纯 TypeScript、零依赖的图片真实字节魔数识别与文件头像素宽高解析器。
 *
 * 供安全 DOCX 导入预扫描（`docxZipGuard.ts`）与桌面 Word/WPS RTF 图像保守恢复（`rtfImageParser.ts`）共用，
 * 严禁仅凭文件扩展名、MIME 声明或控制字轻信外部字节流，且无需解码像素矩阵即可阻断巨图 OOM。
 */

export type DetectedImageFormat = "png" | "jpg" | "gif" | "bmp" | "webp" | "avif" | "svg";

export interface ImageDimensions {
  width: number;
  height: number;
}

/**
 * 依据真实字节魔数识别图片格式（严禁仅凭扩展名或响应头 `Content-Type` 轻信）。
 */
export function detectImageFormatFromBytes(bytes: Uint8Array): DetectedImageFormat | null {
  if (bytes.length < 4) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpg";
  }

  // GIF: GIF87a / GIF89a
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "gif";
  }

  // BMP: 42 4D ("BM")，最小 OS/2 BITMAPCOREHEADER 需 22 字节
  if (bytes[0] === 0x42 && bytes[1] === 0x4d && bytes.length >= 22) {
    return "bmp";
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "webp";
  }

  // AVIF (ISOBMFF): offset 4..8 === "ftyp", major/compatible brand contains "avif" or "avis"
  if (
    bytes.length >= 16 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const boxSize = Math.min(
      bytes.length,
      ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0 || 32,
    );
    const probeLen = Math.min(boxSize, 64);
    let ascii = "";
    for (let i = 8; i < probeLen; i += 1) ascii += String.fromCharCode(bytes[i]);
    if (ascii.includes("avif") || ascii.includes("avis")) {
      return "avif";
    }
  }

  // SVG 文本头探测（显式跳过 UTF-8 BOM 字节 0xEF 0xBB 0xBF、前导空白、XML 声明与注释）
  const startOffset =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const headLen = Math.min(bytes.length, startOffset + 1024);
  let textHead = "";
  for (let i = startOffset; i < headLen; i += 1) {
    const c = bytes[i];
    if (c === 0) return null; // 二进制空字节不可能是合法 UTF-8 SVG
    textHead += String.fromCharCode(c);
  }
  const cleanHead = textHead
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\?xml[\s\S]*?\?>/gi, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .trimStart();
  if (/^<svg(?:\s|>|\/)/i.test(cleanHead)) {
    return "svg";
  }

  return null;
}

/**
 * 递归扫描 ISOBMFF（AVIF）的 `meta -> iprp -> ipco -> ispe` 容器提取像素宽高。
 * 当文件含多个 `ispe`（如缩略图 + 主图）时取最大像素面，防止小缩略图掩盖巨图炸弹。
 */
function readAvifDimensionsFromBytes(bytes: Uint8Array): ImageDimensions | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let best: ImageDimensions | null = null;
  let bestPixels = 0;

  const scanBoxes = (start: number, end: number, depth: number) => {
    if (depth > 8) return;
    let offset = start;
    while (offset + 8 <= end) {
      let boxSize = view.getUint32(offset, false);
      const boxType = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7],
      );
      let headerSize = 8;
      if (boxSize === 1) {
        if (offset + 16 > end) break;
        const hi = view.getUint32(offset + 8, false);
        const lo = view.getUint32(offset + 12, false);
        boxSize = hi * 0x100000000 + lo;
        headerSize = 16;
      } else if (boxSize === 0) {
        boxSize = end - offset;
      }
      if (boxSize < headerSize) break;
      const boxEnd = Math.min(end, offset + boxSize);
      const payloadStart = offset + headerSize;

      if (boxType === "ispe" && payloadStart + 12 <= boxEnd) {
        // FullBox: 4B version+flags, 4B image_width, 4B image_height
        const width = view.getUint32(payloadStart + 4, false);
        const height = view.getUint32(payloadStart + 8, false);
        if (width > 0 && height > 0) {
          const pixels = width * height;
          if (pixels > bestPixels) {
            bestPixels = pixels;
            best = { width, height };
          }
        }
      } else if (boxType === "meta" && payloadStart + 4 <= boxEnd) {
        scanBoxes(payloadStart + 4, boxEnd, depth + 1);
      } else if (boxType === "iprp" || boxType === "ipco") {
        scanBoxes(payloadStart, boxEnd, depth + 1);
      }

      if (offset + boxSize <= offset) break;
      offset += boxSize;
    }
  };

  scanBoxes(0, bytes.byteLength, 0);
  return best;
}

/**
 * 从常见位图文件头直接读取真实像素宽高（无需解码像素矩阵，防 OOM）。
 */
export function readImageDimensionsFromBytes(bytes: Uint8Array): ImageDimensions | null {
  const format = detectImageFormatFromBytes(bytes);
  if (!format || format === "svg") return null;

  if (format === "avif") {
    return readAvifDimensionsFromBytes(bytes);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (format === "png") {
    if (bytes.length < 24) return null;
    if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) {
      return null;
    }
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (format === "gif") {
    if (bytes.length < 10) return null;
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (format === "bmp") {
    if (bytes.length < 22) return null;
    const dibHeaderSize = view.getUint32(14, true);
    if (dibHeaderSize === 12) {
      const width = view.getUint16(18, true);
      const height = view.getUint16(20, true);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (dibHeaderSize >= 40 && bytes.length >= 26) {
      const width = view.getInt32(18, true);
      const height = Math.abs(view.getInt32(22, true));
      return width > 0 && height > 0 ? { width, height } : null;
    }
    return null;
  }

  if (format === "webp") {
    if (bytes.length < 30) return null;
    const chunkTag = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunkTag === "VP8 " && bytes.length >= 30) {
      if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
      const width = view.getUint16(26, true) & 0x3fff;
      const height = view.getUint16(28, true) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunkTag === "VP8L" && bytes.length >= 25) {
      if (bytes[20] !== 0x2f) return null;
      const bits = view.getUint32(21, true);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunkTag === "VP8X" && bytes.length >= 30) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return width > 0 && height > 0 ? { width, height } : null;
    }
    return null;
  }

  if (format === "jpg") {
    let offset = 2;
    while (offset + 2 <= bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
      if (offset >= bytes.length) break;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9) {
        break;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > bytes.length) break;
      const segLen = view.getUint16(offset, false);
      if (segLen < 2) break;
      const isSof =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof && offset + 7 <= bytes.length) {
        const height = view.getUint16(offset + 3, false);
        const width = view.getUint16(offset + 5, false);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      offset += segLen;
    }
  }

  return null;
}
