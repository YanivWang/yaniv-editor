import { closeHistory } from "@tiptap/pm/history";
import {
  Fragment,
  Slice,
  type Node as ProseMirrorNode,
  type ResolvedPos,
  type Schema,
} from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";

import { showEditorNotice } from "@/core/overlayFeedback";
import { aiClient, type createAiClient } from "@/features/ai/client";
import { buildDocumentContext } from "@/features/ai/shared/documentContext";
import { parseMarkdownToSlice } from "@/markdown/index";

import {
  aiSessionPluginKey,
  createAiSessionPlugin,
  getAiSessionState,
  type AiSessionMetaAction,
  type AiSessionPluginState,
  type AiSessionSnapshot,
} from "./aiSessionPlugin";

import type { AiStreamCallbacks } from "../types";
import type { Editor } from "@tiptap/core";

type AiClient = ReturnType<typeof createAiClient>;
export type AiStreamInvoker = (
  content: string,
  sysPrompt: string,
  callbacks: AiStreamCallbacks,
) => void;

const CONTROLLER_INSTANCE_SYMBOL = Symbol.for("yaniv.aiSessionController");

type EditorWithAiController = Editor & {
  [CONTROLLER_INSTANCE_SYMBOL]?: AiSessionController;
};

interface StreamRequestTicket {
  readonly editor: Editor;
  readonly generation: number;
  readonly sessionId: string;
  readonly requestId: string;
  readonly abortController: AbortController;
}

/**
 * 若 `codeBlock` 内 AI 输出包裹了单层外围围栏（如 ```` ```ts\n...\n``` ```` 或 `~~~py\n...\n~~~`），
 * 仅在整段内容由单个完整围栏包裹时剥离外层围栏并保留内部纯代码文本。
 */
