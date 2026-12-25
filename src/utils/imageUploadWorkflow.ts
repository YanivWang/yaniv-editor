/**
 * 统一受控图片导入工作流（闭环 H10）：
 * 收口「工具栏选图 + 拖拽落点 (`handleDrop`) + 剪贴板粘贴 (`handlePaste`)」三条入口至单一实例级上传管线。
 *
 * 安全与一致性契约：
 * 1. MIME 白名单与大小上限前置校验（拒绝 `image/svg+xml` 防存储型 XSS，默认单张上限 10 MB 可配）；
 * 2. 统一现取最新 `getUploadImage()` 回调：已配置时经 `normalizeSafeMediaUrl(..., "image")` 校验返回值；
 *    未配置时走 `URL.createObjectURL(file)` `blob:` 本地会话预览并在实例 portal 提示未配置上传器（严禁直塞 Base64 DataURL）；
 * 3. 上传异步挂起期间监听实例 `transaction` 实时映射插入位置区间 `[mappedFrom, mappedTo]`，不覆盖用户并发新输入的文本；
 * 4. 绑定 `(editor, isSessionActive, isEditable)` 取消保护：若中途编辑器销毁、Session 重建或切至 `preview` 只读态，
 *    立即丢弃（并回收临时 `blob:` URL）；
 * 5. 严格校验 ProseMirror 插入命令真实返回值后才标记 `ok: true`。
 */
import type { MediaUploadHandler } from "@/core/editorTypes";
import { showOverlayNotice, showOverlayToast } from "@/core/overlayFeedback";
import { EDITOR_ROOT_CLASS, OVERLAY_PORTAL_CLASS } from "@/core/overlayPortal";
import { insertBlockMediaAndSelect } from "@/utils/blockMediaSelection";
import { normalizeSafeMediaUrl } from "@/utils/safeUrl";

import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";

export const DEFAULT_MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
]);

const ALLOWED_IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|bmp)$/i;

export type ImageUploadFailureReason =
  | "invalid-mime"
  | "file-too-large"
  | "upload-error"
  | "cancelled"
  | "schema-missing"
  | "insert-rejected";

export interface ImageUploadWorkflowResult {
  ok: boolean;
  url?: string;
  reason?: ImageUploadFailureReason;
}

export function isSupportedImageFile(file: File): boolean {
  const mime = (file.type || "").trim().toLowerCase();
  if (mime === "image/svg+xml" || mime.includes("svg")) {
    return false;
  }
  if (mime && ALLOWED_IMAGE_MIMES.has(mime)) {
    return true;
  }
  if (!mime && file.name && ALLOWED_IMAGE_EXT_RE.test(file.name)) {
    return true;
  }
  return false;
}

export function validateImageFile(
  file: File,
  maxBytes = DEFAULT_MAX_IMAGE_BYTES,
): { valid: true } | { valid: false; reason: "invalid-mime" | "file-too-large" } {
  if (!isSupportedImageFile(file)) {
    return { valid: false, reason: "invalid-mime" };
  }
  const effectiveLimit =
    typeof maxBytes === "number" && Number.isFinite(maxBytes) && maxBytes > 0
      ? maxBytes
      : DEFAULT_MAX_IMAGE_BYTES;
  if (file.size > effectiveLimit) {
    return { valid: false, reason: "file-too-large" };
  }
  return { valid: true };
}

function tryResolvePortal(
  editor: Editor | null | undefined,
  explicitPortal?: HTMLElement | null,
): HTMLElement | null {
  if (explicitPortal?.isConnected) return explicitPortal;
  if (!editor || editor.isDestroyed) return null;
  try {
    const dom = editor.view?.dom;
    const root = dom?.closest?.(`.${EDITOR_ROOT_CLASS}`);
    const portal = root?.querySelector(`:scope > .${OVERLAY_PORTAL_CLASS}`);
    return portal instanceof HTMLElement ? portal : null;
  } catch {
    return null;
  }
}

