/**
 * `@yanivjs/yaniv-editor/content` — 同构零编辑器内核静态展示与清洗子包（自包含实现）。
 *
 * 严格约束：本目录不得引入 `@tiptap/*`、`prosemirror-*`、`reka-ui` 或 `src/` 下其他编辑器模块。
 */

export { default as YanivContentView } from "./YanivContentView.vue";
export type {
  ContentAppearance,
  ContentColorMode,
  ContentRootTag,
  ContentShadcnColorFormat,
  YanivContentViewProps,
} from "./types";

export { YANIV_SANITIZE_POLICY_VERSION, sanitizeYanivHtml } from "./sanitize";
export {
  clearYanivContentCache,
  preloadContentEnhancers,
  renderYanivContentAsync,
  renderYanivContentSync,
} from "./enhanceHast";
export type { RenderYanivContentOptions, SyncContentRenderResult } from "./enhanceHast";

export type { CalloutColorKey, StaticTransformOptions } from "./transformStaticHast";

export { toPortableHtml } from "./toPortableHtml";
export type {
  PortableHtmlTarget,
  PortableHtmlWarning,
  PortableHtmlWarningCode,
  ToPortableHtmlOptions,
  ToPortableHtmlResult,
} from "./toPortableHtml";

export {
  normalizeSafeFrameUrl,
  normalizeSafeMediaUrl,
  normalizeSafeUrl,
  normalizeSafeUrlForSink,
  stripUrlControlsAndTrim,
} from "./security/safeUrl";
export type {
  MediaUrlKind,
  NormalizeMediaUrlOptions,
  UrlSink,
  UrlValidationSurface,
} from "./security/safeUrl";

export {
  normalizeSafeColwidthArray,
  normalizeSafeColwidthAttribute,
  normalizeSafeCssColor,
  normalizeSafeCssDimension,
  normalizeSafeFontFamily,
  normalizeSafeFontSize,
  normalizeSafeLineHeight,
  normalizeSafeMediaAlign,
  normalizeSafePixelDimension,
  normalizeSafeTextAlign,
  normalizeSafeVerticalAlign,
  sanitizeInlineStyleAttribute,
} from "./security/stylePolicy";
export type { SafeMediaAlign, SafeTextAlign, SafeVerticalAlign } from "./security/stylePolicy";
