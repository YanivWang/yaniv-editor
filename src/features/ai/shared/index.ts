/**
 * AI Shared Components and Utilities
 */

export {
  noticeDocumentContextTruncation,
  runAiContinueWritingStream,
  runAiSuggestionStream,
} from "./runAiSuggestionStream";
export {
  buildDocumentContext,
  buildDocumentContextPrompt,
  DEFAULT_DOCUMENT_CONTEXT_LIMIT,
  type DocumentContext,
} from "./documentContext";