export interface ExecuteImageUploadSharedOptions {
  editor: Editor | null | undefined;
  upload?: MediaUploadHandler;
  maxBytes?: number;
  /** 初始插入位置区间；省略时取发起时刻的当前选区 `{ from, to }` */
  initialRange?: { from: number; to: number };
  /** 会话存活与可编辑守卫（默认检查 `!editor.isDestroyed && editor.isEditable`） */
  isEditable?: () => boolean;
  isSessionActive?: () => boolean;
  translate?: (key: string) => string;
  overlayPortal?: HTMLElement | null;
  /** 成功插入会话本地预览 `blob:` URL 后登记至 EditorShell，供组件卸载时统一 `URL.revokeObjectURL` */
  registerSessionBlobUrl?: ((blobUrl: string) => void) | null;
}

export interface ExecuteImageUploadOptions extends ExecuteImageUploadSharedOptions {
  file: File;
}

export interface ExecuteImageBatchUploadOptions extends ExecuteImageUploadSharedOptions {
  files: ReadonlyArray<File>;
}

/**
 * 批量有序图片上传工作流：
 * 在同步发起时刻挂载唯一 `transaction` 游标跟踪器，外部并发编辑自动映射偏移，
 * 内部每张图片落盘后用 `mapping.map(to, 1)` 将游标推进至刚插入图片的正后方，
 * 确保批量粘贴 / 批量拖入 / 多选上传严格保持 `[file_0, file_1, ...]` 原始顺序且不覆盖用户并发新打字。
 */
