/**
 * 受控与非受控内容同步协调器（闭环 B5）。
 *
 * 架构保证：
 * 1. 实例级固定 `contentFormat`（Full 默认 `"json"`，Inline 固定 `"html"`），拒绝每帧靠 `typeof` 猜格式；
 * 2. 显式区分 `content === undefined`（非受控，走 `initialContent`）与 `content === ""`（受控清空为空段落文档）；
 * 3. `editor.state.doc.eq(targetDoc)` 语义短路：等价 HTML（如 `<b>` vs `<strong>`）或等价 JSON 回传时
 *    **零事务直接返回（不 `dispatch`、不动光标位置、不清 Undo 历史、不产生回声 emit）**；
 * 4. 真正发生外部内容变更（`!currentDoc.eq(targetDoc)`）时，派发携带单调递增 `EXTERNAL_CONTENT_META`
 *    （`source` + `revision` + `generation`）的替换事务，保留不变量 #47 重置旧文档 Undo 历史并抑制回声；
 * 5. 中文 IME `composing` 期间缓冲外部受控修订，`compositionend` 后立即对齐；
 * 6. `@update-html` 仅在宿主实际绑定监听器或 `contentFormat === "html"` 时按需惰性序列化。
 */
import { computed, ref, watch, type Ref } from "vue";

import type { EditorShellHost } from "@/core/runtime/types";

import {
  areDocsSemanticallyEqual,
  ContentAdapter,
  parseStrictControlledContent,
} from "./contentAdapter";
import { EXTERNAL_CONTENT_META } from "./externalContentMeta";

import type { ContentFormat, ContentSyncDiagnostic } from "./types";
import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/vue-3";

const EMPTY_DOC: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };

export function computeSignature(
  content: string | JSONContent | null | undefined,
  host: EditorShellHost,
): string {
  if (!content) return "";
  if (host === "inline" && typeof content === "string") return content.trim();
  if (typeof content === "string") return content;
  try {
    return JSON.stringify(content);
  } catch {
    return "";
  }
}

export function normalizeInitialContent(
  content: string | JSONContent | undefined,
): string | JSONContent {
  if (!content) return EMPTY_DOC;
  if (typeof content === "string") return content;
  if (content.type === "doc") return content;
  return EMPTY_DOC;
}

export interface UseControlledContentOptions {
  host: EditorShellHost;
  editor: Ref<Editor | null>;
  /** 非受控初始内容（仅在 `content === undefined` 时生效） */
  initialContent: Ref<string | JSONContent | undefined>;
  /** 受控文档源（`undefined` 表示非受控，`""` 表示受控清空为空段落文档） */
  content?: Ref<string | JSONContent | undefined>;
  /** 实例级固定格式（Inline 固定 `"html"`，Full 默认 `"json"`） */
  contentFormat?: Ref<ContentFormat | undefined>;
  sessionReady: Ref<boolean>;
  /** 当前 Session 代际号（写入 `EXTERNAL_CONTENT_META.generation`） */
  getSessionGeneration?: () => number;
  /** 是否需要惰性序列化并派发主更新事件（`@update` / Inline `@update:content`） */
  shouldEmitUpdate?: () => boolean;
  /** 是否需要惰性序列化 HTML（当宿主监听了 `@update-html` 时返回 `true`） */
  shouldEmitHtml?: () => boolean;
  /** Full 兼容事件 `@update`（JSON）或旧统一回调 */
  onUpdate: (payload: JSONContent | string) => void;
  /** 受控 `v-model:content` 事件 `@update:content`（按实例锁定的 `contentFormat` 输出） */
  onUpdateContent?: (payload: JSONContent | string) => void;
  /** Full 按需惰性 HTML 更新事件 `@update-html` */
  onUpdateHtml?: (html: string) => void;
  /** 受控输入非法或尝试运行期篡改 `contentFormat` 时的可观测诊断回调 */
  onContentError?: (diagnostic: ContentSyncDiagnostic) => void;
}

