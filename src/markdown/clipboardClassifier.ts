import { extractHtmlMarkupTokens, isOfficeHtml } from "@/utils/isOfficeHtml";

import { splitGfmTableRow } from "./mdast";

import type {
  ClipboardHtmlClassification,
  ClipboardMarkdownRouteDecision,
  ClipboardMarkdownRouteInput,
} from "./types";

const MAX_CONFIDENCE_SAMPLE_CHARS = 32 * 1024;
const SEMANTIC_RICH_HTML_TAG_RE =
  /<\s*(?:h[1-6]|table|thead|tbody|tr|td|th|ul|ol|li|blockquote|img|video|audio|iframe|figure|hr|a|strong|b|em|i|u|s|del|mark|sub|sup|details|summary)\b/i;
const SEMANTIC_RICH_DATA_ATTR_RE =
  /\bdata-(?:type|latex|mention-type|checked|color|align|toc-id)\s*=/i;
const CODE_WRAPPER_HINT_RE =
  /<\s*(?:pre|code)\b|white-space\s*:\s*pre|font-family\s*:[^;"']*(?:monospace|menlo|monaco|consolas|courier|fira\s*code|jetbrains|sf\s*mono|cascadia)/i;

export function classifyClipboardHtml(html: string | undefined): ClipboardHtmlClassification {
  const trimmed = (html ?? "").trim();
  if (!trimmed) return "empty";

  const tokens = extractHtmlMarkupTokens(trimmed);
  if (tokens.length === 0) return "code-editor-wrapper";
  const markup = tokens.join(" ");

  if (/\bdata-pm-slice\s*=/i.test(markup)) return "prosemirror-slice";
  if (isOfficeHtml(trimmed)) return "office-html";
  if (SEMANTIC_RICH_HTML_TAG_RE.test(markup) || SEMANTIC_RICH_DATA_ATTR_RE.test(markup)) {
    return "semantic-rich-html";
  }

  const pTags = tokens.filter((tok) => /^<\s*p\b/i.test(tok));
  if (
    !CODE_WRAPPER_HINT_RE.test(markup) &&
    (pTags.length >= 2 || pTags.some((tok) => /\bstyle\s*=/i.test(tok)))
  ) {
    return "semantic-rich-html";
  }
  return "code-editor-wrapper";
}

export function computeMarkdownConfidenceScore(plainText: string): number {
  const trimmedRaw = plainText.trim();
  if (trimmedRaw.length < 3) return 0;

  const head = trimmedRaw.slice(0, 64);
  const tail = trimmedRaw.slice(-64);
  if (
    (head.startsWith("{") && tail.endsWith("}")) ||
    (head.startsWith("[") && tail.endsWith("]")) ||
    /^<!DOCTYPE\s+html/i.test(head) ||
    (/^<(?:html|div|section|article|table|script|style)\b/i.test(head) &&
      /<\/[a-z0-9]+>$/i.test(tail))
  ) {
    return 0;
  }

  const sample =
    trimmedRaw.length > MAX_CONFIDENCE_SAMPLE_CHARS
      ? trimmedRaw.slice(0, MAX_CONFIDENCE_SAMPLE_CHARS)
      : trimmedRaw;
  const normalized = sample.replace(/\r\n?/g, "\n");

  const lines = normalized.split("\n");
  let score = 0;
  let flags = 0; // bit 0:fence 1:math 2:table 3:callout 4:task 5:hr
  let headings = 0;
  let lists = 0;
  let quotes = 0;
  let fenceChar = "";
  let fenceLen = 0;
  let inMath = false;
  let mathBody = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (fenceChar) {
      const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (m && m[1][0] === fenceChar && m[1].length >= fenceLen) {
        flags |= 1;
        fenceChar = "";
      }
      continue;
    }

    if (inMath) {
      if (trimmed === "$$" || (trimmed.endsWith("$$") && !trimmed.endsWith("\\$$"))) {
        if (mathBody > 0 || trimmed.length > 2) flags |= 2;
        inMath = false;
        mathBody = 0;
      } else if (trimmed) mathBody += 1;
      continue;
    }

    const fenceOpen = /^ {0,3}(`{3,}|~{3,})[^`~]*$/.exec(line);
    if (fenceOpen) {
      fenceChar = fenceOpen[1][0];
      fenceLen = fenceOpen[1].length;
      continue;
    }

    if (/^ {0,3}\$\$/.test(line)) {
      if (trimmed.endsWith("$$") && trimmed.length > 4) flags |= 2;
      else {
        inMath = true;
        mathBody = trimmed.length > 2 ? 1 : 0;
      }
      continue;
    }

    if (
      !(flags & 4) &&
      i + 1 < lines.length &&
      line.includes("|") &&
      /^[\s|:-]+$/.test(lines[i + 1]) &&
      lines[i + 1].includes("|")
    ) {
      const d = splitGfmTableRow(lines[i + 1]);
      if (d && d.length >= 2 && d.every((c) => /^:?-{3,}:?$/.test(c))) {
        const h = splitGfmTableRow(line);
        if (h && h.length === d.length) flags |= 4;
      }
    }

    if (!(flags & 8) && /^ {0,3}>[ \t]*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.test(line)) {
      flags |= 8;
    }
    if (!(flags & 16) && /^ {0,3}[-*+][ \t]+\[[ xX]\][ \t]+\S/.test(line)) flags |= 16;
    if (/^ {0,3}#{1,6}[ \t]+\S/.test(line)) headings += 1;
    if (/^ {0,3}(?:[-*+]|\d{1,3}[.)])[ \t]+\S/.test(line)) lists += 1;
    if (/^ {0,3}>[ \t]+\S/.test(line)) quotes += 1;
    if (!(flags & 32) && /^ {0,3}(?:---|\*\*\*|___)[ \t]*$/.test(line)) flags |= 32;
  }

  score +=
    (flags & 1 ? 2 : 0) +
    (flags & 2 ? 2 : 0) +
    (flags & 4 ? 3 : 0) +
    (flags & 8 ? 3 : 0) +
    (flags & 16 ? 2 : 0) +
    (flags & 32 && lines.length >= 3 ? 1 : 0) +
    Math.min(2, headings) +
    Math.min(2, lists) +
    Math.min(2, quotes);
  if (
    normalized.includes("](") &&
    /!?\[[^[\]\n]{1,200}\]\((?:https?:\/\/|\/|\.\.?\/|#|<https?:\/\/)[^)\n]{1,500}\)/.test(
      normalized,
    )
  ) {
    score += 2;
  }
  if (/\*\*[^*\n]{1,120}\*\*/.test(normalized)) score += 1;
  if (/~~[^~\n]{1,120}~~/.test(normalized)) score += 1;

  return score;
}

export function classifyClipboardForMarkdown(
  input: ClipboardMarkdownRouteInput,
): ClipboardMarkdownRouteDecision {
  const htmlKind = classifyClipboardHtml(input.html);
  const reject = (
    reason: ClipboardMarkdownRouteDecision["reason"],
    confidenceScore = 0,
  ): ClipboardMarkdownRouteDecision => ({
    shouldParseAsMarkdown: false,
    reason,
    htmlKind,
    confidenceScore,
  });

  const blockReason: ClipboardMarkdownRouteDecision["reason"] | null = !input.plainText.trim()
    ? "empty-plain-text"
    : input.inCodeContext
      ? "in-code-context"
      : input.isPlainTextShortcut
        ? "plain-text-shortcut"
        : input.hasFiles
          ? "has-media-files"
          : htmlKind === "prosemirror-slice"
            ? "prosemirror-internal-slice"
            : htmlKind === "office-html"
              ? "office-clipboard"
              : input.autoDetect === false
                ? "auto-detect-disabled"
                : htmlKind === "semantic-rich-html"
                  ? "semantic-rich-html-preserved"
                  : null;
  if (blockReason) return reject(blockReason);

  const confidenceScore = computeMarkdownConfidenceScore(input.plainText);
  return confidenceScore < 2
    ? reject("low-markdown-confidence", confidenceScore)
    : { shouldParseAsMarkdown: true, reason: "matched-markdown", htmlKind, confidenceScore };
}
