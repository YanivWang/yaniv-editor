import { getSchema, type JSONContent } from "@tiptap/core";
import { Editor } from "@tiptap/vue-3";
import {
  computed,
  nextTick,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
} from "vue";

import { buildExtensions } from "@/capabilities/buildExtensions";
import { assertNoIncompatibleAtomicNodes } from "@/capabilities/extraExtensionsGuard";
import type { BuildExtensionsCtx } from "@/capabilities/types";
import type { EditorPhase, EditorRuntimeProfile, EditorShellHost } from "@/core/runtime/types";
import type { BlockMenuHost } from "@/core/shell/useBlockMenuHost";
import type { TiptapLocale } from "@/locales/types";

import { applyPhaseTransition } from "./applyPhaseTransition";
import { ContentAdapter, parseStrictControlledContent } from "./contentAdapter";
import { buildMergedViewEditorProps, type SafeHostEditorProps } from "./mergeSafeEditorProps";
import { classifySessionError, type EditorSessionErrorDiagnostic } from "./sessionErrors";

import type {
  ContentFormat,
  ContentSyncDiagnostic,
  PhaseChangeEvent,
  PhaseChangeHandler,
  PhaseChangeOff,
  SessionStatus,
} from "./types";
import type { Schema } from "@tiptap/pm/model";

const EMPTY_DOC: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };

export interface AuthoritativeControlledSource {
  active: boolean;
  value: JSONContent | string | undefined;
  format: ContentFormat;
}

export interface UseEditorSessionOptions {
  host: EditorShellHost;
  profile: ComputedRef<EditorRuntimeProfile>;
  sessionKey: ComputedRef<string>;
  /** 语言包异步加载，落地前为 null——`rebuild()` 与下方 watch 都按可空处理。 */
  locale: Ref<TiptapLocale | null>;
  /** 语言包加载错误（用于防止 loadLocale 失败时 Session 永久停在 idle） */
  localeError?: Ref<Error | null>;
  /** 语言包重试句柄（供 retrySession 在语言包未就绪时联动重试） */
  retryLocale?: () => Promise<void>;
  blockMenuHost: BlockMenuHost;
  buildCtx: () => Omit<BuildExtensionsCtx, "locale" | "gates" | "isEditable" | "blockMenuHost">;
  /** 兼容静态传入与响应式 getter 传入宿主安全 `editorProps` */
  editorProps?: SafeHostEditorProps | Record<string, unknown>;
  getEditorProps?: () => SafeHostEditorProps | Record<string, unknown> | undefined;
  /** 受控模式下读取宿主当前最新权威内容源，避免关闭能力 gate 同时切换合法新 `:content` 时误拿旧快照报错死锁 */
  getControlledSource?: () => AuthoritativeControlledSource;
  onReady?: (editor: Editor) => void;
  onSessionError?: (diagnostic: EditorSessionErrorDiagnostic) => void;
  onContentError?: (diagnostic: ContentSyncDiagnostic) => void;
}

