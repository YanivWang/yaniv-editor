export type CalloutAlertKind = "NOTE" | "TIP" | "IMPORTANT" | "WARNING" | "CAUTION";

export type TableColumnAlign = "left" | "center" | "right" | null;

export type MdastInlineNode =
  | { type: "text"; value: string }
  | { type: "inlineCode"; value: string }
  | { type: "mathInline"; latex: string; block: boolean }
  | { type: "hardBreak" }
  | { type: "strong"; children: MdastInlineNode[] }
  | { type: "emphasis"; children: MdastInlineNode[] }
  | { type: "delete"; children: MdastInlineNode[] }
  | { type: "link"; url: string; title: string | null; children: MdastInlineNode[] }
  | { type: "image"; url: string; alt: string; title: string | null }
  | { type: "mentionCandidate"; handle: string; raw: string };

export type MdastBlockNode =
  | { type: "paragraph"; children: MdastInlineNode[] }
  | { type: "heading"; depth: 1 | 2 | 3 | 4 | 5 | 6; children: MdastInlineNode[] }
  | { type: "code"; lang: string | null; value: string }
  | { type: "mathBlock"; latex: string }
  | { type: "thematicBreak" }
  | { type: "blockquote"; children: MdastBlockNode[] }
  | { type: "callout"; alertKind: CalloutAlertKind; children: MdastBlockNode[] }
  | {
      type: "list";
      ordered: boolean;
      start: number;
      task: boolean;
      /** 同一列表混有普通项与任务项并被自动拆分为多个纯粹列表时置为 `true`，供 parser 输出结构诊断告警 */
      splitFromMixedList?: boolean;
      items: MdastListItemNode[];
    }
  | {
      type: "table";
      align: TableColumnAlign[];
      header: MdastInlineNode[][];
      rows: MdastInlineNode[][][];
    };

export interface MdastListItemNode {
  checked: boolean | null;
  children: MdastBlockNode[];
}

export interface MdastRoot {
  type: "root";
  children: MdastBlockNode[];
}

export interface ParseMdastConfig {
  enableMentionCandidates?: boolean;
}

export const MAX_MARKDOWN_NESTING_DEPTH = 32;

const ESCAPABLE_PUNCTUATION_RE = /[\\`*_[\]()#+\-.!|<>~$@"'=:;/?&%^]/;

const ATX_HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const THEMATIC_BREAK_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})([^`~]*)$/;
const BLOCKQUOTE_LINE_RE = /^ {0,3}> ?(.*)$/;
const CALLOUT_MARKER_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(.*)$/i;
const LIST_ITEM_MARKER_RE = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/;
const TASK_BOX_RE = /^\[([ xX])\](?:[ \t]+(.*)|$)/;
const SETEXT_UNDERLINE_RE = /^ {0,3}(=+|-+)[ \t]*$/;

function nextNonEmptyLine(lines: string[], start: number): number {
  let k = start;
  while (k < lines.length && !lines[k].trim()) k += 1;
  return k;
}

function lineIndentWidth(line: string): number {
  let width = 0;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === " ") width += 1;
    else if (line[i] === "\t") width += 4 - (width % 4);
    else break;
  }
  return width;
}

function stripIndentColumns(line: string, columnsToStrip: number): string {
  let cols = 0;
  let idx = 0;
  while (idx < line.length && cols < columnsToStrip) {
    const ch = line[idx];
    if (ch === " ") {
      cols += 1;
      idx += 1;
    } else if (ch === "\t") {
      const step = 4 - (cols % 4);
      if (cols + step > columnsToStrip) {
        return " ".repeat(cols + step - columnsToStrip) + line.slice(idx + 1);
      }
      cols += step;
      idx += 1;
    } else {
      break;
    }
  }
  return line.slice(idx);
}

function isCurrencyMathCandidate(latex: string): boolean {
  const stripped = latex.replace(/\\[a-zA-Z]+/g, "");
  return (
    /^\d/.test(latex) &&
    (/[\u3000-\u303F\u4E00-\u9FFF\uFF00-\uFFEF]/.test(stripped) ||
      /\b[a-zA-Z]{3,}\b/.test(stripped))
  );
}

