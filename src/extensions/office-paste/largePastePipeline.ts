/**
 * 超长文档粘贴前置拦截、后台时间片解析与单事务原子提交管线（v0.5.0 批次 4 · 闭环 B8/B9/M2）。
 *
 * 核心不变量：
 * 1. 在 `handleDOMEvents.paste` 同步入口以 O(1) 字符长度阈值拦截，同步快照剪贴板数据并 `preventDefault()`，
 *    彻底绕开 `prosemirror-view` 同步全量 `parseFromClipboard` 对主线程的长任务阻塞；
 * 2. 后台按时间片（每片 `<= 12ms`）在离屏内存中解析顶层完整块（整张 `<table>` 与整棵 `<ul>/<ol>` 永不拆碎，
 *    确保 `rowspan`/`colspan` 与嵌套列表 100% 闭合），并在实例 `overlayPortal` 内呈现可取消进度浮层（内联 `var(--ye-*)` 零全局 CSS 增重）；
 * 3. 中途取消、切入只读态或实例销毁/重建时立即中止并丢弃内存 `Slice`（文档 0 半截脏数据、宿主 0 残缺 `update` 事件）；
 * 4. 解析完成后硬校验存活与 `isEditable`，恢复实时映射后的 `SelectionBookmark`，以唯一一笔 `closeHistory` 事务 + 后置封口原子提交，
 *    实测后台总耗时跨过 `newGroupDelay = 500ms` 后仍满足 1 次 Undo 100% 撤回、1 次 Redo 100% 重做。
 */
import { closeHistory } from "@tiptap/pm/history";
import {
  DOMParser as PMDOMParser,
  Fragment,
  Slice,
  type Node as ProseMirrorNode,
} from "@tiptap/pm/model";

import type { MediaUploadHandler } from "@/core/editorTypes";
import { resolveOverlayPortalFromNode } from "@/core/overlayPortal";

import {
  materializeOfficeImageMarkers,
  recoverOfficeImagesFromClipboard,
  revokeOfficeRecoveryBlobUrls,
  type OfficeImageRecoveryWarning,
} from "./officeImageRecovery";
import {
  applyOfficeHtmlTransforms,
  mergeOfficeHtmlTransforms,
  type OfficeHtmlTransformsConfig,
} from "./pipeline";
import { prepareExcelTableFromDocument } from "./transform/excel";
import { hasImageInPastePayload, isOfficeHtml } from "./utils";

import type { RtfParserLimits } from "./rtfImageParser";
import type { Editor } from "@tiptap/core";
import type { SelectionBookmark, Transaction } from "@tiptap/pm/state";

export const DEFAULT_LARGE_PASTE_THRESHOLD_CHARS = 64 * 1024;
export const DEFAULT_LARGE_PASTE_SLICE_BUDGET_MS = 12;

export interface LargePasteSnapshot {
  html: string;
  plainText: string;
  /** 可选同步快照的 `text/rtf` / `application/rtf` 原始流（用于 4.1 节保守图片恢复） */
  rtf?: string;
  inCodeContext: boolean;
}

export interface LargePastePipelineOptions {
  editor: Editor;
  snapshot: LargePasteSnapshot;
  imagePlaceholderHtml: string;
  htmlTransforms?: Partial<OfficeHtmlTransformsConfig>;
  /** 是否在超长 HTML 路径中同步兼容 Excel 表格样式提取（默认 true） */
  excelTablePaste?: boolean;
  sliceBudgetMs?: number;
  /** 可选每时间片最小让出延迟（默认 0，供单测/E2E 精确跨越 `newGroupDelay = 500ms` 验证单步 Undo） */
  minChunkDelayMs?: number;
  /** 可选业务图片上传处理器（用于 RTF 图片保守恢复） */
  uploadImage?: MediaUploadHandler;
  /** 单张图片体积上限（默认 10 MB） */
  maxImageSizeBytes?: number;
  /** 单次粘贴图片累计上传上限（默认 32 MB） */
  maxTotalImageUploadBytes?: number;
  /** 会话级 `blob:` URL 登记器（组件卸载时统一 `URL.revokeObjectURL`） */
  registerSessionBlobUrl?: ((blobUrl: string) => void) | null;
  /** 受限 RTF 解析阈值覆写 */
  rtfLimits?: RtfParserLimits;
  /** 是否同步立即挂载进度浮层（超长粘贴默认 true；短文档仅 RTF 传图可设 false 延迟防闪烁） */
  showProgressImmediately?: boolean;
  /** 仅当本次粘贴存在未能恢复而降级占位的图片槽位时触发（通知宿主弹出温和提示） */
  onImageRecoveryFallback?: () => void;
  getLocaleText?: (key: string, params?: Record<string, string | number>) => string;
  onSettled?: (result: LargePasteOutcome) => void;
}