export function useEditorSession(options: UseEditorSessionOptions) {
  const {
    host,
    profile,
    sessionKey,
    locale,
    localeError,
    retryLocale,
    blockMenuHost,
    buildCtx,
    editorProps,
    getEditorProps,
    getControlledSource,
    onReady,
    onSessionError,
    onContentError,
  } = options;

  const editor = shallowRef<Editor | null>(null);
  const status = ref<SessionStatus>("idle");
  const sessionError = ref<string | null>(null);
  const sessionErrorDiagnostic = ref<EditorSessionErrorDiagnostic | null>(null);
  const isEditable = computed(() => profile.value.mode === "edit");

  let generation = 0;
  let disposed = false;
  /**
   * 两阶段持久化 `lastGoodSnapshot`（闭环 B6）：
   * - 仅在拥有已就绪健康 `previousEditor` 时采样更新，或在新 `candidateEditor` 完整通过构造、内容适配、
   *   `onReady` 与初始 `phase` 提交成功后才推进；
   * - 任何构建期冲突（`extension-conflict`）、关闭 gate 原子节点不兼容（`content-incompatible`）或运行时异常
   *   均保留此快照不被清空，确保宿主修正配置或点击 `retrySession()` 时 100% 无损恢复。
   */
  let lastGoodSnapshot: JSONContent | string | null = null;
  let lastGoodSchema: Schema | null = null;
  let lastAppliedPhase: EditorPhase | null = null;
  let pendingPhase: EditorPhase | null = null;

  const phaseHandlers = new Set<PhaseChangeHandler>();

  const phaseEmitter = {
    emit(event: PhaseChangeEvent) {
      for (const handler of phaseHandlers) {
        handler(event);
      }
    },
  };

  function onPhaseChange(handler: PhaseChangeHandler): PhaseChangeOff {
    phaseHandlers.add(handler);
    return () => phaseHandlers.delete(handler);
  }

  function requestPhaseTransition(nextPhase: EditorPhase): void {
    if (!editor.value || status.value !== "ready") {
      pendingPhase = nextPhase;
      return;
    }
    applyPhaseTransition(
      editor.value,
      lastAppliedPhase ?? nextPhase,
      nextPhase,
      phaseEmitter,
      "mode-change",
    );
    lastAppliedPhase = nextPhase;
  }

  const resolveLiveEditorProps = () => getEditorProps?.() ?? editorProps;

  async function rebuild(): Promise<void> {
    if (!locale.value) return;

    const myGen = ++generation;
    status.value = "loading";
    sessionError.value = null;
    sessionErrorDiagnostic.value = null;

    const previousEditor = editor.value;
    if (previousEditor && !previousEditor.isDestroyed) {
      lastGoodSnapshot = host === "inline" ? previousEditor.getHTML() : previousEditor.getJSON();
      lastGoodSchema = previousEditor.state.schema;
    }

    editor.value = null;

    let previousDestroyed = false;
    const destroyPrevious = (): void => {
      if (previousDestroyed) return;
      previousDestroyed = true;
      previousEditor?.destroy();
    };

    let candidateEditor: Editor | null = null;

    try {
      await nextTick();
      destroyPrevious();
      if (disposed || myGen !== generation) return;

      const userBuildCtx = buildCtx();
      const ctx: BuildExtensionsCtx = {
        locale: locale.value,
        gates: profile.value.gates,
        isEditable,
        blockMenuHost,
        hostEditorProps: resolveLiveEditorProps,
        ...userBuildCtx,
      };

      const extensions = await buildExtensions(host, ctx);
      if (disposed || myGen !== generation) return;

      const nextSchema = getSchema(extensions);
      const controlled = getControlledSource?.();
      let seedContent: JSONContent | string = lastGoodSnapshot ?? EMPTY_DOC;

      if (controlled?.active) {
        const parsed = parseStrictControlledContent(
          controlled.value,
          controlled.format,
          nextSchema,
        );
        if (parsed.ok) {
          // 仅在运行期从已有会话迁移 Schema（`lastGoodSchema !== null`）时校验关闭能力 gate 的原子节点兼容性：
          // 1) 首次冷启动挂载时由目标 Schema 自然过滤未开启标签（不会对外部脏 HTML 误报 `content-incompatible`）；
          // 2) 运行期同步关闭 `image` gate 并将 `:content` 切换为合法纯文本时，直接放行不死锁；
          // 3) 运行期关闭 `image` gate 但受控 `:content` 仍包含原本受支持的 `<img>` 时，精准抛出 `content-incompatible`。
          if (
            lastGoodSchema !== null &&
            controlled.value !== "" &&
            controlled.value !== undefined
          ) {
            assertNoIncompatibleAtomicNodes(controlled.value, lastGoodSchema, nextSchema);
          }
          seedContent = controlled.value === "" ? EMPTY_DOC : parsed.doc.toJSON();
        } else {
          onContentError?.(parsed.diagnostic);
          if (lastGoodSnapshot !== null) {
            assertNoIncompatibleAtomicNodes(lastGoodSnapshot, lastGoodSchema, nextSchema);
          }
        }
      } else if (lastGoodSnapshot !== null) {
        // 非受控模式下保护用户当前编辑快照中的无子原子节点不因关闭 gate 而静默蒸发
        assertNoIncompatibleAtomicNodes(lastGoodSnapshot, lastGoodSchema, nextSchema);
      }

      const initialContent = ContentAdapter.prepareEditorContent(seedContent, extensions);

      candidateEditor = new Editor({
        editable: profile.value.mode === "edit",
        extensions,
        content: initialContent,
        editorProps: buildMergedViewEditorProps(host, resolveLiveEditorProps),
      });

      if (disposed || myGen !== generation) {
        candidateEditor.destroy();
        candidateEditor = null;
        return;
      }

      onReady?.(candidateEditor);

      const targetPhase = pendingPhase ?? profile.value.mode;
      pendingPhase = null;

      if (lastAppliedPhase !== targetPhase) {
        applyPhaseTransition(
          candidateEditor,
          lastAppliedPhase,
          targetPhase,
          phaseEmitter,
          lastAppliedPhase === null ? "ready" : "mode-change",
        );
        lastAppliedPhase = targetPhase;
      } else {
        phaseEmitter.emit({
          from: null,
          to: targetPhase,
          editor: candidateEditor,
          reason: "ready",
        });
        lastAppliedPhase = targetPhase;
      }

      // 两阶段提交完成：仅在全部环节成功且代际仍有效后推进快照与 schema，并正式发布实例
      lastGoodSnapshot = host === "inline" ? candidateEditor.getHTML() : candidateEditor.getJSON();
      lastGoodSchema = candidateEditor.state.schema;
      editor.value = candidateEditor;
      candidateEditor = null;
      status.value = "ready";
    } catch (error) {
      // 强制销毁任何半成品候选实例，同时严格保留前一次健康的 `lastGoodSnapshot` 供重试恢复
      candidateEditor?.destroy();
      candidateEditor = null;
      if (disposed || myGen !== generation) return;
      console.error("[useEditorSession] rebuild failed:", error);

      const fallbackMsg = locale.value?.editor.sessionInitFailed ?? "Editor initialization failed";
      const diagnostic = classifySessionError(error, fallbackMsg);
      sessionError.value = diagnostic.message;
      sessionErrorDiagnostic.value = diagnostic;
      status.value = "error";
      editor.value = null;
      onSessionError?.(diagnostic);
    } finally {
      destroyPrevious();
    }
  }

  function retrySession(): void {
    if ((!locale.value || localeError?.value) && retryLocale) {
      status.value = "loading";
      sessionError.value = null;
      sessionErrorDiagnostic.value = null;
      const beforeMessages = locale.value;
      void retryLocale().then(() => {
        if (disposed) return;
        if (!localeError?.value && locale.value && locale.value === beforeMessages) {
          void rebuild();
        }
      });
      return;
    }
    void rebuild();
  }

  watch(sessionKey, (newKey, oldKey) => {
    if (!oldKey || !newKey || newKey === oldKey) return;
    void rebuild();
  });

  watch(
    () => profile.value.mode,
    (mode) => requestPhaseTransition(mode),
  );

  onScopeDispose(() => {
    disposed = true;
    generation += 1;
    editor.value?.destroy();
    editor.value = null;
    status.value = "idle";
    phaseHandlers.clear();
  });

  watch(
    locale,
    (messages) => {
      if (messages) void rebuild();
    },
    { immediate: true },
  );

  if (localeError) {
    watch(
      localeError,
      (err) => {
        if (!err || disposed) return;
        if (!editor.value) {
          const diagnostic: EditorSessionErrorDiagnostic = {
            kind: "dependency-missing",
            message: err.message || "Failed to load editor locale",
            cause: err,
          };
          sessionError.value = diagnostic.message;
          sessionErrorDiagnostic.value = diagnostic;
          status.value = "error";
          onSessionError?.(diagnostic);
        }
      },
      { immediate: true },
    );
  }

  return {
    editor,
    status,
    sessionError,
    sessionErrorDiagnostic,
    isEditable,
    getGeneration: () => generation,
    getLastGoodSnapshot: () => lastGoodSnapshot,
    onPhaseChange,
    requestPhaseTransition,
    retrySession,
  };
}
