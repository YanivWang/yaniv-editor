/**
 * Office / WPS 剪贴板图片确定性关联绑定与保守恢复管线（4.1 节 · 闭环 B7）。
 *
 * 保守恢复铁律：
 * 1. 仅在 ① 全局无重复的唯一 `o:spid === \shplid` 精确主键命中，或 ② RTF 无歧义、无任何重复主键、
 *    无未匹配带主键项且剩余无主键槽位数 === 剩余无主键 RTF 正文图数的严格 1:1 正文拓扑条件下才允许绑定；
 * 2. 凡遇数量失配、主键重复歧义、RTF 截断/嵌套超限、EMF/WMF 矢量图（`\emfblip` / `\wmetafile` 或 `.wmz`/`.emz`）、
 *    真实魔数或像素头超限，一律就地渲染明确的占位提示并返回结构化 `warnings`，**严禁按猜测顺延套用导致图文错配**；
 * 3. 绑定成功的光栅图经实例统一上传管线（`uploadImage` 或可回收会话级 `blob:` URL，支持同图内容哈希去重上传、
 *    受控并发度、单图与总字节上限、`AbortSignal` 实时竞速取消回收与单图失败降级）；
 * 4. 占位物化使用线性引号感知开标签解析并强制校验本轮随机 `nonce`，杜绝外部剪贴板手写伪造 `data-ye-office-*` 劫持。
 */
import type { MediaUploadHandler } from "@/core/editorTypes";
import { escapeHtml } from "@/utils/escapeHtml";
import { DEFAULT_MAX_IMAGE_BYTES } from "@/utils/imageUploadWorkflow";
import { normalizeSafeMediaUrl } from "@/utils/safeUrl";

import {
  extractAndNormalizeOfficeImageSlots,
  parseOpenTagAt,
  type ExtractedOfficeImageSlots,
  type OfficeLogicalImageSlot,
  type PreservedExternalImage,
} from "./officeImageSlots";
import {
  parseRtfBodyImages,
  type RtfBodyImageEntry,
  type RtfParserLimits,
  type RtfParseWarningCode,
} from "./rtfImageParser";

export type OfficeImageRecoveryWarningCode =
  | RtfParseWarningCode
  | "RTF_MISSING"
  | "RTF_COUNT_MISMATCH"
  | "RTF_BINDING_AMBIGUOUS"
  | "RTF_BINDING_MISMATCH"
  | "IMAGE_UPLOAD_TOTAL_LIMIT_EXCEEDED"
  | "IMAGE_UPLOAD_FAILED"
  | "UNSAFE_IMAGE_URL";

export interface OfficeImageRecoveryWarning {
  code: OfficeImageRecoveryWarningCode;
  message: string;
  slotIndex?: number;
}

export type SlotResolution =
  | {
      status: "bound";
      slot: OfficeLogicalImageSlot;
      rtfImage: RtfBodyImageEntry;
      strategy: "spid-shplid" | "exact-topology";
    }
  | {
      status: "placeholder";
      slot: OfficeLogicalImageSlot;
      warningCode: OfficeImageRecoveryWarningCode;
      warningMessage: string;
    };

export interface OfficeSlotBindingPlan {
  resolutions: SlotResolution[];
  warnings: OfficeImageRecoveryWarning[];
}

/**
 * 纯函数确定性关联绑定器：将归并后的 HTML 逻辑图片槽位与 RTF 正文图像列表按保守铁律关联。
 */
