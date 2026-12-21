/**
 * 同构零 DOM 的 CommonMark + GFM + LaTeX Math + GitHub Alert Callout 确定性 MDAST 解析器。
 *
 * 安全红线（闭环 B5）：
 * - 强制 `allowDangerousHtml: false`：不设任何 HTML DOM / raw HTML AST 节点，
 *   Markdown 中夹带的 `<script>`、`<iframe>`、`<span style=...>` 一律作为纯文本 `text` 节点保留。
 */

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

const ESCAPABLE_PUNCTUATION = new Set("\\`*_[]()#+-.!|<>~$@\"'=:;/?&%^".split(""));

const ATX_HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const THEMATIC_BREAK_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})([^`~]*)$/;
const BLOCKQUOTE_LINE_RE = /^ {0,3}> ?(.*)$/;
const CALLOUT_MARKER_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(.*)$/i;
const LIST_ITEM_MARKER_RE = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/;
const TASK_BOX_RE = /^\[([ xX])\](?:[ \t]+(.*)|$)/;
const SETEXT_UNDERLINE_RE = /^ {0,3}(=+|-+)[ \t]*$/;

function normalizeNewlines(input: string): string {
  const clean = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  return clean.replace(/\r\n?/g, "\n");
}

function expandLeadingIndentWidth(rawIndent: string): number {
  let width = 0;
  for (let i = 0; i < rawIndent.length; i += 1) {
    width += rawIndent[i] === "\t" ? 4 - (width % 4) : 1;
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

/**
 * 切分 GFM 表格行单元格（支持 `\|` 转义竖线与行内反引号代码段 `` `a|b` `` 内竖线不误切列）。
 */
export function splitGfmTableRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return null;

  let working = trimmed;
  if (working.startsWith("|")) working = working.slice(1);
  if (working.endsWith("|") && !working.endsWith("\\|")) {
    working = working.slice(0, -1);
  }

  const cells: string[] = [];
  let buf = "";
  let i = 0;
  let inCodeTicks = 0;

  while (i < working.length) {
    const ch = working[i];
    if (ch === "\\" && i + 1 < working.length && inCodeTicks === 0) {
      const next = working[i + 1];
      if (next === "|") {
        buf += "|";
      } else {
        buf += `\\${next}`;
      }
      i += 2;
      continue;
    }
    if (ch === "`") {
      let ticks = 1;
      while (i + ticks < working.length && working[i + ticks] === "`") {
        ticks += 1;
      }
      if (inCodeTicks === 0) {
        inCodeTicks = ticks;
      } else if (inCodeTicks === ticks) {
        inCodeTicks = 0;
      }
      buf += "`".repeat(ticks);
      i += ticks;
      continue;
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
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) aligns.push("center");
    else if (right) aligns.push("right");
    else if (left) aligns.push("left");
    else aligns.push(null);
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
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (ATX_HEADING_RE.test(line)) return true;
  if (FENCE_OPEN_RE.test(line)) return true;
  if (BLOCKQUOTE_LINE_RE.test(line)) return true;
  if (THEMATIC_BREAK_RE.test(line)) return true;
  if (LIST_ITEM_MARKER_RE.test(line)) return true;
  if (/^ {0,3}\$\$/.test(line)) return true;
  if (isPotentialGfmTableStart(lines, idx)) return true;
  return false;
}

function appendMergedText(target: MdastInlineNode[], text: string): void {
  if (!text) return;
  const prev = target[target.length - 1];
  if (prev && prev.type === "text") {
    prev.value += text;
  } else {
    target.push({ type: "text", value: text });
  }
}

/**
 * 解析 `[label](url "title")` 或 `![alt](url "title")` 中括号后的 `(url "title")` 部分。
 */
