/**
 * 媒体节点像素尺寸的统一解析。
 *
 * 严格要求纯数字或 `px` 后缀且在 `1..10000` 范围内（禁止裸 `parseInt` 将 `"100%"` 误压成 `100px`）。
 */
import { normalizeSafePixelDimension } from "@/content/security/stylePolicy";

export function parseSize(raw: string | null | undefined): number | null {
  if (!raw) return null;
  return normalizeSafePixelDimension(raw, 10000);
}