export function bindOfficeSlotsToRtfImages(
  slots: readonly OfficeLogicalImageSlot[],
  rtfImages: readonly RtfBodyImageEntry[],
  options?: { rtfAmbiguous?: boolean; hasRtfPayload?: boolean },
): OfficeSlotBindingPlan {
  const warnings: OfficeImageRecoveryWarning[] = [];
  const resolutions: Array<SlotResolution | null> = new Array(slots.length).fill(null);

  if (slots.length === 0) {
    return { resolutions: [], warnings };
  }

  if (options?.hasRtfPayload === false) {
    for (const slot of slots) {
      const msg = `Slot #${slot.index} has no companion RTF stream; rendered placeholder`;
      warnings.push({ code: "RTF_MISSING", message: msg, slotIndex: slot.index });
      resolutions[slot.index] = {
        status: "placeholder",
        slot,
        warningCode: "RTF_MISSING",
        warningMessage: msg,
      };
    }
    return { resolutions: resolutions as SlotResolution[], warnings };
  }

  // 检查 HTML 侧与 RTF 侧的 spid / shplid 唯一性（防重复主键引发歧义）
  const rtfByShplid = new Map<number, RtfBodyImageEntry>();
  const duplicateShplids = new Set<number>();
  for (const img of rtfImages) {
    if (img.shplid !== null) {
      if (rtfByShplid.has(img.shplid)) {
        duplicateShplids.add(img.shplid);
      } else {
        rtfByShplid.set(img.shplid, img);
      }
    }
  }

  const slotSpidCounts = new Map<number, number>();
  let hasDuplicateSlotSpid = false;
  for (const slot of slots) {
    if (slot.spidNumber !== null) {
      const nextCount = (slotSpidCounts.get(slot.spidNumber) ?? 0) + 1;
      slotSpidCounts.set(slot.spidNumber, nextCount);
      if (nextCount > 1) hasDuplicateSlotSpid = true;
    }
  }

  const hasAnyDuplicateKey = hasDuplicateSlotSpid || duplicateShplids.size > 0;
  const consumedRtfIndices = new Set<number>();

  const resolveBoundPair = (
    slot: OfficeLogicalImageSlot,
    rtfImage: RtfBodyImageEntry,
    strategy: "spid-shplid" | "exact-topology",
  ): SlotResolution => {
    if (rtfImage.kind === "vector" || slot.isVectorFileHint) {
      const msg =
        rtfImage.warningMessage ??
        `Vector image at slot #${slot.index} (${slot.fileNameHint ?? rtfImage.declaredFormat ?? "metafile"}) downgraded to placeholder`;
      warnings.push({
        code: "RTF_VECTOR_IMAGE_UNSUPPORTED",
        message: msg,
        slotIndex: slot.index,
      });
      return {
        status: "placeholder",
        slot,
        warningCode: "RTF_VECTOR_IMAGE_UNSUPPORTED",
        warningMessage: msg,
      };
    }

    if (
      rtfImage.kind !== "raster" ||
      !rtfImage.bytes ||
      !rtfImage.mimeType ||
      !rtfImage.contentHash
    ) {
      const code: OfficeImageRecoveryWarningCode =
        rtfImage.warningCode ?? "RTF_IMAGE_MAGIC_MISMATCH";
      const msg = rtfImage.warningMessage ?? `Invalid RTF image data bound to slot #${slot.index}`;
      warnings.push({ code, message: msg, slotIndex: slot.index });
      return {
        status: "placeholder",
        slot,
        warningCode: code,
        warningMessage: msg,
      };
    }

    return { status: "bound", slot, rtfImage, strategy };
  };

  // 第一阶段：严格唯一的 `o:spid === \shplid` 确定性主键绑定
  for (const slot of slots) {
    const spid = slot.spidNumber;
    if (spid === null) continue;
    if ((slotSpidCounts.get(spid) ?? 0) !== 1 || duplicateShplids.has(spid)) {
      const msg = `Ambiguous duplicate spid/shplid=${spid} at slot #${slot.index}; refused speculative bind`;
      warnings.push({ code: "RTF_BINDING_AMBIGUOUS", message: msg, slotIndex: slot.index });
      resolutions[slot.index] = {
        status: "placeholder",
        slot,
        warningCode: "RTF_BINDING_AMBIGUOUS",
        warningMessage: msg,
      };
      continue;
    }

    const matched = rtfByShplid.get(spid);
    if (matched) {
      consumedRtfIndices.add(matched.index);
      resolutions[slot.index] = resolveBoundPair(slot, matched, "spid-shplid");
    }
  }

  // 第二阶段：收集仍未绑定的槽位与仍未被占用的 RTF 正文图像
  const remainingSlots = slots.filter((s) => resolutions[s.index] === null);
  const remainingRtf = rtfImages.filter((r) => !consumedRtfIndices.has(r.index));

  if (remainingSlots.length > 0) {
    const slotsWithoutSpid = remainingSlots.filter((s) => s.spidNumber === null);
    const slotsWithMissingSpid = remainingSlots.filter((s) => s.spidNumber !== null);

    for (const slot of slotsWithMissingSpid) {
      const msg = `Slot #${slot.index} (spid=${slot.spidNumber}) not found in RTF body images; refused speculative bind`;
      warnings.push({ code: "RTF_BINDING_MISMATCH", message: msg, slotIndex: slot.index });
      resolutions[slot.index] = {
        status: "placeholder",
        slot,
        warningCode: "RTF_BINDING_MISMATCH",
        warningMessage: msg,
      };
    }

    if (slotsWithoutSpid.length > 0) {
      // 保守铁律（清零红队 H4）：
      // 若存在任何 RTF 歧义、重复 spid/shplid，或剩余 RTF 图像本身带有 shplid（属于某具名形状而非匿名图），
      // 一律拒绝顺延到无 spid 槽位，杜绝混合场景下图文错配！
      const remainingHasNamedShplid = remainingRtf.some((r) => r.shplid !== null);
      if (options?.rtfAmbiguous || hasAnyDuplicateKey || remainingHasNamedShplid) {
        for (const slot of slotsWithoutSpid) {
          const msg = `Ambiguous mixed spid/shplid or truncated RTF; refused topology bind at slot #${slot.index}`;
          warnings.push({ code: "RTF_BINDING_AMBIGUOUS", message: msg, slotIndex: slot.index });
          resolutions[slot.index] = {
            status: "placeholder",
            slot,
            warningCode: "RTF_BINDING_AMBIGUOUS",
            warningMessage: msg,
          };
        }
      } else if (
        slotsWithMissingSpid.length === 0 &&
        slotsWithoutSpid.length === remainingRtf.length
      ) {
        for (let k = 0; k < slotsWithoutSpid.length; k += 1) {
          const slot = slotsWithoutSpid[k];
          const rtfImage = remainingRtf[k];
          resolutions[slot.index] = resolveBoundPair(slot, rtfImage, "exact-topology");
        }
      } else {
        const msg = `Slot/RTF count mismatch (unbound slots=${slotsWithoutSpid.length}, unbound RTF=${remainingRtf.length}); refused speculative bind`;
        warnings.push({ code: "RTF_COUNT_MISMATCH", message: msg });
        for (const slot of slotsWithoutSpid) {
          resolutions[slot.index] = {
            status: "placeholder",
            slot,
            warningCode: "RTF_COUNT_MISMATCH",
            warningMessage: msg,
          };
        }
      }
    }
  }

  return {
    resolutions: resolutions as SlotResolution[],
    warnings,
  };
}

