import { Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export type AiSessionPhase = "idle" | "prompting" | "streaming" | "ready" | "stashed" | "conflict";
export type AiSessionMode = "replace" | "continue" | "custom";

export interface AiSessionSnapshot {
  phase: AiSessionPhase;
  mode: AiSessionMode;
  /** 面板是否展开可见（`prompting` / `streaming` / `ready` / `conflict` 为 `true`，`idle` / `stashed` 为 `false`） */
  visible: boolean;
  isStreaming: boolean;
  sessionId: string;
  requestId: string | null;
  /** `replace` / `custom` 为目标替换区间；`continue` 为参考上下文区间 */
  range: { from: number; to: number };
  /** 兼容历史状态字段读取：目标选区（`replace`/`custom` 为 `range`，`continue` 为 `{ from: insertPos, to: insertPos }`） */
  originalSelection: { from: number; to: number };
  /** `continue` 续写插入锚点；`replace` / `custom` 等于 `range.to` */
  insertPos: number;
  originalText: string;
  suggestedText: string;
  customPrompt: string;
  errorMessage: string | null;
}

export interface AiSessionPluginState extends AiSessionSnapshot {
  /** 会话启动时采样的 `doc.slice(range.from, range.to)` 精确指纹，用于拦截等长篡改（闭环 B4） */
  originalSlice: Slice;
  decorations: DecorationSet;
}

export type AiSessionMetaAction =
  | {
      type: "start";
      mode: AiSessionMode;
      phase: "prompting" | "streaming";
      sessionId: string;
      requestId: string | null;
      range: { from: number; to: number };
      insertPos: number;
      originalText: string;
      customPrompt?: string;
    }
  | {
      type: "begin-request";
      sessionId: string;
      requestId: string;
      customPrompt?: string;
    }
  | {
      type: "stream-token";
      sessionId: string;
      requestId: string;
      suggestedText: string;
    }
  | {
      type: "stream-complete";
      sessionId: string;
      requestId: string;
      suggestedText: string;
    }
  | {
      type: "back-to-prompt";
      sessionId: string;
    }
  | {
      type: "stash";
      sessionId?: string;
    }
  | {
      type: "reopen";
      sessionId?: string;
    }
  | {
      type: "mark-conflict";
      sessionId?: string;
    }
  | {
      type: "accept-commit";
    }
  | {
      type: "reset";
    };

export const aiSessionPluginKey = new PluginKey<AiSessionPluginState>("yanivAiSession");

export function createIdleAiSessionState(): AiSessionPluginState {
  return {
    phase: "idle",
    mode: "replace",
    visible: false,
    isStreaming: false,
    sessionId: "",
    requestId: null,
    range: { from: 0, to: 0 },
    originalSelection: { from: 0, to: 0 },
    insertPos: 0,
    originalText: "",
    originalSlice: Slice.empty,
    suggestedText: "",
    customPrompt: "",
    errorMessage: null,
    decorations: DecorationSet.empty,
  };
}

function isPhaseVisible(phase: AiSessionPhase): boolean {
  return (
    phase === "prompting" || phase === "streaming" || phase === "ready" || phase === "conflict"
  );
}

function computeOriginalSelection(
  mode: AiSessionMode,
  range: { from: number; to: number },
  insertPos: number,
): { from: number; to: number } {
  return mode === "continue" ? { from: insertPos, to: insertPos } : { ...range };
}

export interface BuildAiDecorationsOptions {
  getReopenLabel?: () => string;
  onReopenFromStash?: (sessionId: string) => void;
}

/**
 * 根据当前不可变 `AiSessionPluginState` 构建三模式 `DecorationSet`（零 Schema Mark 污染）。
 */
export function buildAiSessionDecorations(
  doc: ProseMirrorNode,
  state: Omit<AiSessionPluginState, "decorations">,
  opts: BuildAiDecorationsOptions = {},
): DecorationSet {
  if (state.phase === "idle" || !state.sessionId) {
    return DecorationSet.empty;
  }

  const docSize = doc.content.size;
  const from = Math.max(0, Math.min(state.range.from, docSize));
  const to = Math.max(from, Math.min(state.range.to, docSize));
  const insertPos = Math.max(0, Math.min(state.insertPos, docSize));

  const decos: Decoration[] = [];
  const baseClass = `ye-ai-deco ye-ai-deco--${state.phase}`;

  if (from < to) {
    decos.push(
      Decoration.inline(from, to, {
        class: state.mode === "continue" ? `${baseClass} ye-ai-deco--context` : baseClass,
        "data-ai-session-id": state.sessionId,
        "data-ai-phase": state.phase,
        "data-ai-mode": state.mode,
      }),
    );
  }

  // `continue` 模式：在 `insertPos` 渲染幽灵续写预览 Widget（严禁提前向文档插入真实空格占位！）
  if (state.mode === "continue") {
    const previewText = state.suggestedText;
    if (previewText || state.phase === "streaming" || state.phase === "stashed") {
      decos.push(
        Decoration.widget(
          insertPos,
          () => {
            const ghost = document.createElement("span");
            ghost.className = `ye-ai-ghost ye-ai-ghost--${state.phase}`;
            ghost.setAttribute("data-ai-session-id", state.sessionId);
            ghost.setAttribute("data-ai-phase", state.phase);
            ghost.setAttribute("contenteditable", "false");
            ghost.textContent = previewText ? ` ${previewText}` : " …";
            return ghost;
          },
          { side: 1, key: `ghost-${state.sessionId}-${state.phase}-${previewText.length}` },
        ),
      );
    }
  }

  // `stashed` 态：挂载键盘可聚焦无障碍重开触发点（支持 Tab + Enter/Space 或鼠标点击恢复浮层）
  if (state.phase === "stashed") {
    const pinPos = state.mode === "continue" ? insertPos : to;
    decos.push(
      Decoration.widget(
        pinPos,
        () => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.contentEditable = "false";
          btn.className = "ye-ai-stash-pin";
          btn.setAttribute("data-ai-session-id", state.sessionId);
          const rawLabel = opts.getReopenLabel?.();
          const label =
            rawLabel && rawLabel !== "editor.aiReopenStashed" ? rawLabel : "Reopen AI suggestion";
          btn.setAttribute("aria-label", label);
          btn.title = label;
          btn.textContent = "AI";
          btn.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
          });
          btn.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter" || ev.key === " " || ev.key === "Spacebar") {
              ev.preventDefault();
              ev.stopPropagation();
              opts.onReopenFromStash?.(state.sessionId);
            }
          });
          btn.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            opts.onReopenFromStash?.(state.sessionId);
          });
          return btn;
        },
        { side: 1, key: `stash-pin-${state.sessionId}` },
      ),
    );
  }

  return decos.length > 0 ? DecorationSet.create(doc, decos) : DecorationSet.empty;
}

