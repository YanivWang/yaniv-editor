/**
 * 受限安全 Word（`.docx`）导入工具。
 *
 * 端到端安全与一致性契约（v0.5.0 批次 4）：
 * 1. 前置纯 TS ZIP 与图片头预扫描（`inspectDocxZipSecurity`），在进入 `mammoth` 前阻断 ZIP 炸弹与像素炸弹 OOM；
 * 2. 通过 `mammoth.images.imgElement` 按受控并发度（默认 3）接入实例统一图片上传管线（配置 `uploadImage` 则托管上传并经
 *    `normalizeSafeMediaUrl` 校验；未配置则走会话级 `blob:` URL 并登记 `registerSessionBlobUrl`；异常/超限单图降级告警）；
 * 3. `mammoth` 产出的 HTML 统一经同构 `sanitizeHtmlToHast` 安全清洗后再精准还原本次受信任的会话 `blob:` 占位；
 * 4. 写入文档走前后 `closeHistory` 封口的单笔可撤销替换事务，硬校验 `editor.isEditable` 与真实变更回执 `committed`。
 */
import { closeHistory } from "@tiptap/pm/history";
import { DOMParser as PMDOMParser, Slice } from "@tiptap/pm/model";
import { Selection } from "@tiptap/pm/state";

import { serializeHastToHtml } from "@/content/hastParser";
import { sanitizeHtmlToHast } from "@/content/sanitize";
import type { MediaUploadHandler } from "@/core/editorTypes";
import { ALLOWED_IMAGE_MIMES, DEFAULT_MAX_IMAGE_BYTES } from "@/utils/imageUploadWorkflow";
import { loadMammothPeer, type MammothImageElementInput } from "@/utils/optionalPeer";
import { normalizeSafeMediaUrl } from "@/utils/safeUrl";

import {
  detectImageFormatFromBytes,
  inspectDocxZipSecurity,
  type DocxZipGuardLimits,
} from "./docxZipGuard";

import type { Editor } from "@tiptap/core";
import type { Root, RootContent } from "hast";

export {
  DocxSecurityGuardError,
  inspectDocxZipSecurity,
  isDocxSecurityGuardError,
  type DocxGuardErrorCode,
  type DocxZipGuardLimits,
  type DocxZipInspectionReport,
} from "./docxZipGuard";

export type WordImportWarningCode =
  | "IMAGE_UNSUPPORTED_FORMAT"
  | "IMAGE_TOO_LARGE"
  | "IMAGE_UPLOAD_FAILED"
  | "UNSAFE_IMAGE_URL"
  | "MAMMOTH_WARNING";

export interface WordImportWarning {
  code: WordImportWarningCode;
  message: string;
}

export type WordImportMode = "insert" | "replace";

export interface WordImportOptions {
  /** 写入模式：`replace` 替换整篇文档（默认），`insert` 在选区/光标处插入 */
  mode?: WordImportMode;
  /** `insert` 模式下可选指定写入选区（如打开文件选择器前快照的光标区间）；缺省取当前选区 */
  selection?: { from: number; to: number };
  /** 可选业务图片上传处理器；未传时自动降级为可回收的会话级 `blob:` 预览 URL */
  uploadImage?: MediaUploadHandler;
  /** 单张嵌入图片体积上限（默认 10 MB） */
  maxImageSizeBytes?: number;
  /** 会话级 `blob:` URL 登记器（组件卸载时由 EditorShell 统一 `URL.revokeObjectURL`） */
  registerSessionBlobUrl?: ((blobUrl: string) => void) | null;
  /** 嵌入图片上传并发上限（默认 3） */
  imageConcurrency?: number;
  /** ZIP 与图片像素预扫描安全阈值覆写 */
  zipGuardLimits?: DocxZipGuardLimits;
  /** 可选取消信号（组件卸载或用户中止时停止后续传图并回收临时 `blob:` URL） */
  signal?: AbortSignal;
}

export interface WordImportResult {
  html: string;
  messages: string[];
  warnings: WordImportWarning[];
  /** 是否真实提交写入了编辑器文档（仅 `importWordFile` 返回） */
  committed?: boolean;
  /** 本次转换生成的会话级 `blob:` URL 列表（未提交或取消时由调用方调用 `revokeWordImportBlobUrls` 回收） */
  createdBlobUrls?: string[];
}