export interface LargePasteOutcome {
  status: "committed" | "cancelled" | "rejected" | "empty";
  chunksProcessed: number;
  elapsedMs: number;
  /** 4.1 节 RTF 保守恢复成功写入文档的图片数 */
  recoveredImages?: number;
  /** 4.1 节因失配/矢量图/上传失败等降级占位的图片槽位数 */
  placeholderImages?: number;
  /** 经同图内容哈希去重后的实际上传次数 */
  uniqueUploads?: number;
  /** 结构化恢复与解析诊断告警列表 */
  warnings?: OfficeImageRecoveryWarning[];
}

export interface ActiveLargePasteTask {
  cancel: () => void;
  readonly done: Promise<LargePasteOutcome>;
}

/** O(1) 大文档阈值判定（不跑任何正则或 DOM 构造） */
export function shouldInterceptLargePaste(
  html: string,
  plainText: string,
  thresholdChars = DEFAULT_LARGE_PASTE_THRESHOLD_CHARS,
): boolean {
  const limit =
    typeof thresholdChars === "number" && Number.isFinite(thresholdChars) && thresholdChars > 0
      ? thresholdChars
      : DEFAULT_LARGE_PASTE_THRESHOLD_CHARS;
  return html.length >= limit || plainText.length >= limit;
}