export interface OfficeImageRecoveryOptions {
  /** 可选实例业务上传回调；未配置时自动降级为可回收会话级 `blob:` URL */
  uploadImage?: MediaUploadHandler;
  /** 单张图片体积上限（默认 10 MB） */
  maxImageSizeBytes?: number;
  /** 单次粘贴累计上传总字节上限（默认 32 MB） */
  maxTotalUploadBytes?: number;
  /** 并发上传上限（默认 3） */
  uploadConcurrency?: number;
  /** 受限 RTF 解析阈值覆写 */
  rtfLimits?: RtfParserLimits;
  /** 可选取消信号（用户取消/切预览/销毁时立即竞速中止并回收已生成的 `blob:` URL） */
  signal?: AbortSignal;
  /** 上传进度回调（已完成唯一图片数 / 总唯一图片数） */
  onProgress?: (completed: number, total: number) => void;
}

export interface OfficeImageRecoveryResult {
  extracted: ExtractedOfficeImageSlots;
  /** 每个槽位对应的最终 URL（成功）或占位降级码（失败） */
  slotOutcomes: Map<
    string,
    | {
        kind: "image";
        src: string;
        alt: string | null;
        width: number | null;
        height: number | null;
      }
    | { kind: "placeholder"; warningCode: OfficeImageRecoveryWarningCode }
  >;
  warnings: OfficeImageRecoveryWarning[];
  /** 本次成功恢复并解析出安全 URL 的逻辑槽位数 */
  recoveredCount: number;
  /** 本次未能恢复、降级为占位提示的逻辑槽位数 */
  placeholderCount: number;
  /** 本次唯一上传去重后的实际上传次数 */
  uniqueUploadCount: number;
  /** 本次创建的会话级 `blob:` URL（取消或未提交时必须由调用方 `revokeOfficeRecoveryBlobUrls` 回收） */
  createdBlobUrls: string[];
  cancelled: boolean;
}