function findClosingInlineMath(
  src: string,
  openIdx: number,
  allowNewline = false,
  inTableRow = false,
): number {
  const after = src[openIdx + 1];
  if (!after || after === " " || after === "\t" || (!allowNewline && after === "\n")) return -1;
  let j = openIdx + 1;
  while (j < src.length) {
    if (src[j] === "\\" && j + 1 < src.length) {
      j += 2;
      continue;
    }
    if (!allowNewline && src[j] === "\n") return -1;
    if (src[j] === "$") {
      const prev = src[j - 1];
      const next = src[j + 1];
      if (
        prev !== " " &&
        prev !== "\t" &&
        (!next || !/\d/.test(next)) &&
        !(inTableRow && prev === "|" && next && /[\p{L}\p{N}_]/u.test(next))
      ) {
        return j;
      }
      return -1;
    }
    j += 1;
  }
  return -1;
}

function skipWs(src: string, idx: number): number {
  let i = idx;
  while (i < src.length && (src[i] === " " || src[i] === "\t" || src[i] === "\n")) i += 1;
  return i;
}

export function splitGfmTableRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return null;

  let working = trimmed.startsWith("|") ? trimmed.slice(1) : trimmed;
  if (working.endsWith("|")) {
    let bs = 0;
    for (let k = working.length - 2; k >= 0 && working[k] === "\\"; k -= 1) bs += 1;
    if (bs % 2 === 0) working = working.slice(0, -1);
  }

  const cells: string[] = [];
  let buf = "";
  let inCodeTicks = 0;
  let lastCloseBracket = working.lastIndexOf("]");
  for (let i = 0; i < working.length;) {
    const ch = working[i];
    if (ch === "\\" && i + 1 < working.length && inCodeTicks === 0) {
      buf += working[i + 1] === "|" ? "|" : `\\${working[i + 1]}`;
      i += 2;
      continue;
    }
    if (ch === "`") {
      const ticks = countConsecutiveChars(working, i, "`");
      inCodeTicks = inCodeTicks === 0 ? ticks : inCodeTicks === ticks ? 0 : inCodeTicks;
      buf += "`".repeat(ticks);
      i += ticks;
      continue;
    }
    if (inCodeTicks === 0 && ch === "$") {
      if (working[i + 1] === "$") {
        const closeD = working.indexOf("$$", i + 2);
        const body = closeD > i + 2 ? working.slice(i + 2, closeD) : "";
        if (body && body.trim() && !/\s\|\s/.test(body)) {
          buf += working.slice(i, closeD + 2);
          i = closeD + 2;
          continue;
        }
      } else if (!(i > 0 && /\d/.test(working[i - 1]))) {
        const closeS = findClosingInlineMath(working, i, true, true);
        if (closeS !== -1) {
          const latex = working.slice(i + 1, closeS);
          if (latex && !isCurrencyMathCandidate(latex) && !/\s\|\s/.test(latex)) {
            buf += working.slice(i, closeS + 1);
            i = closeS + 1;
            continue;
          }
        }
      }
    }
    if (
      inCodeTicks === 0 &&
      i < lastCloseBracket &&
      (ch === "[" || (ch === "!" && working[i + 1] === "["))
    ) {
      const closeB = findMatchingBracket(working, ch === "!" ? i + 1 : i);
      if (closeB === -1) {
        lastCloseBracket = -1;
      } else {
        const dest = parseLinkDestinationAndTitle(working, closeB + 1);
        if (dest) {
          buf += working.slice(i, dest.nextIndex);
          i = dest.nextIndex;
          continue;
        }
      }
    }
    if (ch === "|" && inCodeTicks === 0) {
      cells.push(buf.trim());
      buf = "";
      i += 1;
      continue;
    }
    buf += ch;
    i += 1;
  }
  cells.push(buf.trim());
  return cells;
}

