import { isOfficeHtml } from "@/utils/isOfficeHtml";

import { splitGfmTableRow } from "./mdast";

import type {
  ClipboardHtmlClassification,
  ClipboardMarkdownRouteDecision,
  ClipboardMarkdownRouteInput,
} from "./types";

/**
 * 真实网页渲染富文本 HTML 的语义标签特征：
 * 凡剪贴板 `text/html` 命中这些已渲染语义元素（例如在 ChatGPT / Claude / DeepSeek / DeerFlow / GitHub 页面上鼠标直接框选渲染后的正文），
 * 必须保留原生 HTML 富文本粘贴，严禁拿 `text/plain` 当 Markdown 覆盖（闭环 B6）。
 */
const SEMANTIC_RICH_HTML_TAG_RE =
  /<\s*(?:h[1-6]|table|thead|tbody|tr|td|th|ul|ol|li|blockquote|img|video|audio|iframe|figure|hr|a|strong|b|em|i|u|s|del|mark|sub|sup|details|summary)\b/i;

/** 编辑器自定义富语义属性（如 Callout / Toggle / Math / Mention / TaskList） */
const SEMANTIC_RICH_DATA_ATTR_RE =
  /\bdata-(?:type|latex|mention-type|checked|color|align|toc-id)\s*=/i;

/**
 * 识别剪贴板 `text/html` 的来源类别（零 DOM 正则扫描，同构安全）。
 */
export function classifyClipboardHtml(html: string | undefined): ClipboardHtmlClassification {
  const trimmed = (html ?? "").trim();
  if (!trimmed) return "empty";

  if (/\bdata-pm-slice\s*=/i.test(trimmed)) {
    return "prosemirror-slice";
  }

  if (isOfficeHtml(trimmed)) {
    return "office-html";
  }

  if (SEMANTIC_RICH_HTML_TAG_RE.test(trimmed) || SEMANTIC_RICH_DATA_ATTR_RE.test(trimmed)) {
    return "semantic-rich-html";
  }

  // 仅由 div / span / br / p / pre / code / meta / font 组成的编辑器或终端语法高亮纯文本包装壳
  // （典型样本：VS Code 开启 `editor.copyWithSyntaxHighlighting` 复制 `.md` 源码、macOS Terminal / iTerm2、网页代码框复制）
  return "code-editor-wrapper";
}

/**
 * 保守高置信度 Markdown 语法特征评分（闭环 B6）：
 * - 单纯一行普通句子、纯 URL、普通散文或代码片段绝不误触发；
 * - 命中明确结构块（围栏代码块、GFM 表格、GitHub Callout、块级公式、多行 ATX 标题+列表/引用/粗斜链接组合）才达到阈值 `>= 2`。
 */
