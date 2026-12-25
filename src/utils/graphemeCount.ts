/**
 * 前后端同构可见字素簇（Grapheme Cluster）精确计数工具（闭环 H11）。
 *
 * 计数契约：
 * 1. 基于标准 `Intl.Segmenter(..., { granularity: "grapheme" })` 将 ZWJ 组合 Emoji
 *    （如 `"👨‍👩‍👧‍👦"`、`"👍🏽"`、`"❤️‍🔥"`）精确计为 1 个可见字素；极端无 `Intl.Segmenter` 环境回退至 Unicode 码点遍历；
 * 2. 文档级计数 `countDocumentGraphemes(doc)`：
 *    - 单空段落文档（`<p></p>`）严格计为 `0`；
 *    - 相邻非空/多文本块之间的块级换行符 `"\n"` 计为 `1`；
 *    - 行内原子叶子节点（如 `@mention`、行内 `image`、行内 `math`）以单个占位符 `"\ufffc"` 计为 `1`；
 *    - 纯函数零浏览器 DOM 依赖，Node 服务端与客户端表单校验可 100% 共享同一计数结果。
 */
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

const SHARED_GRAPHEME_SEGMENTER: Intl.Segmenter | null =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

/**
 * 统计纯文本中的可见字素簇（grapheme）数量。
 */
export function countGraphemes(text: string | null | undefined): number {
  if (!text) return 0;
  // 统一 CRLF -> LF，确保跨平台粘贴换行符计数一致
  const normalized = text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
  if (SHARED_GRAPHEME_SEGMENTER) {
    let count = 0;
    for (const _segment of SHARED_GRAPHEME_SEGMENTER.segment(normalized)) {
      count += 1;
    }
    return count;
  }
  return Array.from(normalized).length;
}

/**
 * 提取 ProseMirror 文档用于字素统计的规范化文本（行内原子节点以 `\ufffc` 占 1 字素，块间换行占 `\n`）。
 */
export function extractCountableDocumentText(doc: ProseMirrorNode): string {
  if (doc.childCount === 0) return "";
  if (
    doc.childCount === 1 &&
    doc.firstChild?.type.name === "paragraph" &&
    doc.firstChild.childCount === 0
  ) {
    return "";
  }
  return doc.textBetween(0, doc.content.size, "\n", "\ufffc");
}

/**
 * 统计 ProseMirror 文档的可见字素簇总数。
 */
export function countDocumentGraphemes(doc: ProseMirrorNode): number {
  return countGraphemes(extractCountableDocumentText(doc));
}

const WORD_RE =
  /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]|[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g;

export function countWords(text: string | null | undefined): number {
  return text ? (text.match(WORD_RE)?.length ?? 0) : 0;
}

export function countDocumentWords(doc: ProseMirrorNode): number {
  return countWords(extractCountableDocumentText(doc));
}
