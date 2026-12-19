/**
 * 编辑器侧 URL 白名单统一入口（单向复用 `src/content/security/safeUrl.ts` 真源）。
 */
export {
  normalizeSafeFrameUrl,
  normalizeSafeMediaUrl,
  normalizeSafeUrl,
  normalizeSafeUrlForSink,
  stripUrlControlsAndTrim,
} from "@/content/security/safeUrl";

export type {
  MediaUrlKind,
  NormalizeMediaUrlOptions,
  UrlSink,
  UrlValidationSurface,
} from "@/content/security/safeUrl";