const DOCX_STYLE_MAP = [
  "p[style-name='Heading 1'] => h1:fresh",
  "p[style-name='Heading 2'] => h2:fresh",
  "p[style-name='Heading 3'] => h3:fresh",
  "p[style-name='Heading 4'] => h4:fresh",
  "p[style-name='Heading 5'] => h5:fresh",
  "p[style-name='Heading 6'] => h6:fresh",
];

const BLOB_PLACEHOLDER_ORIGIN = "https://yaniv-docx-media.invalid/";
const DEFAULT_IMAGE_CONCURRENCY = 3;

function createImportPlaceholderNonce(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/bmp": "bmp",
};

const FORMAT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
};

export function revokeWordImportBlobUrls(urls: readonly string[] | undefined): void {
  if (!urls || urls.length === 0 || typeof URL === "undefined" || !URL.revokeObjectURL) return;
  for (const url of urls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // 静默忽略已失效的 blob 句柄
    }
  }
}

function createConcurrencyLimiter(limit: number) {
  const max = Math.max(1, Math.trunc(limit) || DEFAULT_IMAGE_CONCURRENCY);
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

function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof atob === "function") {
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  }
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(base64, "base64"));
  }
  return new Uint8Array(0);
}

async function readMammothImageBytes(image: MammothImageElementInput): Promise<Uint8Array> {
  if (typeof image.readAsArrayBuffer === "function") {
    const ab = await image.readAsArrayBuffer();
    return new Uint8Array(ab);
  }
  if (typeof image.readAsBase64String === "function") {
    return base64ToUint8Array(await image.readAsBase64String());
  }
  const raw = await image.read("base64");
  if (typeof raw === "string") return base64ToUint8Array(raw);
  if (raw instanceof Uint8Array) return raw;
  return new Uint8Array(raw);
}

function restoreTrustedBlobPlaceholders(
  children: RootContent[],
  blobPlaceholderMap: Map<string, string>,
): void {
  for (const node of children) {
    if (node.type !== "element") continue;
    const el = node;
    if (el.tagName === "img" && typeof el.properties?.src === "string") {
      const replacement = blobPlaceholderMap.get(el.properties.src);
      if (replacement) {
        el.properties.src = replacement;
      }
    }
    if (el.children?.length) {
      restoreTrustedBlobPlaceholders(el.children, blobPlaceholderMap);
    }
  }
}

function sanitizeImportedDocxHtml(
  rawHtml: string,
  blobPlaceholderMap: Map<string, string>,
): string {
  const cleanTree: Root = sanitizeHtmlToHast(rawHtml);
  if (blobPlaceholderMap.size > 0) {
    restoreTrustedBlobPlaceholders(cleanTree.children, blobPlaceholderMap);
  }
  return serializeHastToHtml(cleanTree);
}

/**
 * 将 `.docx` 文件经安全预扫描、受控图片管线与同构 HAST 清洗转换为安全 HTML。
 */