function parseGfmDelimiterRow(line: string, expectedCols: number): TableColumnAlign[] | null {
  const cells = splitGfmTableRow(line);
  if (!cells || cells.length === 0 || cells.length !== expectedCols) return null;
  const aligns: TableColumnAlign[] = [];
  for (const c of cells) {
    if (!/^:?-{3,}:?$/.test(c)) return null;
    const l = c[0] === ":";
    const r = c.endsWith(":");
    aligns.push(l && r ? "center" : r ? "right" : l ? "left" : null);
  }
  return aligns;
}

function isPotentialGfmTableStart(lines: string[], idx: number): boolean {
  if (idx + 1 >= lines.length) return false;
  const headerCells = splitGfmTableRow(lines[idx]);
  if (!headerCells || headerCells.length === 0) return false;
  if (headerCells.length === 1 && !lines[idx].trim().startsWith("|")) return false;
  return parseGfmDelimiterRow(lines[idx + 1], headerCells.length) !== null;
}

function isBlockStarter(lines: string[], idx: number): boolean {
  const line = lines[idx];
  return (
    !line.trim() ||
    ATX_HEADING_RE.test(line) ||
    FENCE_OPEN_RE.test(line) ||
    BLOCKQUOTE_LINE_RE.test(line) ||
    THEMATIC_BREAK_RE.test(line) ||
    LIST_ITEM_MARKER_RE.test(line) ||
    /^ {0,3}\$\$/.test(line) ||
    isPotentialGfmTableStart(lines, idx)
  );
}

function countConsecutiveChars(src: string, idx: number, target: string): number {
  let n = 1;
  while (idx + n < src.length && src[idx + n] === target) n += 1;
  return n;
}

function findCodeSpanEnd(src: string, idx: number, ticks: number): number {
  const fence = "`".repeat(ticks);
  for (let from = idx + ticks; from < src.length;) {
    const pos = src.indexOf(fence, from);
    if (pos === -1) return -1;
    if (src[pos - 1] !== "`" && src[pos + ticks] !== "`") return pos;
    from = pos + 1;
  }
  return -1;
}

function skipCodeSpan(src: string, idx: number): number {
  const ticks = countConsecutiveChars(src, idx, "`");
  const end = findCodeSpanEnd(src, idx, ticks);
  return end !== -1 ? end + ticks : -1;
}

function readEscapedUntil(src: string, start: number, stopChar: string): [string, number] | null {
  let out = "";
  let i = start;
  while (i < src.length && src[i] !== stopChar && src[i] !== "\n") {
    if (src[i] === "\\" && i + 1 < src.length) {
      out += src[i + 1];
      i += 2;
    } else {
      out += src[i++];
    }
  }
  return src[i] === stopChar ? [out, i + 1] : null;
}

function parseLinkDestinationAndTitle(
  src: string,
  openParenIdx: number,
): { url: string; title: string | null; nextIndex: number } | null {
  if (src[openParenIdx] !== "(") return null;
  let i = skipWs(src, openParenIdx + 1);
  let url = "";
  if (src[i] === "<") {
    const res = readEscapedUntil(src, i + 1, ">");
    if (!res) return null;
    [url, i] = res;
  } else {
    let parenDepth = 0;
    while (i < src.length) {
      const ch = src[i];
      if (ch === " " || ch === "\t" || ch === "\n") break;
      if (ch === "\\" && i + 1 < src.length) {
        url += src[i + 1];
        i += 2;
        continue;
      }
      if (ch === "(") parenDepth += 1;
      else if (ch === ")") {
        if (parenDepth === 0) break;
        parenDepth -= 1;
      }
      url += ch;
      i += 1;
    }
  }

  i = skipWs(src, i);
  let title: string | null = null;
  if (src[i] === '"' || src[i] === "'") {
    const res = readEscapedUntil(src, i + 1, src[i]);
    if (!res) return null;
    [title, i] = res;
    i = skipWs(src, i);
  }
  return src[i] === ")" ? { url, title, nextIndex: i + 1 } : null;
}

function appendMergedText(target: MdastInlineNode[], text: string): void {
  if (!text) return;
  const prev = target[target.length - 1];
  if (prev && prev.type === "text") prev.value += text;
  else target.push({ type: "text", value: text });
}