function parseLinkDestinationAndTitle(
  src: string,
  openParenIdx: number,
): { url: string; title: string | null; nextIndex: number } | null {
  if (src[openParenIdx] !== "(") return null;
  let i = openParenIdx + 1;
  while (i < src.length && (src[i] === " " || src[i] === "\t" || src[i] === "\n")) i += 1;

  let url = "";
  if (src[i] === "<") {
    i += 1;
    while (i < src.length && src[i] !== ">" && src[i] !== "\n") {
      if (src[i] === "\\" && i + 1 < src.length) {
        url += src[i + 1];
        i += 2;
      } else {
        url += src[i];
        i += 1;
      }
    }
    if (src[i] !== ">") return null;
    i += 1;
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
      if (ch === "(") {
        parenDepth += 1;
        url += ch;
        i += 1;
        continue;
      }
      if (ch === ")") {
        if (parenDepth === 0) break;
        parenDepth -= 1;
        url += ch;
        i += 1;
        continue;
      }
      url += ch;
      i += 1;
    }
  }

  while (i < src.length && (src[i] === " " || src[i] === "\t" || src[i] === "\n")) i += 1;

  let title: string | null = null;
  if (src[i] === '"' || src[i] === "'") {
    const quote = src[i];
    i += 1;
    let titleBuf = "";
    while (i < src.length && src[i] !== quote) {
      if (src[i] === "\\" && i + 1 < src.length) {
        titleBuf += src[i + 1];
        i += 2;
      } else {
        titleBuf += src[i];
        i += 1;
      }
    }
    if (src[i] !== quote) return null;
    title = titleBuf;
    i += 1;
    while (i < src.length && (src[i] === " " || src[i] === "\t" || src[i] === "\n")) i += 1;
  }

  if (src[i] !== ")") return null;
  return { url, title, nextIndex: i + 1 };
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
      let ticks = 1;
      while (i + ticks < src.length && src[i + ticks] === "`") ticks += 1;
      const closeIdx = src.indexOf("`".repeat(ticks), i + ticks);
      if (closeIdx !== -1) {
        i = closeIdx + ticks;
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

/**
 * 解析行内 Markdown 序列（支持转义、反引号代码、LaTeX 公式 `$...$`/`$$...$$`、图片、链接、自动链接、粗斜删除线、硬换行与可选受权 `@mention`）。
 */
export function parseInlineMarkdown(src: string, config: ParseMdastConfig = {}): MdastInlineNode[] {
  const out: MdastInlineNode[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    // 1. 硬换行：`\\\n` 或 `  +\n`
    if (ch === "\\" && src[i + 1] === "\n") {
      out.push({ type: "hardBreak" });
      i += 2;
      while (i < src.length && (src[i] === " " || src[i] === "\t")) i += 1;
      continue;
    }
    if (ch === " ") {
      let spaces = 1;
      while (src[i + spaces] === " ") spaces += 1;
      if (spaces >= 2 && src[i + spaces] === "\n") {
        out.push({ type: "hardBreak" });
        i += spaces + 1;
        while (i < src.length && (src[i] === " " || src[i] === "\t")) i += 1;
        continue;
      }
    }
    if (ch === "\n") {
      // 普通软换行归一化为单空格（剥离下一行前导缩进）
      appendMergedText(out, " ");
      i += 1;
      while (i < src.length && (src[i] === " " || src[i] === "\t")) i += 1;
      continue;
    }

    // 2. 反斜杠转义
    if (ch === "\\" && i + 1 < src.length && ESCAPABLE_PUNCTUATION.has(src[i + 1])) {
      appendMergedText(out, src[i + 1]);
      i += 2;
      continue;
    }

    // 3. 反引号行内代码（支持任意反引号长度配平）
    if (ch === "`") {
      let ticks = 1;
      while (i + ticks < src.length && src[i + ticks] === "`") ticks += 1;
      const fence = "`".repeat(ticks);
      let searchFrom = i + ticks;
      let foundClose = -1;
      while (searchFrom < src.length) {
        const candidate = src.indexOf(fence, searchFrom);
        if (candidate === -1) break;
        if (src[candidate - 1] !== "`" && src[candidate + ticks] !== "`") {
          foundClose = candidate;
          break;
        }
        searchFrom = candidate + 1;
      }
      if (foundClose !== -1) {
        let codeVal = src.slice(i + ticks, foundClose).replace(/\n/g, " ");
        if (
          codeVal.length >= 2 &&
          codeVal.startsWith(" ") &&
          codeVal.endsWith(" ") &&
          codeVal.trim().length > 0
        ) {
          codeVal = codeVal.slice(1, -1);
        }
        out.push({ type: "inlineCode", value: codeVal });
        i = foundClose + ticks;
        continue;
      }
      appendMergedText(out, fence);
      i += ticks;
      continue;
    }

    // 4. 句中块级公式 `$$...$$` 与行内公式 `$...$`（遵守 Pandoc/GitHub 货币避让边界，避免 `$100 and $200` 误判）
    if (ch === "$") {
      if (src[i + 1] === "$") {
        const closeIdx = src.indexOf("$$", i + 2);
        if (closeIdx !== -1 && closeIdx > i + 2) {
          const latex = src.slice(i + 2, closeIdx).trim();
          if (latex.length > 0) {
            out.push({ type: "mathInline", latex, block: true });
            i = closeIdx + 2;
            continue;
          }
        }
      } else {
        const afterOpen = src[i + 1];
        const prevChar = i > 0 ? src[i - 1] : "";
        // 起始 `$` 后不得紧跟空白或 `$`，且前一个字符不得为数字
        if (
          afterOpen &&
          afterOpen !== " " &&
          afterOpen !== "\t" &&
          afterOpen !== "\n" &&
          !/\d/.test(prevChar)
        ) {
          let closeIdx = i + 1;
          let matchedClose = -1;
          while (closeIdx < src.length) {
            if (src[closeIdx] === "\\" && closeIdx + 1 < src.length) {
              closeIdx += 2;
              continue;
            }
            if (src[closeIdx] === "\n") break;
            if (src[closeIdx] === "$") {
              const beforeClose = src[closeIdx - 1];
              const afterClose = src[closeIdx + 1];
              // 行内公式绝不允许跨越未转义的 `$`：首个未转义 `$` 即为唯一候选闭合边界
              // 闭合 `$` 前不得为空白，后不得紧跟数字（防 `$10 + $20`）
              if (
                beforeClose !== " " &&
                beforeClose !== "\t" &&
                (!afterClose || !/\d/.test(afterClose))
              ) {
                matchedClose = closeIdx;
              }
              break;
            }
            closeIdx += 1;
          }
          if (matchedClose !== -1) {
            const latex = src.slice(i + 1, matchedClose);
            // 若起始 `$` 后紧跟数字（如 `$100`），排除含中日韩自然语言或非 LaTeX 命令散文词的货币金额误匹配
            const strippedCommands = latex.replace(/\\[a-zA-Z]+/g, "");
            const looksLikeCurrencyProse =
              /^\d/.test(latex) &&
              (/[\u3000-\u303F\u4E00-\u9FFF\uFF00-\uFFEF]/.test(strippedCommands) ||
                /\b[a-zA-Z]{3,}\b/.test(strippedCommands));
            if (latex.length > 0 && !looksLikeCurrencyProse) {
              out.push({ type: "mathInline", latex, block: false });
              i = matchedClose + 1;
              continue;
            }
          }
        }
      }
    }

    // 5. 图片 `![alt](url "title")`
    if (ch === "!" && src[i + 1] === "[") {
      const closeBracket = findMatchingBracket(src, i + 1);
      if (closeBracket !== -1 && src[closeBracket + 1] === "(") {
        const dest = parseLinkDestinationAndTitle(src, closeBracket + 1);
        if (dest) {
          const rawAlt = src.slice(i + 2, closeBracket).replace(/\\([[\]()\\])/g, "$1");
          out.push({
            type: "image",
            alt: rawAlt,
            url: dest.url,
            title: dest.title,
          });
          i = dest.nextIndex;
          continue;
        }
      }
    }

    // 6. 链接 `[text](url "title")`
    if (ch === "[") {
      const closeBracket = findMatchingBracket(src, i);
      if (closeBracket !== -1 && src[closeBracket + 1] === "(") {
        const dest = parseLinkDestinationAndTitle(src, closeBracket + 1);
        if (dest) {
          const inner = src.slice(i + 1, closeBracket);
          const children = parseInlineMarkdown(inner, config);
          out.push({
            type: "link",
            url: dest.url,
            title: dest.title,
            children: children.length > 0 ? children : [{ type: "text", value: dest.url }],
          });
          i = dest.nextIndex;
          continue;
        }
      }
    }

    // 7. 尖括号自动链接 `<https://...>`（注意：任何非显式 http/https/mailto URL 的 `<tag>` 绝不解析为 HTML，作为纯文本保留！）
    if (ch === "<") {
      const autoLinkMatch = /^<(https?:\/\/[^\s<>]+|mailto:[^\s<>@]+@[^\s<>@]+)>/i.exec(
        src.slice(i),
      );
      if (autoLinkMatch) {
        const rawHref = autoLinkMatch[1];
        const display = rawHref.replace(/^mailto:/i, "");
        out.push({
          type: "link",
          url: rawHref,
          title: null,
          children: [{ type: "text", value: display }],
        });
        i += autoLinkMatch[0].length;
        continue;
      }
    }

    // 8. GFM 裸 URL 自动链接 `https://...` / `http://...`
    if (
      (ch === "h" || ch === "H") &&
      (i === 0 || /[\s([\u3000-\u303F\uFF00-\uFFEF]/.test(src[i - 1]))
    ) {
      const bareUrlMatch = /^https?:\/\/[^\s<>[\]]+/i.exec(src.slice(i));
      if (bareUrlMatch) {
        let rawUrl = bareUrlMatch[0];
        // 剥离句末尾随标点（如句号、逗号、未配对右括号）
        while (/[.,;:!?]$/.test(rawUrl)) {
          rawUrl = rawUrl.slice(0, -1);
        }
        while (rawUrl.endsWith(")")) {
          const opens = (rawUrl.match(/\(/g) ?? []).length;
          const closes = (rawUrl.match(/\)/g) ?? []).length;
          if (closes > opens) {
            rawUrl = rawUrl.slice(0, -1);
          } else {
            break;
          }
        }
        if (rawUrl.length > "https://".length) {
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

    // 9. 删除线 `~~...~~`
    if (ch === "~" && src[i + 1] === "~" && src[i + 2] !== "~") {
      const closeIdx = src.indexOf("~~", i + 2);
      if (closeIdx > i + 2) {
        const inner = src.slice(i + 2, closeIdx);
        if (inner.trim().length > 0) {
          out.push({
            type: "delete",
            children: parseInlineMarkdown(inner, config),
          });
          i = closeIdx + 2;
          continue;
        }
      }
    }

    // 10. 粗斜组合 / 加粗 / 斜体（`*` 与 `_`，其中 `_` 严格遵守词内不触发规则防止 `foo_bar_baz` 误伤）
    if (ch === "*" || ch === "_") {
      const prevChar = i > 0 ? src[i - 1] : "";
      const intrawordBlocked = ch === "_" && isAlphaNumericOrUnderscore(prevChar);

      if (!intrawordBlocked) {
        let runLen = 1;
        while (src[i + runLen] === ch) runLen += 1;

        if (runLen >= 3) {
          const delim = ch.repeat(3);
          const closeIdx = findClosingEmphasis(src, i + 3, ch, 3);
          if (closeIdx !== -1) {
            const inner = src.slice(i + 3, closeIdx);
            out.push({
              type: "strong",
              children: [{ type: "emphasis", children: parseInlineMarkdown(inner, config) }],
            });
            i = closeIdx + 3;
            continue;
          }
          // 若找不到 3 个闭合，尝试按 2 个（strong）或 1 个（emphasis）匹配
          void delim;
        }

        if (runLen >= 2) {
          const closeIdx = findClosingEmphasis(src, i + 2, ch, 2);
          if (closeIdx !== -1) {
            const inner = src.slice(i + 2, closeIdx);
            out.push({
              type: "strong",
              children: parseInlineMarkdown(inner, config),
            });
            i = closeIdx + 2;
            continue;
          }
        }

        if (runLen === 1) {
          const closeIdx = findClosingEmphasis(src, i + 1, ch, 1);
          if (closeIdx !== -1) {
            const inner = src.slice(i + 1, closeIdx);
            out.push({
              type: "emphasis",
              children: parseInlineMarkdown(inner, config),
            });
            i = closeIdx + 1;
            continue;
          }
        }
      }
    }

    // 11. 可选受权 `@handle` 提及候选（仅当显式开启 `enableMentionCandidates` 时才切分候选，且不破坏邮箱 `user@example.com`）
    if (
      config.enableMentionCandidates &&
      ch === "@" &&
      (i === 0 || !isAlphaNumericOrUnderscore(src[i - 1]))
    ) {
      const mentionMatch = /^@([\p{L}\p{N}_.-]{1,64})/u.exec(src.slice(i));
      if (mentionMatch) {
        let handle = mentionMatch[1];
        while (/[.]$/.test(handle)) handle = handle.slice(0, -1);
        if (handle.length > 0) {
          out.push({
            type: "mentionCandidate",
            handle,
            raw: `@${handle}`,
          });
          i += 1 + handle.length;
          continue;
        }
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
      let ticks = 1;
      while (i + ticks < src.length && src[i + ticks] === "`") ticks += 1;
      const closeTicks = src.indexOf("`".repeat(ticks), i + ticks);
      if (closeTicks !== -1) {
        i = closeTicks + ticks;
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
      // 若目标是单字符 `*` 而此处有 `**`，跳过该双星号以允许内部嵌套 `**bold**`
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

function parseBlocksFromLines(lines: string[], config: ParseMdastConfig): MdastBlockNode[] {
  const blocks: MdastBlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 空行跳过
    if (line.trim().length === 0) {
      i += 1;
      continue;
    }

    // 1. 围栏代码块 ```lang / ~~~lang
    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const fenceChars = fenceMatch[1];
      const fenceChar = fenceChars[0];
      const minLen = fenceChars.length;
      const info = fenceMatch[2].trim();
      const lang = info ? info.split(/\s+/)[0] : null;
      const openIndent = line.length - line.trimStart().length;

      i += 1;
      const codeLines: string[] = [];
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${minLen},}[ \\t]*$`);
      while (i < lines.length) {
        if (closeRe.test(lines[i])) {
          i += 1;
          break;
        }
        codeLines.push(openIndent > 0 ? stripIndentColumns(lines[i], openIndent) : lines[i]);
        i += 1;
      }
      blocks.push({
        type: "code",
        lang,
        value: codeLines.join("\n"),
      });
      continue;
    }

    // 2. 顶层块级公式 `$$...$$`（单行或多行）
    const trimmed = line.trim();
    if (/^ {0,3}\$\$/.test(line)) {
      if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) {
        const latex = trimmed.slice(2, -2).trim();
        blocks.push({ type: "mathBlock", latex });
        i += 1;
        continue;
      }
      if (trimmed === "$$" || trimmed.startsWith("$$")) {
        const firstLineRest = trimmed.slice(2).trim();
        const mathLines: string[] = firstLineRest ? [firstLineRest] : [];
        let j = i + 1;
        let closed = false;
        while (j < lines.length) {
          const curTrimmed = lines[j].trim();
          if (curTrimmed === "$$") {
            closed = true;
            j += 1;
            break;
          }
          if (curTrimmed.endsWith("$$") && !curTrimmed.endsWith("\\$$")) {
            mathLines.push(lines[j].replace(/\$\$[ \t]*$/, ""));
            closed = true;
            j += 1;
            break;
          }
          mathLines.push(lines[j]);
          j += 1;
        }
        if (closed) {
          blocks.push({
            type: "mathBlock",
            latex: mathLines.join("\n").trim(),
          });
          i = j;
          continue;
        }
      }
    }

    // 3. ATX 标题 `#` - `######`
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

    // 4. 分割线 `---` / `***` / `___`
    if (THEMATIC_BREAK_RE.test(line)) {
      blocks.push({ type: "thematicBreak" });
      i += 1;
      continue;
    }

    // 5. 引用块 & GitHub Alert Callout `> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`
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
          const innerBlocks = parseBlocksFromLines(restLines, config);
          blocks.push({
            type: "callout",
            alertKind,
            children: innerBlocks.length > 0 ? innerBlocks : [{ type: "paragraph", children: [] }],
          });
          continue;
        }
      }

      const innerBlocks = parseBlocksFromLines(quoteLines, config);
      blocks.push({
        type: "blockquote",
        children: innerBlocks.length > 0 ? innerBlocks : [{ type: "paragraph", children: [] }],
      });
      continue;
    }

    // 6. GFM 表格
    if (isPotentialGfmTableStart(lines, i)) {
      const headerRaw = splitGfmTableRow(lines[i])!;
      const colCount = headerRaw.length;
      const align = parseGfmDelimiterRow(lines[i + 1], colCount)!;
      const header = headerRaw.map((cell) => parseInlineMarkdown(cell, config));
      const rows: MdastInlineNode[][][] = [];

      i += 2;
      while (i < lines.length) {
        const rowLine = lines[i];
        if (!rowLine.trim() || !rowLine.includes("|")) break;
        if (
          FENCE_OPEN_RE.test(rowLine) ||
          ATX_HEADING_RE.test(rowLine) ||
          BLOCKQUOTE_LINE_RE.test(rowLine)
        ) {
          break;
        }
        const rawCells = splitGfmTableRow(rowLine);
        if (!rawCells) break;
        const normalizedCells = Array.from({ length: colCount }, (_, colIdx) =>
          parseInlineMarkdown(rawCells[colIdx] ?? "", config),
        );
        rows.push(normalizedCells);
        i += 1;
      }

      blocks.push({
        type: "table",
        align,
        header,
        rows,
      });
      continue;
    }

    // 7. 无序 / 有序 / GFM 任务列表
    const firstListMatch = LIST_ITEM_MARKER_RE.exec(line);
    if (firstListMatch && expandLeadingIndentWidth(firstListMatch[1]) < 4) {
      const baseIndent = expandLeadingIndentWidth(firstListMatch[1]);
      const firstMarker = firstListMatch[2];
      const isOrdered = /\d/.test(firstMarker[0]);
      const orderedDelimiter = isOrdered ? firstMarker[firstMarker.length - 1] : "";
      const unorderedChar = !isOrdered ? firstMarker : "";
      const startNum = isOrdered ? Number.parseInt(firstMarker, 10) || 1 : 1;

      const rawItems: Array<{ checked: boolean | null; lines: string[] }> = [];

      while (i < lines.length) {
        const curLine = lines[i];
        if (curLine.trim().length === 0) {
          // 窥探空行之后是否仍是同级列表项或缩进从属子内容
          let lookahead = i + 1;
          while (lookahead < lines.length && lines[lookahead].trim().length === 0) {
            lookahead += 1;
          }
          if (lookahead >= lines.length) break;
          const nextLine = lines[lookahead];
          const nextMatch = LIST_ITEM_MARKER_RE.exec(nextLine);
          const nextIndent = expandLeadingIndentWidth(/^[ \t]*/.exec(nextLine)?.[0] ?? "");

          if (rawItems.length > 0 && nextIndent >= baseIndent + 2) {
            rawItems[rawItems.length - 1].lines.push("");
            i += 1;
            continue;
          }
          if (nextMatch && expandLeadingIndentWidth(nextMatch[1]) === baseIndent) {
            const nm = nextMatch[2];
            const nextOrdered = /\d/.test(nm[0]);
            const sameKind =
              nextOrdered === isOrdered &&
              (isOrdered ? nm[nm.length - 1] === orderedDelimiter : nm === unorderedChar);
            if (sameKind && !THEMATIC_BREAK_RE.test(nextLine)) {
              i = lookahead;
              continue;
            }
          }
          break;
        }

        if (THEMATIC_BREAK_RE.test(curLine)) break;

        const m = LIST_ITEM_MARKER_RE.exec(curLine);
        const curIndent = expandLeadingIndentWidth(/^[ \t]*/.exec(curLine)?.[0] ?? "");

        if (m && expandLeadingIndentWidth(m[1]) === baseIndent) {
          const marker = m[2];
          const curOrdered = /\d/.test(marker[0]);
          const sameKind =
            curOrdered === isOrdered &&
            (isOrdered ? marker[marker.length - 1] === orderedDelimiter : marker === unorderedChar);
          if (!sameKind && rawItems.length > 0) {
            break;
          }

          let firstContent = m[4];
          let checked: boolean | null = null;
          if (!curOrdered) {
            const taskMatch = TASK_BOX_RE.exec(firstContent);
            if (taskMatch) {
              checked = taskMatch[1].toLowerCase() === "x";
              firstContent = taskMatch[2] ?? "";
            }
          }

          const contentIndent =
            expandLeadingIndentWidth(m[1]) + marker.length + Math.max(1, m[3].length);
          const itemLines = [firstContent];
          i += 1;

          while (i < lines.length) {
            const subLine = lines[i];
            if (subLine.trim().length === 0) {
              // 留给外层循环判定是否跨空行继续当前项或开启下一同级项
              let la = i + 1;
              while (la < lines.length && lines[la].trim().length === 0) la += 1;
              if (la < lines.length) {
                const afterBlank = lines[la];
                const afterIndent = expandLeadingIndentWidth(/^[ \t]*/.exec(afterBlank)?.[0] ?? "");
                const afterListMatch = LIST_ITEM_MARKER_RE.exec(afterBlank);
                const isSiblingItem =
                  afterListMatch && expandLeadingIndentWidth(afterListMatch[1]) <= baseIndent;
                if (!isSiblingItem && afterIndent >= Math.min(contentIndent, baseIndent + 2)) {
                  itemLines.push("");
                  i += 1;
                  continue;
                }
              }
              break;
            }

            if (THEMATIC_BREAK_RE.test(subLine)) break;
            const subListMatch = LIST_ITEM_MARKER_RE.exec(subLine);
            if (subListMatch && expandLeadingIndentWidth(subListMatch[1]) <= baseIndent) {
              break;
            }
            const subIndent = expandLeadingIndentWidth(/^[ \t]*/.exec(subLine)?.[0] ?? "");
            if (subIndent < baseIndent + 2 && isBlockStarter(lines, i)) {
              break;
            }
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
        // 若同一列表混有任务项与普通项，按连续段拆分为纯粹的 taskList 与 bulletList（满足 3.2 节混合列表拆分约定）
        let cursor = 0;
        while (cursor < rawItems.length) {
          const isTaskGroup = rawItems[cursor].checked !== null;
          const groupSlice: Array<{ checked: boolean | null; lines: string[] }> = [];
          while (cursor < rawItems.length && (rawItems[cursor].checked !== null) === isTaskGroup) {
            groupSlice.push(rawItems[cursor]);
            cursor += 1;
          }
          blocks.push({
            type: "list",
            ordered: isTaskGroup ? false : isOrdered,
            start: startNum,
            task: isTaskGroup,
            items: groupSlice.map((entry) => {
              const parsedChildren = parseBlocksFromLines(entry.lines, config);
              return {
                checked: entry.checked,
                children:
                  parsedChildren.length > 0
                    ? parsedChildren
                    : [{ type: "paragraph", children: [] }],
              };
            }),
          });
        }
        continue;
      }
    }

    // 8. 段落（含 Setext 标题 `===` / `---` 检测）
    const paraLines: string[] = [line.trimStart()];
    i += 1;
    let promotedHeadingDepth: 1 | 2 | null = null;

    while (i < lines.length) {
      const next = lines[i];
      if (next.trim().length === 0) break;

      const setextMatch = SETEXT_UNDERLINE_RE.exec(next);
      if (setextMatch && paraLines.length > 0) {
        // 确认非 `* * *` 类带空格分割线（SETEXT_UNDERLINE_RE 要求连续 `=` 或 `-`）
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
  const normalized = normalizeNewlines(markdown);
  if (!normalized.trim()) {
    return { type: "root", children: [] };
  }
  const lines = normalized.split("\n");
  return {
    type: "root",
    children: parseBlocksFromLines(lines, config),
  };
}