const DEFAULT_MAX_TOTAL_UPLOAD_BYTES = 32 * 1024 * 1024;
const DEFAULT_UPLOAD_CONCURRENCY = 3;

export function revokeOfficeRecoveryBlobUrls(urls: readonly string[] | undefined): void {
  if (!urls || urls.length === 0 || typeof URL === "undefined" || !URL.revokeObjectURL) return;
  for (const url of urls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // 忽略已回收句柄
    }
  }
}

function createConcurrencyRunner(limit: number) {
  const max = Math.max(1, Math.trunc(limit) || DEFAULT_UPLOAD_CONCURRENCY);
  let active = 0;
  const queue: Array<() => void> = [];
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= max) {
      await new Promise<void>((resolve) => queue.push(resolve));
    }
    active += 1;
    try {
      return await task();
    } finally {
      active -= 1;
      const next = queue.shift();
      if (next) next();
    }
  };
}

/**
 * 执行完整的 4.1 节 Office/WPS 剪贴板图片归并、RTF 受限解析、确定性绑定与去重托管上传流水线。
 */
export async function recoverOfficeImagesFromClipboard(
  html: string,
  rtf: string,
  options: OfficeImageRecoveryOptions = {},
): Promise<OfficeImageRecoveryResult> {
  const extracted = extractAndNormalizeOfficeImageSlots(html);
  const slotOutcomes: OfficeImageRecoveryResult["slotOutcomes"] = new Map();
  const createdBlobUrls: string[] = [];
  const warnings: OfficeImageRecoveryWarning[] = [];

  if (extracted.slots.length === 0) {
    return {
      extracted,
      slotOutcomes,
      warnings,
      recoveredCount: 0,
      placeholderCount: 0,
      uniqueUploadCount: 0,
      createdBlobUrls,
      cancelled: Boolean(options.signal?.aborted),
    };
  }

  const maxSingleBytes =
    typeof options.maxImageSizeBytes === "number" &&
    Number.isFinite(options.maxImageSizeBytes) &&
    options.maxImageSizeBytes > 0
      ? options.maxImageSizeBytes
      : DEFAULT_MAX_IMAGE_BYTES;
  const maxTotalBytes =
    typeof options.maxTotalUploadBytes === "number" &&
    Number.isFinite(options.maxTotalUploadBytes) &&
    options.maxTotalUploadBytes > 0
      ? options.maxTotalUploadBytes
      : DEFAULT_MAX_TOTAL_UPLOAD_BYTES;

  const hasRtfPayload = Boolean(rtf && rtf.trim().length > 0);
  const rtfParsed = hasRtfPayload
    ? parseRtfBodyImages(rtf, {
        ...options.rtfLimits,
        maxSingleImageBytes: options.rtfLimits?.maxSingleImageBytes ?? maxSingleBytes,
        maxTotalDecodedBytes: options.rtfLimits?.maxTotalDecodedBytes ?? maxTotalBytes,
      })
    : { images: [], warnings: [], ambiguous: false, excludedPictureCount: 0 };

  for (const w of rtfParsed.warnings) {
    warnings.push({ code: w.code, message: w.message });
  }

  const plan = bindOfficeSlotsToRtfImages(extracted.slots, rtfParsed.images, {
    rtfAmbiguous: rtfParsed.ambiguous,
    hasRtfPayload,
  });

  const seenWarningKey = new Set(warnings.map((w) => `${w.code}:${w.message}`));
  for (const w of plan.warnings) {
    const key = `${w.code}:${w.message}`;
    if (!seenWarningKey.has(key)) {
      seenWarningKey.add(key);
      warnings.push(w);
    }
  }

  type UploadJob = {
    hash: string;
    bytes: Uint8Array;
    mimeType: "image/png" | "image/jpeg";
    ext: "png" | "jpg";
    seq: number;
  };
  const uniqueJobs = new Map<string, UploadJob>();
  const boundSlots: Array<{ slot: OfficeLogicalImageSlot; hash: string }> = [];
  let accumulatedUploadBytes = 0;
  let seqCounter = 0;

  for (const res of plan.resolutions) {
    if (res.status === "placeholder") {
      slotOutcomes.set(res.slot.markerAttrValue, {
        kind: "placeholder",
        warningCode: res.warningCode,
      });
      continue;
    }

    const { slot, rtfImage } = res;
    const bytes = rtfImage.bytes!;
    const hash = rtfImage.contentHash!;
    const mimeType = rtfImage.mimeType!;
    const ext = rtfImage.detectedFormat === "jpg" ? "jpg" : "png";

    if (bytes.byteLength > maxSingleBytes) {
      const msg = `Image at slot #${slot.index} (${bytes.byteLength}B) exceeds maxImageSizeBytes (${maxSingleBytes}B)`;
      warnings.push({ code: "RTF_IMAGE_TOO_LARGE", message: msg, slotIndex: slot.index });
      slotOutcomes.set(slot.markerAttrValue, {
        kind: "placeholder",
        warningCode: "RTF_IMAGE_TOO_LARGE",
      });
      continue;
    }

    if (!uniqueJobs.has(hash)) {
      if (accumulatedUploadBytes + bytes.byteLength > maxTotalBytes) {
        const msg = `Total image upload bytes exceeded limit (${maxTotalBytes}B) at slot #${slot.index}`;
        warnings.push({
          code: "IMAGE_UPLOAD_TOTAL_LIMIT_EXCEEDED",
          message: msg,
          slotIndex: slot.index,
        });
        slotOutcomes.set(slot.markerAttrValue, {
          kind: "placeholder",
          warningCode: "IMAGE_UPLOAD_TOTAL_LIMIT_EXCEEDED",
        });
        continue;
      }
      accumulatedUploadBytes += bytes.byteLength;
      seqCounter += 1;
      uniqueJobs.set(hash, { hash, bytes, mimeType, ext, seq: seqCounter });
    }

    boundSlots.push({ slot, hash });
  }

  const hashToOutcome = new Map<
    string,
    { ok: true; url: string } | { ok: false; code: OfficeImageRecoveryWarningCode; message: string }
  >();
  const runLimited = createConcurrencyRunner(
    options.uploadConcurrency ?? DEFAULT_UPLOAD_CONCURRENCY,
  );
  const totalUnique = uniqueJobs.size;
  let completedUnique = 0;
  let uniqueUploadCount = 0;
  let cancelledDuringUpload = Boolean(options.signal?.aborted);

  const uploadAllPromise = Promise.all(
    Array.from(uniqueJobs.values()).map((job) =>
      runLimited(async () => {
        if (options.signal?.aborted || cancelledDuringUpload) return;
        try {
          const blobPart = new Uint8Array(job.bytes);
          const file = new File([blobPart], `office-paste-image-${job.seq}.${job.ext}`, {
            type: job.mimeType,
          });
          uniqueUploadCount += 1;

          if (options.uploadImage) {
            const rawUrl = await options.uploadImage(file);
            if (options.signal?.aborted || cancelledDuringUpload) return;
            const safeUrl = normalizeSafeMediaUrl(rawUrl, "image", { surface: "editor" });
            if (!safeUrl) {
              hashToOutcome.set(job.hash, {
                ok: false,
                code: "UNSAFE_IMAGE_URL",
                message: `Rejected unsafe URL returned by uploadImage for image #${job.seq}`,
              });
              return;
            }
            hashToOutcome.set(job.hash, { ok: true, url: safeUrl });
          } else {
            const rawBlobUrl = URL.createObjectURL(file);
            const safeBlobUrl = normalizeSafeMediaUrl(rawBlobUrl, "image", { surface: "editor" });
            if (!safeBlobUrl) {
              URL.revokeObjectURL(rawBlobUrl);
              hashToOutcome.set(job.hash, {
                ok: false,
                code: "UNSAFE_IMAGE_URL",
                message: `Unable to produce safe session blob URL for image #${job.seq}`,
              });
              return;
            }
            if (options.signal?.aborted || cancelledDuringUpload) {
              URL.revokeObjectURL(safeBlobUrl);
              return;
            }
            createdBlobUrls.push(safeBlobUrl);
            hashToOutcome.set(job.hash, { ok: true, url: safeBlobUrl });
          }
        } catch (err) {
          if (options.signal?.aborted || cancelledDuringUpload) return;
          hashToOutcome.set(job.hash, {
            ok: false,
            code: "IMAGE_UPLOAD_FAILED",
            message: `Failed to upload Office pasted image #${job.seq}: ${err instanceof Error ? err.message : String(err)}`,
          });
        } finally {
          completedUnique += 1;
          if (!options.signal?.aborted && !cancelledDuringUpload) {
            options.onProgress?.(completedUnique, totalUnique);
          }
        }
      }),
    ),
  );

  // 与 AbortSignal 实时竞速：慢上传期间一旦用户取消/切预览/销毁立即解除挂起并回收 blob
  if (options.signal) {
    const signal = options.signal;
    if (!signal.aborted && totalUnique > 0) {
      let onAbort: (() => void) | null = null;
      const abortPromise = new Promise<void>((resolve) => {
        onAbort = () => {
          cancelledDuringUpload = true;
          resolve();
        };
        signal.addEventListener("abort", onAbort, { once: true });
      });
      await Promise.race([uploadAllPromise, abortPromise]);
      if (onAbort) signal.removeEventListener("abort", onAbort);
    } else if (!signal.aborted) {
      await uploadAllPromise;
    }
  } else {
    await uploadAllPromise;
  }

  if (options.signal?.aborted || cancelledDuringUpload) {
    revokeOfficeRecoveryBlobUrls(createdBlobUrls);
    createdBlobUrls.length = 0;
    return {
      extracted,
      slotOutcomes: new Map(),
      warnings,
      recoveredCount: 0,
      placeholderCount: extracted.slots.length,
      uniqueUploadCount,
      createdBlobUrls: [],
      cancelled: true,
    };
  }

  let recoveredCount = 0;
  let placeholderCount = extracted.slots.length - boundSlots.length;

  for (const { slot, hash } of boundSlots) {
    const outcome = hashToOutcome.get(hash);
    if (outcome?.ok) {
      recoveredCount += 1;
      slotOutcomes.set(slot.markerAttrValue, {
        kind: "image",
        src: outcome.url,
        alt: slot.alt,
        width: slot.width,
        height: slot.height,
      });
    } else {
      placeholderCount += 1;
      const code: OfficeImageRecoveryWarningCode = outcome?.code ?? "IMAGE_UPLOAD_FAILED";
      const message = outcome?.message ?? `Upload failed for slot #${slot.index}`;
      warnings.push({ code, message, slotIndex: slot.index });
      slotOutcomes.set(slot.markerAttrValue, { kind: "placeholder", warningCode: code });
    }
  }

  return {
    extracted,
    slotOutcomes,
    warnings,
    recoveredCount,
    placeholderCount,
    uniqueUploadCount,
    createdBlobUrls,
    cancelled: false,
  };
}