export async function executeImageBatchUploadWorkflow(
  options: ExecuteImageBatchUploadOptions,
): Promise<ImageUploadWorkflowResult[]> {
  const { editor, files, upload, maxBytes, translate } = options;
  if (!files.length) return [];

  const portal = tryResolvePortal(editor, options.overlayPortal);
  const t = (key: string) => translate?.(key) ?? key;

  const checkEditable = () =>
    options.isEditable
      ? options.isEditable()
      : Boolean(editor && !editor.isDestroyed && editor.isEditable);
  const checkActive = () =>
    options.isSessionActive ? options.isSessionActive() : Boolean(editor && !editor.isDestroyed);

  if (!editor || !checkActive() || !checkEditable()) {
    return files.map(() => ({ ok: false, reason: "cancelled" as const }));
  }

  let cursorFrom = options.initialRange?.from ?? editor.state.selection.from;
  let cursorTo = options.initialRange?.to ?? editor.state.selection.to;
  let isInternalInsert = false;
  let internalInsertTargetEnd = cursorTo;

  const onTransaction = ({ transaction }: { transaction: Transaction }) => {
    if (!transaction.docChanged) return;
    if (isInternalInsert) {
      // 追踪本次插入实际写入切片的结束位置（支持块级 image 插入段落后或替换空段），
      // 确保下一张图片严格紧接刚插入图片的正后方正序排布
      let afterInserted = transaction.mapping.map(internalInsertTargetEnd, 1);
      for (let i = transaction.steps.length - 1; i >= 0; i -= 1) {
        const map = transaction.mapping.maps[i];
        let stepEnd: number | null = null;
        map.forEach((_oldStart, _oldEnd, _newStart, newEnd) => {
          stepEnd = newEnd;
        });
        if (stepEnd !== null) {
          afterInserted = transaction.mapping.slice(i + 1).map(stepEnd, 1);
          break;
        }
      }
      cursorFrom = afterInserted;
      cursorTo = afterInserted;
      return;
    }
    cursorFrom = transaction.mapping.map(cursorFrom, 1);
    cursorTo = transaction.mapping.map(cursorTo, -1);
    if (cursorTo < cursorFrom) {
      cursorTo = cursorFrom;
    }
  };

  editor.on("transaction", onTransaction);

  const results: ImageUploadWorkflowResult[] = [];
  let warnedUnconfigured = false;

  try {
    for (const file of files) {
      if (editor.isDestroyed || !checkActive() || !checkEditable()) {
        results.push({ ok: false, reason: "cancelled" });
        continue;
      }

      const validation = validateImageFile(file, maxBytes);
      if (!validation.valid) {
        const livePortal = tryResolvePortal(editor, options.overlayPortal) ?? portal;
        if (livePortal) {
          const msgKey =
            validation.reason === "invalid-mime"
              ? "messages.invalidImageFormat"
              : "messages.imageTooLarge";
          showOverlayToast(livePortal, { content: t(msgKey), kind: "error" });
        }
        results.push({ ok: false, reason: validation.reason });
        continue;
      }

      let createdBlobUrl: string | null = null;
      try {
        let resolvedUrl: string;
        if (upload) {
          const rawUrl = await upload(file);
          const safeUrl = normalizeSafeMediaUrl(rawUrl, "image");
          if (!safeUrl) {
            throw new Error("Unsafe image URL returned by uploadImage handler");
          }
          resolvedUrl = safeUrl;
        } else {
          const livePortal = tryResolvePortal(editor, options.overlayPortal) ?? portal;
          if (livePortal && !warnedUnconfigured) {
            warnedUnconfigured = true;
            showOverlayNotice(livePortal, {
              message: t("messages.imageUploadNotConfigured"),
              kind: "warning",
              duration: 5,
            });
          }
          const rawBlobUrl = URL.createObjectURL(file);
          createdBlobUrl = rawBlobUrl;
          const safeBlobUrl = normalizeSafeMediaUrl(rawBlobUrl, "image");
          if (!safeBlobUrl) {
            throw new Error("Unsafe image blob URL");
          }
          resolvedUrl = safeBlobUrl;
        }

        if (editor.isDestroyed || !checkActive() || !checkEditable()) {
          if (createdBlobUrl) {
            URL.revokeObjectURL(createdBlobUrl);
          }
          results.push({ ok: false, reason: "cancelled" });
          continue;
        }

        if (!editor.state.schema.nodes.image) {
          if (createdBlobUrl) {
            URL.revokeObjectURL(createdBlobUrl);
          }
          results.push({ ok: false, reason: "schema-missing" });
          continue;
        }

        const docSize = editor.state.doc.content.size;
        const from = Math.max(0, Math.min(cursorFrom, docSize));
        const to = Math.max(from, Math.min(cursorTo, docSize));

        internalInsertTargetEnd = to;
        isInternalInsert = true;
        let inserted = false;
        try {
          inserted = editor
            .chain()
            .command(({ tr, commands }) =>
              insertBlockMediaAndSelect(
                { tr, commands },
                { type: "image", attrs: { src: resolvedUrl } },
                { from, to },
                "image",
              ),
            )
            .run();
        } finally {
          isInternalInsert = false;
        }

        if (!inserted) {
          if (createdBlobUrl) {
            URL.revokeObjectURL(createdBlobUrl);
          }
          const livePortal = tryResolvePortal(editor, options.overlayPortal) ?? portal;
          if (livePortal) {
            showOverlayToast(livePortal, {
              content: t("messages.imageUploadFailed"),
              kind: "error",
            });
          }
          results.push({ ok: false, reason: "insert-rejected" });
          continue;
        }

        if (createdBlobUrl) {
          options.registerSessionBlobUrl?.(createdBlobUrl);
        }
        results.push({ ok: true, url: resolvedUrl });
      } catch (err) {
        if (createdBlobUrl) {
          URL.revokeObjectURL(createdBlobUrl);
        }
        console.error("[imageUploadWorkflow] upload failed:", err);
        const livePortal = tryResolvePortal(editor, options.overlayPortal);
        if (livePortal) {
          showOverlayToast(livePortal, { content: t("messages.imageUploadFailed"), kind: "error" });
        }
        results.push({ ok: false, reason: "upload-error" });
      }
    }

    return results;
  } finally {
    if (!editor.isDestroyed) {
      editor.off("transaction", onTransaction);
    }
  }
}

export async function executeImageUploadWorkflow(
  options: ExecuteImageUploadOptions,
): Promise<ImageUploadWorkflowResult> {
  const { file, ...rest } = options;
  const [result] = await executeImageBatchUploadWorkflow({
    ...rest,
    files: [file],
  });
  return result ?? { ok: false, reason: "cancelled" };
}
