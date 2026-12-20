/**
 * 同构 URL 安全白名单（按元素 + 属性 Sink 分级）。
 *
 * 本模块位于自包含 `src/content/` 内（零浏览器 DOM / 零编辑器内核依赖），
 * 同时供静态展示层 Sanitizer 与编辑器侧 `src/utils/safeUrl.ts` 复用同一真源。
 */

const ALLOWED_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);
const ALLOWED_HTTP_PROTOCOLS = new Set(["http:", "https:"]);
const SAFE_BASE = "https://yaniv.local/dir/page";
const SAFE_BASE_ORIGIN = "https://yaniv.local";

/** ASCII C0 控制字符 (\u0000-\u001F) 与 DEL (\u007F) */
const ASCII_CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]+/g;

/** 伪相对路径前缀：/\evil、\/evil、\\evil、///evil */
const AMBIGUOUS_SLASH_PREFIX_RE = /^(?:\/\\|\\\/|\\\\|\/\/\/)/;

/** 允许的位图图片 data: MIME（显式排除 data:image/svg+xml） */
const SAFE_IMAGE_DATA_URI_RE =
  /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)(?:[;,]|$)/i;

/** 允许的视频 data: MIME */
const SAFE_VIDEO_DATA_URI_RE = /^data:video\/(?:mp4|webm|ogg|quicktime)(?:[;,]|$)/i;

export type MediaUrlKind = "image" | "video" | "poster";
export type UrlValidationSurface = "editor" | "static";
export type UrlSink = "a:href" | "img:src" | "video:src" | "video:poster" | "iframe:src";

export interface NormalizeMediaUrlOptions {
  /**
   * 校验所处表面：
   * - `"editor"`（默认）：编辑会话态，允许合法同源/https `blob:` 预览引用；
   * - `"static"`：静态发布展示态（`/content` / `toPortableHtml`），拒绝会话态 `blob:`。
   */
  surface?: UrlValidationSurface;
}

/**
 * 剥离全部 ASCII 控制字符并去除首尾空白。
 */
export function stripUrlControlsAndTrim(rawUrl: unknown): string {
  if (typeof rawUrl !== "string") return "";
  return rawUrl.replace(ASCII_CONTROL_CHARS_RE, "").trim();
}