function findMatchingBracket(src: string, openBracketIdx: number): number {
  let depth = 0;
  let i = openBracketIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\" && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const next = skipCodeSpan(src, i);
      if (next !== -1) {
        i = next;
        continue;
      }
    }
    if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function isAlphaNumericOrUnderscore(ch: string | undefined): boolean {
  return Boolean(ch && /[\p{L}\p{N}_]/u.test(ch));
}

export function parseInlineMarkdown(
  src: string,
  config: ParseMdastConfig = {},
  depth = 0,
): MdastInlineNode[] {
  if (depth >= MAX_MARKDOWN_NESTING_DEPTH) {
    return src ? [{ type: "text", value: src }] : [];
  }
  const out: MdastInlineNode[] = [];
  const skipSpaces = (idx: number) => {
    let k = idx;
    while (k < src.length && (src[k] === " " || src[k] === "\t")) k += 1;
    return k;
  };
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    if (ch === "\\" && src[i + 1] === "\n") {
      out.push({ type: "hardBreak" });
      i = skipSpaces(i + 2);
      continue;
    }
    if (ch === " ") {
      const spaces = countConsecutiveChars(src, i, " ");
      if (spaces >= 2 && src[i + spaces] === "\n") {
        out.push({ type: "hardBreak" });
        i = skipSpaces(i + spaces + 1);
        continue;
      }
    }
    if (ch === "\n") {
      appendMergedText(out, " ");
      i = skipSpaces(i + 1);
      continue;
    }

    if (ch === "\\" && i + 1 < src.length && ESCAPABLE_PUNCTUATION_RE.test(src[i + 1])) {
      appendMergedText(out, src[i + 1]);
      i += 2;
      continue;
    }

    if (ch === "`") {
      const ticks = countConsecutiveChars(src, i, "`");
      const foundClose = findCodeSpanEnd(src, i, ticks);
      if (foundClose !== -1) {
        let codeVal = src.slice(i + ticks, foundClose).replace(/\n/g, " ");
        if (codeVal.length >= 2 && codeVal[0] === " " && codeVal.endsWith(" ") && codeVal.trim()) {
          codeVal = codeVal.slice(1, -1);
        }
        out.push({ type: "inlineCode", value: codeVal });
        i = foundClose + ticks;
      } else {
        appendMergedText(out, "`".repeat(ticks));
        i += ticks;
      }
      continue;
    }

    if (ch === "$") {
      if (src[i + 1] === "$") {
        const closeIdx = src.indexOf("$$", i + 2);
        if (closeIdx > i + 2) {
          const latex = src.slice(i + 2, closeIdx).trim();
          if (latex) {
            out.push({ type: "mathInline", latex, block: true });
            i = closeIdx + 2;
            continue;
          }
        }
      } else if (!(i > 0 && /\d/.test(src[i - 1]))) {
        const matchedClose = findClosingInlineMath(src, i, false);
        if (matchedClose !== -1) {
          const latex = src.slice(i + 1, matchedClose);
          if (latex && !isCurrencyMathCandidate(latex)) {
            out.push({ type: "mathInline", latex, block: false });
            i = matchedClose + 1;
            continue;
          }
        }
      }
    }

    if ((ch === "!" && src[i + 1] === "[") || ch === "[") {
      const isImg = ch === "!";
      const openB = isImg ? i + 1 : i;
      const closeB = findMatchingBracket(src, openB);
      const dest = closeB !== -1 ? parseLinkDestinationAndTitle(src, closeB + 1) : null;
      if (dest) {
        if (isImg) {
          out.push({
            type: "image",
            alt: src.slice(i + 2, closeB).replace(/\\([[\]()\\|])/g, "$1"),
            url: dest.url,
            title: dest.title,
          });
        } else {
          const children = parseInlineMarkdown(src.slice(i + 1, closeB), config, depth + 1);
          out.push({
            type: "link",
            url: dest.url,
            title: dest.title,
            children: children.length > 0 ? children : [{ type: "text", value: dest.url }],
          });
        }
        i = dest.nextIndex;
        continue;
      }
    }

    if (ch === "<") {
      const autoM = /^<(https?:\/\/[^\s<>]+|mailto:[^\s<>@]+@[^\s<>@]+)>/i.exec(src.slice(i));
      if (autoM) {
        out.push({
          type: "link",
          url: autoM[1],
          title: null,
          children: [{ type: "text", value: autoM[1].replace(/^mailto:/i, "") }],
        });
        i += autoM[0].length;
        continue;
      }
    }

    if (
      (ch === "h" || ch === "H") &&
      (i === 0 || /[\s([\u3000-\u303F\uFF00-\uFFEF]/.test(src[i - 1]))
    ) {
      const bareM = /^https?:\/\/[^\s<>[\]]+/i.exec(src.slice(i));
      if (bareM) {
        let rawUrl = bareM[0].replace(/[.,;:!?]+$/, "");
        while (
          rawUrl.endsWith(")") &&
          (rawUrl.match(/\)/g)?.length ?? 0) > (rawUrl.match(/\(/g)?.length ?? 0)
        ) {
          rawUrl = rawUrl.slice(0, -1);
        }
        if (rawUrl.length > 8) {
          out.push({
            type: "link",
            url: rawUrl,
            title: null,
            children: [{ type: "text", value: rawUrl }],
          });
          i += rawUrl.length;
          continue;
        }
      }
    }

    if (ch === "~" && src[i + 1] === "~" && src[i + 2] !== "~") {
      const closeIdx = src.indexOf("~~", i + 2);
      if (closeIdx > i + 2) {
        const inner = src.slice(i + 2, closeIdx);
        if (inner.trim()) {
          out.push({ type: "delete", children: parseInlineMarkdown(inner, config, depth + 1) });
          i = closeIdx + 2;
          continue;
        }
      }
    }

    if ((ch === "*" || ch === "_") && !(ch === "_" && isAlphaNumericOrUnderscore(src[i - 1]))) {
      const runLen = countConsecutiveChars(src, i, ch);
      const tryCount: (1 | 2 | 3)[] = runLen >= 3 ? [3, 2] : runLen >= 2 ? [2] : [1];
      let matched = false;
      for (const n of tryCount) {
        const closeIdx = findClosingEmphasis(src, i + n, ch, n);
        if (closeIdx !== -1) {
          const children = parseInlineMarkdown(src.slice(i + n, closeIdx), config, depth + 1);
          out.push(
            n === 3
              ? { type: "strong", children: [{ type: "emphasis", children }] }
              : { type: n === 2 ? "strong" : "emphasis", children },
          );
          i = closeIdx + n;
          matched = true;
          break;
        }
      }
      if (matched) continue;
    }

    if (
      config.enableMentionCandidates &&
      ch === "@" &&
      (i === 0 || !isAlphaNumericOrUnderscore(src[i - 1]))
    ) {
      const m = /^@([\p{L}\p{N}_.-]{1,64})/u.exec(src.slice(i));
      const handle = m ? m[1].replace(/\.+$/, "") : "";
      if (handle) {
        out.push({ type: "mentionCandidate", handle, raw: `@${handle}` });
        i += 1 + handle.length;
        continue;
      }
    }

    appendMergedText(out, ch);
    i += 1;
  }

  return out;
}

function findClosingEmphasis(
  src: string,
  startIdx: number,
  marker: "*" | "_",
  count: 1 | 2 | 3,
): number {
  if (startIdx >= src.length || /\s/.test(src[startIdx])) return -1;
  const target = marker.repeat(count);
  let i = startIdx;

  while (i <= src.length - count) {
    const ch = src[i];
    if (ch === "\\" && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const next = skipCodeSpan(src, i);
      if (next !== -1) {
        i = next;
        continue;
      }
    }
    if (ch === "[") {
      const closeB = findMatchingBracket(src, i);
      if (closeB !== -1 && src[closeB + 1] === "(") {
        const dest = parseLinkDestinationAndTitle(src, closeB + 1);
        if (dest) {
          i = dest.nextIndex;
          continue;
        }
      }
    }
    if (src.startsWith(target, i)) {
      if (count === 1 && src[i + 1] === marker) {
        const innerDoubleClose = findClosingEmphasis(src, i + 2, marker, 2);
        if (innerDoubleClose !== -1) {
          i = innerDoubleClose + 2;
          continue;
        }
      }
      const prevChar = src[i - 1];
      const afterChar = src[i + count];
      if (!/\s/.test(prevChar)) {
        if (marker === "_" && isAlphaNumericOrUnderscore(afterChar)) {
          i += 1;
          continue;
        }
        return i;
      }
    }
    i += 1;
  }
  return -1;
}

function parseBlocksFromLines(
  lines: string[],
  config: ParseMdastConfig,
  depth = 0,
): MdastBlockNode[] {
  if (depth >= MAX_MARKDOWN_NESTING_DEPTH) {
    const joined = lines
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .join("\n");
    return joined ? [{ type: "paragraph", children: [{ type: "text", value: joined }] }] : [];
  }
  const blocks: MdastBlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim().length === 0) {
      i += 1;
      continue;
    }

    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const fenceChars = fenceMatch[1];
      const lang = fenceMatch[2].trim().split(/\s+/)[0] || null;
      const openIndent = line.length - line.trimStart().length;
      const closeRe = new RegExp(`^ {0,3}${fenceChars[0]}{${fenceChars.length},}[ \\t]*$`);
      const codeLines: string[] = [];
      for (i += 1; i < lines.length; i += 1) {
        if (closeRe.test(lines[i])) {
          i += 1;
          break;
        }
        codeLines.push(openIndent > 0 ? stripIndentColumns(lines[i], openIndent) : lines[i]);
      }
      blocks.push({ type: "code", lang, value: codeLines.join("\n") });
      continue;
    }

    const trimmed = line.trim();
    if (/^ {0,3}\$\$/.test(line)) {
      if (trimmed.endsWith("$$") && trimmed.length > 4) {
        blocks.push({ type: "mathBlock", latex: trimmed.slice(2, -2).trim() });
        i += 1;
        continue;
      }
      const firstLineRest = trimmed.slice(2).trim();
      const mathLines: string[] = firstLineRest ? [firstLineRest] : [];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        const cur = lines[j].trim();
        if (cur === "$$" || (cur.endsWith("$$") && !cur.endsWith("\\$$"))) {
          if (cur !== "$$") mathLines.push(lines[j].replace(/\$\$[ \t]*$/, ""));
          closed = true;
          j += 1;
          break;
        }
        mathLines.push(lines[j++]);
      }
      if (closed) {
        blocks.push({ type: "mathBlock", latex: mathLines.join("\n").trim() });
        i = j;
        continue;
      }
    }

    const atxMatch = ATX_HEADING_RE.exec(line);
    if (atxMatch) {
      const depth = atxMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      const rawHeading = (atxMatch[2] ?? "").replace(/[ \t]+#+[ \t]*$/, "");
      blocks.push({
        type: "heading",
        depth,
        children: parseInlineMarkdown(rawHeading.trim(), config),
      });
      i += 1;
      continue;
    }

    if (THEMATIC_BREAK_RE.test(line)) {
      blocks.push({ type: "thematicBreak" });
      i += 1;
      continue;
    }

    if (BLOCKQUOTE_LINE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const m = BLOCKQUOTE_LINE_RE.exec(lines[i]);
        if (m) {
          quoteLines.push(m[1]);
          i += 1;
          continue;
        }
        break;
      }

      const firstNonEmptyIdx = quoteLines.findIndex((l) => l.trim().length > 0);
      if (firstNonEmptyIdx !== -1) {
        const alertMatch = CALLOUT_MARKER_RE.exec(quoteLines[firstNonEmptyIdx].trim());
        if (alertMatch) {
          const alertKind = alertMatch[1].toUpperCase() as CalloutAlertKind;
          const inlineTitleRemainder = alertMatch[2].trim();
          const restLines = [
            ...(inlineTitleRemainder ? [inlineTitleRemainder] : []),
            ...quoteLines.slice(firstNonEmptyIdx + 1),
          ];
          const innerBlocks = parseBlocksFromLines(restLines, config, depth + 1);
          blocks.push({
            type: "callout",
            alertKind,
            children: innerBlocks.length > 0 ? innerBlocks : [{ type: "paragraph", children: [] }],
          });
          continue;
        }
      }

      const innerBlocks = parseBlocksFromLines(quoteLines, config, depth + 1);
      blocks.push({
        type: "blockquote",
        children: innerBlocks.length > 0 ? innerBlocks : [{ type: "paragraph", children: [] }],
      });
      continue;
    }

    if (isPotentialGfmTableStart(lines, i)) {
      const headerRaw = splitGfmTableRow(lines[i])!;
      const colCount = headerRaw.length;
      const align = parseGfmDelimiterRow(lines[i + 1], colCount)!;
      const rows: MdastInlineNode[][][] = [];
      for (i += 2; i < lines.length; i += 1) {
        const rowLine = lines[i];
        if (
          !rowLine.trim() ||
          !rowLine.includes("|") ||
          FENCE_OPEN_RE.test(rowLine) ||
          ATX_HEADING_RE.test(rowLine) ||
          BLOCKQUOTE_LINE_RE.test(rowLine)
        ) {
          break;
        }
        const rawCells = splitGfmTableRow(rowLine);
        if (!rawCells) break;
        rows.push(
          Array.from({ length: colCount }, (_, colIdx) =>
            parseInlineMarkdown(rawCells[colIdx] ?? "", config),
          ),
        );
      }
      blocks.push({
        type: "table",
        align,
        header: headerRaw.map((c) => parseInlineMarkdown(c, config)),
        rows,
      });
      continue;
    }

    const firstListMatch = LIST_ITEM_MARKER_RE.exec(line);
    if (firstListMatch && lineIndentWidth(firstListMatch[1]) < 4) {
      const baseIndent = lineIndentWidth(firstListMatch[1]);
      const firstMarker = firstListMatch[2];
      const isOrdered = /\d/.test(firstMarker[0]);
      const expectedKey = isOrdered ? firstMarker[firstMarker.length - 1] : firstMarker;
      const startNum = isOrdered ? Number.parseInt(firstMarker, 10) || 1 : 1;
      const isSameListKind = (mk: string) => {
        const ord = /\d/.test(mk[0]);
        return ord === isOrdered && (ord ? mk[mk.length - 1] === expectedKey : mk === expectedKey);
      };

      const rawItems: Array<{ checked: boolean | null; lines: string[] }> = [];

      while (i < lines.length) {
        const curLine = lines[i];
        if (!curLine.trim()) {
          const la = nextNonEmptyLine(lines, i + 1);
          if (la >= lines.length) break;
          const nextLine = lines[la];
          const nm = LIST_ITEM_MARKER_RE.exec(nextLine);
          if (rawItems.length > 0 && lineIndentWidth(nextLine) >= baseIndent + 2) {
            rawItems[rawItems.length - 1].lines.push("");
            i += 1;
            continue;
          }
          if (
            nm &&
            lineIndentWidth(nm[1]) === baseIndent &&
            isSameListKind(nm[2]) &&
            !THEMATIC_BREAK_RE.test(nextLine)
          ) {
            i = la;
            continue;
          }
          break;
        }

        if (THEMATIC_BREAK_RE.test(curLine)) break;
        const m = LIST_ITEM_MARKER_RE.exec(curLine);
        const curIndent = lineIndentWidth(curLine);

        if (m && lineIndentWidth(m[1]) === baseIndent) {
          if (!isSameListKind(m[2]) && rawItems.length > 0) break;

          let firstContent = m[4];
          let checked: boolean | null = null;
          if (!isOrdered) {
            const tm = TASK_BOX_RE.exec(firstContent);
            if (tm) {
              checked = tm[1].toLowerCase() === "x";
              firstContent = tm[2] ?? "";
            }
          }

          const contentIndent = baseIndent + m[2].length + Math.max(1, m[3].length);
          const itemLines = [firstContent];
          i += 1;

          while (i < lines.length) {
            const subLine = lines[i];
            if (!subLine.trim()) {
              const la = nextNonEmptyLine(lines, i + 1);
              if (la < lines.length) {
                const after = lines[la];
                const am = LIST_ITEM_MARKER_RE.exec(after);
                const isSibling = am && lineIndentWidth(am[1]) <= baseIndent;
                if (
                  !isSibling &&
                  lineIndentWidth(after) >= Math.min(contentIndent, baseIndent + 2)
                ) {
                  itemLines.push("");
                  i += 1;
                  continue;
                }
              }
              break;
            }
            if (THEMATIC_BREAK_RE.test(subLine)) break;
            const sm = LIST_ITEM_MARKER_RE.exec(subLine);
            if (sm && lineIndentWidth(sm[1]) <= baseIndent) break;
            const subIndent = lineIndentWidth(subLine);
            if (subIndent < baseIndent + 2 && isBlockStarter(lines, i)) break;
            itemLines.push(stripIndentColumns(subLine, Math.min(contentIndent, subIndent)));
            i += 1;
          }

          rawItems.push({ checked, lines: itemLines });
          continue;
        }

        if (rawItems.length > 0 && curIndent >= baseIndent + 2) {
          rawItems[rawItems.length - 1].lines.push(stripIndentColumns(curLine, baseIndent + 2));
          i += 1;
          continue;
        }
        break;
      }

      if (rawItems.length > 0) {
        const isMixedList =
          rawItems.some((it) => it.checked !== null) && rawItems.some((it) => it.checked === null);
        for (let cursor = 0, groupIndex = 0; cursor < rawItems.length; groupIndex += 1) {
          const isTaskGroup = rawItems[cursor].checked !== null;
          const groupSlice: typeof rawItems = [];
          while (cursor < rawItems.length && (rawItems[cursor].checked !== null) === isTaskGroup) {
            groupSlice.push(rawItems[cursor++]);
          }
          blocks.push({
            type: "list",
            ordered: isTaskGroup ? false : isOrdered,
            start: startNum,
            task: isTaskGroup,
            splitFromMixedList: isMixedList && groupIndex === 0 ? true : undefined,
            items: groupSlice.map((entry) => {
              const kids = parseBlocksFromLines(entry.lines, config, depth + 1);
              return {
                checked: entry.checked,
                children: kids.length > 0 ? kids : [{ type: "paragraph", children: [] }],
              };
            }),
          });
        }
        continue;
      }
    }

    const paraLines: string[] = [line.trimStart()];
    i += 1;
    let promotedHeadingDepth: 1 | 2 | null = null;

    while (i < lines.length) {
      const next = lines[i];
      if (next.trim().length === 0) break;

      const setextMatch = SETEXT_UNDERLINE_RE.exec(next);
      if (setextMatch && paraLines.length > 0) {
        promotedHeadingDepth = setextMatch[1][0] === "=" ? 1 : 2;
        i += 1;
        break;
      }

      if (isBlockStarter(lines, i)) break;
      paraLines.push(next.trimStart());
      i += 1;
    }

    const joined = paraLines.join("\n");
    if (promotedHeadingDepth !== null) {
      blocks.push({
        type: "heading",
        depth: promotedHeadingDepth,
        children: parseInlineMarkdown(joined.trim(), config),
      });
    } else {
      blocks.push({
        type: "paragraph",
        children: parseInlineMarkdown(joined, config),
      });
    }
  }

  return blocks;
}

export function parseMarkdownToMdast(markdown: string, config: ParseMdastConfig = {}): MdastRoot {
  const normalized = (markdown.charCodeAt(0) === 0xfeff ? markdown.slice(1) : markdown).replace(
    /\r\n?/g,
    "\n",
  );
  return {
    type: "root",
    children: normalized.trim() ? parseBlocksFromLines(normalized.split("\n"), config) : [],
  };
}