export async function convertWordToHtml(
  file: File,
  options: WordImportOptions = {},
): Promise<WordImportResult> {
  const arrayBuffer = await file.arrayBuffer();
  await inspectDocxZipSecurity(arrayBuffer, options.zipGuardLimits);

  if (options.signal?.aborted) {
    return { html: "", messages: [], warnings: [], createdBlobUrls: [] };
  }

  const mammoth = await loadMammothPeer();
  const warnings: WordImportWarning[] = [];
  const createdBlobUrls: string[] = [];
  const blobPlaceholderMap = new Map<string, string>();
  const importNonce = createImportPlaceholderNonce();
  const limiter = createConcurrencyLimiter(options.imageConcurrency ?? DEFAULT_IMAGE_CONCURRENCY);
  const maxBytes =
    typeof options.maxImageSizeBytes === "number" &&
    Number.isFinite(options.maxImageSizeBytes) &&
    options.maxImageSizeBytes > 0
      ? options.maxImageSizeBytes
      : DEFAULT_MAX_IMAGE_BYTES;
  let imageSeq = 0;

  const convertImage =
    typeof mammoth.images?.imgElement === "function"
      ? mammoth.images.imgElement((image) =>
          limiter(async () => {
            if (options.signal?.aborted) return {};
            const seq = (imageSeq += 1);
            try {
              const bytes = await readMammothImageBytes(image);
              if (options.signal?.aborted) return {};
              if (bytes.byteLength === 0) return {};

              if (bytes.byteLength > maxBytes) {
                warnings.push({
                  code: "IMAGE_TOO_LARGE",
                  message: `Embedded image #${seq} (${bytes.byteLength} bytes) exceeds limit ${maxBytes} bytes`,
                });
                return {};
              }

              // 仅信任真实字节魔数命中的光栅图片格式，严禁在魔数失败或 SVG 时回退信任不可信的 declaredMime
              const detectedFmt = detectImageFormatFromBytes(bytes);
              const declaredMime = (image.contentType ?? "").trim().toLowerCase();
              const resolvedMime = detectedFmt ? (FORMAT_TO_MIME[detectedFmt] ?? "") : "";

              if (!resolvedMime || !ALLOWED_IMAGE_MIMES.has(resolvedMime)) {
                warnings.push({
                  code: "IMAGE_UNSUPPORTED_FORMAT",
                  message: `Skipped unsupported embedded image #${seq} (${detectedFmt || declaredMime || "unknown"})`,
                });
                return {};
              }

              const ext = MIME_TO_EXT[resolvedMime] ?? "png";
              const imgFile = new File([bytes], `word-image-${seq}.${ext}`, {
                type: resolvedMime,
              });

              let finalSrc = "";
              if (options.uploadImage) {
                const rawUploaded = await options.uploadImage(imgFile);
                if (options.signal?.aborted) return {};
                const safeUploaded = normalizeSafeMediaUrl(rawUploaded, "image", {
                  surface: "editor",
                });
                if (!safeUploaded) {
                  warnings.push({
                    code: "UNSAFE_IMAGE_URL",
                    message: `Rejected unsafe image URL returned for embedded image #${seq}`,
                  });
                  return {};
                }
                if (/^blob:/i.test(safeUploaded)) {
                  const placeholder = `${BLOB_PLACEHOLDER_ORIGIN}${importNonce}/img-${seq}`;
                  blobPlaceholderMap.set(placeholder, safeUploaded);
                  finalSrc = placeholder;
                } else {
                  finalSrc = safeUploaded;
                }
              } else {
                const rawBlobUrl = URL.createObjectURL(imgFile);
                const safeBlobUrl = normalizeSafeMediaUrl(rawBlobUrl, "image", {
                  surface: "editor",
                });
                if (!safeBlobUrl) {
                  URL.revokeObjectURL(rawBlobUrl);
                  warnings.push({
                    code: "UNSAFE_IMAGE_URL",
                    message: `Unable to create safe session blob URL for embedded image #${seq}`,
                  });
                  return {};
                }
                createdBlobUrls.push(safeBlobUrl);
                const placeholder = `${BLOB_PLACEHOLDER_ORIGIN}${importNonce}/img-${seq}`;
                blobPlaceholderMap.set(placeholder, safeBlobUrl);
                finalSrc = placeholder;
              }

              const attrs: Record<string, string> = { src: finalSrc };
              if (image.altText) attrs.alt = image.altText;
              return attrs;
            } catch (err) {
              warnings.push({
                code: "IMAGE_UPLOAD_FAILED",
                message: `Failed to process embedded image #${seq}: ${err instanceof Error ? err.message : String(err)}`,
              });
              return {};
            }
          }),
        )
      : undefined;

  let result: { value: string; messages: Array<{ message: string }> };
  try {
    result = await mammoth.convertToHtml(
      { arrayBuffer },
      convertImage ? { styleMap: DOCX_STYLE_MAP, convertImage } : { styleMap: DOCX_STYLE_MAP },
    );
  } catch (err) {
    revokeWordImportBlobUrls(createdBlobUrls);
    throw err;
  }

  if (options.signal?.aborted) {
    revokeWordImportBlobUrls(createdBlobUrls);
    return { html: "", messages: [], warnings, createdBlobUrls: [] };
  }

  const html = sanitizeImportedDocxHtml(result.value, blobPlaceholderMap);
  const messages = result.messages.map((m) => m.message);
  for (const message of messages) {
    warnings.push({ code: "MAMMOTH_WARNING", message });
  }

  return {
    html,
    messages,
    warnings,
    createdBlobUrls,
  };
}

