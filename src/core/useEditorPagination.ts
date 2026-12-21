import { onScopeDispose, ref, watch, type Ref } from "vue";

import { A4_HEIGHT_PX } from "@/extensions/pageConstants";

import type { Editor } from "@tiptap/vue-3";

export interface UseEditorPaginationOptions {
  /** 当前活跃编辑器实例（用于定位 `.ProseMirror` 并在会话切换时自动重绑 `ResizeObserver`） */
  editor?: Ref<Editor | null>;
  /** 会话代次读取器（`rAF` 回调执行前校验代次未过期） */
  getGeneration?: () => number;
  /** 当前外观名称（切换外观引起上下 `padding` 变化时触发重算） */
  appearance?: Ref<string | undefined>;
  /** 自定义外观变量表（修改 `--ye-doc-padding-*` 等变量时触发重算） */
  customAppearanceVars?: Ref<Record<string, string> | undefined>;
}

/**
 * 文档型布局的 A4 页码估算（闭环 H2、M1 & G10）。
 *
 * **只负责算「共几页」，绝不向容器写入任何 `--ye-doc-*` 内联变量（不变量 #35）。**
 *
 * 架构要点：
 * 1. 移除每次击键的 `editor.on("update")` 同步测量，改为在 `post-flush` 阶段对实例 `.ProseMirror`
 *    建立 `ResizeObserver`（自动覆盖文字增删折行、异步图片/视频/公式撑高、窄屏断点 padding 变化），
 *    并归并至单帧 `requestAnimationFrame`；
 * 2. 元素处于 `v-show` 隐藏态（`offsetParent === null` 且非 fixed，或 `clientHeight === 0`）时跳过更新，
 *    保留上次有效页数，避免 Session `loading` 骨架期页码闪跳归 1；
 * 3. 祖先 `transform: scale()` 不改变布局 `scrollHeight` 与 computed `paddingTop/Bottom`，
 *    50%–200% 缩放下页数恒定；分母经 `Math.max(1, A4_HEIGHT_PX - paddingY)` 守卫，且仅在页数变化时写入响应式 `ref`。
 */
export function useEditorPagination(
  containerRef: Ref<HTMLElement | null>,
  options: UseEditorPaginationOptions = {},
) {
  const totalPages = ref(1);
  const zoomLevel = ref(100);

  const MAX_CONNECT_RETRIES = 2;
  let rafId: number | null = null;
  let observer: ResizeObserver | null = null;
  let connectRetryCount = 0;
  let disposed = false;

  let retryConnectTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelPendingFrame(): void {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (retryConnectTimer !== null) {
      clearTimeout(retryConnectTimer);
      retryConnectTimer = null;
    }
  }

  function disconnectObserver(): void {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  function resolveProseMirrorElement(): HTMLElement | null {
    const ed = options.editor?.value;
    // 注意：@tiptap/vue-3 的 <EditorContent> 在 editor 实例就绪后的下一微任务才将 ed.view.dom 插入 containerRef，
    // 因此直接返回并观测 ed.view.dom，避免首拍因尚未 appendChild 而漏绑 ResizeObserver。
    if (ed && !ed.isDestroyed && ed.view?.dom instanceof HTMLElement) {
      return ed.view.dom;
    }
    return containerRef.value?.querySelector<HTMLElement>(".ProseMirror") ?? null;
  }

  function measureNow(expectedGeneration?: number): void {
    if (disposed) return;
    if (
      expectedGeneration !== undefined &&
      options.getGeneration &&
      options.getGeneration() !== expectedGeneration
    ) {
      return;
    }

    const proseMirrorEl = resolveProseMirrorElement();
    if (!proseMirrorEl) return;
    if (!proseMirrorEl.isConnected) {
      // <EditorContent> 尚未完成 DOM 挂载时有界补测最多 2 次，防止 <KeepAlive> deactivated 离线态无上限空转（闭环 High-1）
      if (retryConnectTimer === null && connectRetryCount < MAX_CONNECT_RETRIES) {
        connectRetryCount += 1;
        retryConnectTimer = setTimeout(() => {
          retryConnectTimer = null;
          scheduleCalculatePages();
        }, 0);
      }
      return;
    }
    connectRetryCount = 0;

    // 隐藏态守卫（如 Session loading 期 Chrome 容器 `v-show` 置为 `display: none`）：
    // 跳过更新以保留上次有效页数，防闪跳
    if (proseMirrorEl.offsetParent === null || proseMirrorEl.clientHeight === 0) {
      return;
    }

    const style = getComputedStyle(proseMirrorEl);
    const paddingTop = Number.parseFloat(style.paddingTop) || 0;
    const paddingBottom = Number.parseFloat(style.paddingBottom) || 0;
    const paddingY = Math.max(0, paddingTop + paddingBottom);

    const rawScrollHeight = proseMirrorEl.scrollHeight;
    if (!Number.isFinite(rawScrollHeight) || rawScrollHeight <= 0) return;

    const contentHeight = Math.max(0, rawScrollHeight - paddingY);
    const pageContentHeight = Math.max(1, A4_HEIGHT_PX - paddingY);
    const nextPages = Math.max(1, Math.ceil(contentHeight / pageContentHeight));

    if (Number.isFinite(nextPages) && nextPages !== totalPages.value) {
      totalPages.value = nextPages;
    }
  }

  function scheduleCalculatePages(): void {
    if (disposed || rafId !== null) return;
    const scheduledGen = options.getGeneration?.();
    rafId = requestAnimationFrame(() => {
      rafId = null;
      measureNow(scheduledGen);
    });
  }

  watch(
    [containerRef, () => options.editor?.value],
    () => {
      disconnectObserver();
      cancelPendingFrame();
      connectRetryCount = 0;
      if (disposed) return;

      const proseMirrorEl = resolveProseMirrorElement();
      if (!proseMirrorEl) return;

      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(() => {
          scheduleCalculatePages();
        });
        observer.observe(proseMirrorEl);
      }
      scheduleCalculatePages();
    },
    { flush: "post", immediate: true },
  );

  if (options.appearance) {
    watch(
      options.appearance,
      () => {
        scheduleCalculatePages();
      },
      { flush: "post" },
    );
  }

  if (options.customAppearanceVars) {
    watch(
      options.customAppearanceVars,
      () => {
        scheduleCalculatePages();
      },
      { deep: true, flush: "post" },
    );
  }

  onScopeDispose(() => {
    disposed = true;
    disconnectObserver();
    cancelPendingFrame();
  });

  return {
    totalPages,
    zoomLevel,
    calculatePages: scheduleCalculatePages,
  };
}
