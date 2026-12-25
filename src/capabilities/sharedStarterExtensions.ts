/**
 * Full `core` 与 Inline `inline-starter` 共享的必加载基础扩展合包。
 *
 * 将每次初始化均 100% 必成对加载的 `YanivPlaceholder` 与 `TrailingBlock` 合并为单一异步 chunk，
 * 减少首屏微碎 chunk 请求，同时保持对 `inline` 零侵入（不含任何 Full 专属扩展）。
 */
export { TrailingBlock } from "@/extensions/trailingBlock";
export { YanivPlaceholder } from "@/extensions/yanivPlaceholder";
