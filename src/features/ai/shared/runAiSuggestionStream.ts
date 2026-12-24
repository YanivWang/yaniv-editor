import { showEditorToast } from "@/core/overlayFeedback";
import type { createAiClient } from "@/features/ai/client";
import {
  getAiSessionController,
  type AiStreamInvoker,
} from "@/features/ai/session/AiSessionController";

import { buildDocumentContext } from "./documentContext";

import type { Editor } from "@tiptap/core";

type AiClient = ReturnType<typeof createAiClient>;

/**
 * 上下文被截断时给用户一次明确提示。
 */
export function noticeDocumentContextTruncation(
  editor: Editor,
  context: { truncated: boolean; keptChars: number; totalChars: number },
  getLocaleText?: (key: string) => string,
): void {
  if (!context.truncated) return;
  const template =
    getLocaleText?.("messages.aiDocumentContextTruncated") ?? "messages.aiDocumentContextTruncated";
  showEditorToast(editor, {
    content: template
      .replace("{kept}", String(context.keptChars))
      .replace("{total}", String(context.totalChars)),
    kind: "warning",
    duration: 4,
  });
}

/**
 * 在目标 `Editor` 实例上发起 `replace` 模式 AI 建议流（润色 / 摘要 / 翻译）。
 * 全程走实例级 `AiSessionController` + `DecorationSet`，零持久化 Mark 污染文档。
 */
export function runAiSuggestionStream(
  editor: Editor,
  selectedText: string,
  originalSelection: { from: number; to: number },
  stream: AiStreamInvoker,
  errorTitle: string,
  getLocaleText?: (key: string) => string,
  documentContextLimit?: number,
): void {
  const controller = getAiSessionController(editor);
  const started = controller.startReplaceSession(selectedText, originalSelection, {
    getLocaleText,
  });
  if (!started) return;

  const context = buildDocumentContext(editor, documentContextLimit);
  noticeDocumentContextTruncation(editor, context, getLocaleText);

  controller.executeStreamForSession({
    sessionId: started.sessionId,
    requestId: started.requestId,
    inputContent: selectedText,
    systemPrompt: context.prompt,
    stream,
    errorTitle,
  });
}

/**
 * 在目标 `Editor` 实例上发起 `continue` 续写建议流。
 * 采用 `Decoration.widget` 幽灵续写预览，彻底废除提前向文档插入真实空格占位的历史做法。
 */
export function runAiContinueWritingStream(
  editor: Editor,
  selectedText: string,
  userRange: { from: number; to: number },
  insertPosition: number,
  errorTitle: string,
  client: AiClient,
  getLocaleText?: (key: string) => string,
  documentContextLimit?: number,
): void {
  const controller = getAiSessionController(editor);
  const started = controller.startContinueSession(selectedText, userRange, insertPosition, {
    getLocaleText,
  });
  if (!started) return;

  const context = buildDocumentContext(editor, documentContextLimit);
  noticeDocumentContextTruncation(editor, context, getLocaleText);

  controller.executeStreamForSession({
    sessionId: started.sessionId,
    requestId: started.requestId,
    inputContent: selectedText,
    systemPrompt: context.prompt,
    stream: client.continueWriting.bind(client),
    errorTitle,
  });
}
