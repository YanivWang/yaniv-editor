export { OfficePaste, type OfficePasteOptions } from "./officePaste";
export {
  DEFAULT_LARGE_PASTE_SLICE_BUDGET_MS,
  DEFAULT_LARGE_PASTE_THRESHOLD_CHARS,
  shouldInterceptLargePaste,
  startLargePastePipeline,
  type ActiveLargePasteTask,
  type LargePasteOutcome,
  type LargePastePipelineOptions,
  type LargePasteSnapshot,
} from "./largePastePipeline";
export { isOfficeHtml, isOfficeLikeClipboardData } from "./utils";
export {
  applyOfficeHtmlTransforms,
  mergeOfficeHtmlTransforms,
  defaultOfficeHtmlTransformsConfig,
  transformExcelPaste,
} from "./pipeline";
export type { OfficeHtmlTransformsConfig, ApplyOfficeHtmlTransformsContext } from "./pipeline";
