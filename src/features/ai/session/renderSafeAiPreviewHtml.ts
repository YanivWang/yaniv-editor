import { normalizeSafeUrl } from "@/content/security/safeUrl";
import { parseMarkdownToDoc } from "@/markdown/index";
import { escapeHtml } from "@/utils/escapeHtml";

import type { JSONContent } from "@tiptap/core";

/**
 * 将 `profile: "ai-strict"` 解析得到的 `JSONContent` 渲染为最严零外链防外带安全 HTML 片段（闭环 H4）。
 *
 * 安全不变量：
 * 1. 物理上绝不生成 `<img>`、`<video>`、`<audio>`、`<iframe>`、`<svg>`、`<object>`、`<embed>`、`<style>` 或内联 `style="..."`（消除一切 `src` / `poster` / `srcset` / CSS `url(...)` 自动外带向量）；
 * 2. 所有原始文本及 Markdown 中夹带的 `<img ...>` / `<script>` 标签均经 `allowDangerousHtml: false` + `escapeHtml` 双重转义为纯文本字面量；
 * 3. 超链接仅保留经 `normalizeSafeUrl` 校验的可视文本链接，强制附加 `target="_blank" rel="noopener noreferrer nofollow"` 且零封面预加载。
 */
function renderStrictInlineNodes(nodes: JSONContent[] | undefined): string {
  if (!nodes || nodes.length === 0) return "";
  const out: string[] = [];

  for (const node of nodes) {
    const type = node.type ?? "text";

    if (type === "hardBreak") {
      out.push("<br>");
      continue;
    }

    if (type === "math") {
      const latex = escapeHtml(String(node.attrs?.latex ?? ""));
      const isBlock = Boolean(node.attrs?.block);
      out.push(
        isBlock
          ? `<code class="ye-ai-preview-math ye-ai-preview-math--block">$$${latex}$$</code>`
          : `<code class="ye-ai-preview-math">$${latex}$</code>`,
      );
      continue;
    }

    // ai-strict 已在 parser 层剥离 image/mention，此处做二道物理防御：任何媒体节点一律丢弃不输出 HTML 标签
    if (type === "image" || type === "video" || type === "embed") {
      const alt = typeof node.attrs?.alt === "string" ? node.attrs.alt.trim() : "";
      if (alt) out.push(escapeHtml(`[${alt}]`));
      continue;
    }

    if (type !== "text") {
      if (node.content?.length) {
        out.push(renderStrictInlineNodes(node.content));
      }
      continue;
    }

    let html = escapeHtml(node.text ?? "");
    if (!html) continue;

    const marks = node.marks ?? [];
    let hasCode = false;
    let hasBold = false;
    let hasItalic = false;
    let hasStrike = false;
    let safeHref: string | null = null;

    for (const rawMark of marks) {
      const markType = typeof rawMark === "string" ? rawMark : rawMark.type;
      const markAttrs = typeof rawMark === "string" ? undefined : rawMark.attrs;
      if (markType === "code") hasCode = true;
      else if (markType === "bold") hasBold = true;
      else if (markType === "italic") hasItalic = true;
      else if (markType === "strike") hasStrike = true;
      else if (markType === "link") {
        const candidate = typeof markAttrs?.href === "string" ? markAttrs.href : "";
        safeHref = normalizeSafeUrl(candidate);
      }
    }

    if (hasCode) {
      html = `<code>${html}</code>`;
    } else {
      if (hasStrike) html = `<s>${html}</s>`;
      if (hasItalic) html = `<em>${html}</em>`;
      if (hasBold) html = `<strong>${html}</strong>`;
    }

    if (safeHref) {
      html = `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer nofollow">${html}</a>`;
    }

    out.push(html);
  }

  return out.join("");
}

function renderStrictBlockNodes(blocks: JSONContent[] | undefined): string {
  if (!blocks || blocks.length === 0) return "";
  const out: string[] = [];

  for (const block of blocks) {
    const type = block.type ?? "paragraph";

    switch (type) {
      case "paragraph": {
        out.push(`<p>${renderStrictInlineNodes(block.content)}</p>`);
        break;
      }

      case "heading": {
        const level = Math.min(6, Math.max(1, Number(block.attrs?.level) || 1));
        out.push(`<h${level}>${renderStrictInlineNodes(block.content)}</h${level}>`);
        break;
      }

      case "codeBlock": {
        const rawLang =
          typeof block.attrs?.language === "string" ? block.attrs.language.trim() : "";
        const safeLang = /^[a-z0-9_+-]{1,32}$/i.test(rawLang) ? rawLang : "";
        const codeText = escapeHtml((block.content ?? []).map((c) => c.text ?? "").join(""));
        const cls = safeLang ? ` class="language-${escapeHtml(safeLang)}"` : "";
        out.push(`<pre><code${cls}>${codeText}</code></pre>`);
        break;
      }

      case "blockquote":
      case "callout": {
        out.push(`<blockquote>${renderStrictBlockNodes(block.content)}</blockquote>`);
        break;
      }

      case "horizontalRule": {
        out.push("<hr>");
        break;
      }

      case "bulletList": {
        const items = (block.content ?? [])
          .map((item) => `<li>${renderStrictBlockNodes(item.content)}</li>`)
          .join("");
        out.push(`<ul>${items}</ul>`);
        break;
      }

      case "orderedList": {
        const start = Math.max(1, Number(block.attrs?.start) || 1);
        const startAttr = start !== 1 ? ` start="${start}"` : "";
        const items = (block.content ?? [])
          .map((item) => `<li>${renderStrictBlockNodes(item.content)}</li>`)
          .join("");
        out.push(`<ol${startAttr}>${items}</ol>`);
        break;
      }

      case "taskList": {
        const items = (block.content ?? [])
          .map((item) => {
            const glyph = item.attrs?.checked ? "☑ " : "☐ ";
            return `<li data-checked="${item.attrs?.checked ? "true" : "false"}">${glyph}${renderStrictBlockNodes(item.content)}</li>`;
          })
          .join("");
        out.push(`<ul class="ye-ai-preview-tasks">${items}</ul>`);
        break;
      }

      case "table": {
        const rows = (block.content ?? []).filter((r) => r.type === "tableRow");
        const renderedRows = rows
          .map((row) => {
            const cells = (row.content ?? [])
              .map((cell) => {
                const tag = cell.type === "tableHeader" ? "th" : "td";
                return `<${tag}>${renderStrictBlockNodes(cell.content)}</${tag}>`;
              })
              .join("");
            return `<tr>${cells}</tr>`;
          })
          .join("");
        out.push(`<table><tbody>${renderedRows}</tbody></table>`);
        break;
      }

      case "image":
      case "video":
      case "embed":
        // 零外链媒体硬剥离
        break;

      default: {
        if (block.content?.length) {
          out.push(renderStrictBlockNodes(block.content));
        }
        break;
      }
    }
  }

  return out.join("");
}

/**
 * 将 AI 生成的 Markdown / 文本转换为零自动外链请求的安全跨块预览 HTML（同构无 DOM）。
 */
export function renderSafeAiPreviewHtml(markdown: string): string {
  if (!markdown || !markdown.trim()) return "";
  const parsed = parseMarkdownToDoc(markdown, { profile: "ai-strict" });
  return renderStrictBlockNodes(parsed.json.content);
}