function buildImgTagHtml(params: {
  src: string;
  alt: string | null;
  width: number | null;
  height: number | null;
}): string {
  const attrs = [`src="${escapeHtml(params.src)}"`];
  if (params.alt) attrs.push(`alt="${escapeHtml(params.alt)}"`);
  if (params.width) attrs.push(`width="${params.width}"`);
  if (params.height) attrs.push(`height="${params.height}"`);
  return `<img ${attrs.join(" ")}>`;
}

const DATA_OFFICE_PASTE_ATTR_RE =
  /data-office-paste-image(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/i;

function buildPlaceholderWithWarning(
  placeholderHtml: string,
  warningCode: OfficeImageRecoveryWarningCode,
): string {
  // 完整匹配带可选值的属性后再追加诊断属性，杜绝 `data-office-paste-image="1"` 被拆成畸形属性
  if (DATA_OFFICE_PASTE_ATTR_RE.test(placeholderHtml)) {
    return placeholderHtml.replace(
      DATA_OFFICE_PASTE_ATTR_RE,
      (matched) => `${matched} data-office-paste-warning="${escapeHtml(warningCode)}"`,
    );
  }
  return placeholderHtml;
}

/**
 * 线性 O(N) 引号感知占位物化器（严守本轮随机 `nonce` 校验，阻断外部手写伪造 `data-ye-office-*` 与 ReDoS）。
 */
export function materializeOfficeImageMarkers(
  cleanedHtml: string,
  recovery: OfficeImageRecoveryResult,
  imagePlaceholderHtml: string,
): string {
  const nonce = recovery.extracted.nonce;
  const slotPrefix = `${nonce}:slot:`;
  const extPrefix = `${nonce}:ext:`;

  const externalMap = new Map<string, PreservedExternalImage>(
    recovery.extracted.preservedExternalImages.map((item) => [item.markerAttrValue, item]),
  );

  const htmlLower = cleanedHtml.toLowerCase();
  const scanHints = {
    lastGt: cleanedHtml.lastIndexOf(">"),
    lastDoubleQuote: cleanedHtml.lastIndexOf('"'),
    lastSingleQuote: cleanedHtml.lastIndexOf("'"),
  };
  const out: string[] = [];
  let cursor = 0;

  while (cursor < cleanedHtml.length) {
    const lt = htmlLower.indexOf("<span", cursor);
    if (lt < 0 || lt > scanHints.lastGt) {
      out.push(cleanedHtml.slice(cursor));
      break;
    }

    const afterName = cleanedHtml.charCodeAt(lt + 5);
    const isSpanBoundary =
      afterName === 32 ||
      afterName === 9 ||
      afterName === 10 ||
      afterName === 13 ||
      afterName === 62 ||
      afterName === 47;
    if (!isSpanBoundary) {
      out.push(cleanedHtml.slice(cursor, lt + 5));
      cursor = lt + 5;
      continue;
    }

    const tag = parseOpenTagAt(cleanedHtml, lt, scanHints);
    if (!tag || tag.tagName !== "span") {
      out.push(cleanedHtml.slice(cursor, lt + 5));
      cursor = lt + 5;
      continue;
    }

    const extVal = tag.attrs.get("data-ye-office-ext");
    const slotVal = tag.attrs.get("data-ye-office-slot");
    const validExt = Boolean(extVal && extVal.startsWith(extPrefix));
    const validSlot = Boolean(slotVal && slotVal.startsWith(slotPrefix));

    if (!validExt && !validSlot) {
      out.push(cleanedHtml.slice(cursor, tag.end));
      cursor = tag.end;
      continue;
    }

    // 确认紧随空内容后的 `</span>` 闭合标签
    let closePos = tag.end;
    while (closePos < cleanedHtml.length) {
      const c = cleanedHtml.charCodeAt(closePos);
      if (c === 32 || c === 9 || c === 10 || c === 13) {
        closePos += 1;
      } else {
        break;
      }
    }
    if (!htmlLower.startsWith("</span>", closePos)) {
      out.push(cleanedHtml.slice(cursor, tag.end));
      cursor = tag.end;
      continue;
    }

    out.push(cleanedHtml.slice(cursor, lt));

    if (validExt && extVal) {
      const ext = externalMap.get(extVal);
      if (ext) out.push(buildImgTagHtml(ext));
    } else if (validSlot && slotVal) {
      const outcome = recovery.slotOutcomes.get(slotVal);
      if (!outcome) {
        out.push(imagePlaceholderHtml);
      } else if (outcome.kind === "image") {
        out.push(buildImgTagHtml(outcome));
      } else {
        out.push(buildPlaceholderWithWarning(imagePlaceholderHtml, outcome.warningCode));
      }
    }

    cursor = closePos + 7; // "</span>".length
  }

  return out.join("");
}