/**
 * 逐笔 `StepMap` 映射目标范围并检测内部是否发生任何结构或文本触碰，结合 `originalSlice` 指纹彻底拦截等长篡改（闭环 B4）。
 */
function mapAndValidateTargetAcrossTransaction(
  tr: Transaction,
  prev: AiSessionPluginState,
  newDoc: ProseMirrorNode,
):
  | { kind: "unchanged"; range: { from: number; to: number }; insertPos: number }
  | { kind: "conflict"; range: { from: number; to: number }; insertPos: number } {
  let curFrom = prev.range.from;
  let curTo = prev.range.to;
  let curInsertPos = prev.insertPos;
  let touchedInternally = false;

  for (const stepMap of tr.mapping.maps) {
    stepMap.forEach((oldStart, oldEnd, newStart, newEnd) => {
      if (curFrom < curTo) {
        // 任何落入 (curFrom, curTo) 内部或跨越边界吞噬选区的变更均视为目标被篡改
        // 注意：纯在左边界外侧插入 (oldStart === oldEnd && oldEnd <= curFrom) 或右边界外侧插入 (oldStart >= curTo) 不触碰选区内部！
        const isPureInsertBefore = oldStart === oldEnd && oldEnd <= curFrom;
        const isPureInsertAfter = oldStart === oldEnd && oldStart >= curTo;
        const isDisjointBefore = oldEnd <= curFrom;
        const isDisjointAfter = oldStart >= curTo;
        if (!isPureInsertBefore && !isPureInsertAfter && !isDisjointBefore && !isDisjointAfter) {
          touchedInternally = true;
        }
      } else if (oldStart < curFrom && oldEnd > curFrom) {
        // 折叠点被跨越删除
        touchedInternally = true;
      }

      if (prev.mode === "continue") {
        // 续写锚点处直接打字或删改紧邻锚点（oldStart <= curInsertPos && oldEnd >= curInsertPos）立即转入 conflict，
        // 防止陈旧续写插在用户刚输入的新字之前导致语序错乱；锚点之前的远端编辑（oldEnd < curInsertPos）仍平滑映射偏移
        const hasChange = newEnd !== newStart || oldEnd !== oldStart;
        if (hasChange && oldStart <= curInsertPos && oldEnd >= curInsertPos) {
          touchedInternally = true;
        }
      }
    });

    // 左边界 assoc=1（边界前外部插入把选区整体右推，不吞入外部新字），右边界 assoc=-1（边界后外部插入不吞入新字）
    curFrom = stepMap.map(curFrom, 1);
    curTo = stepMap.map(curTo, -1);
    curInsertPos = stepMap.map(curInsertPos, -1);
  }

  const docSize = newDoc.content.size;
  const clampedFrom = Math.max(0, Math.min(curFrom, docSize));
  const clampedTo = Math.max(clampedFrom, Math.min(curTo, docSize));
  const clampedInsertPos = Math.max(0, Math.min(curInsertPos, docSize));

  if (
    touchedInternally ||
    curFrom < 0 ||
    curTo > docSize ||
    curFrom > curTo ||
    !newDoc.slice(clampedFrom, clampedTo).eq(prev.originalSlice)
  ) {
    return {
      kind: "conflict",
      range: { from: clampedFrom, to: clampedTo },
      insertPos: clampedInsertPos,
    };
  }

  return {
    kind: "unchanged",
    range: { from: clampedFrom, to: clampedTo },
    insertPos: prev.mode === "continue" ? clampedInsertPos : clampedTo,
  };
}

