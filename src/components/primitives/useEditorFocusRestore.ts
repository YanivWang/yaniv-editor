import { TextSelection, type SelectionBookmark, type Transaction } from "@tiptap/pm/state";
import { onBeforeUnmount, ref, type ComputedRef, type Ref } from "vue";

import { useEditorRootOptional, useYanivEditor } from "@/core/editorContext";

import type { Editor } from "@tiptap/core";

export type OverlayCloseIntent = "command" | "cancel" | "outside";

interface SavedSelectionSnapshot {
  from: number;
  to: number;
  bookmark: SelectionBookmark;
}

export interface UseEditorFocusRestoreOptions {
  editor?: ComputedRef<Editor | null> | Ref<Editor | null>;
}

/**
 * 标准上游 `reka-ui` 五态焦点与选区恢复状态机（闭环 H2，不依赖任何宿主私有 patch）：
 *
 * - 打开浮层时捕获随事务实时映射的 ProseMirror 选区快照与触发器元素；
 * - **命令提交关闭**（`runCommandAndClose`）：先恢复有效选区、将焦点切回 `editor.view.dom` 并执行命令，
 *   再关闭浮层（此时焦点已离开浮层 FocusScope，标准 `reka-ui` 的 `watch(present)` 不会抢回触发器），
 *   并在 `closeAutoFocus` 中 `preventDefault()`；
 * - **取消 / `Esc` 关闭**（`markCancelClose`）：若触发器仍连接且未禁用，归还焦点给触发器；
 *   若触发器已随状态卸载（如上下文工具条消失），安全归还至编辑器正文或根容器；
 * - **外点关闭**（`markOutsideClose`）：在 `closeAutoFocus` 中 `preventDefault()`，尊重用户外点目标元素焦点。
 */