/**
 * 将已清洗的 DOCX HTML 以**单步可撤销原子事务**写入编辑器文档（前后 `closeHistory` 封口）。
 *
 * - 严禁走清空 Undo 栈的受控同步通道；
 * - 硬校验实例存活、`isEditable` 以及 `editor.state.doc !== prevDoc` 真实提交回执；
 * - 若提交成功则向实例登记 `createdBlobUrls`；若提交失败/被拦截则立即回收临时 `blob:` 句柄。
 */
export function commitImportedWordHtml(
  editor: Editor,
  html: string,
  options?: {
    mode?: WordImportMode;
    selection?: { from: number; to: number };
    createdBlobUrls?: readonly string[];
    registerSessionBlobUrl?: ((blobUrl: string) => void) | null;
  },
): boolean {
  if (
    !editor ||
    editor.isDestroyed ||
    !editor.isEditable ||
    !editor.view?.editable ||
    !html.trim()
  ) {
    revokeWordImportBlobUrls(options?.createdBlobUrls);
    return false;
  }

  const mode: WordImportMode = options?.mode ?? "replace";
  const parsedDom = new DOMParser().parseFromString(html, "text/html");
  const pmParser = PMDOMParser.fromSchema(editor.state.schema);
  const parsedDoc = pmParser.parse(parsedDom.body);

  const prevDoc = editor.state.doc;
  const prevState = editor.state;
  const tr = closeHistory(editor.state.tr);

  if (mode === "insert") {
    const slice = new Slice(parsedDoc.content, 0, 0);
    const maxPos = editor.state.doc.content.size;
    const fallbackFrom = editor.state.selection.from;
    const fallbackTo = editor.state.selection.to;
    const rawFrom =
      typeof options?.selection?.from === "number" && Number.isFinite(options.selection.from)
        ? Math.trunc(options.selection.from)
        : fallbackFrom;
    const rawTo =
      typeof options?.selection?.to === "number" && Number.isFinite(options.selection.to)
        ? Math.trunc(options.selection.to)
        : fallbackTo;
    const from = Math.max(0, Math.min(Math.min(rawFrom, rawTo), maxPos));
    const to = Math.max(from, Math.min(Math.max(rawFrom, rawTo), maxPos));
    tr.replaceRange(from, to, slice);

    let insertedEnd: number | null = null;
    for (let i = 0; i < tr.mapping.maps.length; i += 1) {
      tr.mapping.maps[i].forEach((_oldStart, _oldEnd, _newStart, newEnd) => {
        insertedEnd = newEnd;
      });
    }
    if (insertedEnd !== null) {
      const clampedEnd = Math.max(0, Math.min(insertedEnd, tr.doc.content.size));
      tr.setSelection(Selection.near(tr.doc.resolve(clampedEnd), -1));
    }
    tr.scrollIntoView();
  } else {
    tr.replaceWith(0, editor.state.doc.content.size, parsedDoc.content).scrollIntoView();
  }
  editor.view.dispatch(tr);

  const committed =
    !editor.isDestroyed && editor.state !== prevState && editor.state.doc !== prevDoc;
  if (!committed) {
    revokeWordImportBlobUrls(options?.createdBlobUrls);
    return false;
  }

  // 后置 closeHistory 封口：防止导入后紧随其后的正常打字并入同一次 Undo 历史分组
  editor.view?.dispatch(closeHistory(editor.state.tr).setMeta("addToHistory", false));

  if (options?.createdBlobUrls && options.registerSessionBlobUrl) {
    for (const url of options.createdBlobUrls) {
      options.registerSessionBlobUrl(url);
    }
  }
  return true;
}

/**
 * 导入 Word 文件到编辑器（安全预扫描 + 并发图片处理 + 清洗 + 单步可撤销写入）。
 */
export async function importWordFile(
  editor: Editor,
  file: File,
  options: WordImportOptions = {},
): Promise<WordImportResult> {
  const result = await convertWordToHtml(file, options);
  if (!result.html) {
    revokeWordImportBlobUrls(result.createdBlobUrls);
    return { ...result, committed: false };
  }

  const committed = commitImportedWordHtml(editor, result.html, {
    mode: options.mode,
    selection: options.selection,
    createdBlobUrls: result.createdBlobUrls,
    registerSessionBlobUrl: options.registerSessionBlobUrl,
  });

  return { ...result, committed };
}