export interface CreateAiSessionPluginOptions extends BuildAiDecorationsOptions {
  /** 当宿主编辑器从可编辑切入 `preview` 只读态时通知控制器中止在途流并收起会话 */
  onEditableLost?: () => void;
}

export function getAiSessionState(state: EditorState): AiSessionPluginState {
  return aiSessionPluginKey.getState(state) ?? createIdleAiSessionState();
}

export function createAiSessionPlugin(
  options: CreateAiSessionPluginOptions = {},
): Plugin<AiSessionPluginState> {
  const withDecorations = (
    doc: ProseMirrorNode,
    next: Omit<AiSessionPluginState, "decorations">,
  ): AiSessionPluginState => ({
    ...next,
    decorations: buildAiSessionDecorations(doc, next, options),
  });

  return new Plugin<AiSessionPluginState>({
    key: aiSessionPluginKey,

    state: {
      init() {
        return createIdleAiSessionState();
      },

      apply(tr, prev, _oldState, newState) {
        const meta = tr.getMeta(aiSessionPluginKey) as AiSessionMetaAction | undefined;

        if (meta) {
          switch (meta.type) {
            case "reset":
            case "accept-commit": {
              return createIdleAiSessionState();
            }

            case "start": {
              const docSize = newState.doc.content.size;
              const from = Math.max(0, Math.min(meta.range.from, docSize));
              const to = Math.max(from, Math.min(meta.range.to, docSize));
              const insertPos = Math.max(0, Math.min(meta.insertPos, docSize));
              const range = { from, to };
              const phase = meta.phase;
              return withDecorations(newState.doc, {
                phase,
                mode: meta.mode,
                visible: isPhaseVisible(phase),
                isStreaming: phase === "streaming",
                sessionId: meta.sessionId,
                requestId: meta.requestId,
                range,
                originalSelection: computeOriginalSelection(meta.mode, range, insertPos),
                insertPos,
                originalText: meta.originalText,
                originalSlice: newState.doc.slice(from, to),
                suggestedText: "",
                customPrompt: meta.customPrompt ?? "",
                errorMessage: null,
              });
            }

            case "begin-request": {
              if (prev.sessionId !== meta.sessionId) return prev;
              return withDecorations(newState.doc, {
                ...prev,
                phase: "streaming",
                visible: true,
                isStreaming: true,
                requestId: meta.requestId,
                suggestedText: "",
                customPrompt: meta.customPrompt ?? prev.customPrompt,
                errorMessage: null,
              });
            }

            case "stream-token": {
              if (
                prev.sessionId !== meta.sessionId ||
                prev.requestId !== meta.requestId ||
                prev.phase === "idle" ||
                prev.phase === "conflict"
              ) {
                return prev;
              }
              return withDecorations(newState.doc, {
                ...prev,
                suggestedText: meta.suggestedText,
              });
            }

            case "stream-complete": {
              if (
                prev.sessionId !== meta.sessionId ||
                prev.requestId !== meta.requestId ||
                prev.phase === "idle"
              ) {
                return prev;
              }
              // 若用户已在流式期间外点收起为 stashed 或触发了 conflict，保持其外层可见性策略
              const nextPhase: AiSessionPhase =
                prev.phase === "conflict"
                  ? "conflict"
                  : prev.phase === "stashed"
                    ? "stashed"
                    : "ready";
              return withDecorations(newState.doc, {
                ...prev,
                phase: nextPhase,
                visible: isPhaseVisible(nextPhase),
                isStreaming: false,
                suggestedText: meta.suggestedText,
              });
            }

            case "back-to-prompt": {
              if (prev.sessionId !== meta.sessionId || prev.mode !== "custom") return prev;
              return withDecorations(newState.doc, {
                ...prev,
                phase: "prompting",
                visible: true,
                isStreaming: false,
                requestId: null,
              });
            }

            case "stash": {
              if (prev.phase === "idle") return prev;
              if (meta.sessionId && prev.sessionId !== meta.sessionId) return prev;
              return withDecorations(newState.doc, {
                ...prev,
                phase: "stashed",
                visible: false,
                isStreaming: false,
              });
            }

            case "reopen": {
              if (prev.phase !== "stashed") return prev;
              if (meta.sessionId && prev.sessionId !== meta.sessionId) return prev;
              const reopenedPhase: AiSessionPhase =
                prev.mode === "custom" && !prev.suggestedText.trim() ? "prompting" : "ready";
              return withDecorations(newState.doc, {
                ...prev,
                phase: reopenedPhase,
                visible: true,
                isStreaming: false,
              });
            }

            case "mark-conflict": {
              if (prev.phase === "idle") return prev;
              if (meta.sessionId && prev.sessionId !== meta.sessionId) return prev;
              return withDecorations(newState.doc, {
                ...prev,
                phase: "conflict",
                visible: true,
                isStreaming: false,
              });
            }
          }
        }

        if (!tr.docChanged || prev.phase === "idle") {
          return prev;
        }

        const mapped = mapAndValidateTargetAcrossTransaction(tr, prev, newState.doc);
        if (mapped.kind === "conflict") {
          // 目标选区被用户修改（含删词后敲入等长新词）：立即置为 conflict 保护态，阻断盲目覆盖
          return withDecorations(newState.doc, {
            ...prev,
            phase: "conflict",
            visible: true,
            isStreaming: false,
            range: mapped.range,
            originalSelection: computeOriginalSelection(prev.mode, mapped.range, mapped.insertPos),
            insertPos: mapped.insertPos,
          });
        }

        return withDecorations(newState.doc, {
          ...prev,
          range: mapped.range,
          originalSelection: computeOriginalSelection(prev.mode, mapped.range, mapped.insertPos),
          insertPos: mapped.insertPos,
        });
      },
    },

    props: {
      decorations(state) {
        return aiSessionPluginKey.getState(state)?.decorations ?? DecorationSet.empty;
      },

      handleDOMEvents: {
        keydown(view, event) {
          const target = event.target;
          if (!(target instanceof Element) || !target.closest(".ye-ai-stash-pin")) {
            return false;
          }
          if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") {
            const current = aiSessionPluginKey.getState(view.state);
            event.preventDefault();
            event.stopPropagation();
            if (current && current.phase === "stashed" && view.editable) {
              options.onReopenFromStash?.(current.sessionId);
            }
            return true;
          }
          return false;
        },

        click(view, event) {
          const current = aiSessionPluginKey.getState(view.state);
          if (!current || current.phase !== "stashed" || !view.editable) {
            return false;
          }
          const target = event.target;
          if (!(target instanceof Element)) return false;
          const hit = target.closest("[data-ai-session-id]");
          if (!hit || hit.getAttribute("data-ai-session-id") !== current.sessionId) {
            return false;
          }
          event.preventDefault();
          event.stopPropagation();
          options.onReopenFromStash?.(current.sessionId);
          return true;
        },
      },
    },

    /**
     * 严守不变量 #38 铁律：
     * ProseMirror 插件集合变动（如动态挂载/卸载 BubbleMenu）会销毁并重建所有 Plugin View！
     * 此处 view 仅观测 `view.editable` 从 true → false 切换（遵守不变量 #9 切 preview 自清理），
     * `destroy()` **绝对不调用** `abort()` 中止在途 AI 网络流！
     */
    view(initialView) {
      let wasEditable = initialView.editable;
      return {
        update(view) {
          const nowEditable = view.editable;
          const lostEditable = wasEditable && !nowEditable;
          wasEditable = nowEditable;
          if (lostEditable || (!nowEditable && getAiSessionState(view.state).phase !== "idle")) {
            options.onEditableLost?.();
          }
        },
        destroy() {
          // 刻意为空：严禁在此处 abort 在途 AI 网络请求（不变量 #38）
        },
      };
    },
  });
}