function stripOuterCodeFence(raw: string): string {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  let firstIdx = 0;
  while (firstIdx < lines.length && lines[firstIdx].trim() === "") firstIdx += 1;
  let lastIdx = lines.length - 1;
  while (lastIdx > firstIdx && lines[lastIdx].trim() === "") lastIdx -= 1;

  if (lastIdx <= firstIdx) return raw;

  const openMatch = /^\s*(`{3,}|~{3,})([^\r\n]*)$/.exec(lines[firstIdx]);
  if (!openMatch) return raw;

  const fenceChar = openMatch[1][0];
  const fenceLen = openMatch[1].length;
  const closePattern = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
  if (!closePattern.test(lines[lastIdx])) return raw;

  // 若中间行提前出现能闭合外层围栏的分隔行，说明存在多个并列围栏块，不误剥
  for (let i = firstIdx + 1; i < lastIdx; i += 1) {
    if (closePattern.test(lines[i])) return raw;
  }

  return lines.slice(firstIdx + 1, lastIdx).join("\n");
}

function isInsideTableCell($pos: ResolvedPos): boolean {
  for (let d = $pos.depth; d >= 1; d -= 1) {
    const name = $pos.node(d).type.name;
    if (name === "tableCell" || name === "tableHeader") return true;
  }
  return false;
}

function fragmentContainsTable(fragment: Fragment): boolean {
  for (let i = 0; i < fragment.childCount; i += 1) {
    const child = fragment.child(i);
    if (child.type.name === "table") return true;
    if (child.childCount > 0 && fragmentContainsTable(child.content)) return true;
  }
  return false;
}

/**
 * 将位于 `tableCell` / `tableHeader` 内被禁止嵌套的 `table` 节点展平为每行一段合法段落文本，
 * 避免产生非法套娃子表格或触发 `RangeError`。
 */
function flattenTablesInFragment(fragment: Fragment, schema: Schema): Fragment {
  const paragraphType = schema.nodes.paragraph;
  const out: ProseMirrorNode[] = [];

  for (let i = 0; i < fragment.childCount; i += 1) {
    const child = fragment.child(i);
    if (child.type.name === "table") {
      child.forEach((row) => {
        const cellTexts: string[] = [];
        row.forEach((cell) => {
          const text = cell.textBetween(0, cell.content.size, " ").trim();
          cellTexts.push(text);
        });
        const line = cellTexts.join(" | ").trim();
        out.push(paragraphType.create(null, line ? [schema.text(line)] : undefined));
      });
    } else if (child.childCount > 0 && fragmentContainsTable(child.content)) {
      const nextContent = flattenTablesInFragment(child.content, schema);
      try {
        out.push(child.copy(nextContent));
      } catch {
        const fallback = child.textBetween(0, child.content.size, " ").trim();
        out.push(paragraphType.create(null, fallback ? [schema.text(fallback)] : undefined));
      }
    } else {
      out.push(child);
    }
  }

  return Fragment.fromArray(out);
}

/**
 * 单行纯内联输出保留首尾单个连接空格（如 `" world"` 或 `" **world** "`），
 * 防止 CommonMark 段落修剪导致行内续写/替换与邻近英文单词粘连。
 */
function preserveSingleLineBoundarySpaces(slice: Slice, rawText: string, schema: Schema): Slice {
  if (/[\r\n]/.test(rawText)) return slice;
  if (
    slice.openStart !== 1 ||
    slice.openEnd !== 1 ||
    slice.content.childCount !== 1 ||
    slice.content.firstChild?.type.name !== "paragraph"
  ) {
    return slice;
  }

  const para = slice.content.firstChild;
  if (para.childCount === 0) return slice;

  const hasLeading = /^[ \t]/.test(rawText);
  const hasTrailing = /[ \t]$/.test(rawText);
  if (!hasLeading && !hasTrailing) return slice;

  const children: ProseMirrorNode[] = [];
  para.forEach((child) => children.push(child));

  const firstText = children[0]?.isText ? (children[0].text ?? "") : "";
  if (hasLeading && !firstText.startsWith(" ")) {
    children.unshift(schema.text(" "));
  }

  const lastNode = children[children.length - 1];
  const lastText = lastNode?.isText ? (lastNode.text ?? "") : "";
  if (hasTrailing && !lastText.endsWith(" ")) {
    children.push(schema.text(" "));
  }

  const nextPara = para.copy(Fragment.fromArray(children));
  return new Slice(Fragment.from(nextPara), 1, 1);
}

/**
 * 依据当前选区所在父容器 `contentMatch` 安全拟合 AI 输出（闭环 B4 & H4）：
 * - `codeBlock` 内剥离 AI 包裹的外层代码围栏，保持纯代码文本、不劈裂代码块；
 * - 行内续写/替换保留单行输出的首尾单个连接空格，不被 `trim()` 吞没；
 * - 位于 `tableCell` / `tableHeader` 内时自动展平 AI 返回的 Markdown 表格，杜绝嵌套非法子表；
 * - 整段跨块替换时向段落边界对齐闭合块切片，消除首尾幽灵空段落；
 * - 全流程在草稿事务上执行 `doc.check()` 验证整棵树 Schema 合法性；若特殊狭窄容器不兼容则平滑退化为纯文本行内 Slice。
 */
function buildFittedAcceptTransaction(
  editor: Editor,
  targetFrom: number,
  targetTo: number,
  suggestedText: string,
) {
  const { state } = editor;
  const schema: Schema = state.schema;
  const doc: ProseMirrorNode = state.doc;
  const docSize = doc.content.size;

  const from = Math.max(0, Math.min(targetFrom, docSize));
  const to = Math.max(from, Math.min(targetTo, docSize));
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);

  const inCodeBlock = Boolean($from.parent.type.spec.code && $to.parent.type.spec.code);
  const inTableCell = isInsideTableCell($from) || isInsideTableCell($to);

  const buildWithBounds = (replaceFrom: number, replaceTo: number, candidateSlice: Slice) => {
    try {
      let tr = closeHistory(state.tr);
      tr = tr.replace(replaceFrom, replaceTo, candidateSlice);
      if (tr.steps.length === 0) return null;
      tr.doc.check();
      const endPos = Math.max(0, Math.min(tr.mapping.map(replaceTo, 1), tr.doc.content.size));
      tr = tr.setSelection(TextSelection.near(tr.doc.resolve(endPos), -1));
      tr = tr.setMeta(aiSessionPluginKey, { type: "accept-commit" } satisfies AiSessionMetaAction);
      return tr.scrollIntoView();
    } catch {
      return null;
    }
  };

  const tryBuildWithSlice = (candidateSlice: Slice) => {
    // 闭合块切片替换整段（或覆盖段首/段尾）时对齐段落外边界，避免在首尾多出幽灵空 <p></p>
    const isClosedBlockSlice =
      candidateSlice.openStart === 0 &&
      candidateSlice.openEnd === 0 &&
      candidateSlice.content.childCount > 0 &&
      Boolean(candidateSlice.content.firstChild?.isBlock);

    if (isClosedBlockSlice) {
      let expandedFrom = from;
      let expandedTo = to;

      if (
        $from.depth >= 1 &&
        ($from.parent.type.name === "paragraph" || $from.parent.type.name === "heading") &&
        $from.parentOffset === 0
      ) {
        expandedFrom = $from.before();
      }
      if (
        $to.depth >= 1 &&
        ($to.parent.type.name === "paragraph" || $to.parent.type.name === "heading") &&
        $to.parentOffset === $to.parent.content.size
      ) {
        expandedTo = $to.after();
      }

      if (expandedFrom !== from || expandedTo !== to) {
        const expandedTr = buildWithBounds(expandedFrom, expandedTo, candidateSlice);
        if (expandedTr) return expandedTr;
      }
    }

    return buildWithBounds(from, to, candidateSlice);
  };

  if (!inCodeBlock) {
    const parsed = parseMarkdownToSlice(suggestedText, {
      schema,
      profile: "ai-strict",
    });
    if (parsed.slice.size > 0) {
      let candidateSlice = preserveSingleLineBoundarySpaces(parsed.slice, suggestedText, schema);
      if (inTableCell && fragmentContainsTable(candidateSlice.content)) {
        const flattened = flattenTablesInFragment(candidateSlice.content, schema);
        candidateSlice = new Slice(flattened, 0, 0);
      }
      const richTr = tryBuildWithSlice(candidateSlice);
      if (richTr) return richTr;
    }
  }

  // 安全降级：纯文本内联 Slice（codeBlock 剥离外层围栏；单行保留首尾单个连接空格）
  let plainText: string;
  if (inCodeBlock) {
    plainText = stripOuterCodeFence(suggestedText);
  } else if (!/[\r\n]/.test(suggestedText)) {
    const core = suggestedText.trim();
    plainText = core
      ? `${/^[ \t]/.test(suggestedText) ? " " : ""}${core}${/[ \t]$/.test(suggestedText) ? " " : ""}`
      : "";
  } else {
    plainText = suggestedText.trim();
  }
  if (!plainText) return null;
  const fallbackSlice = Slice.maxOpen(Fragment.from(schema.text(plainText)));
  return tryBuildWithSlice(fallbackSlice);
}

/**
 * 实例级 AI 会话控制器（每 `Editor` 实例独占一份，零模块级可变状态，闭环 B2/B3/B4/H3/H4）。
 *
 * 生命周期铁律（遵守不变量 #38）：
 * - 严禁在 ProseMirror Plugin `view.destroy()` 中调用 `abort()`（开关 BubbleMenu 重建 Plugin View 时不断流）；
 * - 仅在 `editor` 真正销毁（`destroy`）、切入只读 `mode="preview"`、目标发生 `conflict`、或同实例主动取消/发起新会话时中止请求；
 * - 所有异步流回调强制核验 `(editor, generation, sessionId, requestId)` 四元组。
 */
export class AiSessionController {
  private readonly editor: Editor;
  private generation = 0;
  private sessionSeq = 0;
  private requestSeq = 0;
  private activeSessionId = "";
  private activeRequestId: string | null = null;
  private abortController: AbortController | null = null;
  private customClient: AiClient = aiClient;
  private documentContextLimit: number | undefined = undefined;
  private extensionLocaleText: ((key: string) => string) | null = null;
  private hostLocaleText: ((key: string) => string) | null = null;
  private disposed = false;

  private readonly onEditorDestroy = () => {
    this.dispose();
  };

  private readonly onEditorTransaction = ({
    transaction,
  }: {
    transaction: { docChanged: boolean };
  }) => {
    if (this.disposed || this.editor.isDestroyed) return;
    if (!this.editor.isEditable) {
      if (this.abortController || this.getState().phase !== "idle") {
        this.handleEditableLost();
      }
      return;
    }
    if (transaction.docChanged && this.abortController) {
      const pluginState = getAiSessionState(this.editor.state);
      // 若用户在流式生成途中篡改了目标选区导致进入 conflict，立即中止在途请求节省配额
      if (pluginState.phase === "conflict") {
        this.abortActiveStream();
      }
    }
  };

  constructor(editor: Editor) {
    this.editor = editor;
    this.ensurePluginRegistered();
    this.editor.on("destroy", this.onEditorDestroy);
    this.editor.on("transaction", this.onEditorTransaction);
  }

  /**
   * 若调用方在最小扩展集（未显式传 `AiSessionExtension`）中直接使用控制器，自动补注实例级插件。
   */
  ensurePluginRegistered(): void {
    if (this.disposed || this.editor.isDestroyed) return;
    const hasPlugin = this.editor.state.plugins.some((p) => p.spec.key === aiSessionPluginKey);
    if (!hasPlugin) {
      this.editor.registerPlugin(
        createAiSessionPlugin({
          getReopenLabel: () => this.getLocaleText("editor.aiReopenStashed"),
          onReopenFromStash: (sessionId) => {
            this.reopen(sessionId);
          },
          onEditableLost: () => {
            this.handleEditableLost();
          },
        }),
      );
    }
  }

  bindLocale(getLocaleText?: (key: string) => string): void {
    if (getLocaleText) {
      this.extensionLocaleText = getLocaleText;
    }
  }

  /**
   * 供声明式宿主组件（如 `<YanivAiHost>`）在具备显式 `props.t` 或 `EditorLocaleKey` 上下文时绑定翻译器，
   * 并返回对称解绑函数，防止组件卸载后在控制器上残留过期闭包或覆盖扩展级翻译器。
   */
  bindHostLocale(translator: (key: string) => string): () => void {
    this.hostLocaleText = translator;
    return () => {
      if (this.hostLocaleText === translator) {
        this.hostLocaleText = null;
      }
    };
  }

  private getLocaleText(key: string): string {
    if (this.hostLocaleText) return this.hostLocaleText(key);
    if (this.extensionLocaleText) return this.extensionLocaleText(key);
    return key;
  }

  translate(key: string): string {
    return this.getLocaleText(key);
  }

  getGeneration(): number {
    return this.generation;
  }

  getState(): AiSessionSnapshot {
    if (this.editor.isDestroyed) {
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
        suggestedText: "",
        customPrompt: "",
        errorMessage: null,
      };
    }
    const s: AiSessionPluginState = getAiSessionState(this.editor.state);
    return {
      phase: s.phase,
      mode: s.mode,
      visible: s.visible,
      isStreaming: s.isStreaming,
      sessionId: s.sessionId,
      requestId: s.requestId,
      range: { ...s.range },
      originalSelection: { ...s.originalSelection },
      insertPos: s.insertPos,
      originalText: s.originalText,
      suggestedText: s.suggestedText,
      customPrompt: s.customPrompt,
      errorMessage: s.errorMessage,
    };
  }

  isVisible(): boolean {
    return this.getState().visible;
  }

  /**
   * 接管当前实例的取消句柄；换成另一个流时先将上一个 `abort()`。
   * 严禁无条件传 `null` 清空（流结束必须调用按身份匹配的 `clearAbortController(ctrl)`）。
   */
  setAbortController(nextController: AbortController): void {
    const previous = this.abortController;
    if (previous && previous !== nextController) {
      previous.abort();
    }
    this.abortController = nextController;
  }

  clearAbortController(targetController: AbortController): void {
    if (this.abortController === targetController) {
      this.abortController = null;
    }
  }

  private dispatchMeta(action: AiSessionMetaAction): void {
    if (this.disposed || this.editor.isDestroyed || !this.editor.view) return;
    const tr = this.editor.state.tr
      .setMeta(aiSessionPluginKey, action)
      .setMeta("addToHistory", false);
    this.editor.view.dispatch(tr);
  }

  private isTicketCurrent(ticket: StreamRequestTicket): boolean {
    return (
      !this.disposed &&
      this.editor === ticket.editor &&
      !this.editor.isDestroyed &&
      this.editor.isEditable &&
      Boolean(this.editor.view?.editable) &&
      this.generation === ticket.generation &&
      this.activeSessionId === ticket.sessionId &&
      this.activeRequestId === ticket.requestId
    );
  }

  private createSessionIds(withRequest: boolean): {
    sessionId: string;
    requestId: string | null;
  } {
    this.sessionSeq += 1;
    const sessionId = `ai-s-${this.generation}-${this.sessionSeq}`;
    this.activeSessionId = sessionId;
    if (withRequest) {
      this.requestSeq += 1;
      const requestId = `ai-r-${this.generation}-${this.requestSeq}`;
      this.activeRequestId = requestId;
      return { sessionId, requestId };
    }
    this.activeRequestId = null;
    return { sessionId, requestId: null };
  }

  private abortActiveStream(): void {
    this.activeRequestId = null;
    if (!this.abortController) return;
    const ctrl = this.abortController;
    this.abortController = null;
    ctrl.abort();
  }

  /**
   * 启动 `replace` 模式会话（润色 / 摘要 / 翻译）。
   */
  startReplaceSession(
    originalText: string,
    range: { from: number; to: number },
    options?: { getLocaleText?: (key: string) => string },
  ): { sessionId: string; requestId: string } | null {
    if (this.disposed || this.editor.isDestroyed || !this.editor.isEditable) return null;
    this.ensurePluginRegistered();
    this.bindLocale(options?.getLocaleText);
    this.abortActiveStream();

    const { sessionId, requestId } = this.createSessionIds(true);
    this.dispatchMeta({
      type: "start",
      mode: "replace",
      phase: "streaming",
      sessionId,
      requestId,
      range,
      insertPos: range.to,
      originalText,
    });
    return { sessionId, requestId: requestId! };
  }

  /**
   * 启动 `continue` 续写会话（使用 `Decoration.widget` 幽灵预览，零提前插空格污染文档）。
   */
  startContinueSession(
    selectedText: string,
    contextRange: { from: number; to: number },
    insertPos: number,
    options?: { getLocaleText?: (key: string) => string },
  ): { sessionId: string; requestId: string } | null {
    if (this.disposed || this.editor.isDestroyed || !this.editor.isEditable) return null;
    this.ensurePluginRegistered();
    this.bindLocale(options?.getLocaleText);
    this.abortActiveStream();

    const { sessionId, requestId } = this.createSessionIds(true);
    this.dispatchMeta({
      type: "start",
      mode: "continue",
      phase: "streaming",
      sessionId,
      requestId,
      range: contextRange,
      insertPos,
      originalText: selectedText,
    });
    return { sessionId, requestId: requestId! };
  }

  /**
   * 启动 `custom` 双阶段自定义指令会话（先进入 `prompting` 输入阶段）。
   */
  startCustomSession(
    selectedText: string,
    range: { from: number; to: number },
    client: AiClient = aiClient,
    options?: {
      documentContextLimit?: number;
      getLocaleText?: (key: string) => string;
    },
  ): string | null {
    if (this.disposed || this.editor.isDestroyed || !this.editor.isEditable) return null;
    this.ensurePluginRegistered();
    this.bindLocale(options?.getLocaleText);
    this.abortActiveStream();

    this.customClient = client;
    this.documentContextLimit = options?.documentContextLimit;
    const { sessionId } = this.createSessionIds(false);

    this.dispatchMeta({
      type: "start",
      mode: "custom",
      phase: "prompting",
      sessionId,
      requestId: null,
      range,
      insertPos: range.to,
      originalText: selectedText,
    });
    return sessionId;
  }

  /**
   * 执行流式请求，绑定 `(editor, generation, sessionId, requestId)` 四元组守卫。
   */
  executeStreamForSession(params: {
    sessionId: string;
    requestId: string;
    inputContent: string;
    systemPrompt: string;
    stream: AiStreamInvoker;
    errorTitle: string;
  }): void {
    if (this.disposed || this.editor.isDestroyed || !this.editor.isEditable) return;
    if (this.activeSessionId !== params.sessionId || this.activeRequestId !== params.requestId) {
      return;
    }

    const abortController = new AbortController();
    this.setAbortController(abortController);

    const ticket: StreamRequestTicket = {
      editor: this.editor,
      generation: this.generation,
      sessionId: params.sessionId,
      requestId: params.requestId,
      abortController,
    };

    let accumulated = "";

    params.stream(params.inputContent, params.systemPrompt, {
      signal: abortController.signal,
      onStart: () => {
        if (!this.isTicketCurrent(ticket)) return;
        accumulated = "";
      },
      onToken: (token: string) => {
        if (!token || !this.isTicketCurrent(ticket)) return;
        accumulated += token;
        this.dispatchMeta({
          type: "stream-token",
          sessionId: ticket.sessionId,
          requestId: ticket.requestId,
          suggestedText: accumulated,
        });
      },
      onComplete: () => {
        this.clearAbortController(abortController);
        if (!this.isTicketCurrent(ticket)) return;
        this.dispatchMeta({
          type: "stream-complete",
          sessionId: ticket.sessionId,
          requestId: ticket.requestId,
          suggestedText: accumulated,
        });
      },
      onError: (error: Error) => {
        this.clearAbortController(abortController);
        if (error.name === "AbortError") return;
        if (!this.isTicketCurrent(ticket)) return;
        console.error(`[${params.errorTitle}]`, error);
        this.reset();
        showEditorNotice(this.editor, {
          message: params.errorTitle,
          description: error.message,
          kind: "error",
          duration: 3,
        });
      },
    });
  }

  /**
   * 在 `custom` 会话中提交提示词（或调整提示词后重新生成）。
   */
  executeCustomPrompt(
    prompt: string,
    onContextTruncated?: (context: {
      truncated: boolean;
      keptChars: number;
      totalChars: number;
    }) => void,
  ): void {
    const trimmed = prompt.trim();
    if (!trimmed || this.disposed || this.editor.isDestroyed || !this.editor.isEditable) return;

    const current = getAiSessionState(this.editor.state);
    if (current.mode !== "custom" || current.phase === "idle" || current.phase === "conflict") {
      return;
    }

    this.abortActiveStream();
    this.requestSeq += 1;
    const requestId = `ai-r-${this.generation}-${this.requestSeq}`;
    this.activeSessionId = current.sessionId;
    this.activeRequestId = requestId;

    this.dispatchMeta({
      type: "begin-request",
      sessionId: current.sessionId,
      requestId,
      customPrompt: trimmed,
    });

    const context = buildDocumentContext(this.editor, this.documentContextLimit);
    onContextTruncated?.(context);

    this.executeStreamForSession({
      sessionId: current.sessionId,
      requestId,
      inputContent: current.originalText,
      systemPrompt: context.prompt,
      stream: (content, sysPrompt, callbacks) =>
        this.customClient.customCommand(content, trimmed, sysPrompt, callbacks),
      errorTitle: this.getLocaleText("messages.customAiFailed"),
    });
  }

  /**
   * `custom` 模式下从结果阶段返回提示词输入阶段微调重试。
   */
  backToCustomPrompt(): void {
    if (this.disposed || this.editor.isDestroyed) return;
    const current = getAiSessionState(this.editor.state);
    if (current.mode !== "custom" || current.phase === "idle") return;
    this.abortActiveStream();
    this.dispatchMeta({
      type: "back-to-prompt",
      sessionId: current.sessionId,
    });
  }

  /**
   * 采纳当前 AI 建议：
   * - `preview` 只读态或 `conflict` 冲突态硬拦截返回 `false`；
   * - 实时复核 `doc.slice(from, to).eq(originalSlice)` 内容指纹；
   * - 经 `ai-strict` 零媒体沙箱 + 父容器 `contentMatch` 结构化 Slice fitting 后，前后以 `closeHistory` 封口并以唯一一笔事务原子提交。
   */
  accept(): boolean {
    if (
      this.disposed ||
      this.editor.isDestroyed ||
      !this.editor.isEditable ||
      !this.editor.view?.editable
    ) {
      return false;
    }

    const current = getAiSessionState(this.editor.state);
    if (
      current.phase === "idle" ||
      current.phase === "prompting" ||
      current.phase === "streaming" ||
      current.phase === "conflict"
    ) {
      return false;
    }

    if (!current.suggestedText.trim()) {
      this.reset();
      return false;
    }

    const doc = this.editor.state.doc;
    const docSize = doc.content.size;
    const { from, to } = current.range;
    if (from < 0 || to > docSize || from > to || !doc.slice(from, to).eq(current.originalSlice)) {
      this.dispatchMeta({ type: "mark-conflict", sessionId: current.sessionId });
      return false;
    }

    const targetFrom = current.mode === "continue" ? current.insertPos : from;
    const targetTo = current.mode === "continue" ? current.insertPos : to;
    if (targetFrom < 0 || targetTo > docSize || targetFrom > targetTo) {
      this.dispatchMeta({ type: "mark-conflict", sessionId: current.sessionId });
      return false;
    }

    const tr = buildFittedAcceptTransaction(
      this.editor,
      targetFrom,
      targetTo,
      current.suggestedText,
    );
    if (!tr) {
      return false;
    }

    const prevState = this.editor.state;
    this.editor.view.dispatch(tr);
    if (this.editor.isDestroyed || this.editor.state === prevState) {
      return false;
    }

    this.abortActiveStream();
    this.activeSessionId = "";
    this.activeRequestId = null;

    // 紧跟补派一笔零文档变更的后置 closeHistory 封口事务：
    // prosemirror-history 的 closeHistory(tr) 仅关闭该笔 tr 之前的分组，
    // 必须补派后置封口才能确保用户在 500ms newGroupDelay 内紧接着继续打字不会并入同一次 AI accept Undo 分组
    if (this.editor.view) {
      this.editor.view.dispatch(closeHistory(this.editor.state.tr).setMeta("addToHistory", false));
      this.editor.view.focus();
    }
    return true;
  }

  /**
   * 放弃建议：中止在途流并彻底清空装饰状态，不改动文档。
   */
  reject(): void {
    this.reset();
  }

  /**
   * 取消 / 暂存收起（闭环 2.2）：
   * - 中止在途流；
   * - 若已有生成片段（或处于 `replace`/`continue` 会话），转入 `stashed` 态隐藏浮层并保留高亮/锚点装饰，支持点击或 `Mod-Shift-a` 重开；
   * - 若在 `custom` 纯输入提示词阶段尚未生成任何内容时点取消，直接关闭回 `idle`。
   */
  cancel(): void {
    if (this.disposed || this.editor.isDestroyed) return;
    const current = getAiSessionState(this.editor.state);
    this.abortActiveStream();

    if (current.phase === "idle" || current.phase === "conflict") {
      this.reset();
      return;
    }

    // 尚未收到任何有效生成片段时取消直接归零回 idle，避免残留无内容的空 stashed 徽章与假「生成中」死面板
    if (!current.suggestedText.trim()) {
      this.reset();
      return;
    }

    this.dispatchMeta({
      type: "stash",
      sessionId: current.sessionId,
    });
  }

  /**
   * 从 `stashed` 态重新唤起浮层（支持点击 `.ye-ai-deco` / `.ye-ai-stash-pin` 或按快捷键触发）。
   */
  reopen(sessionId?: string): boolean {
    if (this.disposed || this.editor.isDestroyed || !this.editor.isEditable) return false;
    const current = getAiSessionState(this.editor.state);
    if (current.phase !== "stashed") return false;
    if (sessionId && current.sessionId !== sessionId) return false;
    this.dispatchMeta({
      type: "reopen",
      sessionId: current.sessionId,
    });
    return true;
  }

  /**
   * 彻底清空当前实例会话状态与装饰。
   */
  reset(): void {
    this.abortActiveStream();
    this.activeSessionId = "";
    if (
      !this.disposed &&
      !this.editor.isDestroyed &&
      getAiSessionState(this.editor.state).phase !== "idle"
    ) {
      this.dispatchMeta({ type: "reset" });
    }
  }

  /**
   * 切入 `mode="preview"` 只读态时的自清理（递增 `generation` 令任何残余微任务四元组立即失效）。
   */
  handleEditableLost(): void {
    this.generation += 1;
    this.reset();
  }

  /**
   * 编辑器真正销毁时的终态清理。
   */
  dispose(): void {
    if (this.disposed) return;
    this.generation += 1;
    this.abortActiveStream();
    this.activeSessionId = "";
    this.hostLocaleText = null;
    this.extensionLocaleText = null;
    this.disposed = true;
    this.editor.off("destroy", this.onEditorDestroy);
    this.editor.off("transaction", this.onEditorTransaction);
    delete (this.editor as EditorWithAiController)[CONTROLLER_INSTANCE_SYMBOL];
  }
}

/**
 * 获取（或惰性初始化）绑定在目标 `Editor` 实例上的独占 `AiSessionController`。
 * 无任何模块级可变 Map/单例，同页任意多编辑器并发 AI 流 100% 物理隔离。
 */
export function getAiSessionController(editor: Editor): AiSessionController {
  const host = editor as EditorWithAiController;
  let controller = host[CONTROLLER_INSTANCE_SYMBOL];
  if (!controller) {
    controller = new AiSessionController(editor);
    host[CONTROLLER_INSTANCE_SYMBOL] = controller;
  }
  return controller;
}
