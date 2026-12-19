/**
 * `@yanivjs/yaniv-editor/content` — 同构零编辑器内核静态展示与清洗子包（自包含实现）。
 *
 * 严格约束：本目录不得引入 `@tiptap/*`、`prosemirror-*`、`reka-ui` 或 `src/` 下其他编辑器模块。
 */

export { YANIV_SANITIZE_POLICY_VERSION, sanitizeYanivHtml } from "./sanitize";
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
  sanitizeInlineStyleAttribute,
} from "./security/stylePolicy";
export type { SafeMediaAlign, SafeTextAlign } from "./security/stylePolicy";