export function computeMarkdownConfidenceScore(plainText: string): number {
  const normalized = plainText.replace(/\r\n?/g, "\n").trim();
  if (!normalized || normalized.length < 3) return 0;

  // 若整段文本看起来像 JSON / 纯 HTML / XML 文档，直接返回 0 防止把粘贴的 HTML/JSON 代码转成富文本
  if (
    (normalized.startsWith("{") && normalized.endsWith("}")) ||
    (normalized.startsWith("[") && normalized.endsWith("]")) ||
    /^<!DOCTYPE\s+html/i.test(normalized) ||
    /^<(?:html|div|section|article|table|script|style)\b[\s\S]*<\/[a-z0-9]+>$/i.test(normalized)
  ) {
    return 0;
  }

  const lines = normalized.split("\n");
  let score = 0;

  // 1. 强特征（单项即可确立高置信度 +2）：
  // 1a) 成对闭合的围栏代码块 ```lang ... ```
  if (/^ {0,3}(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?\n {0,3}(?:`{3,}|~{3,})[ \t]*$/m.test(normalized)) {
    score += 2;
  }

  // 1b) GFM 表格（表头行 + 分隔行 `| --- | :---: |`）
  for (let i = 0; i + 1 < lines.length; i += 1) {
    const header = splitGfmTableRow(lines[i]);
    const delim = splitGfmTableRow(lines[i + 1]);
    if (
      header &&
      delim &&
      header.length >= 2 &&
      header.length === delim.length &&
      delim.every((cell) => /^:?-{3,}:?$/.test(cell))
    ) {
      score += 3;
      break;
    }
  }

  // 1c) GitHub Alert Callout `> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`
  if (/^ {0,3}>\s*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/im.test(normalized)) {
    score += 3;
  }

  // 1d) GFM 任务列表 `- [ ] ` / `- [x] `
  const taskMatches = normalized.match(/^ {0,3}[-*+]\s+\[[ xX]\]\s+.+/gm);
  if (taskMatches && taskMatches.length >= 1) {
    score += 2;
  }

  // 1e) 顶层块级 LaTeX 公式 `$$\n...\n$$` 或独立行 `$$...$$`
  if (/^ {0,3}\$\$[\s\S]+?\$\$[ \t]*$/m.test(normalized)) {
    score += 2;
  }

  // 2. 组合结构特征（多行或块+行内组合才达到 >= 2）：
  const headingMatches = normalized.match(/^ {0,3}#{1,6}[ \t]+\S+/gm);
  if (headingMatches) {
    // 多级/多处标题或「单标题 + 多行正文」直接满足阈值
    score += headingMatches.length >= 2 || lines.length >= 2 ? 2 : 1;
  }

  const listMatches = normalized.match(/^ {0,3}(?:[-*+]|\d{1,3}[.)])[ \t]+\S+/gm);
  if (listMatches) {
    score += listMatches.length >= 2 ? 2 : 1;
  }

  const quoteMatches = normalized.match(/^ {0,3}>[ \t]+\S+/gm);
  if (quoteMatches) {
    score += quoteMatches.length >= 2 ? 2 : 1;
  }

  if (/^ {0,3}(?:---|\*\*\*|___)[ \t]*$/m.test(normalized) && lines.length >= 3) {
    score += 1;
  }

  // 行内 Markdown 特征（链接 `[label](https://...)`、图片 `![alt](url)`、加粗 `**text**`、删除线 `~~text~~`）
  if (/!?\[[^\]\n]+\]\((?:https?:\/\/|\/|\.\.?\/|#|<https?:\/\/)[^)\n]+\)/.test(normalized)) {
    score += 2;
  }
  if (/\*\*[^*\n]{1,120}\*\*/.test(normalized)) {
    score += 1;
  }
  if (/~~[^~\n]{1,120}~~/.test(normalized)) {
    score += 1;
  }

  return score;
}

/**
 * 多源剪贴板分发优先级决策器（纯函数，闭环 B6 & 3.3 节）：
 *
 * 优先级顺序：
 * 1. 空文本 / 自动识别已显式关闭 → 不转换；
 * 2. 光标位于 `codeBlock` 或行内 `code` / 用户按 `Cmd/Ctrl+Shift+V` 纯文本粘贴 → 100% 保持纯文本不转换；
 * 3. 含媒体文件 / ProseMirror 内部 `data-pm-slice` / Office Word·WPS·Excel HTML → 让路给原有最高优先级专用通道；
 * 4. 携带真实网页语义富文本 HTML（`<h1>`–`<h6>`、`<table>`、`<ul>`、`<blockquote>`、`<img>` 等） → 保留原生 HTML 粘贴；
 * 5. 纯 `text/plain` 或代码编辑器高亮包装壳 `text/html`，且 `text/plain` 命中高置信度 Markdown（`score >= 2`） → 触发 Markdown 解析插入。
 */
export function classifyClipboardForMarkdown(
  input: ClipboardMarkdownRouteInput,
): ClipboardMarkdownRouteDecision {
  const htmlKind = classifyClipboardHtml(input.html);
  const trimmedPlain = input.plainText.trim();

  if (!trimmedPlain) {
    return {
      shouldParseAsMarkdown: false,
      reason: "empty-plain-text",
      htmlKind,
      confidenceScore: 0,
    };
  }

  if (input.inCodeContext) {
    return {
      shouldParseAsMarkdown: false,
      reason: "in-code-context",
      htmlKind,
      confidenceScore: 0,
    };
  }

  if (input.isPlainTextShortcut) {
    return {
      shouldParseAsMarkdown: false,
      reason: "plain-text-shortcut",
      htmlKind,
      confidenceScore: 0,
    };
  }

  if (input.hasFiles) {
    return {
      shouldParseAsMarkdown: false,
      reason: "has-media-files",
      htmlKind,
      confidenceScore: 0,
    };
  }

  if (htmlKind === "prosemirror-slice") {
    return {
      shouldParseAsMarkdown: false,
      reason: "prosemirror-internal-slice",
      htmlKind,
      confidenceScore: 0,
    };
  }

  if (htmlKind === "office-html") {
    return {
      shouldParseAsMarkdown: false,
      reason: "office-clipboard",
      htmlKind,
      confidenceScore: 0,
    };
  }

  if (input.autoDetect === false) {
    return {
      shouldParseAsMarkdown: false,
      reason: "auto-detect-disabled",
      htmlKind,
      confidenceScore: 0,
    };
  }

  if (htmlKind === "semantic-rich-html") {
    return {
      shouldParseAsMarkdown: false,
      reason: "semantic-rich-html-preserved",
      htmlKind,
      confidenceScore: 0,
    };
  }

  const confidenceScore = computeMarkdownConfidenceScore(input.plainText);
  if (confidenceScore < 2) {
    return {
      shouldParseAsMarkdown: false,
      reason: "low-markdown-confidence",
      htmlKind,
      confidenceScore,
    };
  }

  return {
    shouldParseAsMarkdown: true,
    reason: "matched-markdown",
    htmlKind,
    confidenceScore,
  };
}