export function useControlledContent(options: UseControlledContentOptions): {
  externalRevision: Ref<number>;
  lockedFormat: ContentFormat;
} {
  const {
    host,
    editor,
    initialContent,
    content,
    contentFormat,
    sessionReady,
    getSessionGeneration,
    shouldEmitUpdate,
    shouldEmitHtml,
    onUpdate,
    onUpdateContent,
    onUpdateHtml,
    onContentError,
  } = options;

  // 实例生命周期内严格锁定 contentFormat
  const lockedFormat: ContentFormat = host === "inline" ? "html" : (contentFormat?.value ?? "json");

  if (host === "full" && contentFormat) {
    watch(
      contentFormat,
      (nextFmt) => {
        if (nextFmt !== undefined && nextFmt !== lockedFormat) {
          onContentError?.({
            reason: "format-immutable",
            expectedFormat: lockedFormat,
            message: `contentFormat is immutable per editor instance (locked to "${lockedFormat}", received "${nextFmt}")`,
          });
        }
      },
      { flush: "sync" },
    );
  }

  const externalRevision = ref(0);
  const isControlled = computed(() => content !== undefined && content.value !== undefined);

  /** 非受控模式下最近一次已应用的 `initialContent` 签名（防止切 locale 重建时覆盖用户编辑快照） */
  let lastAppliedInitialSignature: string | null = null;
  /** 实例是否已建立过权威文档状态（防止从受控 `content` 切回 `undefined` 后重建时被默认 `initialContent` 冲掉文档） */
  let hasEstablishedDocument = false;
  /**
   * 最近一次由当前文档自身序列化 emit 出去的 HTML 与对应 `ProseMirrorNode` 引用：
   * 解决用户在受控 `v-model:content`（HTML）下敲击行尾空格（如 `"<p>E2E </p>"`）回传时，
   * HTML5 `DOMParser` 默认折叠段落尾随空白导致把用户刚敲下的空格误删的问题。
   */
  let lastEmittedHtml: string | null = null;
  let lastEmittedHtmlDoc: ProseMirrorNode | null = null;
  let isImeComposing = false;
  let hasPendingImeUpdate = false;
  let pendingImeValue: string | JSONContent | undefined = undefined;
  let imeBufferGeneration = -1;

  function resetImeBuffer(): void {
    isImeComposing = false;
    hasPendingImeUpdate = false;
    pendingImeValue = undefined;
    imeBufferGeneration = -1;
  }

  function applyExternalControlledValue(next: string | JSONContent | undefined): void {
    if (next === undefined) return;
    const e = editor.value;
    if (!e || e.isDestroyed || !sessionReady.value) return;

    if (isImeComposing || e.view.composing) {
      hasPendingImeUpdate = true;
      pendingImeValue = next;
      imeBufferGeneration = getSessionGeneration?.() ?? 0;
      return;
    }

    // 快路径：仅对不可变原始 HTML 字符串做回传短路（禁止对可变 JSON 对象做引用短路，防止原地突变漏更新/绕过清洗）
    if (
      lockedFormat === "html" &&
      typeof next === "string" &&
      next !== "" &&
      lastEmittedHtmlDoc === e.state.doc &&
      lastEmittedHtml === next
    ) {
      hasEstablishedDocument = true;
      return;
    }

    const parsed = parseStrictControlledContent(next, lockedFormat, e.state.schema);
    if (!parsed.ok) {
      onContentError?.(parsed.diagnostic);
      return;
    }

    hasEstablishedDocument = true;

    // 核心语义短路（闭环 B5）：ProseMirror 文档结构语义相等（含豁免 UniqueID 自动派生的 heading id）时 0 事务直接返回！
    // 彻底避免 `<b>` vs `<strong>`、属性重排或无 id 标题回传触发整文档替换导致光标跳变与历史清空。
    if (areDocsSemanticallyEqual(e.state.doc, parsed.doc)) {
      return;
    }

    // 若宿主对含行尾/连续空格的 HTML 做了标签规范化（如 `<p><strong>E2E</strong> </p>` → `<p><b>E2E</b> </p>`），
    // 默认 HTML 空白折叠会剥离尾随空格；只要非 `<pre>` 区间不含标签间缩进换行，即以 `preserveWhitespace: true` 二次复核语义等价性。
    if (
      lockedFormat === "html" &&
      typeof next === "string" &&
      next !== "" &&
      !/>\s*[\r\n]\s*</.test(next.replace(/<pre\b[\s\S]*?<\/pre>/gi, ""))
    ) {
      const preserved = parseStrictControlledContent(next, "html", e.state.schema, {
        preserveWhitespace: true,
      });
      if (preserved.ok && areDocsSemanticallyEqual(e.state.doc, preserved.doc)) {
        return;
      }
    }

    const nextRev = externalRevision.value + 1;
    externalRevision.value = nextRev;
    const generation = getSessionGeneration?.() ?? 0;

    ContentAdapter.setParsedDoc(e, parsed.doc, {
      source: "external",
      resetHistory: true,
      externalMeta: {
        source: "external",
        revision: nextRev,
        generation,
      },
    });
  }

  function applyUncontrolledInitial(next: string | JSONContent | undefined): void {
    const e = editor.value;
    if (!e || e.isDestroyed || !sessionReady.value) return;

    const incomingSig = next === "" ? "__EMPTY_STRING__" : computeSignature(next, host);
    if (!incomingSig) return;
    lastAppliedInitialSignature = incomingSig;
    hasEstablishedDocument = true;

    const normalized = next === "" ? EMPTY_DOC : normalizeInitialContent(next);
    const targetDoc = ContentAdapter.parseContentToDoc(normalized, e.state.schema);
    if (areDocsSemanticallyEqual(e.state.doc, targetDoc)) {
      return;
    }

    const nextRev = externalRevision.value + 1;
    externalRevision.value = nextRev;
    ContentAdapter.setParsedDoc(e, targetDoc, {
      source: "external",
      resetHistory: true,
      externalMeta: {
        source: "external",
        revision: nextRev,
        generation: getSessionGeneration?.() ?? 0,
      },
    });
  }

  watch(
    editor,
    (e, _prev, onCleanup) => {
      resetImeBuffer();
      lastEmittedHtml = null;
      lastEmittedHtmlDoc = null;
      if (!e) {
        return;
      }

      const handleEditorUpdate = ({ transaction }: { transaction: Transaction }) => {
        // 识别外部权威写入事务及 UniqueID 自动派生锚点事务，直接零开销抑制回声 emit
        if (
          transaction.getMeta(EXTERNAL_CONTENT_META) ||
          transaction.getMeta("__uniqueIDTransaction")
        ) {
          return;
        }

        hasEstablishedDocument = true;
        const emitPrimary = shouldEmitUpdate?.() ?? true;

        if (host === "inline") {
          if (!emitPrimary && !isControlled.value) {
            lastEmittedHtml = null;
            lastEmittedHtmlDoc = null;
            return;
          }
          const html = e.getHTML();
          lastEmittedHtml = html;
          lastEmittedHtmlDoc = e.state.doc;
          onUpdate(html);
          return;
        }

        const controlled = isControlled.value;
        const lazyJson =
          emitPrimary || (controlled && lockedFormat === "json") ? e.getJSON() : undefined;
        if (lazyJson !== undefined && emitPrimary) {
          onUpdate(lazyJson);
        }

        const emitHtmlListener = shouldEmitHtml?.() ?? false;
        const lazyHtml =
          (controlled && lockedFormat === "html") || emitHtmlListener ? e.getHTML() : undefined;
        if (lazyHtml !== undefined) {
          lastEmittedHtml = lazyHtml;
          lastEmittedHtmlDoc = e.state.doc;
        } else {
          lastEmittedHtml = null;
          lastEmittedHtmlDoc = null;
        }

        if (controlled) {
          onUpdateContent?.(lockedFormat === "html" ? lazyHtml! : lazyJson!);
        }
        if (lazyHtml !== undefined && emitHtmlListener) onUpdateHtml?.(lazyHtml);
      };

      const dom = e.view.dom;
      const onCompositionStart = () => {
        isImeComposing = true;
      };
      const onCompositionEnd = () => {
        isImeComposing = false;
        if (!hasPendingImeUpdate) return;
        const capturedGen = imeBufferGeneration;
        const fallbackBuffered = pendingImeValue;
        resetImeBuffer();

        const flushDeferred = () => {
          if (isImeComposing || editor.value !== e || e.isDestroyed || !sessionReady.value) {
            return;
          }
          const currentGen = getSessionGeneration?.() ?? 0;
          if (capturedGen !== -1 && currentGen !== capturedGen) {
            return;
          }
          // 确保 ProseMirror DOMObserver 已完成当次合成文本提交
          if (e.view.composing) {
            setTimeout(flushDeferred, 0);
            return;
          }
          const latestValue = content ? content.value : fallbackBuffered;
          if (latestValue !== undefined) {
            applyExternalControlledValue(latestValue);
          }
        };

        queueMicrotask(flushDeferred);
      };

      e.on("update", handleEditorUpdate);
      dom.addEventListener("compositionstart", onCompositionStart);
      dom.addEventListener("compositionend", onCompositionEnd);

      onCleanup(() => {
        resetImeBuffer();
        e.off("update", handleEditorUpdate);
        dom.removeEventListener("compositionstart", onCompositionStart);
        dom.removeEventListener("compositionend", onCompositionEnd);
      });
    },
    { flush: "post" },
  );

  if (content) {
    watch(content, (next) => {
      if (next === undefined) {
        // 宿主将受控源切回 `undefined`（转为非受控），立即作废组词暂存与 HTML 回传缓存
        resetImeBuffer();
        lastEmittedHtml = null;
        lastEmittedHtmlDoc = null;
        return;
      }
      if (!editor.value || !sessionReady.value) {
        return;
      }
      applyExternalControlledValue(next);
    });
  }

  watch(initialContent, (next) => {
    if (isControlled.value) return;
    applyUncontrolledInitial(next);
  });

  watch(sessionReady, (ready) => {
    if (!ready) {
      resetImeBuffer();
      return;
    }
    if (isControlled.value) {
      resetImeBuffer();
      applyExternalControlledValue(content!.value);
      return;
    }

    const rawInit = initialContent.value;
    const incomingSig = rawInit === "" ? "__EMPTY_STRING__" : computeSignature(rawInit, host);
    if (hasEstablishedDocument && lastAppliedInitialSignature === null) {
      // 实例此前曾处于受控模式（现已将 `content` 切为 `undefined`），记录当前 `initialContent` 基线但不覆盖会话快照
      lastAppliedInitialSignature = incomingSig || null;
      return;
    }
    if (incomingSig && incomingSig === lastAppliedInitialSignature) {
      return;
    }
    applyUncontrolledInitial(rawInit);
  });

  return {
    externalRevision,
    lockedFormat,
  };
}