function hasBackslashBeforeQueryOrHash(value: string): boolean {
  const cutIndex = value.search(/[?#]/);
  const pathPart = cutIndex === -1 ? value : value.slice(0, cutIndex);
  return pathPart.includes("\\");
}

function isBareDotSegment(value: string): boolean {
  return value === "." || value === "..";
}

/**
 * 判断是否为安全的同文档 / 同源相对引用（片段、查询串、绝对路径、相对路径）。
 */
function isSafeSameDocumentReference(cleaned: string): boolean {
  if (isBareDotSegment(cleaned)) return false;
  if (cleaned.startsWith("//") || AMBIGUOUS_SLASH_PREFIX_RE.test(cleaned)) {
    return false;
  }
  if (hasBackslashBeforeQueryOrHash(cleaned)) {
    return false;
  }
  const hasRelativePrefix =
    cleaned.startsWith("#") ||
    cleaned.startsWith("?") ||
    cleaned.startsWith("/") ||
    cleaned.startsWith("./") ||
    cleaned.startsWith("../");
  if (!hasRelativePrefix) {
    return false;
  }

  try {
    const parsed = new URL(cleaned, SAFE_BASE);
    return parsed.origin === SAFE_BASE_ORIGIN;
  } catch {
    return false;
  }
}

/**
 * 解析并校验绝对 URL（严禁传入 SAFE_BASE_ORIGIN 作为第二参数，杜绝 `https:foo` 泄漏假哨兵域名）。
 */
function parseAbsoluteUrlCandidate(
  candidate: string,
  allowedProtocols: Set<string>,
): string | null {
  try {
    const parsed = new URL(candidate);
    if (!allowedProtocols.has(parsed.protocol)) return null;
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      if (!parsed.hostname || parsed.hostname === "." || parsed.hostname === "..") {
        return null;
      }
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * `a[href]` 安全白名单归一化。
 */
export function normalizeSafeUrl(rawUrl: string): string | null {
  const cleaned = stripUrlControlsAndTrim(rawUrl);
  if (!cleaned || isBareDotSegment(cleaned)) return null;

  if (AMBIGUOUS_SLASH_PREFIX_RE.test(cleaned) || hasBackslashBeforeQueryOrHash(cleaned)) {
    return null;
  }

  if (isSafeSameDocumentReference(cleaned)) {
    return cleaned;
  }

  // 协议相对地址必须形如 `//host...`（排除 `///path`）
  if (cleaned.startsWith("//")) {
    if (!/^\/\/[^/\\]/.test(cleaned)) return null;
    return parseAbsoluteUrlCandidate(`https:${cleaned}`, ALLOWED_HTTP_PROTOCOLS);
  }

  const hasExplicitScheme = /^[a-z][a-z\d+.-]*:/i.test(cleaned);
  if (hasExplicitScheme) {
    // 显式 http/https 必须带 `//host`，拒绝 `https:foo` 或 `https:/foo` 等畸形相对格式
    if (/^https?:/i.test(cleaned) && !/^https?:\/\/[^/\\]/i.test(cleaned)) {
      return null;
    }
    return parseAbsoluteUrlCandidate(cleaned, ALLOWED_URL_PROTOCOLS);
  }

  return parseAbsoluteUrlCandidate(`https://${cleaned}`, ALLOWED_HTTP_PROTOCOLS);
}

/**
 * 无协议的值是否形如 `host.tld/path`。
 */
function looksLikeHostWithPath(value: string): boolean {
  const slash = value.indexOf("/");
  if (slash <= 0) return false;
  return value.slice(0, slash).includes(".");
}

function isSafeBlobUrl(cleaned: string): string | null {
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "blob:") return null;
    const inner = cleaned.slice("blob:".length);
    // 仅放行 Web 源（http/https）、浏览器沙箱 null 源或 Node 原生内存句柄 nodedata:<uuid>，拦截 blob:file:/// 等
    if (!/^(?:https?:\/\/[^/\\]|null\/|nodedata:[\da-f-]+$)/i.test(inner)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * 媒体地址（`img[src]`、`video[src]`、`video[poster]`）安全白名单归一化。
 */
export function normalizeSafeMediaUrl(
  rawUrl: string,
  kind: MediaUrlKind,
  options?: NormalizeMediaUrlOptions,
): string | null {
  const surface = options?.surface ?? "editor";
  const cleaned = stripUrlControlsAndTrim(rawUrl);
  if (!cleaned || isBareDotSegment(cleaned)) return null;

  if (AMBIGUOUS_SLASH_PREFIX_RE.test(cleaned) || hasBackslashBeforeQueryOrHash(cleaned)) {
    return null;
  }

  if (isSafeSameDocumentReference(cleaned)) {
    return cleaned;
  }

  if (/^data:/i.test(cleaned)) {
    const isImageSink = kind === "image" || kind === "poster";
    const allowed = isImageSink
      ? SAFE_IMAGE_DATA_URI_RE.test(cleaned)
      : SAFE_VIDEO_DATA_URI_RE.test(cleaned);
    return allowed ? cleaned : null;
  }

  if (/^blob:/i.test(cleaned)) {
    if (surface === "static") return null;
    return isSafeBlobUrl(cleaned);
  }

  if (cleaned.startsWith("//")) {
    if (!/^\/\/[^/\\]/.test(cleaned)) return null;
    return parseAbsoluteUrlCandidate(`https:${cleaned}`, ALLOWED_HTTP_PROTOCOLS);
  }

  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(cleaned);
  if (hasScheme) {
    if (!/^https?:\/\/[^/\\]/i.test(cleaned)) return null;
    return parseAbsoluteUrlCandidate(cleaned, ALLOWED_HTTP_PROTOCOLS);
  }

  if (!looksLikeHostWithPath(cleaned)) {
    if (cleaned.split(/[?#]/)[0].includes(":")) return null;
    try {
      const parsed = new URL(cleaned, SAFE_BASE);
      return parsed.origin === SAFE_BASE_ORIGIN ? cleaned : null;
    } catch {
      return null;
    }
  }

  return parseAbsoluteUrlCandidate(`https://${cleaned}`, ALLOWED_HTTP_PROTOCOLS);
}

/**
 * `iframe[src]` 专用校验：仅允许显式 `http://` 或 `https://` 绝对地址，不做协议自动补全，拒绝相对路径与凭据混淆。
 */
export function normalizeSafeFrameUrl(rawUrl: string): string | null {
  const cleaned = stripUrlControlsAndTrim(rawUrl);
  if (!cleaned) return null;

  if (!/^https?:\/\/[^/\\]/i.test(cleaned) || hasBackslashBeforeQueryOrHash(cleaned)) {
    return null;
  }

  try {
    const parsed = new URL(cleaned);
    if (!ALLOWED_HTTP_PROTOCOLS.has(parsed.protocol)) return null;
    if (!parsed.hostname || parsed.hostname === "." || parsed.hostname === "..") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * 按「元素 + 属性」Sink 统一路由 URL 校验。
 */
export function normalizeSafeUrlForSink(
  rawUrl: string,
  sink: UrlSink,
  options?: NormalizeMediaUrlOptions,
): string | null {
  switch (sink) {
    case "a:href":
      return normalizeSafeUrl(rawUrl);
    case "img:src":
      return normalizeSafeMediaUrl(rawUrl, "image", options);
    case "video:src":
      return normalizeSafeMediaUrl(rawUrl, "video", options);
    case "video:poster":
      return normalizeSafeMediaUrl(rawUrl, "poster", options);
    case "iframe:src":
      return normalizeSafeFrameUrl(rawUrl);
  }
}