export function useEditorFocusRestore(options?: UseEditorFocusRestoreOptions) {
  const editorRef = options?.editor ?? useYanivEditor();
  const editorRootRef = useEditorRootOptional();

  const closeIntent = ref<OverlayCloseIntent>("cancel");
  let savedSelection: SavedSelectionSnapshot | null = null;
  let savedTriggerEl: HTMLElement | null = null;
  let detachTransactionListener: (() => void) | null = null;

  function cleanupTransactionTracking(): void {
    detachTransactionListener?.();
    detachTransactionListener = null;
  }

  function onOverlayOpenChange(open: boolean, explicitTrigger?: HTMLElement | null): void {
    if (open) {
      closeIntent.value = "cancel";
      const active =
        typeof document !== "undefined" && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      savedTriggerEl = explicitTrigger ?? active;

      cleanupTransactionTracking();
      const editor = editorRef.value;
      if (editor && !editor.isDestroyed && editor.isEditable) {
        const { from, to } = editor.state.selection;
        savedSelection = {
          from,
          to,
          bookmark: editor.state.selection.getBookmark(),
        };

        const onTransaction = ({ transaction }: { transaction: Transaction }) => {
          if (!savedSelection || !transaction.docChanged) return;
          savedSelection = {
            from: transaction.mapping.map(savedSelection.from, 1),
            to: transaction.mapping.map(savedSelection.to, -1),
            bookmark: savedSelection.bookmark.map(transaction.mapping),
          };
        };

        editor.on("transaction", onTransaction);
        detachTransactionListener = () => {
          editor.off("transaction", onTransaction);
        };
      } else {
        savedSelection = null;
      }
      return;
    }

    cleanupTransactionTracking();
  }

  function focusEditorView(editor: Editor): void {
    if (typeof editor.view?.focus === "function") {
      editor.view.focus();
      return;
    }
    if (editor.view?.dom instanceof HTMLElement) {
      editor.view.dom.focus({ preventScroll: true });
    }
  }

  /** 将之前捕获的选区安全恢复到当前文档（越界自动 clamp） */
  function restoreEditorSelection(focusDom = true): boolean {
    const editor = editorRef.value;
    if (!editor || editor.isDestroyed || !editor.isEditable) return false;

    if (savedSelection) {
      try {
        const doc = editor.state.doc;
        const maxPos = doc.content.size;
        let resolvedSelection = null;
        try {
          resolvedSelection = savedSelection.bookmark.resolve(doc);
        } catch {
          const clampedFrom = Math.max(0, Math.min(savedSelection.from, maxPos));
          const clampedTo = Math.max(clampedFrom, Math.min(savedSelection.to, maxPos));
          resolvedSelection = TextSelection.between(
            doc.resolve(clampedFrom),
            doc.resolve(clampedTo),
          );
        }
        if (resolvedSelection) {
          const tr = editor.state.tr.setSelection(resolvedSelection);
          editor.view.dispatch(tr);
        }
      } catch {
        // 若文档结构剧变导致选区不可恢复，保留编辑器当前合法选区，绝不崩溃
      }
    }

    if (focusDom) {
      focusEditorView(editor);
    }
    return true;
  }

  function focusEditorFallback(): void {
    const editor = editorRef.value;
    if (
      editor &&
      !editor.isDestroyed &&
      editor.isEditable &&
      editor.view?.dom instanceof HTMLElement
    ) {
      focusEditorView(editor);
      return;
    }
    const rootEl = editorRootRef?.value;
    if (rootEl instanceof HTMLElement && rootEl.isConnected) {
      if (!rootEl.hasAttribute("tabindex")) {
        rootEl.focus({ preventScroll: true });
      } else {
        rootEl.focus({ preventScroll: true });
      }
    }
  }

  /**
   * 态 2：命令提交关闭。
   * 顺序必须是：恢复选区并聚焦编辑器正文 -> 执行命令 -> 关闭浮层 -> 微任务保活正文焦点。
   */
  function runCommandAndClose(
    closeFn: () => void,
    commandFn: () => void,
    opts?: { restoreSelection?: boolean },
  ): void {
    closeIntent.value = "command";
    if (opts?.restoreSelection !== false) {
      restoreEditorSelection(true);
    } else {
      focusEditorFallback();
    }

    commandFn();
    closeFn();

    // 对抗上游 reka-ui FocusScope / watch(present) 可能在同一 tick 晚些时候触发的触发器抢焦
    const guardEditorFocus = () => {
      if (closeIntent.value !== "command") return;
      const editor = editorRef.value;
      if (
        !editor ||
        editor.isDestroyed ||
        !editor.isEditable ||
        !(editor.view?.dom instanceof HTMLElement)
      ) {
        return;
      }
      const active = typeof document !== "undefined" ? document.activeElement : null;
      if (
        !active ||
        active === document.body ||
        active === savedTriggerEl ||
        (active instanceof HTMLElement && !active.isConnected)
      ) {
        focusEditorView(editor);
      }
    };

    queueMicrotask(guardEditorFocus);
    if (typeof window !== "undefined") {
      window.setTimeout(guardEditorFocus, 0);
    }
  }

  function markCancelClose(): void {
    closeIntent.value = "cancel";
  }

  function markOutsideClose(): void {
    closeIntent.value = "outside";
  }

  function handleCloseAutoFocus(event: Event, explicitTrigger?: HTMLElement | null): void {
    const intent = closeIntent.value;

    if (intent === "command") {
      event.preventDefault();
      focusEditorFallback();
      return;
    }

    if (intent === "outside") {
      event.preventDefault();
      return;
    }

    // intent === "cancel"：优先归还仍有效连接的触发器；若触发器已卸载或禁用，归还编辑器正文/根容器
    const candidateTrigger = explicitTrigger ?? savedTriggerEl;
    if (
      candidateTrigger instanceof HTMLElement &&
      candidateTrigger.isConnected &&
      !candidateTrigger.hasAttribute("disabled") &&
      candidateTrigger.getAttribute("aria-disabled") !== "true"
    ) {
      event.preventDefault();
      candidateTrigger.focus({ preventScroll: true });
      return;
    }

    event.preventDefault();
    focusEditorFallback();
  }

  onBeforeUnmount(() => {
    cleanupTransactionTracking();
    savedSelection = null;
    savedTriggerEl = null;
  });

  return {
    closeIntent,
    onOverlayOpenChange,
    restoreEditorSelection,
    runCommandAndClose,
    markCancelClose,
    markOutsideClose,
    handleCloseAutoFocus,
  };
}