function yieldMainThread(minDelayMs: number): Promise<void> {
  if (minDelayMs > 0) {
    return new Promise((resolve) => setTimeout(resolve, minDelayMs));
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function formatText(
  getLocaleText: LargePastePipelineOptions["getLocaleText"],
  key: string,
  fallback: string,
  params?: Record<string, string | number>,
): string {
  const translated = getLocaleText?.(key, params);
  if (translated && translated !== key) {
    if (!params) return translated;
    return translated.replace(/\{(\w+)\}/g, (_m, name: string) =>
      name in params ? String(params[name]) : `{${name}}`,
    );
  }
  if (!params) return fallback;
  return fallback.replace(/\{(\w+)\}/g, (_m, name: string) =>
    name in params ? String(params[name]) : `{${name}}`,
  );
}

interface ProgressOverlayHandle {
  update: (percent: number) => void;
  destroy: () => void;
}

/**
 * 在实例级 `.yaniv-editor__overlay-portal` 内渲染轻量可取消进度浮层。
 * 严格使用内联 `var(--ye-*)` 语义令牌，零全局 CSS 体积增量。
 */
function mountProgressOverlay(
  editor: Editor,
  onCancel: () => void,
  getLocaleText?: LargePastePipelineOptions["getLocaleText"],
): ProgressOverlayHandle | null {
  if (editor.isDestroyed || !editor.view?.dom) return null;
  let portal: HTMLElement | null = null;
  try {
    portal = resolveOverlayPortalFromNode(editor.view.dom);
  } catch {
    return null;
  }
  if (!portal) return null;

  const box = document.createElement("div");
  box.setAttribute("role", "status");
  box.setAttribute("aria-live", "polite");
  box.setAttribute("data-ye-large-paste-progress", "true");
  box.style.cssText = [
    "position:fixed",
    "right:20px",
    "bottom:20px",
    "z-index:var(--ye-z-toast, 1500)",
    "min-width:260px",
    "max-width:340px",
    "padding:12px 14px",
    "border-radius:var(--ye-radius-lg, 12px)",
    "background:var(--ye-bubble-bg, #ffffff)",
    "color:var(--ye-text, #1a1a1a)",
    "border:1px solid var(--ye-border, #e9eaec)",
    "box-shadow:var(--ye-shadow-md, 0 4px 12px rgba(0, 0, 0, 0.12))",
    "font-size:13px",
    "line-height:1.4",
    "pointer-events:auto",
  ].join(";");

  const row = document.createElement("div");
  row.style.cssText =
    "display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;";

  const label = document.createElement("span");
  label.style.cssText = "font-weight:500;";
  label.textContent = formatText(
    getLocaleText,
    "editor.largePasteProgress",
    "Pasting large document ({percent}%)...",
    { percent: 0 },
  );

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.setAttribute("data-ye-large-paste-cancel", "true");
  cancelBtn.textContent = formatText(getLocaleText, "editor.largePasteCancel", "Cancel");
  cancelBtn.style.cssText = [
    "border:1px solid var(--ye-border, #e9eaec)",
    "background:transparent",
    "color:var(--ye-text-secondary, #666666)",
    "border-radius:var(--ye-radius-sm, 4px)",
    "padding:2px 8px",
    "font-size:12px",
    "cursor:pointer",
    "flex-shrink:0",
  ].join(";");
  cancelBtn.addEventListener("click", onCancel);

  const track = document.createElement("div");
  track.style.cssText = [
    "height:4px",
    "width:100%",
    "border-radius:999px",
    "background:var(--ye-bg-secondary, #f3f4f6)",
    "overflow:hidden",
  ].join(";");

  const fill = document.createElement("div");
  fill.style.cssText = [
    "height:100%",
    "width:0%",
    "background:var(--ye-primary, #3370ff)",
    "transition:width 80ms linear",
  ].join(";");

  track.append(fill);
  row.append(label, cancelBtn);
  box.append(row, track);
  portal.append(box);

  return {
    update(percent: number) {
      const clamped = Math.max(0, Math.min(100, Math.round(percent)));
      label.textContent = formatText(
        getLocaleText,
        "editor.largePasteProgress",
        "Pasting large document ({percent}%)...",
        { percent: clamped },
      );
      fill.style.width = `${clamped}%`;
    },
    destroy() {
      cancelBtn.removeEventListener("click", onCancel);
      box.remove();
    },
  };
}

/**
 * 收集顶层不可拆分的 DOM 块单元。
 * - 整张 `<table>`、整棵 `<ul>/<ol>`、`<blockquote>`、`<pre>` 等复合语义块绝不拆碎；
 * - 仅对无语义的纯包裹容器（如 Office `<div class="WordSection1">` 或单根 `<section>`/`<div>`）向下展开一层，
 *   以确保大文档能够按顶层块平滑分片。
 */
const ATOMIC_SEMANTIC_BLOCK_TAGS = new Set([
  "TABLE",
  "UL",
  "OL",
  "BLOCKQUOTE",
  "PRE",
  "DETAILS",
  "FIGURE",
  "HR",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "P",
]);

const TRANSPARENT_WRAPPER_TAGS = new Set(["DIV", "SECTION", "ARTICLE", "MAIN", "HEADER", "FOOTER"]);

function isTransparentWrapperElement(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  if (ATOMIC_SEMANTIC_BLOCK_TAGS.has(tag)) return false;
  if (!TRANSPARENT_WRAPPER_TAGS.has(tag)) return false;
  if (el.hasAttribute("data-type")) return false;
  if (el.children.length === 0) return false;
  // 多子容器或包含块级/嵌套包装容器的单根包装（如 <div class="page"><div class="WordSection1">...</div></div>）均展开，
  // 防止整篇千段文档被单子包装锁成同步长任务
  if (el.children.length > 1) return true;
  for (const child of Array.from(el.childNodes)) {
    if (
      child.nodeType === Node.TEXT_NODE &&
      child.textContent &&
      child.textContent.trim().length > 0
    ) {
      return false;
    }
  }
  const onlyChildTag = el.children[0].tagName.toUpperCase();
  return ATOMIC_SEMANTIC_BLOCK_TAGS.has(onlyChildTag) || TRANSPARENT_WRAPPER_TAGS.has(onlyChildTag);
}

function collectTopLevelHtmlUnits(body: HTMLElement): Node[] {
  const units: Node[] = [];
  const pushChildren = (container: Node, depth: number) => {
    for (const child of Array.from(container.childNodes)) {
      if (child.nodeType === Node.COMMENT_NODE) continue;
      if (child.nodeType === Node.TEXT_NODE) {
        if (child.textContent && child.textContent.trim().length > 0) {
          units.push(child);
        }
        continue;
      }
      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as Element;
        if (depth < 12 && isTransparentWrapperElement(el)) {
          pushChildren(el, depth + 1);
        } else {
          units.push(el);
        }
      }
    }
  };
  pushChildren(body, 0);
  return units;
}

/**
 * 启动后台时间片大文档解析并在完成后通过唯一原子事务提交。
 */
export function startLargePastePipeline(options: LargePastePipelineOptions): ActiveLargePasteTask {
  const { editor, snapshot, imagePlaceholderHtml, htmlTransforms, getLocaleText } = options;
  const sliceBudgetMs =
    typeof options.sliceBudgetMs === "number" &&
    Number.isFinite(options.sliceBudgetMs) &&
    options.sliceBudgetMs > 0
      ? options.sliceBudgetMs
      : DEFAULT_LARGE_PASTE_SLICE_BUDGET_MS;
  const minChunkDelayMs =
    typeof options.minChunkDelayMs === "number" &&
    Number.isFinite(options.minChunkDelayMs) &&
    options.minChunkDelayMs >= 0
      ? options.minChunkDelayMs
      : 0;

  let aborted = false;
  const abortController = new AbortController();
  let bookmark: SelectionBookmark | null = editor.state.selection.getBookmark();
  let overlayDestroyed = false;
  let overlayDelayTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingPercent = 0;

  const isAliveAndEditable = (): boolean =>
    !aborted && !editor.isDestroyed && editor.isEditable && Boolean(editor.view?.editable);

  let overlay: ProgressOverlayHandle | null = null;
  const destroyOverlayOnce = () => {
    if (overlayDelayTimer !== null) {
      clearTimeout(overlayDelayTimer);
      overlayDelayTimer = null;
    }
    if (overlayDestroyed) return;
    overlayDestroyed = true;
    overlay?.destroy();
    overlay = null;
  };

  const updateProgress = (percent: number) => {
    pendingPercent = percent;
    overlay?.update(percent);
  };

  const cancel = () => {
    aborted = true;
    abortController.abort();
    // 立即同步销毁旧浮层，杜绝连续快速 Ctrl+V 时新旧进度浮层瞬间重叠
    destroyOverlayOnce();
  };

  const onTransaction = ({ transaction }: { transaction: Transaction }) => {
    if (!editor.isEditable || !editor.view?.editable) {
      cancel();
      return;
    }
    if (transaction.docChanged && bookmark) {
      try {
        bookmark = bookmark.map(transaction.mapping);
      } catch {
        bookmark = null;
      }
    }
  };
  const onUpdateEditableCheck = () => {
    if (!editor.isEditable || !editor.view?.editable) {
      cancel();
    }
  };
  const onDestroy = () => {
    cancel();
  };

  editor.on("transaction", onTransaction);
  // 遵循不变量 #37：独立回调函数监听 setEditable(false) 切预览（不发 transaction 只 emit update）
  editor.on("update", onUpdateEditableCheck);
  editor.on("destroy", onDestroy);

  if (options.showProgressImmediately !== false) {
    overlay = mountProgressOverlay(editor, cancel, getLocaleText);
  } else {
    overlayDelayTimer = setTimeout(() => {
      overlayDelayTimer = null;
      if (!overlayDestroyed && isAliveAndEditable()) {
        overlay = mountProgressOverlay(editor, cancel, getLocaleText);
        if (pendingPercent > 0) overlay?.update(pendingPercent);
      }
    }, 120);
  }

  const done = (async (): Promise<LargePasteOutcome> => {
    const startTime = performance.now();
    let chunksProcessed = 0;
    let createdBlobUrls: string[] = [];
    let recoveredImages = 0;
    let placeholderImages = 0;
    let uniqueUploads = 0;
    let recoveryWarnings: OfficeImageRecoveryWarning[] = [];
    let committedSuccessfully = false;

    const buildOutcome = (status: LargePasteOutcome["status"]): LargePasteOutcome => ({
      status,
      chunksProcessed,
      elapsedMs: performance.now() - startTime,
      ...(recoveredImages > 0 || placeholderImages > 0 || recoveryWarnings.length > 0
        ? {
            recoveredImages,
            placeholderImages,
            uniqueUploads,
            warnings: recoveryWarnings,
          }
        : {}),
    });

    try {
      await yieldMainThread(minChunkDelayMs);
      if (!isAliveAndEditable()) {
        return buildOutcome("cancelled");
      }

      const schema = editor.state.schema;
      let finalSlice: Slice = Slice.empty;

      if (snapshot.inCodeContext || !snapshot.html.trim()) {
        // 代码块内或纯文本大文档：当代码块仅收到 text/html 而无 text/plain 时先惰性提取纯文本防丢内容
        const rawSourceText =
          snapshot.plainText ||
          (snapshot.inCodeContext && snapshot.html.trim()
            ? (new DOMParser().parseFromString(snapshot.html, "text/html").body.textContent ?? "")
            : "");
        const normalized = rawSourceText.replace(/\r\n?/g, "\n");
        if (snapshot.inCodeContext) {
          const textChunks: ProseMirrorNode[] = [];
          const chunkChars = 8192;
          const totalSteps = Math.max(1, Math.ceil(normalized.length / chunkChars));
          for (let offset = 0; offset < normalized.length;) {
            const sliceStart = performance.now();
            while (offset < normalized.length) {
              const part = normalized.slice(offset, offset + chunkChars);
              offset += chunkChars;
              if (part) textChunks.push(schema.text(part));
              if (performance.now() - sliceStart >= sliceBudgetMs) break;
            }
            chunksProcessed += 1;
            updateProgress(Math.min(95, (chunksProcessed / totalSteps) * 95));
            await yieldMainThread(minChunkDelayMs);
            if (!isAliveAndEditable()) {
              return buildOutcome("cancelled");
            }
          }
          if (textChunks.length > 0) {
            finalSlice = new Slice(Fragment.fromArray(textChunks), 0, 0);
          }
        } else {
          const lines = normalized.split("\n");
          const blocks: ProseMirrorNode[] = [];
          const paragraphType = schema.nodes.paragraph;
          let idx = 0;
          while (idx < lines.length) {
            const sliceStart = performance.now();
            while (idx < lines.length) {
              const line = lines[idx++];
              blocks.push(paragraphType.create(null, line ? [schema.text(line)] : undefined));
              if (idx % 32 === 0 && performance.now() - sliceStart >= sliceBudgetMs) break;
            }
            chunksProcessed += 1;
            updateProgress(Math.min(95, (idx / Math.max(1, lines.length)) * 95));
            if (idx < lines.length || minChunkDelayMs > 0) {
              await yieldMainThread(minChunkDelayMs);
              if (!isAliveAndEditable()) {
                return buildOutcome("cancelled");
              }
            }
          }
          if (blocks.length > 0) {
            finalSlice = new Slice(Fragment.fromArray(blocks), 0, 0);
          }
        }
      } else {
        // 富文本 / Office HTML 路径：4.1 节逻辑槽位归并与 RTF 保守图片恢复 -> HTML 清洗 -> 顶层块时间片编译
        let processedHtml = snapshot.html;
        if (isOfficeHtml(processedHtml)) {
          const transforms = mergeOfficeHtmlTransforms(htmlTransforms);
          const hasImages = hasImageInPastePayload([], processedHtml);
          const schemaSupportsImages = Boolean(schema.nodes.image);

          if (hasImages && transforms.imagePlaceholder && schemaSupportsImages) {
            const recovery = await recoverOfficeImagesFromClipboard(
              processedHtml,
              snapshot.rtf ?? "",
              {
                uploadImage: options.uploadImage,
                maxImageSizeBytes: options.maxImageSizeBytes,
                maxTotalUploadBytes: options.maxTotalImageUploadBytes,
                rtfLimits: options.rtfLimits,
                signal: abortController.signal,
                onProgress: (completed, total) => {
                  if (total > 0) {
                    updateProgress(Math.min(35, Math.round((completed / total) * 35)));
                  }
                },
              },
            );
            createdBlobUrls = recovery.createdBlobUrls;
            recoveredImages = recovery.recoveredCount;
            placeholderImages = recovery.placeholderCount;
            uniqueUploads = recovery.uniqueUploadCount;
            recoveryWarnings = recovery.warnings;

            if (recovery.cancelled || !isAliveAndEditable()) {
              return buildOutcome("cancelled");
            }

            const cleanedWithMarkers = applyOfficeHtmlTransforms(
              recovery.extracted.htmlWithMarkers,
              {
                imagePlaceholderHtml,
                transforms: { ...transforms, imagePlaceholder: false },
              },
            );
            processedHtml = materializeOfficeImageMarkers(
              cleanedWithMarkers,
              recovery,
              imagePlaceholderHtml,
            );
          } else {
            processedHtml = applyOfficeHtmlTransforms(processedHtml, {
              imagePlaceholderHtml,
              transforms,
            });
          }
        }
        updateProgress(40);
        await yieldMainThread(minChunkDelayMs);
        if (!isAliveAndEditable()) {
          return buildOutcome("cancelled");
        }

        const parsedDoc = new DOMParser().parseFromString(processedHtml, "text/html");
        const excelTable =
          options.excelTablePaste !== false ? prepareExcelTableFromDocument(parsedDoc) : null;
        const units = excelTable ? [excelTable] : collectTopLevelHtmlUnits(parsedDoc.body);
        const pmParser = PMDOMParser.fromSchema(schema);
        const blocks: ProseMirrorNode[] = [];
        const totalUnits = Math.max(1, units.length);
        let idx = 0;

        while (idx < units.length) {
          const sliceStart = performance.now();
          const batchContainer = parsedDoc.createElement("div");
          let batchCount = 0;

          while (idx < units.length) {
            const unit = units[idx++];
            batchContainer.appendChild(unit);
            batchCount += 1;
            // 整张大表格或每满 16 个顶层块立即编译一次并检查时间片预算，防止单批卡顿
            const isHeavyBlock =
              unit.nodeType === Node.ELEMENT_NODE &&
              ((unit as Element).tagName === "TABLE" ||
                (unit as Element).tagName === "UL" ||
                (unit as Element).tagName === "OL");
            if (isHeavyBlock || batchCount >= 16) {
              const partSlice = pmParser.parseSlice(batchContainer);
              partSlice.content.forEach((child) => {
                blocks.push(child);
              });
              batchContainer.textContent = "";
              batchCount = 0;
              if (performance.now() - sliceStart >= sliceBudgetMs || minChunkDelayMs > 0) {
                break;
              }
            }
          }

          if (batchCount > 0) {
            const partSlice = pmParser.parseSlice(batchContainer);
            partSlice.content.forEach((child) => {
              blocks.push(child);
            });
          }

          chunksProcessed += 1;
          updateProgress(40 + Math.min(55, (idx / totalUnits) * 55));
          await yieldMainThread(minChunkDelayMs);
          if (!isAliveAndEditable()) {
            return buildOutcome("cancelled");
          }
        }

        if (blocks.length > 0) {
          finalSlice = new Slice(Fragment.fromArray(blocks), 0, 0);
        }
      }

      if (!isAliveAndEditable()) {
        return buildOutcome("cancelled");
      }
      if (finalSlice.size === 0) {
        return buildOutcome("empty");
      }

      // 若用户在后台等待期间正使用 IME 组词输入，延后至 compositionend 再提交以防打断合成态（清零红队 M5）
      if (editor.view?.composing && editor.view.dom) {
        const viewDom = editor.view.dom;
        await new Promise<void>((resolve) => {
          const finish = () => {
            viewDom.removeEventListener("compositionend", finish);
            abortController.signal.removeEventListener("abort", finish);
            resolve();
          };
          if (abortController.signal.aborted || !editor.view?.composing) {
            resolve();
            return;
          }
          viewDom.addEventListener("compositionend", finish, { once: true });
          abortController.signal.addEventListener("abort", finish, { once: true });
        });
        if (!isAliveAndEditable()) {
          return buildOutcome("cancelled");
        }
      }

      updateProgress(100);

      // 唯一原子提交事务：前置 closeHistory + 恢复实时映射选区（兼容 CellSelection）+ replaceSelection + 后置封口
      let tr = closeHistory(editor.state.tr);
      if (bookmark) {
        try {
          const resolvedSel = bookmark.resolve(tr.doc);
          tr = tr.setSelection(resolvedSel);
        } catch {
          // 若书签已失效则回退当前有效选区
        }
      }
      tr = tr.replaceSelection(finalSlice).scrollIntoView();

      const prevDoc = editor.state.doc;
      const prevState = editor.state;
      editor.view.dispatch(tr);

      const committed =
        !editor.isDestroyed && editor.state !== prevState && editor.state.doc !== prevDoc;
      if (!committed) {
        return buildOutcome("rejected");
      }

      committedSuccessfully = true;
      editor.view?.dispatch(closeHistory(editor.state.tr).setMeta("addToHistory", false));

      if (createdBlobUrls.length > 0 && options.registerSessionBlobUrl) {
        for (const url of createdBlobUrls) {
          options.registerSessionBlobUrl(url);
        }
      }
      if (placeholderImages > 0) {
        options.onImageRecoveryFallback?.();
      }

      return buildOutcome("committed");
    } finally {
      if (!committedSuccessfully && createdBlobUrls.length > 0) {
        revokeOfficeRecoveryBlobUrls(createdBlobUrls);
      }
      destroyOverlayOnce();
      if (!editor.isDestroyed) {
        editor.off("transaction", onTransaction);
        editor.off("update", onUpdateEditableCheck);
        editor.off("destroy", onDestroy);
      }
    }
  })().then((outcome) => {
    options.onSettled?.(outcome);
    return outcome;
  });

  return { cancel, done };
}
